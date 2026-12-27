## 0.36.5

### Korrektur Systemzustand
- Bisher begann die Wartezeit von 10 Minuten nach jedem **Neustart des Adapters** (z. B. beim Update) von vorn. In dieser Zeit fehlten ausgefallene Geräte, und das Warnsymbol verschwand.
- Jetzt zählt die Wartezeit ab dem Zeitpunkt, an dem das Gerät wirklich ausgefallen ist. Was schon länger offline ist, erscheint nach einem Neustart sofort wieder.

### Anwesenheit: Handy-App nicht mehr zu lange festhalten
- Bisher galt die Handy-App nach ihrer letzten Meldung noch **25 Minuten** als „im Heim-WLAN“. Wer wegging, ohne dass die App „verlassen“ meldete (App beendet, Handy schläft), blieb so lange „zu Hause“.
- Jetzt gilt: Hat sich die App seit **über 15 Minuten** nicht gemeldet, sehen **weder UniFi noch die Fritzbox** das Handy **und meldet tado „unterwegs“**, zählt die App nicht mehr.
- Nachts passiert dadurch nichts: Das Handy schläft und die App ist still, aber tado meldet „zu Hause“. Ohne tado für die Person bleibt es bei den 25 Minuten.
- Meldet sich die App danach wieder aus dem Heim-WLAN, wird **sofort** geprüft.
- Personen-Seite: **„zuletzt bestätigt“** zeigt bei der App die Zeit ihrer letzten echten Meldung, nicht die der letzten Prüfung. **„Entfernung (tado)“** zeigt tados eigenen Wert. Bisher stand dort „im Haus“, während tado „unterwegs“ meldete.

### Enthält auch 0.36.2 bis 0.36.4
- Dunstabzug: Die Leistung je Stufe und Licht lässt sich im Reiter „Kaminofen“ einstellen. Das Licht wird auch bei schwankender Leistung erkannt.
- Systemzustand: Ausgeblendete Meldungen verschwinden sofort und zählen nicht mehr bei der Zahl am Warnsymbol.

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.5` installieren, danach das Dashboard neu laden.
