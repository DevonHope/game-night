package io.github.devonhope.transitlines.lan

import java.io.DataInputStream
import java.net.Socket
import java.util.Base64
import kotlin.random.Random

/** A bare-hands WebSocket client, so tests can also send frames a browser never would. */
class RawWs(port: Int, origin: String? = null) : AutoCloseable {
    val socket = Socket("127.0.0.1", port).apply { soTimeout = 5000 }
    private val input = DataInputStream(socket.getInputStream().buffered())
    private val out = socket.getOutputStream()
    val status: Int

    init {
        val key = Base64.getEncoder().encodeToString(Random.nextBytes(16))
        val o = origin?.let { "Origin: $it\r\n" } ?: ""
        out.write("GET /ws HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: $key\r\nSec-WebSocket-Version: 13\r\n$o\r\n".toByteArray())
        out.flush()
        val head = StringBuilder()
        while (!head.endsWith("\r\n\r\n")) head.append(input.readUnsignedByte().toChar())
        status = head.split(' ')[1].toInt()
    }

    fun frame(op: Int, data: ByteArray, fin: Boolean = true, masked: Boolean = true) {
        val b = java.io.ByteArrayOutputStream()
        b.write((if (fin) 0x80 else 0) or op)
        val m = if (masked) 0x80 else 0
        when {
            data.size < 126 -> b.write(m or data.size)
            data.size < 65536 -> { b.write(m or 126); b.write(data.size shr 8); b.write(data.size and 0xFF) }
            else -> { b.write(m or 127); for (i in 7 downTo 0) b.write((data.size.toLong() shr (8 * i)).toInt() and 0xFF) }
        }
        val mask = Random.nextBytes(4)
        if (masked) b.write(mask)
        b.write(if (masked) ByteArray(data.size) { (data[it].toInt() xor mask[it and 3].toInt()).toByte() } else data)
        out.write(b.toByteArray())
        out.flush()
    }

    fun text(s: String) = frame(0x1, s.toByteArray())

    /** The next frame from the server: opcode and payload. */
    fun read(): Pair<Int, ByteArray> {
        val b0 = input.readUnsignedByte()
        var len = (input.readUnsignedByte() and 0x7F).toLong()
        if (len == 126L) len = input.readUnsignedShort().toLong() else if (len == 127L) len = input.readLong()
        val data = ByteArray(len.toInt())
        input.readFully(data)
        return (b0 and 0x0F) to data
    }

    fun readText(): String {
        val (op, data) = read()
        check(op == 1) { "expected text, got opcode $op" }
        return String(data)
    }

    /** The close code the server sent. */
    fun readClose(): Int {
        val (op, data) = read()
        check(op == 8) { "expected close, got opcode $op" }
        return ((data[0].toInt() and 0xFF) shl 8) or (data[1].toInt() and 0xFF)
    }

    override fun close() = socket.close()
}
