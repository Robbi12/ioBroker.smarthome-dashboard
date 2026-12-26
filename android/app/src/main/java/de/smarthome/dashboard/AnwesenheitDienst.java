package de.smarthome.dashboard;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.os.SystemClock;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Anwesenheit: meldet dem ioBroker-Adapter, ob das Handy im Heim-WLAN ist.
 * - Android meldet WLAN verbunden/getrennt von selbst (kein ständiges Abfragen → praktisch kein Akku)
 * - „Heim-WLAN“ = der Adapter ist über genau dieses WLAN erreichbar (kein Standort-Recht für den WLAN-Namen nötig)
 * - alle 10 Minuten ein kurzes „bin noch da“; bleibt es aus, erkennt der Adapter das Gehen auch ohne VPN
 * Läuft als Vordergrund-Dienst mit stiller Benachrichtigung, damit Xiaomi & Co. ihn nicht beenden.
 */
public class AnwesenheitDienst extends Service {
    static final String P_NAME = "anwName", P_PORT = "anwPort", P_STATUS = "anwStatus";
    static final int STANDARD_PORT = 8096;
    private static final String KANAL = "anwesenheit", TICK = "de.smarthome.dashboard.TICK";
    private static final long TAKT_MS = 10 * 60_000L;
    private static final int TYP_SPECIAL_USE = 0x40000000;   // ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE (API 34)

    private SharedPreferences prefs;
    private ConnectivityManager cm;
    private ConnectivityManager.NetworkCallback wlanCb;
    private final ExecutorService arbeit = Executors.newSingleThreadExecutor();
    private volatile Network wlan;          // aktuelles WLAN (oder null)
    private volatile boolean daheim = false; // zuletzt erfolgreich „im Heim-WLAN“ gemeldet

    /** Dienst starten, wenn ein Name eingetragen ist – sonst beenden */
    static void anpassen(Context c) {
        SharedPreferences p = c.getSharedPreferences("einstellungen", MODE_PRIVATE);
        Intent i = new Intent(c, AnwesenheitDienst.class);
        if (p.getString(P_NAME, "").trim().isEmpty()) { c.stopService(i); return; }
        try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception ignored) { }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("einstellungen", MODE_PRIVATE);
        cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        vordergrund(text());
        wlanBeobachten();
        planen();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        vordergrund(text());
        if (name().isEmpty()) { stopSelf(); return START_NOT_STICKY; }
        String grund = intent != null && TICK.equals(intent.getAction()) ? "da" : "start";
        arbeit.execute(() -> pruefen(grund));
        planen();
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    /** App beendet / aus der Übersicht gewischt: der Dienst läuft weiter – Wecker sicherheitshalber neu stellen */
    @Override
    public void onTaskRemoved(Intent rootIntent) { WireGuardSteuerung.aus(this, "App geschlossen"); planen(); super.onTaskRemoved(rootIntent); }

    @Override
    public void onDestroy() {
        try { if (cm != null && wlanCb != null) cm.unregisterNetworkCallback(wlanCb); } catch (Exception ignored) { }
        AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(tickIntent());
        arbeit.shutdownNow();
        super.onDestroy();
    }

