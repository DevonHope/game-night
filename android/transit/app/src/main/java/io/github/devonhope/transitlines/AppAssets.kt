package io.github.devonhope.transitlines

import io.github.devonhope.transitlines.lan.Files

/**
 * The games are the website's own pages, copied into the APK's assets under www/ by build.sh
 * and served from WebView's reserved asset domain, so their absolute paths (/theme.js,
 * /solo/transit/...) work unchanged and nothing goes to the internet.
 */
object AppAssets {
    const val HOST = "appassets.androidplatform.net"
    const val ORIGIN = "https://$HOST"
    const val START_URL = "$ORIGIN/"
    private const val ROOT = "www/"

    /** Same policy as the site, minus the network: everything comes from the app itself. */
    const val CSP = "default-src 'self'; img-src 'self' data:; connect-src 'self'; style-src 'self'; " +
        "script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

    // What the pages ask the website's server, answered from files build.sh writes.
    private val API = mapOf("api/games" to "api/games.json", "api/me" to "api/me.json")

    /** Asset file for a request path ("solo/transit/", "api/games"), or null if it isn't one of ours. */
    fun assetFor(path: String): String? {
        val p = path.trimStart('/')
        API[p]?.let { return ROOT + it }
        return Files.clean(p)?.let { ROOT + it }
    }

    /** Content-Type split the way WebView wants it: MIME type, and encoding for text. */
    fun mimeAndEncoding(asset: String): Pair<String, String?>? {
        val type = Files.type(asset) ?: return null
        return type.substringBefore(';').trim() to (if ("charset=" in type) "utf-8" else null)
    }

    fun isOurs(scheme: String?, host: String?): Boolean = scheme == "https" && host == HOST
}
