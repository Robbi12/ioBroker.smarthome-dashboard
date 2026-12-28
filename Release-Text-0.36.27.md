## 0.36.27

### tado: richtiger Zustand bei „Automatisch“
- Der tado-Adapter aktualisiert den Hauszustand (`Home.state.presence`) **nur selten**. Deshalb zeigte das Dashboard „abwesend“, obwohl die tado-App längst „Home“ meldete.
- Im **Automatik-Modus** ermittelt das Dashboard den Zustand jetzt aus den **Handys mit Geofencing**: Ist eines zu Hause, steht dort **„Automatisch · zu Hause“**.
- Ist der Zustand **von Hand** auf Zuhause bzw. Abwesend festgelegt, gilt weiter der Wert von tado.

### Steckdosen
- Die Leistung erscheint nur noch, **wenn die Steckdose eingeschaltet ist**. Ausgeschaltete Sonoffs melden oft noch den letzten Messwert, das führte zu „aus · 8 W“.

### Enthält auch 0.36.20 bis 0.36.26
- tado-Schalter zeigt Automatik bzw. von Hand festgelegt
- Heizung am Handy aufgeräumt, Sollwerte gerundet
- Steckdosen: Leistung auf der Licht-Seite (auch Christbaum), Christbaum direkt statt über Szene
- Einstellungen bündig, „aus“ bei Zirkulation entfernt

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.27` installieren, danach Dashboard bzw. App neu laden.
