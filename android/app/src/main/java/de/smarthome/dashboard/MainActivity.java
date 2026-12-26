package de.smarthome.dashboard;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Smarthome-Dashboard als App: zeigt das ioBroker-Dashboard im Vollbild.
 * - Adresse wird beim ersten Start abgefragt (Zurück-Taste → Einstellungen)
 * - Bildschirm wach halten und echtes Vollbild wählbar
 * - Verbindung weg → Hinweis und automatisch neu versuchen; nach WLAN-Wechsel oder langer Pause neu laden
 */
public class MainActivity extends Activity {
    private static final String P_URL = "url", P_WACH = "wach", P_VOLL = "vollbild";
    private static final long RETRY_MS = 10_000, PAUSE_NEU_MS = 10 * 60_000;

    private WebView web;
    private FrameLayout rahmen;
    private SharedPreferences prefs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    /** App länger als 1 Min im Hintergrund → von uns eingeschalteten WireGuard-Tunnel wieder aus */
    private final Runnable wgAus = () -> WireGuardSteuerung.aus(this, "App im Hintergrund");
    private boolean fehler = false;
    private long pausiertSeit = 0;
    private ConnectivityManager.NetworkCallback netz;
    private final Runnable retry = () -> { if (fehler) laden(); };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("einstellungen", MODE_PRIVATE);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#10141C"));
        // Ab Android 15 zeichnen Apps unter Status- und Navigationsleiste – Abstand selbst einhalten (außer im Vollbild)
        rahmen = new FrameLayout(this);
        rahmen.setBackgroundColor(Color.parseColor("#10141C"));
        rahmen.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        rahmen.setOnApplyWindowInsetsListener((v, in) -> {
            if (prefs.getBoolean(P_VOLL, false)) { v.setPadding(0, 0, 0, 0); return in; }
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                l = i.left; t = i.top; r = i.right; b = i.bottom;
            } else {
                l = in.getSystemWindowInsetLeft(); t = in.getSystemWindowInsetTop(); r = in.getSystemWindowInsetRight(); b = in.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return in;
        });
        setContentView(rahmen);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " SmarthomeApp/" + version());
        // eingebettete Seiten (z. B. Node-RED auf anderem Port) dürfen Cookies setzen – wie im normalen Chrome
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        // Brücke fürs Dashboard: Knöpfe „Beenden“, „Einstellungen“, „Neu laden“ in der Seitenübersicht
        web.addJavascriptInterface(new Bruecke(), "SmarthomeApp");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String sch = u.getScheme() == null ? "" : u.getScheme();
                if (sch.equals("http") || sch.equals("https")) return false;   // im Dashboard bleiben
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) fehlerZeigen(String.valueOf(err.getDescription()));
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler h, SslError e) {
                // Eigene Zertifikate im Heimnetz (z. B. Node-RED über https) annehmen – wie das einmalige „Trotzdem fortfahren“ in Chrome.
                // Nur für Adressen im eigenen Netz; alles aus dem Internet wird weiterhin abgelehnt.
                String host = "";
                try { host = Uri.parse(e.getUrl()).getHost(); } catch (Exception ignored) { }
                if (heimnetz(host)) h.proceed(); else h.cancel();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!fehler) handler.removeCallbacks(retry);
            }
        });

        anwenden();
        netzBeobachten();
        AnwesenheitDienst.anpassen(this);
        if (url().isEmpty()) einstellungen(true);
        else if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else laden();
    }

    /** Vom Dashboard aufrufbar (window.SmarthomeApp.…) – nur diese drei harmlosen Aktionen */
    private class Bruecke {
        @JavascriptInterface public void beenden() { runOnUiThread(MainActivity.this::finishAndRemoveTask); }
        @JavascriptInterface public void einstellungen() { runOnUiThread(() -> MainActivity.this.einstellungen(false)); }
        @JavascriptInterface public void neuLaden() { runOnUiThread(MainActivity.this::laden); }
        /** Name, unter dem dieses Handy die Anwesenheit meldet – das Dashboard richtet die Handy-Startseite danach aus */
        @JavascriptInterface public String ich() { return prefs.getString(AnwesenheitDienst.P_NAME, "").trim(); }
        /** "1" = im Heim-WLAN, "0" = kein WLAN bzw. fremdes WLAN / unterwegs mit unserem Tunnel – sofort, ohne auf die Anwesenheit zu warten */
        @JavascriptInterface public String zuHause() { return WireGuardSteuerung.imHeimWlan(MainActivity.this, url()) ? "1" : "0"; }
    }

    /** private Adressen: 192.168.x.x, 10.x.x.x, 172.16–31.x.x, 127.x, *.local, *.fritz.box, Rechnernamen ohne Punkt */
    static boolean heimnetz(String h) {
        if (h == null || h.isEmpty()) return false;
        h = h.toLowerCase();
        if (h.endsWith(".local") || h.endsWith(".fritz.box") || h.endsWith(".lan") || h.endsWith(".home") || !h.contains(".")) return true;
        if (h.startsWith("192.168.") || h.startsWith("10.") || h.startsWith("127.")) return true;
        if (h.startsWith("172.")) {
            try { int b = Integer.parseInt(h.split("\\.")[1]); return b >= 16 && b <= 31; } catch (Exception ignored) { return false; }
        }
        return false;
    }

    private String url() { return prefs.getString(P_URL, ""); }

    private String version() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "1"; }
    }

    private void laden() {
        fehler = false;
        handler.removeCallbacks(retry);
        String u = url();
        if (!u.isEmpty()) web.loadUrl(u);
    }

    private void fehlerZeigen(String grund) {
        fehler = true;
        String html = "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>"
                + "<body style='background:#10141c;color:#cfd8e3;font-family:sans-serif;display:flex;flex-direction:column;"
                + "align-items:center;justify-content:center;height:90vh;text-align:center'>"
                + "<div style='font-size:48px'>&#127968;</div><h2 style='font-weight:500'>ioBroker nicht erreichbar</h2>"
                + "<p style='opacity:.7'>" + esc(url()) + "<br>" + esc(grund) + "</p>"
                + "<p style='opacity:.7'>Neuer Versuch alle 10 Sekunden …</p></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
        handler.removeCallbacks(retry);
        handler.postDelayed(retry, RETRY_MS);   // klappt es wieder nicht, kommt dieser Hinweis erneut → nächster Versuch
    }

    private static String esc(String t) { return t == null ? "" : t.replace("&", "&amp;").replace("<", "&lt;"); }

    /** Bildschirm wach halten / Vollbild aus den Einstellungen übernehmen */
    private void anwenden() {
        if (prefs.getBoolean(P_WACH, true)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        boolean voll = prefs.getBoolean(P_VOLL, false);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                if (voll) {
                    c.hide(WindowInsets.Type.systemBars());
                    c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                } else c.show(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(voll
                    ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    : 0);
        }
        if (rahmen != null) rahmen.requestApplyInsets();
    }

    /** dem Dashboard sagen, dass sich das Netz geändert hat (Handy-Startseite: zu Hause ↔ unterwegs) */
    private void netzMelden() {
        try { web.evaluateJavascript("window.appNetzGeaendert && window.appNetzGeaendert()", null); } catch (Exception ignored) { }
    }

    private void netzBeobachten() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) return;
        netz = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network n) {
                // WLAN wieder da (z. B. nach Heimkommen) → war die Seite nicht erreichbar, gleich neu laden
                handler.postDelayed(() -> { if (fehler) laden(); netzMelden(); }, 1500);
            }
            @Override
            public void onLost(Network n) { handler.postDelayed(MainActivity.this::netzMelden, 800); }
        };
        try { cm.registerDefaultNetworkCallback(netz); } catch (Exception ignored) { }
    }

    private void einstellungen(boolean pflicht) {
        int pad = (int) (20 * getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad / 2, pad, 0);

        TextView hinweis = new TextView(this);
        hinweis.setText("Adresse des Dashboards, z. B.\nhttp://192.168.178.10:8082/smarthome-dashboard/index.html");
        box.addView(hinweis);

        EditText feld = new EditText(this);
        feld.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        feld.setSingleLine(true);
        feld.setText(url().isEmpty() ? "http://" : url());
        box.addView(feld);

        CheckBox wach = new CheckBox(this);
        wach.setText("Bildschirm wach halten");
        wach.setChecked(prefs.getBoolean(P_WACH, true));
        box.addView(wach);

        CheckBox voll = new CheckBox(this);
        voll.setText("Vollbild (Statusleiste ausblenden)");
        voll.setChecked(prefs.getBoolean(P_VOLL, false));
        box.addView(voll);

        TextView anwT = new TextView(this);
        anwT.setText("\nAnwesenheit melden als (Name wie im Adapter, leer = aus)");
        box.addView(anwT);
        EditText anwName = new EditText(this);
        anwName.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        anwName.setSingleLine(true);
        anwName.setHint("z. B. Anna");
        anwName.setText(prefs.getString(AnwesenheitDienst.P_NAME, ""));
        box.addView(anwName);
        EditText anwPort = new EditText(this);
        anwPort.setInputType(InputType.TYPE_CLASS_NUMBER);
        anwPort.setSingleLine(true);
        anwPort.setHint("Port (Standard " + AnwesenheitDienst.STANDARD_PORT + ")");
        int pp = prefs.getInt(AnwesenheitDienst.P_PORT, AnwesenheitDienst.STANDARD_PORT);
        if (pp != AnwesenheitDienst.STANDARD_PORT) anwPort.setText(String.valueOf(pp));
        box.addView(anwPort);
        String st = prefs.getString(AnwesenheitDienst.P_STATUS, "");
        if (!st.isEmpty() && !prefs.getString(AnwesenheitDienst.P_NAME, "").isEmpty()) {
            TextView anwS = new TextView(this);
            anwS.setText("Status: " + st);
            anwS.setAlpha(0.7f);
            box.addView(anwS);
        }
        CheckBox wg = new CheckBox(this);
        wg.setText("WireGuard unterwegs automatisch einschalten");
        wg.setChecked(prefs.getBoolean(WireGuardSteuerung.P_AN, false));
        box.addView(wg);
        EditText wgName = new EditText(this);
        wgName.setInputType(InputType.TYPE_CLASS_TEXT);
        wgName.setSingleLine(true);
        wgName.setHint("Name des Tunnels in der WireGuard-App");
        wgName.setText(prefs.getString(WireGuardSteuerung.P_TUNNEL, ""));
        box.addView(wgName);
        String wst = prefs.getString(WireGuardSteuerung.P_STATUS, "");
        if (!wst.isEmpty() && prefs.getBoolean(WireGuardSteuerung.P_AN, false)) {
            TextView wgS = new TextView(this);
            wgS.setText("WireGuard: " + wst);
            wgS.setAlpha(0.7f);
            box.addView(wgS);
        }
        TextView ver = new TextView(this);
        ver.setText("Version " + version());
        ver.setAlpha(0.6f);
        box.addView(ver);

        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle("Einstellungen")
                .setView(box)
                .setCancelable(!pflicht)
                .setPositiveButton("Speichern", (d, w) -> {
                    String u = feld.getText().toString().trim();
                    if (!u.matches("(?i)^https?://.*")) u = "http://" + u;
                    int port = AnwesenheitDienst.STANDARD_PORT;
                    try { String t = anwPort.getText().toString().trim(); if (!t.isEmpty()) port = Integer.parseInt(t); } catch (Exception ignored) { }
                    String an = anwName.getText().toString().trim();
                    boolean neuAn = !an.isEmpty() && !an.equals(prefs.getString(AnwesenheitDienst.P_NAME, ""));
                    prefs.edit().putString(P_URL, u).putBoolean(P_WACH, wach.isChecked()).putBoolean(P_VOLL, voll.isChecked())
                            .putString(AnwesenheitDienst.P_NAME, an).putInt(AnwesenheitDienst.P_PORT, port)
                            .putBoolean(WireGuardSteuerung.P_AN, wg.isChecked()).putString(WireGuardSteuerung.P_TUNNEL, wgName.getText().toString().trim()).apply();
                    if (wg.isChecked() && Build.VERSION.SDK_INT >= 23) {
                        try { requestPermissions(new String[]{WireGuardSteuerung.RECHT}, 8); } catch (Exception ignored) { }
                    }
                    anwenden();
                    laden();
                    if (neuAn) rechteAnfragen();
                    AnwesenheitDienst.anpassen(this);
                });
        if (!pflicht) b.setNegativeButton("Abbrechen", null);
        b.show();
    }

    /** Für die Anwesenheit: Benachrichtigung erlauben (Android 13+) und Akku-Optimierung für die App abschalten */
    private void rechteAnfragen() {
        if (Build.VERSION.SDK_INT >= 33) {
            try { requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7); } catch (Exception ignored) { }
        }
        if (Build.VERSION.SDK_INT >= 23) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                try {
                    startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
                } catch (Exception ignored) { }
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (!fehler && web.canGoBack()) { web.goBack(); return; }
        new AlertDialog.Builder(this)
                .setTitle("Smarthome")
                .setItems(new CharSequence[]{"Neu laden", "Einstellungen", "Beenden"}, (d, i) -> {
                    if (i == 0) laden();
                    else if (i == 1) einstellungen(false);
                    else finish();
                })
                .show();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) anwenden();
    }

    @Override
    protected void onStop() {
        super.onStop();
        handler.removeCallbacks(wgAus);
        if (!isChangingConfigurations()) handler.postDelayed(wgAus, 60000);
    }

    @Override
    protected void onPause() {
        super.onPause();
        pausiertSeit = System.currentTimeMillis();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        handler.removeCallbacks(wgAus);
        web.onResume();
        // nach längerer Pause frisch laden – die Verbindung zum ioBroker ist dann oft schon getrennt
        if (pausiertSeit > 0 && System.currentTimeMillis() - pausiertSeit > PAUSE_NEU_MS && !url().isEmpty()) laden();
        pausiertSeit = 0;
        // unterwegs WireGuard einschalten (zu Hause wieder aus, falls wir ihn eingeschaltet hatten) und danach neu laden
        WireGuardSteuerung.pruefen(this, url(), this::laden);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (isFinishing()) WireGuardSteuerung.aus(this, "App geschlossen");
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && netz != null) cm.unregisterNetworkCallback(netz);
        } catch (Exception ignored) { }
        web.destroy();
        super.onDestroy();
    }
}
