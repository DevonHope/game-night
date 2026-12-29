package io.github.devonhope.transitlines.lan

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/** What the server asks of whoever runs it. Called on the server's own threads. */
interface LanHandler {
    /** A file for guests, by bundle path ("play.js"), or null. */
    fun file(path: String): Asset?
    /** A room's public invite info as JSON, or null if there is no such room. */
    fun roomInfo(code: String): String?
    fun opened(id: Int, address: String)
    fun message(id: Int, text: String)
    fun closed(id: Int)
}

/**
 * The web server guests' phones talk to while this phone hosts a game: the room page and
 * what it loads, invite links (/ABCD), the invite info (/api/room/ABCD) and the game's
 * WebSocket (/ws). Its answers match the website's, so the same page works against either.
 * One thread per connection: a room has at most 12 players.
 */
class LanServer(
    private val handler: LanHandler,
    private val checkOrigin: Boolean = true,
    /** The largest message a guest may send. */
    private val maxMessage: Int = MAX_MESSAGE,
) {
    companion object {
        const val MAX_MESSAGE = 8 * 1024 // the website's limit too
        const val MAX_CONNECTIONS = 48
        private const val MAX_HEADER = 8 * 1024
        private const val HTTP_TIMEOUT_MS = 15_000
        // Room pages ping every 20 s, so a socket silent for longer than this is dead.
        private const val WS_TIMEOUT_MS = 70_000
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private val ROOM_PAGE = Regex("^/([A-Za-z]{4})/?$")
        private val ROOM_API = Regex("^/api/room/([A-Za-z]{4})$")
        private val SECURITY = listOf(
            "X-Content-Type-Options" to "nosniff",
            "Referrer-Policy" to "same-origin",
            "Content-Security-Policy" to "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; " +
                "style-src 'self'; script-src 'self'; frame-ancestors 'self'",
        )
        private val REASONS = mapOf(
            200 to "OK", 302 to "Found", 400 to "Bad Request", 403 to "Forbidden", 404 to "Not Found",
            405 to "Method Not Allowed", 431 to "Request Header Fields Too Large",
        )
    }

    private class Request(val method: String, val target: String, val headers: Map<String, String>)

    @Volatile private var serverSocket: ServerSocket? = null
    private val pool: ExecutorService = Executors.newCachedThreadPool { r -> Thread(r, "lan").apply { isDaemon = true } }
    private val conns = ConcurrentHashMap<Int, WsConn>()
    private val nextId = AtomicInteger()
    private val active = AtomicInteger()

    @Volatile var port = 0
        private set

    /** Listens on every network of this phone, on the first free port of [ports] (or any). */
    fun start(ports: IntRange): Int {
        check(serverSocket == null) { "already started" }
        val ss = ports.firstNotNullOfOrNull { bind(it) } ?: bind(0) ?: throw IOException("no free port")
        serverSocket = ss
        port = ss.localPort
        pool.execute { acceptLoop(ss) }
        return port
    }

    private fun bind(p: Int): ServerSocket? {
        val s = ServerSocket()
        return try {
            s.reuseAddress = true
            s.bind(InetSocketAddress(p), 50)
            s
        } catch (e: IOException) {
            s.close()
            null
        }
    }

    /** Sends a text message to one guest's WebSocket. */
    fun send(id: Int, text: String) {
        conns[id]?.frame(0x1, text.toByteArray(Charsets.UTF_8))
    }

    /** Closes one guest's WebSocket. */
    fun close(id: Int) {
        conns[id]?.close(1000)
    }

    fun connectionCount() = conns.size

    /** Stops listening and closes every guest connection. */
    fun stop() {
        val ss = serverSocket ?: return
        serverSocket = null
        runCatching { ss.close() }
        for (c in conns.values) c.close(1001)
        pool.shutdown()
    }

    private fun acceptLoop(ss: ServerSocket) {
        while (!ss.isClosed) {
            val s = try { ss.accept() } catch (e: IOException) { break }
            if (active.incrementAndGet() > MAX_CONNECTIONS) {
                active.decrementAndGet()
                runCatching { s.close() }
                continue
            }
            try {
                pool.execute {
                    try { serve(s) } catch (e: IOException) { /* the guest went away */ } finally {
                        active.decrementAndGet()
                        runCatching { s.close() }
                    }
                }
            } catch (e: RejectedExecutionException) {
                active.decrementAndGet()
                runCatching { s.close() }
            }
        }
    }

    private fun serve(s: Socket) {
        s.soTimeout = HTTP_TIMEOUT_MS
        s.tcpNoDelay = true
        val input = s.getInputStream().buffered()
        val out = s.getOutputStream()
        val req = readRequest(input) ?: return respond(out, 431, "text/plain", "Too big".toByteArray(), false)
        val head = req.method == "HEAD"
        if (req.method != "GET" && !head) return respond(out, 405, "text/plain", "Method not allowed".toByteArray(), false)
        val path = req.target.substringBefore('?')
        if (path == "/ws") return upgrade(s, input, out, req)
        if (path == "/" || path == "/auth/login") return redirect(out, "/play.html")
        ROOM_PAGE.matchEntire(path)?.let { return redirect(out, "/play.html?code=${it.groupValues[1].uppercase()}") }
        if (path == "/api/me") return json(out, 200, """{"user":null}""", head) // guests start no rooms
        ROOM_API.matchEntire(path)?.let {
            val info = handler.roomInfo(it.groupValues[1].uppercase())
            return if (info != null) json(out, 200, info, head) else json(out, 404, """{"error":"No such room"}""", head)
        }
        val file = Files.clean(path)?.takeIf(Files::forGuests)?.let(handler::file)
            ?: return respond(out, 404, "text/plain", "Not found".toByteArray(), head)
        respond(out, 200, file.type, file.bytes, head)
    }

    private fun readRequest(input: InputStream): Request? {
        val buf = ByteArrayOutputStream()
        var last4 = 0
        while (true) {
            val b = input.read()
            if (b < 0) throw EOFException()
            buf.write(b)
            last4 = (last4 shl 8) or b
            if (last4 == 0x0D0A0D0A) break
            if (buf.size() > MAX_HEADER) return null
        }
        val lines = String(buf.toByteArray(), Charsets.ISO_8859_1).split("\r\n")
        val parts = lines[0].split(' ')
        if (parts.size != 3) return Request("BAD", "/", emptyMap())
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
            val i = line.indexOf(':')
            if (i > 0) headers[line.substring(0, i).trim().lowercase()] = line.substring(i + 1).trim()
        }
        return Request(parts[0], parts[1], headers)
    }

    private fun respond(out: OutputStream, status: Int, type: String, body: ByteArray, head: Boolean, extra: List<Pair<String, String>> = emptyList()) {
        val sb = StringBuilder("HTTP/1.1 $status ${REASONS[status] ?: "Error"}\r\n")
        val headers = listOf("Content-Type" to type, "Content-Length" to body.size.toString(), "Cache-Control" to "no-cache", "Connection" to "close") + SECURITY + extra
        for ((k, v) in headers) sb.append(k).append(": ").append(v).append("\r\n")
        sb.append("\r\n")
        out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
        if (!head) out.write(body)
        out.flush()
    }

    private fun redirect(out: OutputStream, to: String) = respond(out, 302, "text/plain", ByteArray(0), false, listOf("Location" to to))

    private fun json(out: OutputStream, status: Int, body: String, head: Boolean) =
        respond(out, status, "application/json; charset=utf-8", body.toByteArray(Charsets.UTF_8), head)

    // ---------- WebSocket (RFC 6455) ----------

    private fun upgrade(s: Socket, input: InputStream, out: OutputStream, req: Request) {
        val key = req.headers["sec-websocket-key"]
        val isUpgrade = req.headers["upgrade"].equals("websocket", ignoreCase = true) &&
            req.headers["connection"].orEmpty().split(',').any { it.trim().equals("upgrade", ignoreCase = true) }
        if (!isUpgrade || key.isNullOrBlank() || req.headers["sec-websocket-version"] != "13") {
            return respond(out, 400, "text/plain", "Expected a WebSocket".toByteArray(), false)
        }
        // Only our own room page may connect (blocks cross-site WebSocket hijacking).
        if (checkOrigin && !sameOrigin(req)) return respond(out, 403, "text/plain", "Not allowed".toByteArray(), false)
        val accept = Base64.getEncoder().encodeToString(
            MessageDigest.getInstance("SHA-1").digest((key.trim() + WS_GUID).toByteArray(Charsets.ISO_8859_1))
        )
        out.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: $accept\r\n\r\n".toByteArray(Charsets.ISO_8859_1))
        out.flush()
        s.soTimeout = WS_TIMEOUT_MS
        val id = nextId.incrementAndGet()
        val conn = WsConn(id, s, out)
        conns[id] = conn
        try {
            handler.opened(id, s.inetAddress?.hostAddress ?: "")
            readLoop(conn, input)
        } catch (e: IOException) {
            // dropped, timed out, or closed by us
        } finally {
            conns.remove(id)
            conn.finish()
            handler.closed(id)
        }
    }

    private fun sameOrigin(req: Request): Boolean {
        val origin = req.headers["origin"] ?: return true // not a browser
        val host = req.headers["host"] ?: return false
        return origin.equals("http://$host", ignoreCase = true)
    }

    private fun readLoop(conn: WsConn, input: InputStream) {
        val pieces = ByteArrayOutputStream()
        var pieceOp = -1
        while (true) {
            val b0 = input.read()
            if (b0 < 0) return
            val b1 = byte(input)
            val fin = b0 and 0x80 != 0
            val op = b0 and 0x0F
            var len = (b1 and 0x7F).toLong()
            if (len == 126L) len = ((byte(input) shl 8) or byte(input)).toLong()
            else if (len == 127L) { len = 0; repeat(8) { len = (len shl 8) or byte(input).toLong() } }
            val control = op >= 8
            // Clients must mask; no extensions were agreed; control frames are short and whole.
            if (b0 and 0x70 != 0 || b1 and 0x80 == 0 || (control && (!fin || len > 125))) return conn.close(1002)
            if (len > maxMessage || (!control && pieces.size() + len > maxMessage)) return conn.close(1009)
            val mask = bytes(input, 4)
            val data = bytes(input, len.toInt())
            for (i in data.indices) data[i] = (data[i].toInt() xor mask[i and 3].toInt()).toByte()
            when (op) {
                0x8 -> return conn.close(1000)
                0x9 -> conn.frame(0xA, data)
                0xA -> Unit
                0x1, 0x2 -> {
                    if (pieceOp != -1) return conn.close(1002)
                    if (fin) { if (!deliver(conn, op, data)) return } else { pieceOp = op; pieces.write(data) }
                }
                0x0 -> {
                    if (pieceOp == -1) return conn.close(1002)
                    pieces.write(data)
                    if (fin) {
                        if (!deliver(conn, pieceOp, pieces.toByteArray())) return
                        pieces.reset()
                        pieceOp = -1
                    }
                }
                else -> return conn.close(1002)
            }
        }
    }

    private fun deliver(conn: WsConn, op: Int, data: ByteArray): Boolean {
        if (op != 0x1) { conn.close(1003); return false } // the game only speaks text
        val text = try {
            Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(data)).toString()
        } catch (e: CharacterCodingException) {
            conn.close(1007)
            return false
        }
        handler.message(conn.id, text)
        return true
    }

    private fun byte(input: InputStream): Int {
        val b = input.read()
        if (b < 0) throw EOFException()
        return b
    }

    private fun bytes(input: InputStream, n: Int): ByteArray {
        val a = ByteArray(n)
        var off = 0
        while (off < n) {
            val r = input.read(a, off, n - off)
            if (r < 0) throw EOFException()
            off += r
        }
        return a
    }

    /** One guest's WebSocket. Writes go through one thread each, in order. */
    private class WsConn(val id: Int, private val socket: Socket, private val out: OutputStream) {
        private val writer = Executors.newSingleThreadExecutor { r -> Thread(r, "lan-ws-$id").apply { isDaemon = true } }
        private val closing = AtomicBoolean()

        fun frame(op: Int, data: ByteArray) {
            if (!closing.get()) submit { write(op, data) }
        }

        fun close(code: Int) {
            if (!closing.compareAndSet(false, true)) return
            submit {
                write(0x8, byteArrayOf((code shr 8).toByte(), code.toByte()))
                socket.close()
            }
        }

        /** Lets queued writes (such as a closing frame) go out, then stops the writer. */
        fun finish() {
            writer.shutdown()
            runCatching { writer.awaitTermination(2, TimeUnit.SECONDS) }
        }

        private fun submit(task: () -> Unit) {
            try {
                writer.execute {
                    try { task() } catch (e: IOException) { runCatching { socket.close() } }
                }
            } catch (e: RejectedExecutionException) {
                // already finished
            }
        }

        private fun write(op: Int, data: ByteArray) {
            val n = data.size
            val head = when {
                n < 126 -> byteArrayOf((0x80 or op).toByte(), n.toByte())
                n < 65536 -> byteArrayOf((0x80 or op).toByte(), 126, (n shr 8).toByte(), n.toByte())
                else -> ByteArray(10).also { h ->
                    h[0] = (0x80 or op).toByte(); h[1] = 127
                    for (i in 0 until 8) h[9 - i] = (n.toLong() shr (8 * i)).toByte()
                }
            }
            out.write(head)
            out.write(data)
            out.flush()
        }
    }
}
