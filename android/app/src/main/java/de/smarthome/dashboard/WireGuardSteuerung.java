package de.smarthome.dashboard;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URL;

/**
 * Unterwegs WireGuard automatisch einschalten, wenn die App geöffnet wird – zu Hause wieder aus.
 * Nutzt die offizielle Fernsteuerung der WireGuard-App (Einstellungen → „Fernsteuerung durch Apps erlauben“):
 * Broadcast com.wireguard.android.action.SET_TUNNEL_UP / _DOWN mit dem Namen des Tunnels.
 *
 * „Zu Hause“ = das Dashboard ist direkt über ein WLAN erreichbar (nicht über den Tunnel).
 * Solange der Tunnel läuft, lässt Android keine direkte Verbindung über das WLAN zu – dann lässt sich das nicht prüfen.
 * Deshalb: ist der Tunnel von uns eingeschaltet und ein WLAN da, das zum Heimnetz passen kann, wird er probeweise
 * ausgeschaltet; ist das Dashboard dann direkt erreichbar, bleibt er aus, sonst wird er wieder eingeschaltet.
 */
final class WireGuardSteuerung {
    static final String P_AN = "wgAuto", P_TUNNEL = "wgTunnel", P_VON_UNS = "wgVonUns", P_STATUS = "wgStatus";
    static final String RECHT = "com.wireguard.android.permission.CONTROL_TUNNELS";
    private static final String PAKET = "com.wireguard.android";
    private static final Object SPERRE = new Object();

