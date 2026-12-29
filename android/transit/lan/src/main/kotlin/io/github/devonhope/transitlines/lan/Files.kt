package io.github.devonhope.transitlines.lan

/** A file the app serves: its bytes and its Content-Type. */
class Asset(val bytes: ByteArray, val type: String)

object Files {
    private val TYPES = mapOf(
        "html" to "text/html; charset=utf-8",
        "js" to "text/javascript; charset=utf-8",
        "css" to "text/css; charset=utf-8",
        "json" to "application/json; charset=utf-8",
        "svg" to "image/svg+xml",
        "png" to "image/png",
        "webp" to "image/webp",
        "woff2" to "font/woff2",
    )

    /** Content-Type by file extension, or null for a kind of file the app never serves. */
    fun type(name: String): String? = TYPES[name.substringAfterLast('/').substringAfterLast('.', "").lowercase()]

    /**
     * A request path ("/solo/transit/" or "solo/transit/game.js") as a file path under the
     * bundle ("solo/transit/index.html"), or null for anything that is not a plain file of ours.
     */
    fun clean(path: String): String? {
        var p = path.trimStart('/')
        if (p.isEmpty() || p.endsWith("/")) p += "index.html"
        val parts = p.split('/')
        if (parts.any { it.isEmpty() || it.startsWith(".") || '\\' in it || '%' in it }) return null
        return if (type(p) == null) null else p
    }

    // What a guest's browser needs to join a room and play: the room page and what it loads.
    private val GUEST_FILES = setOf("play.html", "play.js", "common.js", "board.js", "stage.js", "style.css", "theme.js", "favicon.svg")
    private val GUEST_DIRS = listOf("wordsprint/", "quartets/", "arcade/", "shots/", "fonts/")

    /** Whether a guest on the local network may fetch this (already cleaned) file. */
    fun forGuests(path: String): Boolean =
        path in GUEST_FILES || GUEST_DIRS.any { path.startsWith(it) && '/' !in path.removePrefix(it) }
}
