## 0.37.4 – Wohnmobil: Fahrzeugdaten und Einbruch-Alarm

**Neu**
- Neues Modul **„Wohnmobil-Fahrzeug“**: Node-RED im Wohnmobil sendet die Werte des WiCAN als MQTT-Thema `womo/fahrzeug` an den MQTT-Server des ioBroker. Der Adapter legt sie unter `0_userdata.0.Wohnmobil.Fahrzeug` an.
- Wohnmobil-Kachel: neuer Bereich **„Fahrzeug“** mit Diesel, Kilometer, Starterbatterie, Türen, Handbremse, Service, Ölwechsel und Außentemperatur. Bei laufender Zündung kommen Tempo, Drehzahl und Kühlmittel dazu. Auf der Startseite steht Diesel in %.
- **Einbruch-Alarm** per Telegram: Tür, Motorhaube oder Zündung, während das Wohnmobil zu Hause abgestellt ist und niemand daheim ist.
- **Hinweise**: beim Abstellen Tür offen, Handbremse gelöst oder Tank knapp; Starterbatterie schwach; Service und Ölwechsel; Frost.

**Nach dem Update**
1. Adapter-Einstellungen → Reiter **„Wohnmobil“** → **„Fahrzeugdaten im Adapter“** anhaken und speichern.
2. In Node-RED im Wohnmobil den Knoten „An ioBroker senden“ in den Flow „Fahrzeug“ importieren (separate Datei).
3. Mit „Testwerte anzeigen“ in Node-RED prüfen: Der Bereich „Fahrzeug“ erscheint mit dem Hinweis „Testwerte“. Testwerte lösen keine Meldungen aus.
