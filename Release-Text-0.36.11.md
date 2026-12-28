## 0.36.11

### Heizung: Anzeige passend zur Regelung über tado
- Regelt tado den Kessel, ist die **Heizkennlinie der Viessmann ohne Wirkung**. Ihre „Soll“-Werte waren deshalb irreführend.
- Der Heizkreis zeigt jetzt **statt der Kurve, was tado gerade macht**: alle Räume mit Ist- und Solltemperatur, **Heizleistung in Prozent** als Balken und einem Symbol bei offenem Fenster. Räume, die Wärme anfordern, stehen oben und sind hervorgehoben.
- Oben steht **„tado regelt · X heizen“** bzw. „Kein Raum fordert gerade Wärme an“.
- Außen-, Vorlauf-, Kessel- und Raumtemperatur bleiben, nur **ohne die Soll-Werte der Viessmann**.

### Enthält auch 0.36.7 bis 0.36.10
- Kaminofen-Verlauf im Vollbild, Anheiz-Balken, Reiter „Dashboard Wohnmobil“, Systemzustand erkennt hängende Zigbee-„available“-Werte.

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.11` installieren, danach Dashboard bzw. App neu laden.
