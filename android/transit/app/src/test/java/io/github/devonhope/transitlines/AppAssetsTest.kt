package io.github.devonhope.transitlines

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppAssetsTest {
    @Test fun foldersServeTheirIndexPage() {
        assertEquals("www/solo/transit/index.html", AppAssets.assetFor("solo/transit/"))
        assertEquals("www/solo/transit/index.html", AppAssets.assetFor("/solo/transit/"))
        assertEquals("www/index.html", AppAssets.assetFor(""))
    }

    @Test fun gameFilesMapIntoWww() {
        assertEquals("www/theme.js", AppAssets.assetFor("theme.js"))
        assertEquals("www/solo/transit/maps/cities/oslo.json", AppAssets.assetFor("solo/transit/maps/cities/oslo.json"))
    }

    @Test fun refusesPathTricksAndHiddenFiles() {
        assertNull(AppAssets.assetFor("solo/../../etc/passwd.json"))
        assertNull(AppAssets.assetFor("solo/./transit/game.js"))
        assertNull(AppAssets.assetFor("solo//transit/game.js"))
        assertNull(AppAssets.assetFor(".hidden.js"))
        assertNull(AppAssets.assetFor("solo\\transit\\game.js"))
    }

    @Test fun onlyKnownFileTypes() {
        assertNull(AppAssets.assetFor("solo/transit/thing.exe"))
        assertNull(AppAssets.assetFor("solo/transit/noext"))
        assertEquals("text/javascript", AppAssets.mimeType("game.js"))
        assertEquals("application/json", AppAssets.mimeType("oslo.JSON"))
        assertEquals("utf-8", AppAssets.encodingFor("text/html"))
        assertNull(AppAssets.encodingFor("image/png"))
    }

    @Test fun onlyTheAppsOwnOriginIsLoaded() {
        assertTrue(AppAssets.isOurs("https", "appassets.androidplatform.net"))
        assertFalse(AppAssets.isOurs("http", "appassets.androidplatform.net"))
        assertFalse(AppAssets.isOurs("https", "example.com"))
        assertFalse(AppAssets.isOurs(null, null))
    }

    @Test fun policyAllowsNoNetwork() {
        assertFalse(AppAssets.CSP.contains("ws:"))
        assertFalse(AppAssets.CSP.contains("http"))
        assertTrue(AppAssets.CSP.startsWith("default-src 'self'"))
    }
}
