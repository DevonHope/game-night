package io.github.devonhope.transitlines

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppAssetsTest {
    @Test fun pagesMapIntoWww() {
        assertEquals("www/index.html", AppAssets.assetFor(""))
        assertEquals("www/solo/transit/index.html", AppAssets.assetFor("/solo/transit/"))
        assertEquals("www/play.js", AppAssets.assetFor("play.js"))
        assertEquals("www/host/engine.js", AppAssets.assetFor("host/engine.js"))
    }

    @Test fun serverQuestionsAreAnsweredFromFiles() {
        assertEquals("www/api/games.json", AppAssets.assetFor("api/games"))
        assertEquals("www/api/me.json", AppAssets.assetFor("/api/me"))
        assertNull(AppAssets.assetFor("api/prefs"))
        assertNull(AppAssets.assetFor("api/transit/maps"))
    }

    @Test fun refusesPathTricks() {
        assertNull(AppAssets.assetFor("solo/../../etc/passwd.json"))
        assertNull(AppAssets.assetFor(".hidden.js"))
        assertNull(AppAssets.assetFor("thing.exe"))
    }

    @Test fun typesForWebView() {
        assertEquals("text/javascript" to "utf-8", AppAssets.mimeAndEncoding("www/play.js"))
        assertEquals("application/json" to "utf-8", AppAssets.mimeAndEncoding("www/api/games.json"))
        assertEquals("image/svg+xml" to null, AppAssets.mimeAndEncoding("www/favicon.svg"))
    }

    @Test fun onlyTheAppsOwnOriginIsLoaded() {
        assertTrue(AppAssets.isOurs("https", "appassets.androidplatform.net"))
        assertFalse(AppAssets.isOurs("http", "appassets.androidplatform.net"))
        assertFalse(AppAssets.isOurs("http", "192.168.43.1"))
        assertFalse(AppAssets.isOurs(null, null))
    }

    @Test fun pagesMayNotReachTheNetwork() {
        assertFalse(AppAssets.CSP.contains("ws:"))
        assertFalse(AppAssets.CSP.contains("http"))
        assertTrue(AppAssets.CSP.startsWith("default-src 'self'"))
    }
}
