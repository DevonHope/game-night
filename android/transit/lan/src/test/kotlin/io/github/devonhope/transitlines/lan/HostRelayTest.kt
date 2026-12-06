package io.github.devonhope.transitlines.lan

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class HostRelayTest {
    private val toPage = LinkedBlockingQueue<String>()
    private val hosting = LinkedBlockingQueue<Boolean>()
    private var networks = listOf("10.0.0.5")
    private val relay = HostRelay(
        files = { if (it == "play.html") Asset("room".toByteArray(), "text/html") else null },
        addresses = { port -> networks.map { "http://$it:$port" } },
        toPage = { toPage += it },
        onHosting = { hosting += it },
        ports = 0..0,
    )

    @After fun stop() = relay.stop()

    private fun page() = Json.parseToJsonElement(toPage.poll(5, TimeUnit.SECONDS) ?: error("nothing for the page")).jsonObject
    private fun hello(): Int {
        relay.fromPage("""{"t":"hello"}""")
        val lan = page()
        assertEquals("lan", lan["t"]!!.jsonPrimitive.content)
        assertEquals(true, hosting.poll(5, TimeUnit.SECONDS))
        return lan["port"]!!.jsonPrimitive.int
    }

    @Test fun guestsReachThePageAndThePageAnswers() {
        val port = hello()
        RawWs(port).use { c ->
            val open = page()
            assertEquals("open", open["t"]!!.jsonPrimitive.content)
            val id = open["id"]!!.jsonPrimitive.int
            c.text("""{"t":"join","code":"BCDF"}""")
            val msg = page()
            assertEquals("msg", msg["t"]!!.jsonPrimitive.content)
            assertEquals("""{"t":"join","code":"BCDF"}""", msg["data"]!!.jsonPrimitive.content)
            relay.fromPage("""{"t":"send","id":$id,"data":"{\"t\":\"joined\"}"}""")
            assertEquals("""{"t":"joined"}""", c.readText())
            relay.fromPage("""{"t":"close","id":$id}""")
            assertEquals(1000, c.readClose())
            assertEquals("gone", page()["t"]!!.jsonPrimitive.content)
        }
    }

    @Test fun inviteInfoFollowsThePage() {
        val port = hello()
        val http = HttpClient.newHttpClient()
        fun info() = http.send(HttpRequest.newBuilder(URI("http://127.0.0.1:$port/api/room/BCDF")).build(), HttpResponse.BodyHandlers.ofString())
        assertEquals(404, info().statusCode())
        relay.fromPage("""{"t":"room","code":"BCDF","info":{"code":"BCDF","players":2}}""")
        assertEquals("""{"code":"BCDF","players":2}""", info().body())
        relay.fromPage("""{"t":"room","code":"BCDF","info":null}""")
        assertEquals(404, info().statusCode())
    }

    @Test fun newAddressesAreSentOnlyWhenTheyChange() {
        val port = hello()
        relay.refreshAddresses()
        assertNull(toPage.poll(200, TimeUnit.MILLISECONDS))
        networks = listOf("192.168.43.1", "10.0.0.5")
        relay.refreshAddresses()
        val urls = page()["urls"]!!.jsonArray.map { it.jsonPrimitive.content }
        assertEquals(listOf("http://192.168.43.1:$port", "http://10.0.0.5:$port"), urls)
    }

    @Test fun byeStopsHostingAndHangsUp() {
        val port = hello()
        RawWs(port).use { c ->
            page()
            relay.fromPage("""{"t":"bye"}""")
            assertEquals(false, hosting.poll(5, TimeUnit.SECONDS))
            assertFalse(relay.hosting)
            assertEquals(1001, c.readClose())
        }
        assertNull(toPage.poll(300, TimeUnit.MILLISECONDS)) // no "gone" for a page that left
    }

    @Test fun aReloadedPageStartsAfresh() {
        val first = hello()
        RawWs(first).use { c ->
            page()
            relay.fromPage("""{"t":"hello"}""")
            page() // the new page's lan message
            assertEquals(1001, c.readClose())
        }
        assertNull(toPage.poll(300, TimeUnit.MILLISECONDS)) // the old guest's goodbye stays with the old page
        assertTrue(relay.hosting)
    }

    @Test fun ignoresJunkFromThePage() {
        relay.fromPage("not json")
        relay.fromPage("""{"t":"send","id":"x"}""")
        relay.fromPage("""{"t":"send","id":1,"data":"x"}""") // not hosting
        assertFalse(relay.hosting)
    }
}
