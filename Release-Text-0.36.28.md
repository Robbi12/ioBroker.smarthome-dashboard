## 0.36.28

### Steckdosen: kein „an · 0 W“ mehr
- Tasmota/Sonoff-Steckdosen melden ihre Leistung standardmäßig nur **alle 5 Minuten**. Nach dem Einschalten stand deshalb bis zu 5 Minuten lang der alte Wert da, z. B. „an · 0 W“.
- Jetzt erscheint die Leistung erst, wenn **nach dem Einschalten ein neuer Messwert** gekommen ist. Bis dahin steht nur „an“.
- Tipp: In der Tasmota-Konsole der Steckdose `TelePeriod 30` eingeben (Meldung alle 30 Sekunden), dann erscheint der Wert schneller.

### Enthält auch 0.36.20 bis 0.36.27
- tado: Automatik-Zustand aus den Handys, Schalter zeigt Automatik bzw. von Hand festgelegt
- Heizung am Handy aufgeräumt, Sollwerte gerundet
- Steckdosen: Leistung auf der Licht-Seite (auch Christbaum), Christbaum direkt statt über Szene
- Einstellungen bündig, „aus“ bei Zirkulation entfernt

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.28` installieren, danach Dashboard bzw. App neu laden.
