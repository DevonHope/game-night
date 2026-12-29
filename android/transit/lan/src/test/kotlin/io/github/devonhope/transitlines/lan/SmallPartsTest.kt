package io.github.devonhope.transitlines.lan

import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SmallPartsTest {
    @Test fun qrCodesReadBack() {
        val text = "http://192.168.43.1:8080/BCDF"
        val m = QrSvg.matrix(text)
        val scale = 6
        val w = m.width * scale
        val pixels = IntArray(w * w) { i -> if (m[(i % w) / scale, (i / w) / scale]) 0xFF000000.toInt() else -1 }
        val read = QRCodeReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(w, w, pixels))))
        assertEquals(text, read.text)
        val svg = QrSvg.render(text)
        assertTrue(svg.startsWith("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ${m.width} ${m.height}\""))
        assertTrue(svg.contains("<path fill=\"#000\" d=\"M"))
    }

    @Test fun addressesOtherPhonesCanReach() {
        val found = listOf(
            "rmnet_data0" to "10.20.30.40", // mobile data: not reachable nearby
            "wlan0" to "192.168.1.23",
            "lo" to "127.0.0.1",
            "swlan0" to "192.168.43.1", // this phone's hotspot
            "tun0" to "10.8.0.2", // a VPN
            "wlan0" to "8.8.8.8",
        )
        assertEquals(listOf("http://192.168.43.1:8080", "http://192.168.1.23:8080"), LanAddresses.choose(found, 8080))
        assertTrue(LanAddresses.isPrivate("172.20.1.1"))
        assertFalse(LanAddresses.isPrivate("172.32.1.1"))
        assertFalse(LanAddresses.isPrivate("100.64.0.1"))
        assertFalse(LanAddresses.isPrivate("1.2.3"))
    }

    @Test fun bundlePaths() {
        assertEquals("solo/transit/index.html", Files.clean("/solo/transit/"))
        assertEquals("index.html", Files.clean("/"))
        assertEquals("solo/transit/maps/cities/oslo.json", Files.clean("solo/transit/maps/cities/oslo.json"))
        assertNull(Files.clean("solo/../../etc/passwd.json"))
        assertNull(Files.clean("solo//transit/game.js"))
        assertNull(Files.clean(".hidden.js"))
        assertNull(Files.clean("solo\\transit\\game.js"))
        assertNull(Files.clean("thing.exe"))
        assertEquals("application/json; charset=utf-8", Files.type("oslo.JSON"))
        assertTrue(Files.forGuests("play.js"))
        assertTrue(Files.forGuests("stage.js"))
        assertTrue(Files.forGuests("arcade/live.js"))
        assertTrue(Files.forGuests("shots/room-duckoff.webp"))
        assertTrue(Files.forGuests("fonts/press-start-2p.woff2"))
        assertTrue(Files.forGuests("quartets/ui.js"))
        assertFalse(Files.forGuests("quartets/x/ui.js"))
        assertFalse(Files.forGuests("solo/transit/index.html"))
        assertFalse(Files.forGuests("index.html"))
    }
}
