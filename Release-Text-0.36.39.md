## 0.36.39

### Grundriss: rechte Seite mit Kacheln
- Oben drei Zähler (Licht an, Offen, Bewegung), die farbig werden, wenn etwas zutrifft
- Offene Fenster und Türen mit Raum und „seit …“
- Raumkacheln mit Temperatur und Symbolen, warm getönt bei Licht; antippen öffnet den Raum
- Liste der Lichter, die an sind

### Aus 0.36.38

### Grundriss nutzt die Werte der Kacheln
- Licht an/aus, offen/zu und Bewegung werden genau wie in den Kacheln gelesen: gleicher Hauptwert, gleicher Anzeige-Text, gleiches Symbol.
- Damit stimmt auch das Garagentor (1 = geschlossen), das vorher als offen gezeigt wurde.

### Aus 0.36.36

### Neu (Test): Reiter „Grundriss“
- Räume mit Licht (Raum leuchtet warm), offenen Fenstern und Türen (rot), Bewegung und Temperatur
- Rollos färben das Fenster dunkel
- Raum antippen: alle Geräte des Raums zum Schalten
- Rechts die Listen „Licht an“, „Offen“ und „Bewegung“
- Der Plan selbst liegt nur in ioBroker im Datenpunkt `smarthome-dashboard.0.dashboard.grundriss` (JSON), nicht im Adapter. Ist der Datenpunkt leer, erscheint kein Reiter.

### Enthält auch 0.36.20 bis 0.36.35
- Strom heute mit kW-Skala und „Spitze Haus“
- Tavascan-Ring, Haustür live (Licht, Nachtlicht, Ton), Steckdosen-Leistung, tado-Automatik, Heizung am Handy u. a.

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.39` installieren, danach Dashboard bzw. App neu laden.
