package io.github.devonhope.transitlines.lan

import java.io.File

/**
 * The phone's hosting, on this computer, for the end-to-end test: the real [HostRelay] and
 * guest [LanServer] serving the bundled pages from <www dir>. Where the phone joins the relay
 * to the room page over WebView's message channel, this joins it to one WebSocket on
 * <bridge port>: the test's stand-in for the host's room page.
 *
 *   gradle :lan:harness --args="<guest port> <bridge port> <www dir>"
 */
fun main(args: Array<String>) {
    val guestPort = args[0].toInt()
    val bridgePort = args[1].toInt()
    val www = File(args[2]).canonicalFile
    var pageId = -1
    lateinit var bridge: LanServer

    val relay = HostRelay(
        files = { path ->
            val f = File(www, path).canonicalFile
            val type = Files.type(path)
            if (type != null && f.path.startsWith(www.path + File.separator) && f.isFile) Asset(f.readBytes(), type) else null
        },
        addresses = { port -> listOf("http://127.0.0.1:$port") },
        toPage = { text -> if (pageId >= 0) bridge.send(pageId, text) },
        onHosting = { println("hosting: $it") },
        ports = guestPort..guestPort,
    )
    bridge = LanServer(object : LanHandler {
        override fun file(path: String): Asset? = null
        override fun roomInfo(code: String): String? = null
        override fun opened(id: Int, address: String) { pageId = id }
        override fun message(id: Int, text: String) { if (id == pageId) relay.fromPage(text) }
        override fun closed(id: Int) { if (id == pageId) { pageId = -1; relay.stop() } }
    }, checkOrigin = false, maxMessage = 4 shl 20) // the page's messages carry whole game states, like WebView's channel
    bridge.start(bridgePort..bridgePort)
    println("harness ready: guests on $guestPort, page bridge on $bridgePort, files from $www")
    Thread.currentThread().join()
}
