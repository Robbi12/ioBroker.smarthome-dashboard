## 0.36.4

### Dunstabzug: Werte selbst einstellen
- Neu im Adapter-Reiter **„Kaminofen“** ist der Abschnitt **„Dunstabzug: Stufen-Erkennung im Dashboard“**.
- Dort trägst du die Leistung von **Stufe 1, 2, 3 und Booster** ein, jeweils **ohne Licht** als Mittelwert (z. B. 94–101 W → 97). Dazu kommt, wie viel das **Licht** zusätzlich braucht.
- Nach dem Speichern übernimmt das Dashboard die Werte sofort, ohne Neuladen. Leere Felder behalten die Standardwerte 97 / 120 / 142 / 196 W und Licht 9 W.

### Enthält auch 0.36.2 und 0.36.3
- Dunstabzug: Das Licht wird auch bei schwankender Leistung erkannt (Mittelwert der letzten 40 Sekunden statt einzelner Messwerte).
- Systemzustand: Ausgeblendete Meldungen verschwinden sofort aus der oberen Liste und zählen nicht mehr bei der Zahl am Warnsymbol.

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.4` installieren, danach das Dashboard neu laden.