    private WireGuardSteuerung() { }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("einstellungen", Context.MODE_PRIVATE); }

    /** Aus der App (onResume): prüft im Hintergrund und schaltet den Tunnel passend. nachWechsel läuft nach jedem Umschalten. */
    static void pruefen(Context c, String dashboardUrl, Runnable nachWechsel) {
        Context app = c.getApplicationContext();
        new Thread(() -> {
            if (abgleichen(app, dashboardUrl) && nachWechsel != null) new Handler(Looper.getMainLooper()).post(nachWechsel);
        }).start();
    }

    /**
     * Abgleich (blockiert einige Sekunden – nur aus einem Hintergrund-Thread aufrufen, z. B. aus dem Anwesenheitsdienst).
     * @return true, wenn der Tunnel umgeschaltet wurde
     */
    static boolean abgleichen(Context c, String dashboardUrl) {
        SharedPreferences p = prefs(c);
        String tunnel = p.getString(P_TUNNEL, "").trim();
        if (!p.getBoolean(P_AN, false) || tunnel.isEmpty() || dashboardUrl == null || dashboardUrl.isEmpty()) return false;
        synchronized (SPERRE) {
            if (direktErreichbar(c, dashboardUrl)) {
                if (p.getBoolean(P_VON_UNS, false)) {       // nur ausschalten, wenn wir ihn selbst eingeschaltet hatten
                    senden(c, "SET_TUNNEL_DOWN", tunnel);
                    p.edit().putBoolean(P_VON_UNS, false).putString(P_STATUS, "zu Hause – Tunnel aus · " + uhr()).apply();
                    return true;
                }
                p.edit().putString(P_STATUS, "zu Hause · " + uhr()).apply();
                return false;
            }
            boolean vpn = vpnAktiv(c);
            if (vpn && p.getBoolean(P_VON_UNS, false) && wlanPasstZumHeimnetz(c, dashboardUrl)) {
                // Tunnel läuft und verdeckt das WLAN: probeweise aus und direkt prüfen
                senden(c, "SET_TUNNEL_DOWN", tunnel);
                for (int i = 0; i < 6; i++) { schlafen(1000); if (!vpnAktiv(c)) break; }
                schlafen(800);
                if (direktErreichbar(c, dashboardUrl)) {
                    p.edit().putBoolean(P_VON_UNS, false).putString(P_STATUS, "zu Hause – Tunnel aus · " + uhr()).apply();
                    return true;
                }
                senden(c, "SET_TUNNEL_UP", tunnel);     // doch fremdes WLAN → wieder an
                p.edit().putString(P_STATUS, "fremdes WLAN – Tunnel an · " + uhr()).apply();
                schlafen(2500);
                return true;
            }
            if (vpn) { p.edit().putString(P_STATUS, "unterwegs – Tunnel läuft · " + uhr()).apply(); return false; }
            senden(c, "SET_TUNNEL_UP", tunnel);
            p.edit().putBoolean(P_VON_UNS, true).putString(P_STATUS, "unterwegs – Tunnel eingeschaltet · " + uhr()).apply();
            for (int i = 0; i < 6; i++) { schlafen(500); if (vpnAktiv(c)) break; }
            if (!vpnAktiv(c)) p.edit().putString(P_STATUS, "Tunnel-Befehl gesendet, WireGuard reagiert nicht · " + uhr()).apply();
            schlafen(1500);
            return true;
        }
    }

    /** App geschlossen bzw. länger im Hintergrund: einen von uns eingeschalteten Tunnel wieder ausschalten */
    static void aus(Context c, String grund) {
        SharedPreferences p = prefs(c);
        String tunnel = p.getString(P_TUNNEL, "").trim();
        if (!p.getBoolean(P_AN, false) || tunnel.isEmpty() || !p.getBoolean(P_VON_UNS, false)) return;
        senden(c.getApplicationContext(), "SET_TUNNEL_DOWN", tunnel);
        p.edit().putBoolean(P_VON_UNS, false).putString(P_STATUS, grund + " – Tunnel aus · " + uhr()).apply();
    }

    private static void senden(Context c, String aktion, String tunnel) {
        try {
            Intent i = new Intent("com.wireguard.android.action." + aktion);
            i.setPackage(PAKET);
            i.putExtra("tunnel", tunnel);
            c.sendBroadcast(i);
        } catch (Exception ignored) { }
    }

    static boolean vpnAktiv(Context c) {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        try {
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities k = cm.getNetworkCapabilities(n);
                if (k != null && k.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return true;
            }
        } catch (Exception ignored) { }
        return false;
    }

    /** Für die Handy-Startseite: im Heim-WLAN? (WLAN im Heim-Adressbereich und nicht über unseren Tunnel unterwegs) */
    static boolean imHeimWlan(Context c, String url) {
        if (url == null || url.isEmpty() || !wlanPasstZumHeimnetz(c, url)) return false;
        SharedPreferences p = prefs(c);
        return !(p.getBoolean(P_VON_UNS, false) && vpnAktiv(c));
    }

    /** Gibt es ein WLAN, dessen Adressbereich den Dashboard-Rechner enthält? (bei Rechnernamen statt IP: jedes WLAN) */
    private static boolean wlanPasstZumHeimnetz(Context c, String url) {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        byte[] ziel = ipv4(url);
        try {
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities k = cm.getNetworkCapabilities(n);
                if (k == null || !k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || k.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
                if (ziel == null) return true;
                LinkProperties lp = cm.getLinkProperties(n);
                if (lp == null) continue;
                for (LinkAddress la : lp.getLinkAddresses()) {
                    InetAddress a = la.getAddress();
                    if (a instanceof Inet4Address && gleichesNetz(a.getAddress(), ziel, la.getPrefixLength())) return true;
                }
            }
        } catch (Exception ignored) { }
        return false;
    }

    private static byte[] ipv4(String url) {
        try {
            String h = Uri.parse(url).getHost();
            if (h == null || !h.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return null;
            String[] t = h.split("\\.");
            byte[] b = new byte[4];
            for (int i = 0; i < 4; i++) b[i] = (byte) Integer.parseInt(t[i]);
            return b;
        } catch (Exception e) { return null; }
    }

    private static boolean gleichesNetz(byte[] a, byte[] b, int praefix) {
        if (a.length != 4 || b.length != 4) return false;
        int pa = ((a[0] & 255) << 24) | ((a[1] & 255) << 16) | ((a[2] & 255) << 8) | (a[3] & 255);
        int pb = ((b[0] & 255) << 24) | ((b[1] & 255) << 16) | ((b[2] & 255) << 8) | (b[3] & 255);
        int m = praefix <= 0 ? 0 : praefix >= 32 ? -1 : -1 << (32 - praefix);
        return (pa & m) == (pb & m);
    }

    /** Ist das Dashboard über ein WLAN direkt (ohne VPN) erreichbar? */
    private static boolean direktErreichbar(Context c, String url) {
        ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        try {
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities k = cm.getNetworkCapabilities(n);
                if (k == null || !k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || k.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
                HttpURLConnection h = null;
                try {
                    h = (HttpURLConnection) n.openConnection(new URL(url));
                    h.setConnectTimeout(1500);
                    h.setReadTimeout(1500);
                    h.setRequestMethod("HEAD");
                    if (h.getResponseCode() > 0) return true;
                } catch (Exception ignored) {
                } finally {
                    if (h != null) h.disconnect();
                }
            }
        } catch (Exception ignored) { }
        return false;
    }

    private static void schlafen(long ms) { try { Thread.sleep(ms); } catch (InterruptedException ignored) { } }
    private static String uhr() { return new java.text.SimpleDateFormat("HH:mm", java.util.Locale.GERMANY).format(new java.util.Date()); }
}
