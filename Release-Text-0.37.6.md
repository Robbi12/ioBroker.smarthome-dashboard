## 0.37.6 – Wohnmobil-Karte: Ursache behoben

**Behoben**
- Die Wohnmobil-Karte zeigte oft Mühlhausen (den Ersatzpunkt Mitte Deutschlands) ohne Pin oder einen verschobenen Ausschnitt. Ursache war ein Namenskonflikt mit der Kartenbibliothek Leaflet: Die Karte galt dadurch immer als „vom Benutzer verschoben“ und zentrierte nie auf das Wohnmobil, wenn die Position erst nach dem Aufbau der Seite kam.
- Die erste gültige Position zentriert die Karte jetzt immer, ebenso jedes Öffnen des Reiters. Ohne Position startet die Karte beim letzten Abstellort oder beim Zuhause.

**Neu**
- Knopf **„Wohnmobil“** unten auf der Karte zum Zentrieren.

Enthält alle Neuerungen aus 0.37.4 und 0.37.5.

**Nach dem Update**
- Seite einmal neu laden (Dashboard-Version 390).
