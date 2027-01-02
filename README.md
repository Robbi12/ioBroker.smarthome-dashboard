# ioBroker.smarthome-dashboard

Eigenes Dashboard (Graphit & Kupfer) für ioBroker mit einem Adapter, der die Hausautomatik übernimmt:
Startseite, Licht & Rollos, Klima, Energie, Unterwegs (Auto, Wohnmobil), Haustür, Grundriss (inkl. Home-Connect-Backöfen) und mehr –
für Wandtablet, Handy und PC.

Das Repository enthält **keine** persönlichen Daten. Konfiguration, Grundriss und Zugangsdaten bleiben in deinem ioBroker
(Passwörter verschlüsselt in den Instanz-Einstellungen).

## Funktionen

### Dashboard

| Bereich | Inhalt |
|---|---|
| Startseite | Haus-Status, Anwesenheit, Wetter, Energie, Abfall, Systemmeldungen (⚠), Anrufe |
| Licht & Rollos | Lampen, Dimmer, Szenen, Rollos mit Aussperrschutz, Markise |
| Klima | tado-Räume (Soll/Ist, Fenster offen, Batterie schwach), Kaminofen mit Statistik |
| Energie | PV, Hausspeicher, Netz, Wallbox, Tagesbilanz, Solar-Prognose, Abregelung |
| Unterwegs | Elektroauto (evcc: Modi, Ladeziel, Winter-Reserve, Vampir-Schutz, Statistik), Wohnmobil (Tracker, Wächter, Werkstatt-Modus, Fahrzeugdaten vom WiCAN: Diesel, Kilometer, Starterbatterie, Türen, Service) |
| Haustür | Tedee-Schloss, Doorbird-Livebild mit Ton, Zutrittsverlauf |
| Grundriss | Etagen mit Lichtkegeln, Fenstern/Türen, Bewegung, Sonos, TV, Dunstabzug, Kaminofen, Haushaltsgeräten, Auto vor der Garage, Wärmekarte, Tageszeit-Licht, automatischer Etagenwechsel, Bearbeiten-Modus |
| Bearbeiten | Namen, Symbole, Datenpunkte, Seiten und Kacheln direkt im Dashboard, PIN-Sperre, nächtliche Sicherung |
| Telefon | Anruflisten der Fritzbox, „Telefon klingelt“ live über den Anrufmonitor |

### Adapter-Funktionen (jede einzeln im Admin ein-/ausschaltbar, viele mit Probebetrieb)

| Reiter | Inhalt |
|---|---|
| Anwesenheit | UniFi, Fritzbox, radar2, tado-Geofencing, Haustür, Handy-App |
| Haustür / Eingang & Nacht | Tedee, Doorbird-Zutritt, Türlicht, Nachtcheck, Türwächter, Briefkasten, Klingel-Livebild |
| Licht & Taster | Bewegungslicht, Taster-Regeln (Zigbee/Shelly), Gang-Licht |
| Rollos & Markise | Aussperrschutz, Taster, Volant-Sperre |
| Fenster & Heizung | Heizung aus bei offenem Fenster, Kaminofen-Schutz |
| Warmwasser / Zirkulation / Sommer-Winter | Legionellen, Zeiten, Anwesenheitsregel, Tagesliste |
| Tavascan (evcc) | Wachrütteln, Winter-Zwangsladung, Hysterese, Vampir-Schutz, Telegram-Meldungen, Statistik |
| Wohnmobil-Wächter | Diebstahl-Alarm per Telegram, Werkstatt-Modus, Tracker-Überwachung |
| Wohnmobil-Fahrzeug | Fahrzeugdaten (WiCAN über Node-RED, MQTT-Thema `womo/fahrzeug`), Einbruch-Alarm bei Tür/Motorhaube/Zündung, Hinweise zu Starterbatterie, Tank, Service und Frost |
| Fritzbox | WLAN/Gast-WLAN, Anrufbeantworter, Anruflisten, Anrufmonitor |
| Wandtablet | Tablet-Zone (FP2 über homekit-controller + FP400), Wachhalten, Tiefschlaf, bei Anruf wecken, Laden, App-Knöpfe |
| Haushaltsgeräte / Zähler | Waschmaschine, Trockner, Spülmaschine, Tibber Pulse lokal, Wasserzähler |
| Datenlieferanten | Solar-Prognose, Energie-Tagesbilanz, Abregelung, Pollenflug, Kaminofen-Verlauf, Sonos, TV-Programm |
| Systemzustand / Adapter-Wächter | Ausfälle von Adaptern und Geräten, schwache tado-Batterien, Neustart hängender Instanzen |
| Allgemein | Gerät getauscht (Adresse überall ersetzen), Sicherung der Dashboard-Anpassungen |

