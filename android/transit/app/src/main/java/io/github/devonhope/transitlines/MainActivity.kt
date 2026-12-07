package io.github.devonhope.transitlines

import android.graphics.Color
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Transit Lines, offline: one WebView showing the game from the APK's own assets. The app has
 * no INTERNET permission, and any request outside the app's asset domain is refused.
 */
class MainActivity : ComponentActivity() {
    private lateinit var frame: FrameLayout
    private lateinit var web: WebView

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
        // Keep the game clear of the status bar, navigation bar, notch and keyboard.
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
                // The game decides: close the map list, put down a line, or pause into the menu.
                // From the menu, Back leaves the app as usual.
                web.evaluateJavascript("(function(){var h=window.TransitHooks;return !!(h&&h.back());})()") { handled ->
                    if (handled != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })
    }

    private fun createWebView() {
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true // best scores, chosen map, day/night
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.mediaPlaybackRequiresUserGesture = true
            isVerticalScrollBarEnabled = false
            webViewClient = Client()
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "TransitApp", setOf(AppAssets.ORIGIN)) { _, message, _, _, _ ->
                val theme = runCatching { JSONObject(message.data ?: "").optString("theme") }.getOrNull()
                if (theme == "night" || theme == "day") applyTheme(theme == "night")
            }
        }
        frame.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web.loadUrl(AppAssets.START_URL)
    }

    /** The bars around the game take the game's own day or night colour. */
    private fun applyTheme(night: Boolean) {
        frame.setBackgroundColor(Color.parseColor(if (night) "#1C1F2C" else "#F6F1E7"))
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    private fun serve(path: String): WebResourceResponse? {
        val asset = AppAssets.assetFor(path) ?: return notFound()
        val mime = AppAssets.mimeType(asset) ?: return notFound()
        return try {
            WebResourceResponse(
                mime, AppAssets.encodingFor(mime), 200, "OK",
                mapOf(
                    "Content-Security-Policy" to AppAssets.CSP,
                    "X-Content-Type-Options" to "nosniff",
                    "Cache-Control" to "no-cache",
                ),
                assets.open(asset),
            )
        } catch (e: IOException) {
            notFound()
        }
    }

    private fun notFound() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun refused() = WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private inner class Client : WebViewClientCompat() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (!AppAssets.isOurs(request.url.scheme, request.url.host)) return refused()
            return loader.shouldInterceptRequest(request.url) ?: notFound()
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            !AppAssets.isOurs(request.url.scheme, request.url.host)

        // If the page's renderer dies (low memory), start a fresh WebView instead of crashing the app.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            frame.removeView(web)
            web.destroy()
            createWebView()
            return true
        }
    }

    override fun onPause() {
        // Pause the game (and save the best score) whenever the app leaves the screen.
        web.evaluateJavascript("window.TransitHooks&&window.TransitHooks.pause()", null)
        web.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
    }

    override fun onDestroy() {
        frame.removeView(web)
        web.destroy()
        super.onDestroy()
    }
}
