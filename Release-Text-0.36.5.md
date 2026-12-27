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

### Tavascan: richtiger Ladestand, wenn angesteckt
- Ist das Auto angesteckt, lädt aber nicht, galt bisher nur der Wert von evcc. evcc fragt das Auto dann nicht ab, deshalb blieb die Anzeige z. B. auf 50 %, obwohl das Auto durch den Standverlust nur noch 45 % hatte.
- Jetzt gilt in dieser Lage der **neuere Wert aus der VW-Cloud**. Beim Laden bleibt evcc die Live-Quelle.

### Tavascan: Winter-Reserve auch im angesteckten Zustand
- Bisher wurde die Winter-Reserve nur in den ersten 2 Minuten nach dem Anstecken geprüft. Nach einer Fahrt liefern Tibber und evcc dann oft noch den **alten Wert von vor der Fahrt** (z. B. 50 %). Der echte Wert (45 %) kam erst später, und es wurde nicht mehr nachgeladen. Dasselbe passierte bei Standverlust in der Kälte.
- Jetzt gilt: Fällt der Ladestand im angesteckten Zustand **mindestens 3 % unter die Reserve** (z. B. 45 % bei 50 % Reserve), startet die **Zwangsladung auf die Reserve**. Du bekommst dazu eine Telegram-Nachricht. Danach geht es wie gewohnt zurück auf PV.
- Die Modi „Aus“ und „Sofort“ bleiben unangetastet.

### Enthält auch 0.36.2 bis 0.36.4
- Dunstabzug: Die Leistung je Stufe und Licht lässt sich im Reiter „Kaminofen“ einstellen. Das Licht wird auch bei schwankender Leistung erkannt.
- Systemzustand: Ausgeblendete Meldungen verschwinden sofort und zählen nicht mehr bei der Zahl am Warnsymbol.

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.5` installieren, danach das Dashboard neu laden.