Solange eine Funktion im Adapter ausgeschaltet ist, laufen bisherige JavaScript-Scripts unverändert weiter.

## Installation / Update

ioBroker-Admin → **Adapter** → **„Aus eigener URL installieren“** → Reiter **„Benutzerdefiniert“**:

```
https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/<Version>
```

`<Version>` ist der Tag des gewünschten Releases (z. B. `0.36.98`). So lässt sich jederzeit auch eine ältere Version
wieder einspielen. Beim ersten Start legt der Adapter seine Datenpunkte an.

Dashboard: `http://<ioBroker-IP>:8082/smarthome-dashboard/index.html` (oder über das Link-Symbol in der Instanz-Liste).

Was sich je Version geändert hat, steht in [CHANGELOG.md](CHANGELOG.md).

## Wichtige Datenpunkte

| Datenpunkt | Bedeutung |
|---|---|
| `smarthome-dashboard.0.dashboard.config` | Konfiguration, die das Dashboard lädt |
| `smarthome-dashboard.0.dashboard.grundriss` | Grundriss (Etagen, Räume, Geräte-Positionen); vorheriger Stand in `grundriss_vorher` |
| `smarthome-dashboard.0.dashboard.anpassungen` | Änderungen aus dem Bearbeiten-Modus |
| `smarthome-dashboard.0.dashboard.sicherung.*` | nächtliche Sicherungen der Anpassungen (7 Stände) |
| `smarthome-dashboard.0.dashboard.geraetTauschen` | „alte Adresse → neue Adresse“ eintragen, ersetzt ein getauschtes Gerät überall |
| `smarthome-dashboard.0.system.probleme` | aktuelle Systemmeldungen (⚠ im Dashboard) |
| `smarthome-dashboard.0.tavascan.hinweis` | Grund, warum das Auto auf „Aus“ steht (z. B. Vampir-Schutz) |
| `<Fritz>.anruf.json` | aktueller Anruf vom Anrufmonitor |

Eingebettete Bilder legt der Adapter als Dateien unter `smarthome-dashboard.0/bilder/` ab.

### Fritzbox-Anrufmonitor

Einmalig an einem Telefon, das direkt an der Fritzbox angemeldet ist, `#96*5*` wählen (bei DECT-Telefonen: eintippen,
dann grüne Taste). Alternativ im Reiter Fritzbox „Anrufmonitor jetzt einschalten“ (nutzt die Wählhilfe der Fritzbox).
Im Log erscheint dann „Fritzbox: Anrufmonitor verbunden“.

## Android-App

Im Ordner `android/` liegt eine kleine App, die das Dashboard im Vollbild anzeigt (Bildschirm wach halten, Vollbild,
automatisch neu verbinden). Beim ersten Start fragt sie nach der Adresse des Dashboards; die Zurück-Taste öffnet
Neu laden / Einstellungen / Beenden.

### Anwesenheit über die App

Die App kann selbst melden, ob das Handy im Heim-WLAN ist. Diese Meldung zählt im Adapter wie UniFi.

1. Admin → Anwesenheit → „Meldungen der Handy-App annehmen“ (Port Standard 8096).
2. In der App: Zurück-Taste → Einstellungen → „Anwesenheit melden als“ den Namen wie im Adapter eintragen, speichern.
3. Benachrichtigungen erlauben und die Akku-Optimierung für die App abschalten. Bei Xiaomi zusätzlich „Autostart“
   einschalten und Akku-Sparmodus „Keine Einschränkungen“ wählen.

### Doorbird-Livebild ohne App

Admin → Eingang & Nacht → „Doorbird-Livebild im Dashboard“: einen Doorbird-Benutzer mit den Rechten „Live-Bild jederzeit“,
„Tür öffnen“ und „API-Operator“ eintragen (Passwort wird verschlüsselt gespeichert). Das Dashboard holt Bild und Ton über
den Adapter (Port 8097, nur aus dem eigenen Netz).

### WireGuard unterwegs automatisch

In der App „WireGuard unterwegs automatisch einschalten“ anhaken und den Tunnel-Namen wie in der WireGuard-App eintragen.
In der WireGuard-App „Fernsteuerung durch Apps erlauben“ einschalten und der Smarthome-App die Berechtigung geben.

## Lizenz

MIT
