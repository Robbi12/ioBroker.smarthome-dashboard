## 0.36.33

### Verbrauch: Sonnenanteil richtig berechnet
- **„davon aus Sonne“** bzw. **„davon Sonne · Akku“** stand auf **0 %**, wenn das Auto geladen wurde. Der Hausverbrauch des E3DC enthält die Wallbox nicht, der Netzbezug aber schon.
- Jetzt dient der **Gesamtverbrauch aus der Energiebilanz** als Basis, wie schon bei der Autarkie auf der Hausspeicher-Seite.

### Enthält auch 0.36.20 bis 0.36.32
- Haustür live: Licht-Knopf schaltet das Außenlicht, „Nachtlicht“ mit 3-Minuten-Countdown, Ton-Knopf zeigt den Grund
- Hausspeicher: Autarkie inkl. Wallbox
- Steckdosen: Leistung erst nach neuem Messwert, nur wenn eingeschaltet; Christbaum direkt statt über Szene
- tado: Automatik-Zustand aus den Handys
- Heizung am Handy aufgeräumt, Einstellungen bündig, „aus“ bei Zirkulation entfernt

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.33` installieren, danach Dashboard bzw. App neu laden.
