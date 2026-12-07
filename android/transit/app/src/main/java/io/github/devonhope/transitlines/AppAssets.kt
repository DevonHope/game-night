package io.github.devonhope.transitlines

/**
 * The game is the same web page as on the site, copied into the APK's assets under www/ by
 * build.sh and served from WebView's reserved asset domain, so its absolute paths
 * (/theme.js, /solo/transit/...) work unchanged and nothing ever leaves the phone.
 */
object AppAssets {
    const val HOST = "appassets.androidplatform.net"
    const val ORIGIN = "https://$HOST"
    const val START_URL = "$ORIGIN/solo/transit/"
    private const val ROOT = "www/"

    /** Same policy as the site, minus the network: everything comes from the app itself. */
    const val CSP = "default-src 'self'; img-src 'self' data:; connect-src 'self'; style-src 'self'; " +
        "script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

    private val TYPES = mapOf(
        "html" to "text/html",
        "js" to "text/javascript",
        "css" to "text/css",
        "json" to "application/json",
        "svg" to "image/svg+xml",
        "png" to "image/png",
    )

    /**
     * Asset file for a request path relative to the domain root ("solo/transit/" or
     * "solo/transit/game.js"), or null for anything that is not a plain file of ours.
     */
    fun assetFor(path: String): String? {
        var p = path.trimStart('/')
        if (p.isEmpty() || p.endsWith("/")) p += "index.html"
        val parts = p.split('/')
        if (parts.any { it.isEmpty() || it == "." || it == ".." || it.startsWith(".") || '\\' in it }) return null
        if (mimeType(p) == null) return null
        return ROOT + p
    }

    fun mimeType(name: String): String? = TYPES[name.substringAfterLast('.', "").lowercase()]

    /** Text types are UTF-8; images have no encoding. */
    fun encodingFor(mime: String): String? = if (mime.startsWith("image/png")) null else "utf-8"

    fun isOurs(scheme: String?, host: String?): Boolean = scheme == "https" && host == HOST
}
