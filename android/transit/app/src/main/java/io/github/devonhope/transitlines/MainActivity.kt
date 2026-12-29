package io.github.devonhope.transitlines

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.github.devonhope.transitlines.lan.Asset
import io.github.devonhope.transitlines.lan.Files
import io.github.devonhope.transitlines.lan.HostRelay
import io.github.devonhope.transitlines.lan.LanAddresses
import io.github.devonhope.transitlines.lan.QrSvg
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.concurrent.Executors

/**
 * Game Night, offline: one WebView showing the website's game pages from the APK's own assets.
 * The pages never reach the internet: requests outside the app's asset domain are refused.
 *
 * Hosting a room: the room page runs the rooms itself and talks to [HostRelay] over WebView's
 * message channel ("GameNightHost"); the relay serves other phones on the same hotspot or
 * Wi-Fi, who play in their own browser. That is the only network use, and the only reason the
 * app has the INTERNET permission.
 */
class MainActivity : ComponentActivity() {
    private lateinit var frame: FrameLayout
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private val relayThread = Executors.newSingleThreadExecutor { r -> Thread(r, "relay").apply { isDaemon = true } }
    private var pagePort: JavaScriptReplyProxy? = null // the room page that is hosting, if any
    private var hosting = false

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { /* hosting works either way */ }

    private val relay = HostRelay(
        files = { path -> guestFile(path) },
        addresses = LanAddresses::find,
        toPage = { text ->
            main.post { if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) pagePort?.postMessage(text) }
        },
        onHosting = { on -> main.post { setHosting(on) } },
    )

    private val loader by lazy {
        WebViewAssetLoader.Builder()
            .setDomain(AppAssets.HOST)
            .addPathHandler("/") { path -> serve(path) }
            .build()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        frame = FrameLayout(this)
        setContentView(frame)
        // Keep the games clear of the status bar, navigation bar, notch and keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(frame) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        createWebView()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // The page decides first (Transit: close the map list or pause; a room: confirm
                // closing it), then Back goes to the previous page, then out of the app.
                web.evaluateJavascript("(function(){var h=window.AppHooks;return !!(h&&h.back());})()") { handled ->
                    when {
                        handled == "true" -> Unit
                        web.canGoBack() -> web.goBack()
                        else -> {
                            isEnabled = false
                            onBackPressedDispatcher.onBackPressed()
                            isEnabled = true
                        }
                    }
                }
            }
        })
    }

    private fun createWebView() {
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true // best scores, chosen maps, day/night, player name
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.mediaPlaybackRequiresUserGesture = true
            isVerticalScrollBarEnabled = false
            webViewClient = Client()
            webChromeClient = WebChromeClient() // confirm() dialogs, e.g. "Close the room?"
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Day or night, from every page, so the system bars match.
            WebViewCompat.addWebMessageListener(web, "GameNightApp", setOf(AppAssets.ORIGIN)) { _, message, _, _, _ ->
                val theme = runCatching { JSONObject(message.data ?: "").optString("theme") }.getOrNull()
                if (theme == "night" || theme == "day") applyTheme(theme == "night")
            }
            // The room page hosting a game, and the guests' messages to and from it.
            WebViewCompat.addWebMessageListener(web, "GameNightHost", setOf(AppAssets.ORIGIN)) { _, message, _, isMainFrame, reply ->
                val text = message.data
                if (isMainFrame && text != null) {
                    pagePort = reply
                    relayThread.execute { relay.fromPage(text) }
                }
            }
        }
        frame.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web.loadUrl(AppAssets.START_URL)
    }

    /** The bars around the games take the page's own day or night colour. */
    private fun applyTheme(night: Boolean) {
        frame.setBackgroundColor(Color.parseColor(if (night) "#1C1F2C" else "#F6F1E7"))
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    /** While a room is open: keep the screen, the page and the app alive for everyone in it. */
    private fun setHosting(on: Boolean) {
        if (on == hosting) return
        hosting = on
        val service = Intent(this, HostService::class.java)
        if (on) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            runCatching { ContextCompat.startForegroundService(this, service) } // refused if we're already in the background
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
            stopService(service)
        }
    }

    /** The room page is gone (navigated away, reloaded, or crashed): its rooms are over. */
    private fun pageGone() {
        pagePort = null
        relayThread.execute { relay.stop() }
    }

    private fun guestFile(path: String): Asset? {
        val type = Files.type(path) ?: return null
        return try {
            Asset(assets.open("www/$path").use { it.readBytes() }, type)
        } catch (e: IOException) {
            null
        }
    }

    private fun serve(path: String): WebResourceResponse? {
        val asset = AppAssets.assetFor(path) ?: return notFound()
        val (mime, encoding) = AppAssets.mimeAndEncoding(asset) ?: return notFound()
        return try {
            WebResourceResponse(mime, encoding, 200, "OK", HEADERS, assets.open(asset))
        } catch (e: IOException) {
            notFound()
        }
    }

    // The invite QR code: the app's own answer to the website's /qr.svg.
    private fun qrCode(text: String?): WebResourceResponse {
        if (text.isNullOrEmpty()) return notFound()
        val svg = QrSvg.render(text).toByteArray(Charsets.UTF_8)
        return WebResourceResponse("image/svg+xml", null, 200, "OK", HEADERS, ByteArrayInputStream(svg))
    }

    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun refused() = WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private inner class Client : WebViewClientCompat() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (!AppAssets.isOurs(url.scheme, url.host)) return refused()
            if (url.path == "/qr.svg") return qrCode(url.getQueryParameter("text"))
            return loader.shouldInterceptRequest(url) ?: notFound()
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            !AppAssets.isOurs(request.url.scheme, request.url.host)

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            pageGone()
        }

        // If the page's renderer dies (low memory), start a fresh WebView instead of crashing the app.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            pageGone()
            frame.removeView(web)
            web.destroy()
            createWebView()
            return true
        }
    }

    override fun onPause() {
        // Pause a game in progress (Transit saves its best score). Rooms keep running.
        web.evaluateJavascript("window.AppHooks&&window.AppHooks.pause()", null)
        web.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        relayThread.execute { relay.refreshAddresses() }
    }

    // Back from Settings or the quick settings panel: the hotspot or Wi-Fi may have changed.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) relayThread.execute { relay.refreshAddresses() }
    }

    override fun onDestroy() {
        pageGone()
        setHosting(false)
        relayThread.shutdown()
        frame.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    private companion object {
        val HEADERS = mapOf(
            "Content-Security-Policy" to AppAssets.CSP,
            "X-Content-Type-Options" to "nosniff",
            "Cache-Control" to "no-cache",
        )
    }
}
