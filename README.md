# ioBroker.smarthome-dashboard

Eigenes Dashboard (Graphit & Kupfer) für ioBroker – Startseite, Licht, Rollos, Heizung, Energie,
Tavascan, Wohnmobil, Haustür (Tedee + Doorbird), Anwesenheit und mehr.

## Stand

| Schritt | Inhalt | Status |
|---|---|---|
| 1 | Adapter liefert das Dashboard aus, Konfiguration liegt in ioBroker | **0.1.0** |
| 2 | Anwesenheit (Fritzbox, UniFi, Radar, tado, Haustür) als Funktion im Adapter – mit Probebetrieb | ab 0.2.0 |
| 3 | Haustür: Tedee (lokal + Cloud-Aktivität), Doorbird-Zutritt, Türlicht – mit Probebetrieb | ab 0.3.0 |
| 4 | TV-Programm, Warmwasser/Legionellen, Sommer/Winter, Tavascan | TV-Programm, Sommer/Winter ab 0.4.0 · Warmwasser, Zirkulation ab 0.5.0 · Tavascan ab 0.6.0 |
| 5 | Bearbeiten-Modus im Dashboard: 5a Namen, Symbole, Datenpunkte, Ausblenden (ab 0.11.0) · 5b Lampen, Räume, Seiten und Kacheln anlegen, verschieben, PIN-Sperre (ab 0.12.0) | erledigt |
| 6 | Datenlieferanten: Solar-Prognose, Energie-Tagesbilanz, Abregelung, Pollenflug, Kaminofen (ab 0.7.0) · Fritzbox (ab 0.8.0) · Sonos (ab 0.9.0) · Tavascan-Statistik (ab 0.10.0) | ab 0.7.0 |
| 7 | Haushaltsgeräte: Waschmaschine, Trockner (Knitterschutz), Waschküche-Anzeige für Jarvis, Spülmaschine (Home Connect), Diagnose – mit Probebetrieb | ab 0.13.0 |
| 8 | Zähler: Tibber Pulse lokal (Jahreswerte ab 01.03.), Wasserzähler (Tag/Woche/Monat/Jahr), Rundung – mit Probebetrieb | ab 0.13.0 |
| – | Sicherung der Dashboard-Anpassungen: Datei herunterladen/einspielen, jede Nacht 7 Stände (dashboard.sicherung.*) | ab 0.14.0 |

Bis eine Funktion im Adapter ist, laufen die bisherigen JavaScript-Scripts unverändert weiter.

## Installation über GitHub

1. Dieses Repository auf GitHub anlegen (Name `ioBroker.smarthome-dashboard`) und alle Dateien hochladen.
   Es enthält **keine** persönlichen Daten – die Konfiguration bleibt in deinem ioBroker.
2. ioBroker-Admin → **Adapter** → Knopf **„Aus eigener URL installieren“** (Katzen-/GitHub-Symbol) →
   Reiter **„Benutzerdefiniert“** → `https://github.com/<dein-name>/ioBroker.smarthome-dashboard` → Installieren.
3. Instanz anlegen. Beim ersten Start übernimmt der Adapter die Konfiguration aus
   `0_userdata.0/smarthome.html` (deine bisherige Datei).
4. Dashboard öffnen: `http://<ioBroker-IP>:8082/smarthome-dashboard/index.html`
   (oder in der Instanz-Liste über das Link-Symbol).

**Update:** neue Dateien auf GitHub hochladen (Versionsnummer in `package.json` und `io-package.json` erhöht),
dann im Admin erneut „Aus eigener URL installieren“ mit derselben Adresse.

## Installation ohne GitHub (Datei)

```bash
# Datei auf den ioBroker-Rechner kopieren, z. B. nach /tmp, dann:
cd /opt/iobroker
npm install /tmp/iobroker.smarthome-dashboard-0.1.0.tgz
iobroker upload smarthome-dashboard
iobroker add smarthome-dashboard      # nur beim ersten Mal (legt die Instanz an)
```

