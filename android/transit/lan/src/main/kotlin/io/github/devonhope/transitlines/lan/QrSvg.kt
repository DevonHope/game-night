package io.github.devonhope.transitlines.lan

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel

/** The QR code for an invite link, as SVG (the app's answer to the website's /qr.svg). */
object QrSvg {
    const val MAX_TEXT = 200 // as on the website

    fun matrix(text: String): BitMatrix = QRCodeWriter().encode(
        text.take(MAX_TEXT), BarcodeFormat.QR_CODE, 0, 0,
        mapOf(EncodeHintType.MARGIN to 1, EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.CHARACTER_SET to "UTF-8"),
    )

    fun render(text: String): String {
        val m = matrix(text)
        val d = StringBuilder()
        for (y in 0 until m.height) {
            var x = 0
            while (x < m.width) {
                if (!m[x, y]) { x++; continue }
                val start = x
                while (x < m.width && m[x, y]) x++
                d.append("M").append(start).append(' ').append(y).append("h").append(x - start).append("v1h-").append(x - start).append('z')
            }
        }
        return "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 ${m.width} ${m.height}\" shape-rendering=\"crispEdges\">" +
            "<rect width=\"100%\" height=\"100%\" fill=\"#fff\"/><path fill=\"#000\" d=\"$d\"/></svg>"
    }
}
