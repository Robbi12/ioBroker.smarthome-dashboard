package de.smarthome.dashboard;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Unterwegs WireGuard automatisch einschalten, wenn die App geöffnet wird.
 * Nutzt die offizielle Fernsteuerung der WireGuard-App (Einstellungen → „Fernsteuerung durch Apps erlauben“):
 * Broadcast com.wireguard.android.action.SET_TUNNEL_UP / _DOWN mit dem Namen des Tunnels.
 * „Zu Hause“ = das Dashboard ist direkt über ein WLAN erreichbar (nicht über den Tunnel).
 */
final class WireGuardSteuerung {
    static final String P_AN = "wgAuto", P_TUNNEL = "wgTunnel", P_VON_UNS = "wgVonUns";
    static final String RECHT = "com.wireguard.android.permission.CONTROL_TUNNELS";
    private static final String PAKET = "com.wireguard.android";

    private WireGuardSteuerung() { }

    /** Prüft im Hintergrund, ob wir zu Hause sind, und schaltet den Tunnel passend. nachEin läuft, wenn der Tunnel eingeschaltet wurde. */
    static void pruefen(Context c, String dashboardUrl, Runnable nachEin) {
        SharedPreferences p = c.getSharedPreferences("einstellungen", Context.MODE_PRIVATE);
        String tunnel = p.getString(P_TUNNEL, "").trim();
        if (!p.getBoolean(P_AN, false) || tunnel.isEmpty() || dashboardUrl == null || dashboardUrl.isEmpty()) return;
        Context app = c.getApplicationContext();
        new Thread(() -> {
            boolean daheim = direktErreichbar(app, dashboardUrl);
            if (!daheim) {
                senden(app, "SET_TUNNEL_UP", tunnel);
                p.edit().putBoolean(P_VON_UNS, true).apply();
                if (nachEin != null) new Handler(Looper.getMainLooper()).postDelayed(nachEin, 3000);
            } else if (p.getBoolean(P_VON_UNS, false)) {
                // nur ausschalten, wenn wir ihn selbst eingeschaltet hatten
                senden(app, "SET_TUNNEL_DOWN", tunnel);
                p.edit().putBoolean(P_VON_UNS, false).apply();
            }
        }).start();
    }

    private static void senden(Context c, String aktion, String tunnel) {
        try {
            Intent i = new Intent("com.wireguard.android.action." + aktion);
            i.setPackage(PAKET);
            i.putExtra("tunnel", tunnel);
            c.sendBroadcast(i);
        } catch (Exception ignored) { }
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
}