## Datenpunkte

| Datenpunkt | Bedeutung |
|---|---|
| `smarthome-dashboard.0.dashboard.config` | Konfiguration, die das Dashboard lädt |
| `smarthome-dashboard.0.dashboard.stand` | Woher und wann die Konfiguration übernommen wurde |
| `smarthome-dashboard.0.dashboard.importieren` | Knopf: Konfiguration neu aus der Datei übernehmen |
| `smarthome-dashboard.0.dashboard.anpassungen` | (für den späteren Bearbeiten-Modus) |

Eingebettete Bilder (Wohnmobil, Tankstelle, Mülltonnen …) legt der Adapter beim Import als Dateien unter
`smarthome-dashboard.0/bilder/` ab – das hält die Konfiguration klein und das Tablet schnell.

## Lizenz

MIT


## Android-App

Im Ordner `android/` liegt eine kleine App, die das Dashboard im Vollbild anzeigt (Bildschirm wach halten, Vollbild, automatisch neu verbinden). Sie wird bei jedem veröffentlichten Release von GitHub Actions gebaut und als `Smarthome-<Version>.apk` an das Release gehängt. Beim ersten Start fragt die App nach der Adresse des Dashboards (z. B. `http://<ioBroker-IP>:8082/smarthome-dashboard/index.html`); die Zurück-Taste öffnet Neu laden / Einstellungen / Beenden.

### Anwesenheit über die App

Die App kann selbst melden, ob das Handy im Heim-WLAN ist. Diese Meldung zählt im Adapter wie UniFi.

1. Admin → Anwesenheit → „Meldungen der Handy-App annehmen“ (Port Standard 8096).
2. In der App: Zurück-Taste → Einstellungen → „Anwesenheit melden als“ den Namen wie im Adapter eintragen, speichern.
3. Benachrichtigungen erlauben und die Akku-Optimierung für die App abschalten (die App fragt danach). Bei Xiaomi zusätzlich in den App-Infos „Autostart“ einschalten und Akku-Sparmodus „Keine Einschränkungen“ wählen.

Die App fragt nichts ständig ab: Android meldet von selbst, wenn sich das WLAN verbindet oder trennt. Dazu kommt alle 10 Minuten ein kurzes „bin noch da“. Ob das WLAN das Heim-WLAN ist, erkennt die App daran, dass der Adapter darüber erreichbar ist – sie braucht dafür kein Standort-Recht. WireGuard muss nicht eingeschaltet sein: bleibt das „bin noch da“ aus, erkennt der Adapter das Gehen trotzdem (nach 25 Minuten, einstellbar).

### Doorbird-Livebild ohne App

Admin → Eingang & Nacht → „Doorbird-Livebild im Dashboard“: einen Doorbird-Benutzer mit den Rechten „Live-Bild jederzeit“, „Tür öffnen“ und „API-Operator“ eintragen (Passwort wird verschlüsselt gespeichert). Die IP wird aus dem Doorbird-Adapter übernommen. Das Dashboard holt Bild und Ton über den Adapter (Port 8097, nur aus dem eigenen Netz) und zeigt beim Klingeln das Livebild im Vollbild mit Ton, Licht und Tür öffnen. Sprechen geht am Tablet über einen Knopf, der die Doorbird-App öffnet (nur in Fully).

### WireGuard unterwegs automatisch

In der App unter Einstellungen „WireGuard unterwegs automatisch einschalten“ anhaken und den Namen des Tunnels genau wie in der WireGuard-App eintragen. In der WireGuard-App unter Einstellungen „Fernsteuerung durch Apps erlauben“ (Allow remote control apps) einschalten und der Smarthome-App die Berechtigung „WireGuard-Tunnel steuern“ geben. Beim Öffnen der App prüft sie, ob das Dashboard direkt über ein WLAN erreichbar ist; wenn nicht, schaltet sie den Tunnel ein und lädt neu. Zu Hause schaltet sie ihn wieder aus, falls sie ihn selbst eingeschaltet hatte.
