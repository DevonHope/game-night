package io.github.devonhope.transitlines.lan

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.add
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/**
 * Joins the host's room page, where the rooms run (the website's own room code, in the page),
 * to the guests' phones on the hotspot or Wi-Fi. While a room page is open the [LanServer]
 * serves guests and every guest message is handed to the page; the page answers per guest.
 *
 * Messages are JSON text. On the phone they travel over WebView's message channel; in the
 * end-to-end test, over a socket.
 *
 *   page → relay  {"t":"hello"}                          a room page opened: start serving guests
 *                 {"t":"send","id":3,"data":"…"}         to one guest
 *                 {"t":"close","id":3}                   hang up on one guest
 *                 {"t":"room","code":"ABCD","info":{…}}  invite info for /api/room/ABCD (null: gone)
 *                 {"t":"bye"}                            the room page is closing
 *   relay → page  {"t":"lan","port":8080,"urls":["http://192.168.43.1:8080"]}   (or "error")
 *                 {"t":"open","id":3,"ip":"192.168.43.20"}  {"t":"msg","id":3,"data":"…"}  {"t":"gone","id":3}
 */
class HostRelay(
    private val files: (String) -> Asset?,
    /** This phone's addresses on local networks, as http://ip:port. */
    private val addresses: (port: Int) -> List<String>,
    /** Hands a message to the page. Called from any thread. */
    private val toPage: (String) -> Unit,
    /** Hosting started (true) or ended (false). */
    private val onHosting: (Boolean) -> Unit = {},
    private val ports: IntRange = 8080..8089,
    private val checkOrigin: Boolean = true,
) {
    @Volatile private var session: Session? = null

    val hosting get() = session != null

    fun fromPage(text: String) {
        val m = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return
        val s = session
        when (m.str("t")) {
            "hello" -> start()
            "send" -> s?.server?.send(m.int("id") ?: return, m.str("data") ?: return)
            "close" -> s?.server?.close(m.int("id") ?: return)
            "room" -> {
                val code = m.str("code")?.uppercase() ?: return
                val info = m["info"]
                if (s == null) return
                if (info == null || info is JsonNull) s.rooms.remove(code) else s.rooms[code] = info.toString()
            }
            "bye" -> stop()
        }
    }

    /** The phone's networks may have changed (hotspot or Wi-Fi turned on): tell the page. */
    fun refreshAddresses() {
        val s = session ?: return
        val urls = addresses(s.server.port)
        if (urls != s.urls) {
            s.urls = urls
            toPage(lan(s.server.port, urls))
        }
    }

    /** The room page is gone: stop serving guests and hang up on them. */
    @Synchronized
    fun stop() {
        val s = session ?: return
        session = null
        s.server.stop()
        onHosting(false)
    }

    @Synchronized
    private fun start() {
        // A room page that opens again (a reload) starts afresh: its old rooms are gone.
        session?.let { session = null; it.server.stop() }
        val s = Session()
        session = s
        val port = try {
            s.server.start(ports)
        } catch (e: IOException) {
            session = null
            toPage(buildJsonObject { put("t", "lan"); put("error", "This phone couldn't open a port for other players.") }.toString())
            onHosting(false)
            return
        }
        s.urls = addresses(port)
        toPage(lan(port, s.urls))
        onHosting(true)
    }

    private fun lan(port: Int, urls: List<String>) = buildJsonObject {
        put("t", "lan")
        put("port", port)
        putJsonArray("urls") { urls.forEach { add(it) } }
    }.toString()

    /** One hosting session: one server, and what the page has told us about its rooms. */
    private inner class Session : LanHandler {
        val server = LanServer(this, checkOrigin)
        val rooms = ConcurrentHashMap<String, String>()
        @Volatile var urls: List<String> = emptyList()

        // Events from a server that has since been replaced never reach the new page.
        private fun live() = session === this

        override fun file(path: String) = files(path)
        override fun roomInfo(code: String) = rooms[code]

        override fun opened(id: Int, address: String) {
            if (live()) toPage(buildJsonObject { put("t", "open"); put("id", id); put("ip", address) }.toString())
        }

        override fun message(id: Int, text: String) {
            if (live()) toPage(buildJsonObject { put("t", "msg"); put("id", id); put("data", text) }.toString())
        }

        override fun closed(id: Int) {
            if (live()) toPage(buildJsonObject { put("t", "gone"); put("id", id) }.toString())
        }
    }

    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonObject.int(k: String) = (this[k] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
}
