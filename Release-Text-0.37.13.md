## 0.37.13 – Tavascan: Winter-Nachladen bleibt nicht mehr hängen

**Behoben**
- Kennt evcc nach dem Anstecken noch einen alten, höheren Ladestand (z. B. 50 %), während die VW-Cloud schon 46 % meldet, hielt evcc das Ziel der Winter-Reserve für erreicht und lud nicht. Der Adapter setzt das Ladeziel für evcc dann etwas höher (evcc-Wert + 3 %). Beendet wird die Winterladung weiterhin bei der Reserve.

**Aus 0.37.12 (falls übersprungen)**
- Der Ladestand springt beim Ausstecken nicht mehr auf 100 %. Das Dashboard zeigt den Tavascan-Ladestand immer aus dem geprüften Wert des Adapters, auch bei angestecktem Auto.

Enthält alle Neuerungen aus 0.37.4 bis 0.37.12.

**Nach dem Update**
- Nichts weiter zu tun. Läuft gerade eine Winterladung mit 0 kW, hebt der Adapter das Ziel nach dem Neustart selbst an (steht im Log).
- Seite neu laden (Dashboard-Version 395).
