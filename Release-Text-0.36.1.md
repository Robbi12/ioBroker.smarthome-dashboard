## 0.36.1 – Wohnmobil-Wächter, Kaminofen-Statistik und mehr (enthält 0.35.5 und 0.36.0)

### Wohnmobil-Wächter (neu)
- **Steht das Wohnmobil zu Hause und keine der eingetragenen Personen ist daheim**, gibt es sofort einen ALARM per Telegram an die Familiengruppe, mit Kartenlink.
- **Sind alle eingetragenen Personen zu Hause und es bewegt sich**, gibt es nach 20 Minuten Prüfzeit einen ALARM. Die Prüfzeit verhindert einen Fehlalarm, wenn ihr gemeinsam losfahrt.
- Während eines Alarms kommt alle 3 Minuten der Standort. Die einzige Ausnahme ist „Werkstatt“ (Knopf im Dashboard und in der Alarm-Nachricht). Steht das Wohnmobil wieder zu Hause und „Werkstatt“ ist noch an, gibt es nach 3 Tagen eine Erinnerung.
- Meldet sich der Tracker länger als 24 Stunden nicht, kommt eine Warnung.
- Einrichten im Adapter-Reiter „Wohnmobil“: den Wächter anhaken und die Personen eintragen.

### Systemzustand (neu, nur Anzeige)
- Oben im Dashboard erscheint ein **Warnsymbol mit Zahl**, sobald länger als 10 Minuten etwas ausgefallen ist: eine Adapter-Instanz läuft nicht oder hat keine Verbindung, ein Shelly oder Sonoff ist offline, ein Zigbee-Gerät ist nicht erreichbar oder die **Tedee-Bridge** fehlt. Dazu kommen Bluetooth-Kontakte nach 48 Std und der Wohnmobil-Tracker nach 26 Std ohne Meldung.
- Antippen zeigt die Liste mit Gerätenamen. Läuft wieder alles, verschwindet das Symbol von selbst. Es gibt keine Nachrichten.
- Jede Meldung hat einen Knopf **„Ausblenden“**, z. B. für ein absichtlich ausgestecktes Gerät oder einen Schalter ohne Batterie, der sich nur beim Drücken meldet. Ausgeblendetes steht unten im Fenster und kommt mit „Wieder anzeigen“ zurück.
- Einstellungen und eine Liste „nicht anzeigen“ stehen im Adapter-Reiter „Adapter-Wächter“.

### Weitere Änderungen
- **Flache PC-Fenster:** Die Seiten werden nicht mehr zusammengequetscht, z. B. die Kachel „Geräte“ auf der Startseite. Ist das Fenster niedriger als ein Wandtablet, lässt sich die Seite etwas scrollen.
- Lichtseite: beginnt direkt unter „Licht / Rollo“.
- Kaminofen: Zug und Außentemperatur je Brand in der Statistik („Letzte Brände“), Luftschieber bei 0 % als „zu“.
- Telegram: „🔥 Kaminofen abgekühlt – Heizung Wohnzimmer wieder an“ statt einer Fenster-Meldung.
- Handy: Anwesenheit R/M/T auch in der Ansicht „zu Hause“.

Eine neue App ist nicht nötig.

Installieren: `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.1`
