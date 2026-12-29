package io.github.devonhope.transitlines.lan

import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.WebSocket
import java.util.concurrent.CompletionStage
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class LanServerTest {
    private val events = LinkedBlockingQueue<String>()
    private val rooms = HashMap<String, String>()
    private lateinit var server: LanServer
    private val http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build()

    private val handler = object : LanHandler {
        override fun file(path: String) = when (path) {
            "play.html" -> Asset("<p>room</p>".toByteArray(), "text/html; charset=utf-8")
            "wordsprint/ui.js" -> Asset("x".toByteArray(), "text/javascript; charset=utf-8")
            "solo/transit/index.html" -> Asset("secret".toByteArray(), "text/html; charset=utf-8")
            else -> null
        }
        override fun roomInfo(code: String) = rooms[code]
        override fun opened(id: Int, address: String) { events += "open $id $address" }
        override fun message(id: Int, text: String) {
            events += "msg $id $text"
            if (text.startsWith("echo ")) server.send(id, text.removePrefix("echo "))
            if (text == "bye") server.close(id)
        }
        override fun closed(id: Int) { events += "closed $id" }
    }

    @Before fun start() { server = LanServer(handler); server.start(0..0) }
    @After fun stop() = server.stop()

    private fun url(path: String) = URI("http://127.0.0.1:${server.port}$path")
    private fun get(path: String, method: String = "GET"): HttpResponse<String> =
        http.send(HttpRequest.newBuilder(url(path)).method(method, HttpRequest.BodyPublishers.noBody()).build(), HttpResponse.BodyHandlers.ofString())
    private fun next() = events.poll(5, TimeUnit.SECONDS) ?: error("no event")

    @Test fun servesTheRoomPageWithTheSitesHeaders() {
        val r = get("/play.html")
        assertEquals(200, r.statusCode())
        assertEquals("<p>room</p>", r.body())
        assertEquals("text/html; charset=utf-8", r.headers().firstValue("content-type").get())
        assertTrue(r.headers().firstValue("content-security-policy").get().contains("script-src 'self'"))
        assertEquals("nosniff", r.headers().firstValue("x-content-type-options").get())
        assertEquals(200, get("/wordsprint/ui.js").statusCode())
        val head = get("/play.html", "HEAD")
        assertEquals(200, head.statusCode())
        assertEquals("", head.body())
    }

    @Test fun guestsOnlyGetTheRoomPagesFiles() {
        assertEquals(404, get("/solo/transit/index.html").statusCode())
        assertEquals(404, get("/nothing.js").statusCode())
        assertEquals(404, get("/wordsprint/../solo/transit/index.html").statusCode())
        assertEquals(404, get("/%70lay.html").statusCode())
        assertEquals(405, get("/play.html", "POST").statusCode())
    }

    @Test fun inviteLinksLeadToTheRoom() {
        assertEquals("/play.html", get("/").headers().firstValue("location").get())
        val r = get("/bcdf")
        assertEquals(302, r.statusCode())
        assertEquals("/play.html?code=BCDF", r.headers().firstValue("location").get())
        assertEquals("/play.html", get("/auth/login?next=x").headers().firstValue("location").get())
        assertEquals("""{"user":null}""", get("/api/me").body())
    }

    @Test fun roomInfoComesFromTheHost() {
        assertEquals(404, get("/api/room/BCDF").statusCode())
        rooms["BCDF"] = """{"code":"BCDF"}"""
        val r = get("/api/room/bcdf")
        assertEquals(200, r.statusCode())
        assertEquals("""{"code":"BCDF"}""", r.body())
    }

    @Test fun refusesHugeHeaders() {
        val s = java.net.Socket("127.0.0.1", server.port)
        s.getOutputStream().write(("GET / HTTP/1.1\r\nX: " + "a".repeat(9000) + "\r\n\r\n").toByteArray())
        val answer = s.getInputStream().bufferedReader().readLine()
        assertTrue(answer, answer.startsWith("HTTP/1.1 431"))
        s.close()
    }

    @Test fun aBrowserWebSocketTalksBothWays() {
        val got = LinkedBlockingQueue<String>()
        val listener = object : WebSocket.Listener {
            override fun onText(ws: WebSocket, data: CharSequence, last: Boolean): CompletionStage<*>? {
                got += data.toString(); ws.request(1); return null
            }
            override fun onClose(ws: WebSocket, code: Int, reason: String): CompletionStage<*>? {
                got += "close $code"; return null
            }
        }
        val ws = http.newWebSocketBuilder().header("Origin", "http://127.0.0.1:${server.port}")
            .buildAsync(URI("ws://127.0.0.1:${server.port}/ws"), listener).get(5, TimeUnit.SECONDS)
        assertEquals("open 1 127.0.0.1", next())
        ws.sendText("echo héllo 👋", true).get()
        assertEquals("msg 1 echo héllo 👋", next())
        assertEquals("héllo 👋", got.poll(5, TimeUnit.SECONDS))
        val big = "echo " + "x".repeat(7000)
        ws.sendText(big, true).get()
        assertEquals(7000, got.poll(5, TimeUnit.SECONDS)!!.length)
        next()
        ws.sendText("bye", true).get()
        assertEquals("msg 1 bye", next())
        assertEquals("close 1000", got.poll(5, TimeUnit.SECONDS))
        assertEquals("closed 1", next())
    }

    @Test fun otherSitesCantOpenTheGameSocket() {
        RawWs(server.port, origin = "http://evil.example").use { assertEquals(403, it.status) }
        RawWs(server.port, origin = "http://127.0.0.1:${server.port}").use { assertEquals(101, it.status) }
        RawWs(server.port).use { assertEquals(101, it.status) } // not a browser: no Origin
    }

    @Test fun piecedMessagesArriveWhole() {
        RawWs(server.port).use { c ->
            next()
            c.frame(0x1, "ec".toByteArray(), fin = false)
            c.frame(0x9, "hi".toByteArray()) // a ping between the pieces
            c.frame(0x0, "ho ab".toByteArray(), fin = false)
            c.frame(0x0, "c".toByteArray())
            val (op, data) = c.read()
            assertEquals(0xA, op)
            assertArrayEquals("hi".toByteArray(), data)
            assertEquals("msg 1 echo abc", next())
            assertEquals("abc", c.readText())
        }
    }

    @Test fun badFramesCloseTheSocket() {
        RawWs(server.port).use { it.frame(0x1, "x".toByteArray(), masked = false); assertEquals(1002, it.readClose()) }
        RawWs(server.port).use { it.frame(0x1, ByteArray(LanServer.MAX_MESSAGE + 1) { 97 }); assertEquals(1009, it.readClose()) }
        RawWs(server.port).use { c ->
            c.frame(0x1, ByteArray(5000) { 97 }, fin = false)
            c.frame(0x0, ByteArray(5000) { 97 })
            assertEquals(1009, c.readClose())
        }
        RawWs(server.port).use { it.frame(0x2, byteArrayOf(1, 2)); assertEquals(1003, it.readClose()) }
        RawWs(server.port).use { it.frame(0x1, byteArrayOf(0xC3.toByte(), 0x28)); assertEquals(1007, it.readClose()) }
        RawWs(server.port).use { it.frame(0x0, "x".toByteArray()); assertEquals(1002, it.readClose()) }
        RawWs(server.port).use { it.frame(0x8, byteArrayOf(3, 0xE8.toByte())); assertEquals(1000, it.readClose()) }
    }

    @Test fun stoppingHangsUpOnEveryone() {
        val a = RawWs(server.port)
        val b = RawWs(server.port)
        next(); next()
        server.stop()
        assertEquals(1001, a.readClose())
        assertEquals(1001, b.readClose())
        a.close(); b.close()
        val closed = setOf(next(), next())
        assertEquals(setOf("closed 1", "closed 2"), closed)
        assertNull(events.poll(200, TimeUnit.MILLISECONDS))
    }

    @Test fun picksTheFirstFreePort() {
        val other = LanServer(handler)
        val p = other.start(server.port..server.port + 5)
        assertTrue(p != server.port)
        other.stop()
    }
}