    // ---------- WLAN ----------
    private void wlanBeobachten() {
        if (cm == null) return;
        NetworkRequest req = new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build();
        wlanCb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) {
                wlan = n;
                arbeit.execute(() -> { schlafen(2500);   // kurz warten, bis die Adresse vergeben ist
                    // läuft noch der Tunnel von unterwegs, verdeckt er das Heim-WLAN – erst abgleichen (schaltet ihn zu Hause aus)
                    try { WireGuardSteuerung.abgleichen(AnwesenheitDienst.this, prefs.getString("url", "")); } catch (Exception ignored) { }
                    pruefen("kommen"); });
            }
            @Override public void onLost(Network n) {
                if (n.equals(wlan)) wlan = null;
                arbeit.execute(() -> { schlafen(3000); if (wlan == null && daheim) wegMelden(); });
            }
        };
        try { cm.registerNetworkCallback(req, wlanCb); } catch (Exception ignored) { }
    }

    /** Ist der Adapter über das WLAN erreichbar → „im Heim-WLAN“ melden; sonst ggf. „weg“ */
    private void pruefen(String grund) {
        Network n = wlan;
        if (n != null) {
            String r = senden(n, true, grund);
            if (r != null) { daheim = true; status("im Heim-WLAN · gemeldet " + uhr()); return; }
        }
        if (daheim) wegMelden();
        else status(n != null ? "fremdes WLAN · " + uhr() : "nicht im WLAN · " + uhr());
    }

    /** „verlassen“ über das normale Netz (klappt mit WireGuard; sonst merkt es der Adapter am fehlenden Herzschlag) */
    private void wegMelden() {
        daheim = false;
        String r = senden(null, false, "weg");
        status(r != null ? "Heim-WLAN verlassen · gemeldet " + uhr() : "Heim-WLAN verlassen · " + uhr() + " (ohne VPN nicht gemeldet)");
    }

    /** GET http://<ioBroker>:<port>/anwesenheit?name=…&wlan=…&grund=…  – über das angegebene Netz (null = Standard) */
    private String senden(Network netz, boolean imWlan, String grund) {
        String host = host();
        if (host.isEmpty()) return null;
        HttpURLConnection c = null;
        try {
            URL u = new URL("http://" + host + ":" + port() + "/anwesenheit?name=" + URLEncoder.encode(name(), "UTF-8")
                    + "&wlan=" + (imWlan ? 1 : 0) + "&grund=" + grund);
            c = (HttpURLConnection) (netz != null ? netz.openConnection(u) : u.openConnection());
            c.setConnectTimeout(4000);
            c.setReadTimeout(4000);
            c.setUseCaches(false);
            int code = c.getResponseCode();
            InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
            StringBuilder sb = new StringBuilder();
            if (in != null) { byte[] b = new byte[512]; int k; while ((k = in.read(b)) > 0 && sb.length() < 2000) sb.append(new String(b, 0, k, "UTF-8")); in.close(); }
            if (code == 404 && sb.indexOf("Person") >= 0) { status("Name „" + name() + "“ ist im Adapter nicht eingetragen"); return null; }
            return code == 200 ? sb.toString() : null;
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ---------- Takt (auch im Tiefschlaf ungefähr alle 10 Min) ----------
    private PendingIntent tickIntent() {
        // als Vordergrund-Start: so holt der Wecker den Dienst auch zurück, wenn das System ihn beendet hat
        Intent i = new Intent(this, AnwesenheitDienst.class).setAction(TICK);
        int f = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(this, 1, i, f) : PendingIntent.getService(this, 1, i, f);
    }
    private void planen() {
        AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long wann = SystemClock.elapsedRealtime() + TAKT_MS;
        try {
            // genauer Wecker (darf einen beendeten Dienst neu starten); ohne Erlaubnis der normale
            boolean genau = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
            if (Build.VERSION.SDK_INT >= 23 && genau) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, wann, tickIntent());
            else if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, wann, tickIntent());
            else am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, wann, tickIntent());
        } catch (Exception ignored) { }
    }

    // ---------- Benachrichtigung ----------
    private void vordergrund(String txt) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            if (nm != null) {
                NotificationChannel k = new NotificationChannel(KANAL, "Anwesenheit", NotificationManager.IMPORTANCE_MIN);
                k.setShowBadge(false);
                k.setDescription("Meldet dem Smarthome, ob du im Heim-WLAN bist");
                nm.createNotificationChannel(k);
            }
            b = new Notification.Builder(this, KANAL);
        } else b = new Notification.Builder(this);
        Intent auf = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        b.setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("Anwesenheit aktiv · " + name())
                .setContentText(txt)
                .setOngoing(true)
                .setShowWhen(false)
                .setContentIntent(PendingIntent.getActivity(this, 0, auf, PendingIntent.FLAG_IMMUTABLE));
        Notification n = b.build();
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, TYP_SPECIAL_USE);
            else startForeground(1, n);
        } catch (Exception e) {
            stopSelf();
        }
    }

    // ---------- Hilfen ----------
    private String name() { return prefs.getString(P_NAME, "").trim(); }
    private int port() { return prefs.getInt(P_PORT, STANDARD_PORT); }
    private String host() {
        try { String h = Uri.parse(prefs.getString("url", "")).getHost(); return h == null ? "" : h; } catch (Exception e) { return ""; }
    }
    private String text() { return prefs.getString(P_STATUS, "wird gestartet …"); }
    private void status(String t) {
        String alt = prefs.getString(P_STATUS, "");
        prefs.edit().putString(P_STATUS, t).apply();
        if (!t.equals(alt)) vordergrund(t);
    }
    private static String uhr() { return new SimpleDateFormat("HH:mm", Locale.GERMANY).format(new Date()); }
    private static void schlafen(long ms) { try { Thread.sleep(ms); } catch (InterruptedException ignored) { } }
}
