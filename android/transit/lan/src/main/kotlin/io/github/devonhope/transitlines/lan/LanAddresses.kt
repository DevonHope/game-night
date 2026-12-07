package io.github.devonhope.transitlines.lan

import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.SocketException

/** Where other phones on the same hotspot or Wi-Fi can reach this one. */
object LanAddresses {
    // Mobile data, VPNs and other links that other phones nearby can't reach.
    private val SKIP = listOf("rmnet", "ccmni", "pdp", "v4-", "clat", "dummy", "tun", "ppp", "ipsec", "lo")

    fun find(port: Int): List<String> {
        val found = mutableListOf<Pair<String, String>>()
        val nifs = try { NetworkInterface.getNetworkInterfaces() } catch (e: SocketException) { null } ?: return emptyList()
        for (nif in nifs) {
            val up = try { nif.isUp && !nif.isLoopback } catch (e: SocketException) { false }
            if (!up) continue
            for (a in nif.inetAddresses) if (a is Inet4Address) a.hostAddress?.let { found += nif.name to it }
        }
        return choose(found, port)
    }

    /**
     * Private IPv4 addresses as http://ip:port links: the phone's own hotspot first, then its
     * Wi-Fi, then anything else local (Ethernet, USB tethering).
     */
    fun choose(candidates: List<Pair<String, String>>, port: Int): List<String> =
        candidates.filter { (name, ip) -> isPrivate(ip) && SKIP.none { name.startsWith(it) } }
            .sortedBy { (name, _) -> rank(name) }
            .map { "http://${it.second}:$port" }
            .distinct()

    private fun rank(name: String) = when {
        name.startsWith("ap") || name.startsWith("swlan") || name.startsWith("softap") -> 0
        name.startsWith("wlan") -> 1
        name.startsWith("eth") -> 2
        else -> 3
    }

    fun isPrivate(ip: String): Boolean {
        val o = ip.split('.').map { it.toIntOrNull() ?: return false }
        if (o.size != 4 || o.any { it !in 0..255 }) return false
        return o[0] == 10 || (o[0] == 172 && o[1] in 16..31) || (o[0] == 192 && o[1] == 168)
    }
}
