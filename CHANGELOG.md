# Änderungen

Alle Versionen des Adapters mit den wichtigsten Änderungen (neueste oben).

Eine bestimmte Version installieren (ab 0.18.3, sofern dafür ein Release angelegt ist): in ioBroker unter *Adapter* → GitHub-Symbol → *Von eigener URL* (Tag ohne „v“):

```
https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/<Version>
```

## 0.37.19
- Tavascan: Nach einem Stromausfall oder Neustart von evcc stand der Ladepunkt ohne angestecktes Auto auf den evcc-Standardwerten (z. B. PV / 20 %). Der Adapter hatte den Standby „now / 100 %“ nur beim Abstecken und beim eigenen Start gesetzt. Jetzt prüft er auch danach: Stellt evcc ohne Auto von sich aus andere Werte ein, setzt er nach 1 Minute wieder Standby. Wählst du den Modus von Hand (Dashboard oder evcc), bleibt deine Wahl stehen.

## 0.37.18
- Sonos, Gruppen: Beim „… dazunehmen“ spielte die hinzugenommene Box sofort mit ihrer eigenen Lautstärke mit, nach dem letzten Ausschalten also 30, bis die Lautstärke angepasst war. Das gab einen kurzen lauten „Plop“. Jetzt stellt der Adapter die Box vorher auf die Lautstärke der laufenden Gruppe bzw. auf die Start-Lautstärke (11).

## 0.37.17
- Sonos: Beim Ausschalten übers Dashboard (Ein/Aus, Stopp, Pause) stellt der Adapter die Stopp-Lautstärke jetzt sofort ein. Seit 0.37.16 kam sie erst nach 8 Sekunden. Die Wartezeit gilt nur noch, wenn die Box von selbst stoppt (Alexa, Sonos-App, Taster), damit das kurze „gestoppt“ beim Laden eines Senders nicht als Ausschalten zählt.

## 0.37.16
- Sonos, Lautstärke-Regel (Start 11, Stopp 30): Beim Einschalten ging die Lautstärke auf 11 und sprang gleich wieder auf 30. Ursache: Beim Laden eines Senders bzw. Favoriten steht die Box kurz auf „gestoppt“. Das wurde als Ausschalten gewertet (→ 30), und über Alexa kam die 30 zwei Sekunden später noch einmal an.
  - „Gestoppt“ zählt jetzt erst, wenn es 8 Sekunden anhält.
  - Eine noch ausstehende Alexa-Lautstärke wird verworfen, sobald eine neue gesetzt wird.
  - Der Start übers Dashboard fragt die Box direkt, ob sie spielt (nach Start/Stopp per Alexa stimmte der interne Merker nicht immer), und prüft 6 Sekunden danach, ob die Lautstärke wirklich 11 ist. Sonst wird sie einmal nachgestellt (steht im Log).

## 0.37.15
- Backöfen im Grundriss: Bei Automatik- bzw. Assistentenprogrammen liefert Home Connect keinen neuen Sollwert, der alte blieb stehen. Die Anzeige lautete dann z. B. „176 °C → 100 °C“, obwohl mit 180 °C gebacken wurde. Der Sollwert wird jetzt weggelassen, wenn er älter ist als das laufende Programm oder der Garraum mehr als 15 °C heißer ist. Das Symbol zeigt dann die aktuelle Garraumtemperatur („176° · 2 Min“).

## 0.37.14
- **Grundriss – Backöfen:** Home-Connect-Geräte mit dem Typ „Oven“ (Backofen, Dampfbackofen) findet das Dashboard selbst und zeigt sie automatisch in der Küche an. Du musst nichts einrichten.
  - Anzeige am Symbol: **heizt auf** (pulsiert, „heizt 64/100°“), **läuft** (orange, „180° · 25 Min“), **Startzeit gesetzt**, **Pause**, **fertig** (grün), **noch heiß** nach dem Ausschalten („noch 85°“), **Tür offen** (gestrichelter Rand).
  - Antippen: Programm (deutsch, z. B. Heißluft, Ober-/Unterhitze, Dampfgaren), Garraum- und Solltemperatur, Restzeit bzw. Startzeit, Tür.
  - Im Modus „Bearbeiten“ verschiebbar, ausblendbar und entfernbar. Entfernte Geräte lassen sich über „Hinzufügen“ wieder einsetzen.

## 0.37.13
- Tavascan, Winter-Reserve: Das Nachladen blieb hängen (0 kW), wenn evcc noch einen alten, höheren Ladestand kannte. Beispiel: Die VW-Cloud meldet nach dem Anstecken 46 %, evcc steht noch auf 50 % vom Ausstecken. Der Adapter startete richtig „Sofort / 50 %“, aber evcc vergleicht seinen eigenen Wert mit dem Ziel, hielt 50 % für erreicht und lud nach kurzem Anlaufen nicht weiter. Jetzt setzt der Adapter das Ladeziel für evcc in diesem Fall auf den evcc-Wert + 3 % (z. B. 53 %), auch bei einer schon laufenden Winterladung (etwa nach einem Neustart). Beendet wird die Winterladung weiterhin bei der Reserve, nach dem eigenen, geprüften Ladestand. Steht im Log.

## 0.37.12
- Tavascan: Der Ladestand sprang beim Ausstecken auf 100 %. evcc meldet beim Abstecken teils einen falschen Fahrzeug-Ladestand, und der Adapter übernahm jede evcc-Meldung, auch ohne angestecktes Auto. Jetzt gilt:
  - evcc-Werte zählen nur, solange das Auto angesteckt ist, nicht mehr während der Prüfminute nach dem Abstecken.
  - Steigen kann der Ladestand nur beim Laden bzw. bis 15 Min danach. Ausnahmen: die ersten 5 Min nach dem Anstecken (vielleicht unterwegs geladen) und ein neuerer Wert aus der VW-Cloud. Fallende Werte (Standverlust) werden immer übernommen. Ignorierte Werte stehen im Log.
- Dashboard: Der Tavascan-Ladestand (`virt.tavascanSoc`) kommt jetzt immer aus dem geprüften Wert des Adapters (`0_userdata.0.Tavascan.SoC`), nicht mehr direkt aus evcc. Beim Laden folgt er evcc weiterhin sofort.

## 0.37.11
- „Haustür live“ am Handy hochkant: Die Knopfleiste war zu breit, „Ton“ und „Tür öffnen“ waren angeschnitten. Auf schmalen Bildschirmen teilen sich Ton, Licht, Nachtlicht (und Sprechen) jetzt die Breite, „Tür öffnen“ steht groß in einer eigenen Zeile darunter. Auf dem Tablet bleibt alles wie bisher.

## 0.37.10
- Wandtablet: Neue Option **„immer die neueste Zone des FP2 nehmen“** (Reiter „Wandtablet“). Speichert man eine Zone in der Aqara-App neu, legt der FP2 sie in HomeKit als neuen Sensor mit neuer Nummer an. Der alte bleibt stehen und meldet nichts mehr, das Tablet wachte dann nicht mehr auf. Die Zonen tragen eine fortlaufende Nummer (0 = ganzer Raum, die höchste = zuletzt gespeicherte Zone). Mit der Option sucht der Adapter beim Start und alle 5 Minuten selbst den neuesten Zonen-Sensor und wechselt automatisch, mit Hinweis im Log. Nur sinnvoll, wenn im FP2 genau eine Zone angelegt ist.

## 0.37.9
- Startseite, Kachel „Haus“: Bei mehreren offenen Fenstern wurde der untere Teil (Kaminofen, Hinweise, „Bewegung jetzt“) abgeschnitten und ließ sich nicht verschieben. Ab zwei offenen Fenstern werden Schild und Lüftungs-Balken jetzt kompakter, der Text wird kürzer („10 Min reichen · schon 7 Min drüber“). Reicht der Platz trotzdem nicht, lässt sich der untere Teil der Kachel scrollen. Ein leichter Verlauf am unteren Rand zeigt dann, dass noch etwas folgt.

## 0.37.8
- Dunstabzug: Die Anzeige blieb auf „Licht an · 1 W“ stehen, obwohl das Licht aus war. Licht an/aus wurde nur nach einem Mittelwert über 40 s umgeschaltet, der mindestens drei Messungen braucht. Die Steckdose meldet einen gleichbleibenden Wert aber oft nur alle paar Minuten, deshalb kam der Mittelwert nie zustande. Ohne Lüfter (unter 25 W) entscheidet jetzt sofort der nächstliegende Wert: aus (0 W) oder nur Licht (~9 W). Bei laufendem Lüfter bleibt die Glättung wie bisher.

## 0.37.7
- **Wandtablet – FP2 wieder dabei:** Die Tablet-Zone nutzt jetzt den **Aqara FP2** über den homekit-controller als Hauptquelle, der FP400 läuft zusätzlich. Grund: Der FP400 überträgt über Zigbee2MQTT nur etwa 3 Personen vollständig, bei mehreren Personen im Raum (z. B. am Esstisch) schlug die Zone vor dem Tablet nicht mehr an. Der FP2 erkennt sie zuverlässig.
- Tablet_Zone = FP2 ODER FP400: Eine Quelle reicht zum Aufwecken, verlassen gilt erst, wenn keine mehr jemanden sieht. `Quelle` zeigt z. B. „FP2“, „FP2 + Positionen“ oder „Sensor-Zone“.
- Ist der homekit-controller getrennt (`info.connection = false`), zählt der FP2 nicht, damit ein hängender Wert das Tablet nicht dauerhaft wach hält.
- Helligkeit fürs Display wahlweise vom FP2 (Standard, wenn eingetragen) oder vom FP400.
- Einstellungen im Reiter „Wandtablet“ (FP2-Zone und -Helligkeit per Datenpunkt-Auswahl). „Aus den Scripts übernehmen“ liest auch die FP2-Einträge des Scripts „FP400_Tablet_Zone“.
- Das Neustart-Script für den homekit-controller ersetzt der **Adapter-Wächter**: dort `homekit-controller.0` eintragen. Fehlt der Eintrag, steht ein Hinweis im Log.
- Dashboard: Popup „Erkannt durch“ zeigt FP2 und Kombinationen mit FP2 in eigenen Farben.

## 0.37.6
- Wohnmobil-Karte: Die eigentliche Ursache für falsche Kartenausschnitte gefunden. Die Karte merkte sich „vom Benutzer verschoben“ unter `map._moved`, so heißt aber eine interne Funktion von Leaflet. Dadurch galt die Karte immer als verschoben und zentrierte nie nach. Kam die Tracker-Position erst nach dem Aufbau der Seite, blieb der Ersatzpunkt (Mitte Deutschlands bei Mühlhausen) ohne Pin stehen. Nach einem Verschieben der Karte kam zusätzlich ein Leaflet-Fehler. Behoben.
- Die erste gültige Position zentriert die Karte jetzt immer. Beim Öffnen des Reiters wird neu zentriert, auch wenn die Karte vorher verschoben war. Ohne Tracker-Position startet die Karte beim letzten Abstellort des Wächters oder beim Zuhause, nicht mehr in der Mitte Deutschlands.
- Neuer Knopf **„Wohnmobil“** unten auf der Karte: zentriert jederzeit auf das Wohnmobil.

## 0.37.5
- Wohnmobil-Karte: Die Seite „Unterwegs“ wird schon im Hintergrund aufgebaut. Dabei hatte die Karte die Größe 0, und die Position des Wohnmobils landete in der linken oberen Ecke statt in der Mitte. Man sah dann einen verschobenen Ausschnitt ohne Pin. Jetzt passt sich die Karte beim Sichtbarwerden und bei jeder Größenänderung neu ein und zentriert auf das Wohnmobil, solange man sie nicht selbst verschoben hat.

## 0.37.4
- **Wohnmobil – Fahrzeugdaten (neues Modul „Wohnmobil-Fahrzeug“, Reiter „Wohnmobil“):** Node-RED im Wohnmobil sendet die Werte des WiCAN als MQTT-Thema `womo/fahrzeug` an den MQTT-Server des ioBroker. Der Adapter legt sie einzeln unter `0_userdata.0.Wohnmobil.Fahrzeug` an: Kilometerstand, Diesel (Liter und %), Reichweite, Starterbatterie, Zündung, Türen, Motorhaube, Handbremse, Service, Ölwechsel, Außentemperatur u. a.
- Wohnmobil-Kachel: neuer Bereich **„Fahrzeug“** mit Diesel, Kilometer, Starterbatterie, Türen, Handbremse, Service, Ölwechsel und Außentemperatur. Bei Zündung an stehen Tempo, Drehzahl und Kühlmittel oben, sonst „Stand …“ (letzte bekannte Werte, der Bus schläft bei Zündung aus). Testwerte aus Node-RED sind als „Testwerte“ markiert. Startseite: Diesel in % mit Balken in der Wohnmobil-Kachel.
- **Einbruch-Alarm:** Ist das Wohnmobil zu Hause abgestellt, der Wächter scharf und keine der eingetragenen Personen daheim, löst das Öffnen einer Tür, der Motorhaube oder das Einschalten der Zündung sofort einen Telegram-Alarm aus (mit Knopf „Ist in der Werkstatt“). Das ist früher als der GPS-Alarm, weil noch nichts gefahren ist. Der Alarm endet, wenn jemand heimkommt oder „Werkstatt“ eingeschaltet wird.
- **Hinweise per Telegram:** 10 Min nach dem Abstellen Tür offen, Handbremse gelöst oder Tank knapp; Starterbatterie 30 Min unter 12,0 V (höchstens einmal am Tag); Service/Ölwechsel bald fällig und überfällig (je einmal); Frost unter 3 °C (einmal je Kälteperiode). Alle Schwellen einstellbar, Testwerte lösen nie etwas aus.

## 0.37.3
- Fenster & Heizung (Raum mit Kaminofen): Stand am Abend das Fenster mehr als 2 Min offen, während der Ofen brannte, und wurde dann wieder geschlossen, meldete der Adapter beim nächtlichen Abkühlen des Ofens „Fenster Wohnzimmer 🔒 und Heizung ♨️ 🔛“. Jetzt kommt wie vorgesehen „🔥 Kaminofen abgekühlt – Heizung Wohnzimmer wieder an“. Die Fenster-Meldung gibt es nur noch, wenn das Schließen des Fensters selbst die Heizung wieder einschaltet.

## 0.37.2
- Dunstabzug: Fiel die Leistung von „Stufe + Licht“, z. B. Booster mit Licht, direkt auf 0 W, brach die Stufen-Erkennung mit einem Fehler ab. Die Anzeige blieb dann auf dem letzten Zustand stehen, auf Startseite und im Grundriss. Behoben.
- Dunstabzug: Eine laufende Haube schwankt ständig um einige Watt. Steht der Messwert 15 Min exakt gleich auf über 15 W, gilt er als eingefroren (Steckdose aus oder offline), und die Haube wird als aus angezeigt.

## 0.37.1
- Klima/tado: Ein ausgeschalteter Raum (Soll „Aus“, z. B. das Wohnzimmer, wenn der Kaminofen brennt) zeigte noch „heizt 100 %“ mit vollem Balken. tado meldet die alte Ventilleistung nach dem Ausschalten noch eine Weile weiter. Jetzt steht dort „ausgeschaltet“, und der Raum zählt auf der Startseite nicht mehr bei „… heizen“.

## 0.37.0
- Wandtablet: Im Tiefschlaf meldet das Tablet seinen Akkustand kaum noch. Dadurch fiel der Akku seit Einführung des Tiefschlafs unter 20 %, ohne dass geladen wurde, erst beim Aufwecken kam der neue Wert. Jetzt schaltet der Adapter den Ladestecker schon beim Einschlafen ein, wenn der Akku bei höchstens Grenze + 15 % steht (bei 20 % also ab 35 %). Ausgeschaltet wird wie bisher bei 80 %.

## 0.36.99
- Wandtablet-Laden: Bisher wurde nur geprüft, wenn sich der Akkustand änderte, und eingeschaltet nur, wenn der Shelly eindeutig `false` meldete. Jetzt prüft der Adapter zusätzlich alle 5 Min. „Aus“ ist alles, was nicht eindeutig „an“ ist, auch fehlende Werte oder `"false"` als Text. Ist der Ladestecker seit über 30 Min an und der Akku fällt trotzdem weiter (oder das Tablet meldet „nicht eingesteckt“), kommt eine Warnung im Log: „Netzteil/Kabel prüfen“.

## 0.36.98
- Anwesenheit: Kam jemand über die Haustür heim, aber UniFi und Fritzbox sahen das Handy danach nicht im WLAN (Handy schläft, WLAN aus, zufällige MAC), dann galt die Person nach Ablauf der Haustür-Frist (20 Min) wieder als abwesend. Das passierte über Radar oder Zeitablauf, obwohl tado „zu Hause“ meldete. Die Anzeige stand dann auf „gleich da“. Jetzt bleibt die Person anwesend, solange tado gültig „zu Hause“ meldet. Meldet die Handy-App ausdrücklich „Heim-WLAN verlassen“ oder wechselt tado auf „unterwegs“, wird sie wie bisher abgemeldet.

## 0.36.97
- Anwesenheit (Personen-Ansicht): Die Kachel „tado Geofencing“ zeigte bei „zu Hause“ darunter „am Haus“. Das las sich, als wäre man draußen vor dem Haus. Jetzt steht dort „im Geofence-Bereich“. Ist man unterwegs und knapp vor dem Geofence, heißt es „direkt am Geofence“ statt „am Haus“.

## 0.36.96
- Reiterleiste: Nach dem Aufwecken des Tablets aus Bildschirmschoner oder Tiefschlaf passt das Dashboard die Leiste erneut ein. Es reagiert dafür darauf, dass die Seite wieder sichtbar wird bzw. den Fokus bekommt.

## 0.36.95
- Reiterleiste: Die Prüfung lief bisher, bevor Schrift, Symbole und Uhr fertig geladen waren. Danach war die Leiste breiter, und „Grundriss“ wurde trotzdem abgeschnitten. Jetzt prüft das Dashboard erneut, sobald die Schriften geladen sind und wann immer sich die Breite ändert. Zusätzlich zählt jetzt auch ein Reiter, der hinter den rechten Rand ragt.

## 0.36.94
- Reiterleiste: Passen nicht alle Reiter hinein (z. B. „Grundriss“ abgeschnitten am Wandtablet), wird die Leiste zuerst enger. Reicht das nicht, zeigen die nicht aktiven Reiter nur noch ihr Symbol, der aktive behält seinen Namen.
- Grundriss: Ein Raum ohne eigenen Fühler, der über einen offenen Durchgang mit einem anderen verbunden ist (Esszimmer–Wohnzimmer), zeigt dessen Temperatur im Plan und in der Raumübersicht.

## 0.36.93
- Grundriss: Der Hinweis „Alles aus“ steht jetzt rechts oben auf der freien Fläche über der Garage. Vorher lag er links oben über der Terrasse.

## 0.36.92
- Fritzbox: Neues Feld „Anrufmonitor an anderer Fritzbox (IP)“ im Reiter Fritzbox. Ist das DECT-Telefon an einer Mesh-Fritzbox angemeldet, kannst du dort `#96*5*` wählen und den Adapter mit deren Anrufmonitor verbinden. Leer bedeutet die Hauptbox.
- Log: „Anrufmonitor verbunden (IP)“ erscheint bei jeder Verbindung. Ist der Monitor nicht erreichbar, wiederholt sich der Hinweis etwa jede Stunde.

## 0.36.91
- Grundriss, „lebendig“: Automatischer Etagenwechsel alle 8 s, aber nur zwischen Etagen, in denen Licht an ist. Ist nur eine Etage aktiv, bleibt sie stehen. Geht irgendwo neu ein Licht an, springt die Anzeige sofort dorthin. Etage antippen pausiert den Wechsel für 60 s. Ist überall alles aus, steht das Erdgeschoss mit „Alles aus“ und der Zahl offener Fenster. Unten zeigen Punkte je Etage, wo Licht an ist (hell) und welche Etage gerade zu sehen ist. Ein- und ausschalten mit dem ↻-Knopf oben, die Einstellung gilt je Gerät. Der Knopf „Plan bearbeiten“ heißt jetzt „Bearbeiten“.

## 0.36.90
- tado: Meldet ein Thermostat „Batterie schwach“ (`batteryState = LOW`), erscheint das in den Systemmeldungen (⚠ oben im Dashboard), z. B. „tado „Bad“: Batterie schwach (Heizkörperthermostat VA…)“. Auf der Klima-Seite zeigt der Raum den Hinweis „Batterie“. Bisher wurde dort nur ein Gerätename geprüft, den es beim tado-Adapter gar nicht gibt (`devices.0`), der Hinweis kam also nie. Jetzt werden alle Geräte eines Raums geprüft, Raumthermostat und alle Heizkörperthermostate.

## 0.36.89
- Fritzbox: Neuer Knopf „Anrufmonitor jetzt einschalten (ohne Telefon)“ im Reiter Fritzbox. Er lässt die Fritzbox über ihre Wählhilfe (TR-064) `#96*5*` wählen und prüft danach, ob Port 1012 offen ist. Voraussetzung: In der Fritzbox ist die Wählhilfe eingeschaltet (Telefonie → Anrufe → Wählhilfe), und der Fritzbox-Benutzer hat das Telefonie-Recht.

## 0.36.88
- Wandtablet: Klingelt das Telefon (Fritzbox-Anrufmonitor), weckt der Adapter den Bildschirm, auch aus dem Tiefschlaf. Die Helligkeit richtet sich nach dem Raumlicht. Solange es klingelt, bleibt der Bildschirm an, danach gilt wieder der normale Bildschirmschoner bzw. Tiefschlaf. Abschaltbar im Reiter Wandtablet („bei Anruf wecken“).

## 0.36.87
- Fritzbox: Anrufmonitor (Port 1012). Klingelt das Telefon, schreibt der Adapter sofort `<Fritz>.anruf.json` (Status, Nummer, Name aus der Anrufliste, angerufene Leitung). Oben im Dashboard erscheint auf allen Geräten ein Hinweis „Telefon klingelt“ mit Namen bzw. Nummer. Er verschwindet beim Abnehmen oder Auflegen, Antippen öffnet die Anrufliste, das X blendet ihn aus. Nach dem Auflegen liest der Adapter die Anrufliste gleich neu, statt bis zu 2 Minuten zu warten. Einmalig an einem Telefon der Fritzbox #96*5* wählen, das schaltet den Anrufmonitor der Fritzbox ein. Abschaltbar im Reiter Fritzbox.

## 0.36.86
- Kaminofen-Statistik auf dem Handy: Die Ansicht war breiter als der Bildschirm, seitlich verschoben und links abgeschnitten. Jetzt passt sie in die Bildschirmbreite: kompaktere Kacheln, schmalere Wochenbalken mit jeder zweiten Datumsbeschriftung, kürzere Spaltenköpfe. Tabellen lassen sich notfalls einzeln seitlich wischen.

## 0.36.85
- Wärmekarte: Ein Raum ohne eigenen Sensor übernahm die Temperatur über jede Tür ohne Kontakt vom Nachbarraum. So wurde z. B. der Gang im Keller in der Farbe des Heizraums eingefärbt. Jetzt geht das nur noch über echte Durchgänge, also offene Verbindungen ohne Türblatt wie Wohnen/Essen (im Editor „Durchgang“ oder ab 2 m Breite).

## 0.36.84
- Grundriss: Das Garagentor lässt sich jetzt schalten. Tippst du die Garage an, steht oben im Fenster ein großer Knopf „Garage öffnen“ bzw. „Garage schließen“. Wie auf der Startseite fragt er erst „Sicher? Nochmal tippen“, dann geht ein Impuls auf „Schalter auf und zu“. Auch das Tor-Symbol im Plan schaltet nach dem zweiten Tippen.

## 0.36.83
- Grundriss-Seitenleiste: Die wechselnden Karten (Tavascan, Musik) stehen jetzt direkt unter „Offen“ und vor der Raumübersicht. Auf dem Tablet sind sie so ohne Scrollen ganz zu sehen. Räume und „Licht an“ folgen darunter.

## 0.36.82
- Tavascan: Ist im Winter die Sofort-Ladung bis zur Winter-Reserve fertig, kommt eine Telegram-Nachricht, z. B. „🔋 Tavascan: Winter-Reserve 50 % erreicht (50 %) – lädt jetzt mit PV-Überschuss weiter bis 90 %“. Bei Min+PV steht „mit Min+PV“ darin. „Geladen!“ kommt weiterhin erst beim Ladeziel.

## 0.36.81
- Grundriss: Der Tavascan wird mit deinem Fahrzeugbild gezeigt statt mit einem Symbol. Das Bild kommt aus der Lade-Kachel (Bild „image“ der CarCharge-Kachel bzw. der Tavascan-Kachel). Darunter stehen ein Leuchten in der Ladestand-Farbe, Prozent, kW und ein schmaler Ladestand-Balken, der beim Laden läuft. In der Seitenleisten-Karte steht das Bild ebenfalls. Ohne Bild bleibt es beim Ring-Symbol.

## 0.36.80
- Grundriss: Der Tavascan erscheint vor der Garage, sobald er angesteckt ist. Ein Ring zeigt den Ladestand, darunter stehen Prozent und Ladeleistung. Beim Laden pulsiert er und trägt einen Blitz. In der Seitenleiste kommt eine Karte dazu: Ladestand, Modus, Ziel, Restzeit, geladene kWh und ggf. der Vampir-Hinweis. Antippen öffnet die Tavascan-Seite. Im Bearbeiten-Modus lässt er sich an eine andere Stelle ziehen.

## 0.36.79
- Gerät tauschen jetzt auch in den Adapter-Einstellungen: Reiter „Allgemein“ → „Gerät getauscht“. Dort alte und neue Adresse eintragen und „Jetzt ersetzen“ drücken. Dashboard und Grundriss werden sofort angepasst, die geänderten Einstellungen erscheinen im Formular. Danach „Speichern und schließen“.

## 0.36.78
- Neu: Datenpunkt `dashboard.geraetTauschen`. Nach dem Tausch eines Geräts, z. B. eines neuen Zigbee-Sensors, trägst du dort „alte Adresse → neue Adresse“ ein. Der Adapter ersetzt die Adresse dann im Dashboard, im Grundriss und in den Adapter-Einstellungen und schreibt danach das Ergebnis in den Datenpunkt. Den vorherigen Stand hebt er in `dashboard.config_vorher` auf.

## 0.36.77
- Protokollstufe: Der Merker „schon einmal auf error gestellt“ lag in den Instanz-Einstellungen und ging beim Speichern der Einstellungen verloren. Dann stellte der Adapter die Stufe wieder auf „error“ und startete ein zweites Mal neu. Der Merker ist jetzt ein eigener Datenpunkt (`info.logStufeGesetzt`). Die Stufe, die du einstellst, bleibt erhalten.

## 0.36.76
- Wohnmobil-Wächter: „Zündung an“ allein gilt nicht mehr als Bewegung. Viele Tracker erkennen die Zündung an der Bordspannung, und Landstrom oder ein Solar-Ladegerät heben diese an. Das löste nach der Prüfzeit einen Fehlalarm aus, obwohl das Wohnmobil stand. Alarm gibt es jetzt nur noch bei mehr als 10 km/h oder wenn es sich weiter als den eingestellten Radius vom Abstellort entfernt (auch Abschleppen).

## 0.36.75
- Wohnmobil-Wächter: War der Alarm-Datenpunkt noch an, schickte jeder Neustart des Adapters sofort „Wohnmobil unterwegs“ mit dem aktuellen Standort, obwohl sich nichts bewegt hatte. Jetzt merkt er sich nach dem Neustart die Position und meldet nur, wenn sich das Wohnmobil wirklich bewegt.
- Wohnmobil-Wächter: Der Alarm geht jetzt auch aus, wenn die Position seit 10 Min unverändert ist und der Tracker frische Werte liefert, selbst wenn Zündung oder Bewegung im Tracker hängen bleiben.

## 0.36.74
- Tavascan: Neuer Datenpunkt `tavascan.hinweis`. Stellt der Vampir-Schutz evcc auf „Aus“, weil der Hausspeicher bei 15 % oder darunter liegt, steht unter den Modus-Knöpfen der Grund, z. B. „Vampir-Schutz: Hausspeicher 14 % – zurück auf PV ab 25 %“. Der Wert wird laufend aktualisiert. Der Hinweis verschwindet, sobald es wieder auf PV geht oder der Modus von Hand geändert wird.

## 0.36.73
- Zirkulation: Übersprungene Läufe des Zeitplans bzw. beim Heimkommen erscheinen in der Tagesliste mit Grund, z. B. „05:00 · Zeitplan · übersprungen (niemand zu Hause)“ oder „(Urlaubsmodus)“.

## 0.36.72
- Zirkulation: Neuer Datenpunkt `Heute_Liste` mit allen Läufen des Tages: Uhrzeit, Grund (Zeitplan, Taster, Dashboard, Heimkommen oder „Extern“ für Shelly-App bzw. Legionellenschutz) und Dauer. Im Dashboard steht die Liste in der Kachel „Heute“, das Neueste oben. So ist nachvollziehbar, welcher Lauf gezählt wurde.

## 0.36.71
- Grundriss: Der Lichtschein wurde auf den Raum begrenzt, dem die Lampe zugeordnet ist, auch wenn sie auf der Kante zum Nachbarraum stand. Er strahlte dann nur in eine Richtung. Jetzt zählt der Raum, in dem das Symbol tatsächlich steht. Durch offene Durchgänge (z. B. Wohnen/Essen) reicht das Licht in den verbundenen Raum, durch Wände und Türen nicht.

## 0.36.70
- Grundriss: Automatisch eingesetzte Sonos-Lautsprecher und der Dunstabzug kamen nach dem Herausnehmen beim nächsten Laden wieder. Jetzt merkt sich der Plan das Herausnehmen. Über „Hinzufügen“ lassen sie sich jederzeit wieder einsetzen.
- „Aus dem Plan nehmen“ auf einem zusätzlichen Symbol (Gerät#2) entfernt jetzt korrekt das ganze Gerät.

## 0.36.69
- Grundriss: Türen sahen geschlossen wie eine Lücke aus. Jetzt sind sie holzfarben: mit Türkontakt kräftiger (geschlossen) bzw. orange (offen), ohne Kontakt gedämpft. Öffnungen ab 2 m Breite gelten als Durchgang ohne Türblatt (z. B. Wohnen/Essen). Im Bearbeiten-Modus lässt sich eine Öffnung ohne Kontakt zwischen „Tür“ und „Durchgang“ umschalten.

## 0.36.68
- Grundriss: In der Kachel „Offen“ steht der Name in der ersten Zeile, Raum, Hinweis und Zeit darunter. Bisher brach der Name über vier Zeilen um, und die Zeit lief aus der Kachel. Ein vorangestelltes „Sensor“ entfällt. Raumnamen in den Raumkacheln werden nur noch so weit gekürzt, wie die Symbole Platz brauchen.

## 0.36.67
- Grundriss: Thermometer und sonstige Geräte sind in der Gesamtansicht ausgeblendet, die Temperatur steht ja unter dem Raumnamen. Beim Zoomen erscheinen sie mit ihrem Wert.
- Rauch-, CO- und Wassermelder werden als Melder erkannt. Der Wassermelder wurde bisher fälschlich als Thermometer gezeigt. Sie erscheinen nur bei Alarm, dann rot blinkend, und oben rechts steht eine rote Alarm-Kachel mit Melder und Raum.

## 0.36.66
- Grundriss: Das allgemeine Lautsprecher-Gerät „Sonos“ aus der Konfiguration wurde wie ein beliebiges Gerät behandelt und blieb immer sichtbar. Jetzt zählt es als Sonos: Der Player richtet sich nach dem Raum, in dem es steht (Wohnzimmer bzw. Küche). Es erscheint nur, wenn dort Musik läuft, mit Schallwellen, und langes Drücken öffnet die Lautstärke.

## 0.36.65
- Grundriss, Gesamtansicht: Ausgeschaltete Geräte werden nicht mehr als Punkt gezeigt, sondern ganz ausgeblendet. Sichtbar ist nur, was gerade an ist, offen ist oder läuft. Beim Zoomen erscheinen sie wieder, damit man sie einschalten kann.
- Sonos-Lautsprecher erscheinen nur, wenn Musik läuft, auch beim Zoomen.

## 0.36.64
- Grundriss: Der Lichtschein einer Lampe oder des Dunstabzugs bleibt in seinem Raum und scheint nicht mehr durch die Wände in den Nachbarraum.
- Bearbeiten: Für Lampen gibt es den Knopf „erhellt ganzen Raum“. So markierte Lampen, z. B. „Küche komplett“, lassen beim Einschalten den ganzen Raum hell leuchten statt eines einzelnen Lichtscheins.

## 0.36.63
- Grundriss, Dunstabzug: Wird automatisch in der Küche platziert und ist verschiebbar. Ist das Licht an, gibt es einen Lichtschein. Läuft der Lüfter, dreht sich das Symbol je nach Stufe schneller und Dampf steigt auf, darunter steht die Stufe. Erkennung wie auf der Startseite, über die Leistung und die Werte aus den Adapter-Einstellungen.
- Grundriss, Kaminofen: Flammen züngeln über dem Ofen, beim Glutabbrand nur eine kleine rote Glut, bei Übertemperatur rot pulsierend. Ein warmer Wärmeschein strahlt in den Raum, je heißer, desto größer und kräftiger. Darunter stehen Temperatur und Phase (z. B. „320 °C · Abbrand“). Ofentür offen: gestrichelter Rahmen. „Asche leeren“, wenn fällig.
- Die Dunstabzug-Erkennung ist jetzt eine gemeinsame Funktion für Startseite und Grundriss.

## 0.36.62
- Grundriss, Gesamtansicht: Symbole sind kleiner. Was aus ist (Lampe, Steckdose, Melder, Sonos, Fernseher), erscheint nur als kleiner Punkt. Aktives zeigt das volle Symbol.
- Zoomen: Ab etwa 1,6-fach erscheinen alle Symbole voll und mit Namen. Die Symbole wachsen beim Zoomen nicht mit.
- Lichtschein an der Stelle jeder eingeschalteten Lampe, Größe und Stärke nach Helligkeit. Der Raum selbst leuchtet dann nur noch leicht.
- Sonos: Die Lautsprecher aus der Sonos-Einstellung werden automatisch dem passenden Raum zugeordnet (Küche → Kochen, Wohnzimmer → Wohnen). Spielt Musik, gehen Schallwellen vom Symbol aus. Rechts erscheint die Kachel „Musik“ mit Cover, Titel, Pause und Weiter. Tippen öffnet Sonos, langes Drücken die Lautstärke.
- Fernseher an: bläuliches Flimmern im Raum. Tippen öffnet das TV-Programm.
- Bearbeiten: „weiteres Symbol“ setzt dasselbe Gerät mehrfach, z. B. eine Lampe mit zwei Auslässen oder Sonos aus Subwoofer und zwei Boxen. Alle Symbole schalten gemeinsam, gezählt wird das Gerät einmal.
- An/aus wird zuverlässiger erkannt, wenn die Kachel einen ganzen Satz anzeigt, z. B. „Fernseher Wohnzimmer eingeschaltet“.

## 0.36.61
- Grundriss: Beim Öffnen des Reiters ist immer das Erdgeschoss gewählt. Bisher blieb das zuletzt gewählte Geschoss stehen.

## 0.36.60
- Grundriss, Bearbeiten: Neuer Knopf „Symbol ausblenden“ bzw. „Symbol einblenden“ für ein gewähltes Gerät. Das Symbol verschwindet aus dem Plan, das Gerät bleibt aber dem Raum zugeordnet und liefert weiter Raumtemperatur, Wärmekarte und die Warnung „Fenster offen + Heizung“. Im Bearbeiten-Modus erscheinen ausgeblendete Symbole blass.

## 0.36.59
- Handy-Startseite: Kachel „Abfall“ mit den nächsten zwei Abholungen, Tonne in ihrer Farbe, Datum und „heute / morgen / in X Tagen“. Ist eine Abholung heute oder morgen, ist sie gelb hervorgehoben. Antippen öffnet den ganzen Abfallkalender. Zu sehen zu Hause und unterwegs.

## 0.36.58
- Wärmekarte: Ein Raum ohne eigenes Thermometer übernimmt die Temperatur des Nachbarraums, mit dem er über den breitesten offenen Durchgang ohne Türkontakt verbunden ist. Der Durchgang wird mitgefärbt. So erscheinen Wohnen und Essen als ein Raum.

## 0.36.57
- Grundriss, Tag: Das Haus wirft einen weichen Schatten auf die sonnenabgewandte Seite. Er wandert mit der Sonne und ist mittags kurz, abends lang. Fenster auf der Sonnenseite glänzen hellblau.
- Grundriss, Nacht: Aus beleuchteten Räumen fällt warmes Licht durch die Fenster nach draußen, bei geschlossenem Rollo schwächer. Außenlampen (z. B. Eingang) leuchten ihre Fläche aus. Im Hintergrund erscheint ein schwacher Sternenhimmel.
- Farben wechseln weich mit der Sonnenhöhe von Nacht über Dämmerung zu Tag, statt hart umzuschalten.

## 0.36.56
- Grundriss: Die Sonnen- bzw. Mondanzeige oben links ist entfernt. Die Farben nach Tageszeit und das einfallende Sonnenlicht bleiben.

## 0.36.55
- Grundriss: Zoomen mit zwei Fingern, mit dem Mausrad oder mit den Knöpfen unten rechts (+, −, Einpassen), bis vierfach. Vergrößert lässt sich der Plan mit einem Finger verschieben. Nach dem Verschieben schaltet der Finger nichts versehentlich. Zoom und Ausschnitt bleiben beim Wechsel der Geschosse gleich.

## 0.36.54
- Grundriss: Alle Geschosse haben denselben Maßstab und dieselbe Lage, beim Umschalten springt nichts mehr.
- Sonnenlicht fällt tagsüber von der Seite ein, auf der die Sonne gerade steht. Standard-Ausrichtung: Terrasse nach Südwest, abgeleitet aus der Dachausrichtung der PV (45° / −135°). Unter „Plan bearbeiten“ → „Ausrichtung“ änderbar.
- Wärmekarte (Knopf oben): Räume werden nach Temperatur gefärbt, unter 20,5 °C blau, darüber rot, je stärker, desto größer der Abstand.
- Fenster offen und Heizung im selben Raum an (Ventil > 3 % oder Soll über Ist): Der Raum blinkt rot, in „Offen“ steht „Heizung läuft!“.
- Rollos als Lamellen über Fenster bzw. Tür, je weiter zu, desto deutlicher. Ist das Fenster offen, bleibt es rot.
- Langes Drücken auf eine dimmbare Lampe öffnet einen Helligkeitsschieber. Ist die Lampe aus, wird sie dabei eingeschaltet.
- Haushaltsgeräte (Waschmaschine, Trockner, Spülmaschine, Kaffeemaschine) als Symbol: Läuft eins, dreht sich ein Ring um das Symbol, darunter steht die Restzeit bzw. Laufzeit. Ist es fertig, leuchtet es grün. Sie lassen sich über „Hinzufügen“ platzieren.
- Klingel: Die Haustür blinkt gelb, und rechts erscheint „Es klingelt an der Haustür“.

## 0.36.53
- Grundriss nach Tageszeit: Tags ist der Plan heller und warm, in der Morgen- und Abenddämmerung orange-violett getönt, nachts dunkelblau. Oben links steht die Sonne auf ihrem Tagesbogen mit Sonnenuntergang, nachts der Mond in der aktuellen Phase mit funkelnden Sternen und der Zeit des Sonnenaufgangs. Gerechnet wird mit dem Standort aus den ioBroker-Systemeinstellungen.
- Raumleuchten nach Helligkeit: Gedimmte Lampen leuchten schwächer, z. B. glimmt der Gang OG mit 8 % bei Bewegung nur leicht, mit 50 % per Schalter deutlich. Bei Shelly-Dimmern zählt auch der echte Schaltzustand, nicht nur der Schalter aus Jarvis.
- Licht über die Treppe: Brennt im Treppenraum eines Geschosses Licht, scheint es im Geschoss darüber bzw. darunter leicht über die Treppe herein, je nach Helligkeit.

## 0.36.52
- Grundriss: Nach dem Umschalten zwischen Keller, Erdgeschoss und Obergeschoss aktualisierten die vorher gezeigten Geschosse weiter dieselbe rechte Leiste. Die Kacheln und Werte wechselten dadurch ständig zwischen den Geschossen hin und her. Jetzt aktualisiert nur noch das angezeigte Geschoss.

## 0.36.51
- Grundriss: Die rechte Leiste wurde bei jedem eingehenden Messwert neu aufgebaut, auch wenn sich an der Anzeige nichts änderte, z. B. bei der Leistung einer Steckdose. Dadurch sprang und flackerte sie ständig. Jetzt wird sie nur neu gezeichnet, wenn sich ein angezeigter Wert wirklich ändert, höchstens alle 0,4 s.

## 0.36.50
- Grundriss: Bei jeder Änderung bleibt der vorherige Plan im Datenpunkt `dashboard.grundriss_vorher` erhalten. Zum Wiederherstellen den Wert zurück nach `dashboard.grundriss` kopieren.

## 0.36.49
- Tavascan: Die Telegram-Meldung „ausgesteckt“ mit der Zusammenfassung kommt jetzt gleich nach der Bestätigung (1 Min). Bisher kam sie erst nach der Standby-Verzögerung (5 Min), und ein Adapter-Neustart in dieser Zeit, z. B. durch ein Update, hat sie verschluckt.
- Tavascan: Der Adapter merkt sich, ob das Auto angesteckt ist (`tavascan.angesteckt`). Wird es während eines Neustarts ausgesteckt, kommt die Meldung danach mit dem Hinweis „während eines Adapter-Neustarts“, genau einmal.

## 0.36.48
- Grundriss: Steckdosen und Schalter hatten ein festes, durchgestrichenes Symbol. Jetzt leuchten sie grün, wenn sie an sind, und zeigen darunter die momentane Leistung (z. B. „45 W“). Ein Tipp schaltet sie.

## 0.36.47
- Grundriss: Schornsteine (`kamine` im Plan) werden als Mauerblock mit zwei Zügen gezeichnet, wie im Bauplan.

## 0.36.46
- Grundriss: Unter den Raumnamen erscheint kein Bewegungssymbol mehr. Bewegung zeigen nur noch die einzelnen Melder an ihrem Platz.

## 0.36.45
- Grundriss: Ein JSON mit `"ergaenzen": true` fügt nur die mitgeschickten Geschosse hinzu bzw. ersetzt gleichnamige. Der übrige Plan mit allen Positionen bleibt erhalten. Die Geschosse werden nach Ebene sortiert (Keller, Erdgeschoss, Obergeschoss).
- Bearbeiten-Modus: Räume antippen und umbenennen. Neue Geräte aus „Hinzufügen“ landen im gewählten Raum.

## 0.36.44
- Grundriss: Hat ein Raum kein Thermometer bzw. keine Heizung, kommt die Temperatur von einem anderen Gerät im Raum, das sie misst, z. B. dem Bewegungsmelder im Vorhaus. Sie erscheint im Plan und in der Raumkachel.

## 0.36.43
- Grundriss: Unter dem Raumnamen erscheint kein Sammelsymbol für Bewegung mehr, wenn der Bewegungsmelder im Raum platziert ist. Dasselbe gilt fürs Licht, wenn die Lampen platziert sind. Die Symbole an ihrem Platz zeigen den Zustand selbst.

## 0.36.42
- Grundriss: Lampen mit mehreren Kanälen in einem Gerät (z. B. „Licht WC“ mit Decke und Spiegel) bekommen je Kanal ein eigenes Symbol. Jedes lässt sich einzeln platzieren und schalten und steht einzeln in der Liste „Licht an“.

## 0.36.41
- Grundriss: neuer Knopf „Plan bearbeiten“ (mit PIN, falls gesetzt). Geräte, Fenster, Türen und Objekte lassen sich mit dem Finger verschieben. Ein Gerät, das in einen anderen Raum gezogen wird, gehört danach dorthin. Fenster und Türen kann man breiter, schmaler oder gedreht machen, löschen und ihnen Kontakt und Rollo zuordnen. Neue Geräte, Fenster und Türen lassen sich hinzufügen. „Speichern“ schreibt den Plan in dashboard.grundriss.
- Platzierte Geräte erscheinen im Plan als Symbol: Lampen leuchten, wenn sie an sind, und schalten per Tippen. Temperaturfühler zeigen ihren Wert. Andere Geräte öffnen per Tippen ihre Werte.

## 0.36.40
- Grundriss: Objekte im Plan, z. B. der Kaminofen. Er hat ein eigenes Symbol, glüht orange, sobald die Brennraumtemperatur über der Schwelle liegt, und zeigt die Temperatur an. Antippen öffnet das Gerät.

## 0.36.39
- Grundriss: Die rechte Seite besteht jetzt aus Kacheln im Stil des übrigen Dashboards. Oben stehen drei Zähler (Licht an, Offen, Bewegung), die farbig werden, wenn etwas zutrifft. Offene Fenster und Türen stehen mit Raum und „seit …“ darunter. Dazu kommen Raumkacheln mit Temperatur und Symbolen (warm getönt bei Licht, antippen öffnet den Raum) und die Liste der Lichter, die an sind.

## 0.36.38
- Grundriss: Licht an/aus, offen/zu und Bewegung werden genau wie in den Kacheln gelesen. Er nimmt denselben Hauptwert, denselben Anzeige-Text (z. B. „Offen“, „Gekippt“, auch Vergleiche wie „>0“) und dasselbe Symbol. Was eine Kachel richtig zeigt, zeigt damit auch der Plan richtig.

## 0.36.37
- Grundriss: Ob ein Fenster, eine Tür oder ein Tor offen ist, richtet sich jetzt nach dem Anzeige-Text der Kachel („Offen“, „Gekippt“, „Geschlossen“). Das Garagentor meldet 1 für geschlossen und wurde deshalb fälschlich als offen gezeigt.

## 0.36.36
- Neu (Test): Reiter „Grundriss“. Er zeigt die Räume mit Licht (Raum leuchtet), offenen Fenstern und Türen (rot), Bewegung und Temperatur. Rollos färben das Fenster dunkel. Antippen eines Raums zeigt alle seine Geräte zum Schalten. Rechts stehen Listen „Licht an“, „Offen“ und „Bewegung“.
- Der Plan liegt nur in ioBroker im Datenpunkt `smarthome-dashboard.0.dashboard.grundriss` (JSON) und nicht im Adapter. Ist er leer, gibt es keinen Reiter.

## 0.36.35
- Strom heute: Der Verlauf hat jetzt eine Skala in kW mit Hilfslinien (Schritte 0,5 / 1 / 2 / 5 kW, je nach Höhe). Rechts unten steht zusätzlich die Spitze des Hausverbrauchs mit Uhrzeit, z. B. „Spitze Haus 2,3 kW um 8:25 · Sonne 0,0 kW“.

## 0.36.34
- Tavascan: Bei niedrigem Fenster (PC) wurde der Bereich des Laderings zusammengedrückt, der Ring selbst blieb aber 200 px hoch und ragte in die Modus-Knöpfe. Jetzt skaliert der Ring mit, und zur Knopfleiste bleibt Abstand. „Ladeziel …“ steht innerhalb des Rings.

## 0.36.33
- Verbrauch (Strom seit …): „davon aus Sonne“ bzw. „davon Sonne · Akku“ wurde aus Hausverbrauch minus Netzbezug berechnet. Der Hausverbrauch des Speichers enthält die Wallbox nicht. Wurde das Auto geladen, ergab das 0 %. Jetzt dient der Gesamtverbrauch aus der Energiebilanz als Basis (Sonne + Bezug + Akku entladen − Einspeisung − Akku geladen). Der Datenpunkt „Akku geladen heute“ wird automatisch ergänzt.

## 0.36.32
- Haustür live: Der Ton-Knopf meldet nach dem Einschalten, ob es klappt: „Ton“ (läuft), „Ton nicht erreichbar“ (keine Verbindung zum Ton der Doorbird) oder „Ton blockiert“ (der Browser bzw. Fully lässt das Abspielen nicht zu).

## 0.36.31
- Haustür live: Ein neuer Knopf „Nachtlicht“ schaltet das Infrarot-Licht der Doorbird ein (`light-on.cgi`). Die Doorbird-Schnittstelle kennt weder Ausschalten noch eine Zustandsabfrage, und die Doorbird schaltet das Licht nach 3 Minuten selbst aus. So lange zeigt der Knopf einen Countdown. Erneutes Tippen startet die 3 Minuten neu. Der Knopf „Licht“ schaltet weiter das Außenlicht.

## 0.36.30
- Haustür live: Der Licht-Knopf löste bisher das Doorbird-Licht aus (`light-on.cgi`). Das ist nur ein Impuls ohne Zustand und lässt sich nicht ausschalten. Jetzt schaltet der Knopf das **Außenlicht an der Haustür** (aus der Haustür-Lichtliste: Licht mit „außen“ im Namen bzw. ohne Bewegungsmelder, oder eigene Angabe `egLicht`) ein und aus. Er zeigt dessen echten Zustand, auch wenn das Licht per App, Schalter oder Automatik geschaltet wird. Der Adapter meldet den Datenpunkt über `/status` des Livebild-Dienstes.

## 0.36.29
- Hausspeicher-Seite: Die Autarkie wurde als 1 − Netzbezug ÷ Hausverbrauch berechnet. Der Hausverbrauch des E3DC enthält die Wallbox aber nicht. Wurde das Auto geladen, war der Bezug größer als der Hausverbrauch, und die Autarkie stand auf 0 %. Jetzt dient der Gesamtverbrauch aus der Energiebilanz als Basis (PV + Bezug + Akku entladen − Einspeisung − Akku geladen).

## 0.36.28
- Steckdosen: Die Leistung erscheint erst, wenn nach dem Einschalten ein neuer Messwert gekommen ist. Tasmota/Sonoff meldet die Leistung standardmäßig nur alle 5 Minuten (TelePeriod). Bis dahin stand „an · 0 W“ aus der Zeit vor dem Einschalten.

## 0.36.27
- tado (Raumklima): Der tado-Adapter aktualisiert `Home.state.presence` nur selten. Deshalb stand dort „abwesend“, obwohl die tado-App längst „Home“ zeigte. Im Automatik-Modus leitet das Dashboard den Zustand jetzt aus den Handys mit Geofencing ab (`Mobile_Devices.*.location.atHome`): Ist eines zu Hause, gilt „zu Hause“. Ist der Zustand von Hand festgelegt, zählt weiter der Wert von tado.
- Steckdosen: Die Leistung erscheint nur noch bei eingeschalteter Steckdose. Ausgeschaltete Sonoffs melden oft noch den letzten Messwert, das führte zu „aus · 8 W“.

## 0.36.26
- tado (Raumklima): Der Schalter Zuhause/Abwesend/Automatisch berücksichtigt jetzt `presenceLocked`. Ist der Zustand nicht von Hand festgelegt, ist „Automatisch“ markiert und zeigt, was tado erkennt (z. B. „Automatisch · zu Hause“). Nur wenn von Hand festgelegt, ist „Zuhause“ bzw. „Abwesend“ markiert. Bisher war bei Geofencing immer „Zuhause“ oder „Abwesend“ markiert, und es sah aus, als sei das fest eingestellt.

## 0.36.25
- Heizung am Handy: Die vier Temperatur-Kacheln stehen 2 × 2 statt nebeneinander, dadurch überlappen die Werte nicht mehr. Die Raumliste bricht nicht mehr um, Ist- und Sollwert stehen in einer Zeile.
- Heizung: tado meldet Sollwerte teils krumm (z. B. 16,82 °C). Sie werden jetzt auf 0,5 °C gerundet angezeigt.

## 0.36.24
- Steckdosen: Ist bei einer Steckdose kein Leistungs-Datenpunkt hinterlegt, ergänzt das Dashboard ihn automatisch: bei Sonoff/Tasmota `…ENERGY_Power`, bei Shelly `…Relay0.Power`. So zeigt z. B. der Christbaum (Gosund SP211) jetzt seine Leistung. Gibt es den Datenpunkt nicht (Gerät ohne Messung), bleibt die Anzeige leer.

## 0.36.23
- Steckdosen mit mehreren Kanälen (z. B. Sonoff mit 2 Relais), die bisher über eine ioBroker-Szene geschaltet wurden, schaltet das Dashboard jetzt direkt: Kanal 1 ist der Schalter, die weiteren Kanäle werden mitgeschaltet. Die Umstellung passiert automatisch beim Laden, ein neuer Import ist nicht nötig. Neu ist dafür die Eigenschaft `mit` an einem Datenpunkt (Liste von Datenpunkten, die mitgeschaltet werden).

## 0.36.22
- Licht-Seite (und Gerätelisten): Steckdosen mit Strommessung (Datenpunkt `powerMeter`) zeigen unter dem Namen die momentane Leistung, z. B. „an · 135 W“ bzw. ab 1000 W in kW. Ist die Steckdose aus und zieht nichts, bleibt es bei „aus“.

## 0.36.21
- Startseite: In „Heute & Morgen“ steht bei der Zirkulation kein „aus“ mehr. Läuft sie, ist die Zeile hervorgehoben und zeigt „an“.

## 0.36.20
- Einstellungen: Die unteren Abschnitte (Adresse des Web-Adapters, Abstand auf der Licht-Seite, Zurück zur Startseite, Versionsnummer) waren noch eingerückt. Jetzt stehen sie bündig mit dem Rest.

## 0.36.19
- Einstellungen (Zahnrad): Der Inhalt hat jetzt rundherum Abstand. Text und Knöpfe kleben nicht mehr am linken Rand und an der Scrollleiste.

## 0.36.18
- Telefon & Netz: Die Anrufliste startet beim Öffnen immer mit „Alle“ statt mit „Verpasst“.

## 0.36.17
- Heizung: Die Raumliste nutzt den freien Platz der Karte. Ist Platz da (Tablet), werden Zeilen und Schrift größer. Ist es eng (PC mit niedrigem Fenster), bleibt sie kompakt. Gescrollt werden muss nie.

## 0.36.16
- Heizung: Die Raumliste zeigt wieder alle Räume, aber kompakter. Der Knopf „Räume einstellen“ entfällt. Ein Tipp auf die Raumliste öffnet die tado-Steuerung, oben rechts weist „Einstellen ›“ darauf hin. Passt auf Tablet und PC ohne Scrollen.

## 0.36.15
- Heizung: Die Raumliste im Heizkreis zeigt nur noch Räume mit Wärmeanforderung (höchstens 4) und Räume mit offenem Fenster. Der Rest steht in einer Zeile („4 Räume ohne Wärmebedarf“). Der erklärende Hinweis entfällt. Damit passt die Karte auf Tablet und PC ohne Scrollen. Alle Räume sind über „Räume einstellen“ bzw. einen Tipp auf die Liste erreichbar.

## 0.36.14
- Heizung: Durch die neue Raumliste rutschte der Knopf zur tado-Steuerung am Tablet unter den sichtbaren Rand. Jetzt steht er als „Räume einstellen“ direkt unter den Temperaturen. Auch ein Tipp auf die Raumliste öffnet die Steuerung. Die Karte lässt sich scrollen, falls sie nicht ganz passt.

## 0.36.13
- Heizung: In der Kachel „Räume“ stehen kältester und wärmster Raum jetzt in zwei Zeilen (↓ kältester, ↑ wärmster), damit die Namen nicht mehr abgeschnitten werden.

## 0.36.12
- Heizung (tado regelt): Die Kachel „Raum“ zeigte die Raumtemperatur der Viessmann. Unklar war, zu welchem Raum sie gehört, und für die Regelung ist sie ohne Bedeutung. Jetzt heißt die Kachel „Räume“ und zeigt den kältesten bis wärmsten Raum laut tado (z. B. „17–23,4°“), darunter die beiden Raumnamen.

## 0.36.11
- Heizung: Regelt tado den Kessel, ist die Heizkennlinie der Viessmann ohne Wirkung. Der Heizkreis zeigt deshalb statt der Kurve eine Liste aller tado-Räume mit Ist- und Solltemperatur, Heizleistung in Prozent und offenen Fenstern, sortiert nach Wärmeanforderung. Oben steht „tado regelt · X heizen“. Die Soll-Werte der Viessmann (Vorlauf, Kessel, Raum) sind ausgeblendet. Abschaltbar mit `tadoRegelt: false` in der Widget-Konfiguration.

## 0.36.10
- Systemzustand: Zigbee2MQTT lässt „available“ manchmal auf false stehen, obwohl das Gerät weiter Werte schickt. Kam nach dem Ausfall noch ein Wert an, gilt das Gerät jetzt als erreichbar und wird nicht gemeldet. Ein Hinweis steht einmal im Log.

## 0.36.9
- Der Reiter „Ladestand Wohnmobil“ heißt jetzt „Dashboard Wohnmobil“. Die Umbenennung passiert automatisch beim Laden, ein neuer Import ist nicht nötig. Hast du den Reiter selbst umbenannt, bleibt dein Name.

## 0.36.8
- Kaminofen: Ein Tipp auf den Verlauf öffnet ihn formatfüllend, auf Handy und Tablet. Mit X oder Esc wird er geschlossen. Im Vollbild sind alle Beschriftungen sichtbar.
- Kaminofen: Die Marken „Letzte Möglichkeit“ wurden wegen einer doppelt belegten CSS-Klasse über die ganze Höhe gestreckt (lange rote Striche bis unter den Verlauf). Behoben.
- Kaminofen: Marken am rechten Rand (nach links geklappt) überlappen nicht mehr.

## 0.36.7
- Kaminofen: Der Anheiz-Balken erscheint auch dann, wenn der Ofen keinen Prozentwert schickt, z. B. nach dem Nachlegen. Dann läuft der Balken durch und zeigt „seit … Min“ seit Beginn der Anheizphase.
- Kaminofen: Die Ereignis-Marken im Verlauf richten sich nach der echten Breite. Am Handy erscheinen nur Symbole, gleiche Ereignisse kurz hintereinander werden zusammengefasst (×2). Was nicht mehr passt, entfällt, statt zu überlappen.

## 0.36.6
- Tavascan: Das Winter-Nachladen griff nur in den evcc-Modi „pv“ und „minpv“. Jetzt greift es in jedem Modus außer „Aus“ und „Sofort“.
- Tavascan: Nach dem Start steht im Log eine Zeile „Start-Prüfung“ mit Ladestand (evcc und VW-Cloud), Modus, Limit und Ladezustand. Liegt der Ladestand unter der Reserve und wird trotzdem nicht nachgeladen, steht der Grund im Log.

## 0.36.5
- Systemzustand: Die Wartezeit zählt jetzt ab dem Zeitpunkt, an dem das Gerät ausgefallen ist (letzte Änderung des Datenpunkts). Bisher galt der Start des Adapters. Nach einem Neustart oder Update erscheinen Geräte, die schon länger offline sind, deshalb sofort wieder, statt 10 Minuten zu fehlen.
- Anwesenheit: Bisher galt die Handy-App nach ihrer letzten Meldung noch 25 Minuten als „im Heim-WLAN“. Hat sie sich jetzt seit über 15 Minuten nicht gemeldet, sehen weder UniFi noch die Fritzbox das Handy und meldet tado „unterwegs“, zählt sie nicht mehr. Die tado-Bedingung schützt die Nacht: Dann schläft das Handy, und die App ist still, aber tado meldet „zu Hause“. Wer weggeht, ohne dass die App „verlassen“ meldet, wird so früher als unterwegs erkannt.
- Anwesenheit: Meldet sich die App nach einer Pause wieder aus dem Heim-WLAN, wird sofort geprüft statt erst beim nächsten Takt.
- Personen-Seite: „zuletzt bestätigt“ zeigt bei der App die Zeit ihrer letzten echten Meldung. „Entfernung (tado)“ zeigt tados eigenen Wert statt des Gesamtergebnisses. Bisher stand dort „im Haus“, während tado „unterwegs“ meldete.
- Tavascan: Ist das Auto angesteckt, lädt aber nicht, galt bisher nur der evcc-Wert. evcc fragt das Auto dann aber nicht ab, deshalb ging der Standverlust verloren (z. B. 50 % angezeigt, tatsächlich 45 %). Jetzt gilt der neuere Wert aus der VW-Cloud. Beim Laden bleibt evcc maßgeblich.
- Tavascan: Die Winter-Reserve wurde bisher nur direkt nach dem Anstecken geprüft. Nach einer Fahrt liefern Tibber und evcc dann oft noch den alten Wert von vor der Fahrt. Kommt danach der echte, niedrigere Wert (oder fällt der Ladestand durch Standverlust) unter die Reserve (mindestens 3 % darunter, z. B. 45 % bei 50 % Reserve), startet jetzt die Zwangsladung auf die Reserve, mit Telegram-Nachricht. Die Modi „Aus“ und „Sofort“ bleiben unangetastet.

## 0.36.4
- Dunstabzug: Neu im Reiter „Kaminofen“ ist der Abschnitt „Dunstabzug: Stufen-Erkennung“. Dort trägst du die Leistung von Stufe 1–3 und Booster (jeweils ohne Licht) sowie die Leistung des Lichts selbst ein. Das Dashboard übernimmt die Werte nach dem Speichern sofort. Leere Felder behalten die Standardwerte (97/120/142/196 W, Licht 9 W).

## 0.36.3
- Dunstabzug: Das Licht wird jetzt auch erkannt, wenn die Leistung stark schwankt (bei Stufe 1 + Licht 101–108 W, das Licht selbst braucht nur ≈ 9 W). Maßgeblich ist der Mittelwert der letzten 40 Sekunden statt einzelner Messwerte. Die Anzeige wechselt dadurch nach etwa 15–30 Sekunden und springt nicht mehr hin und her. Stufenwechsel erscheinen weiterhin sofort.

## 0.36.2
- Systemzustand: Ausgeblendete Meldungen verschwinden sofort aus der oberen Liste und zählen nicht mehr bei der Zahl am Warnsymbol. Das Dashboard filtert sie jetzt selbst, auch wenn der Adapter sie noch mitliefert.

## 0.36.1
- Wohnmobil-Seite: Zeile „Wächter“ mit dem Knopf „Werkstatt“ erscheint jetzt (die Datenpunkte des Wächters wurden vom Dashboard nicht abonniert).
- Neu: Systemzustand (lib/systemzustand.js). Oben im Dashboard erscheint ein Warnsymbol mit Zahl, wenn länger als 10 Min eine Adapter-Instanz nicht läuft bzw. keine Verbindung hat, ein Shelly oder Sonoff offline ist, ein Zigbee-Gerät nicht erreichbar ist oder die Tedee-Bridge fehlt. Dazu kommen Bluetooth-Kontakte nach 48 Std und der Wohnmobil-Tracker nach 26 Std ohne Meldung. Antippen zeigt die Liste mit Gerätenamen. Es gibt keine Nachrichten, die Einstellungen stehen im Reiter „Adapter-Wächter“.
- Systemzustand: Jede Meldung hat einen Knopf „Ausblenden“, z. B. für ein absichtlich ausgestecktes Gerät oder einen Schalter ohne Batterie, der sich nur beim Drücken meldet. Ausgeblendetes steht unten im Fenster und lässt sich mit „Wieder anzeigen“ zurückholen (Datenpunkt system.ausgeblendet).
- Flache PC-Fenster (niedriger als ein Wandtablet, z. B. Browser mit Lesezeichenleiste): Die Seiten rechnen mit mindestens 700 px Höhe und lassen sich scrollen, statt Kacheln wie „Geräte“ zusammenzuquetschen.

## 0.36.0
- Neu: Wohnmobil-Wächter (lib/womowaechter.js, Reiter „Wohnmobil“). Regel 1: Steht das Wohnmobil zu Hause und keine der eingetragenen Personen ist daheim, kann es keiner von ihnen fahren, deshalb kommt sofort ALARM. Regel 2: Sind alle eingetragenen Personen zu Hause, darf sich das Wohnmobil nicht bewegen, sonst gilt es als gestohlen.
- Als Bewegung zählen Zündung an, mehr als 10 km/h oder mehr als 300 m vom Abstellort, auch Abschleppen ohne Zündung.
- Bei Regel 2 wartet der Wächter nach der ersten Bewegung die Prüfzeit ab (Standard 20 Min), weil die Anwesenheit „weg“ verzögert meldet. Ist dann noch jeder zu Hause, geht ein ALARM per Telegram an die Familiengruppe, mit Kartenlink und danach alle 3 Min mit dem Standort, bis das Wohnmobil 10 Min steht. Ist jemand unterwegs, gilt es als eigene Fahrt.
- Einzige Ausnahme ist „Werkstatt“, im Dashboard auf der Wohnmobil-Seite oder per Knopf in der Alarm-Nachricht. Danach wird der Wächter erst am neuen Abstellort wieder scharf.
- Meldet sich der Tracker länger als 24 Stunden nicht, kommt eine Warnung.
- Ist „Werkstatt“ seit 3 Tagen an und das Wohnmobil steht wieder zu Hause, kommt einmal täglich eine Erinnerung mit dem Knopf „Werkstatt beenden“.

## 0.35.5
- Lichtseite: beginnt direkt unter den Unterreitern statt mittig, die Kacheln nutzen den gewonnenen Platz.
- Kaminofen: Der Adapter schreibt je Brand den stärksten und mittleren Kaminzug sowie die mittlere Außentemperatur mit (Quelle im Reiter „Daten“, leer = Außenfühler der Fensterheizung). Die Statistik zeigt sie unter „Letzte Brände“, Zug über 20 Pa farbig.
- Kaminofen: Luftschieber bei 0 % wird als „zu – geschlossen“ angezeigt.
- Fensterheizung Wohnzimmer: Wird die Heizung wieder eingeschaltet, weil der Ofen abgekühlt ist, lautet die Telegram-Meldung jetzt „🔥 Kaminofen abgekühlt – Heizung Wohnzimmer wieder an“. Die Fenster-Meldung kommt nur noch, wenn wirklich das Fenster bzw. die Tür offen war.

## 0.35.4
- Handy-Startseite: Die Anwesenheit (R/M/T) steht auch in der Ansicht „zu Hause“ oben und lässt sich antippen.

## 0.35.3
- Handy-Startseite: Antippen von R/M/T öffnet die Anwesenheits-Details mit allen Quellen (wie am Wandtablet).

## 0.35.2
- Handy-App: Ein von der App eingeschalteter WireGuard-Tunnel geht wieder aus, wenn die App geschlossen wird (wegwischen/zurück) oder länger als 1 Minute im Hintergrund ist.
- Handy-Startseite: wechselt sofort zwischen „zu Hause“ und „unterwegs“, sobald das WLAN kommt oder geht – die App meldet das direkt ans Dashboard, statt auf die (absichtlich verzögerte) Anwesenheit zu warten.

## 0.35.1
- Handy-App: WireGuard wird zu Hause wieder ausgeschaltet. Solange der Tunnel läuft, lässt Android keine direkte Prüfung übers WLAN zu – die App schaltet ihn deshalb bei passendem WLAN probeweise aus und prüft dann direkt (bei fremdem WLAN sofort wieder an).
- Der Anwesenheitsdienst macht diesen Abgleich auch automatisch beim Heimkommen ins WLAN, ohne dass die App geöffnet wird.
- Neue Zeile „WireGuard: …“ in den App-Einstellungen zeigt, was zuletzt passiert ist.

## 0.35.0
- Kaminofen: Karte auf der Startseite und am Handy, solange er brennt.
- Wohnzimmer-Temperatur und tado-Heizung auf der Ofenseite.
- Abbrand-Statistik mit Asche-Erinnerung.
- Anheizen/Nachlegen/Tür als Marken im Verlauf und Linie bei Tmax.
- Zug-Tipp aus Wetter und gemessenem Kaminzug.
- Adapter zeichnet Brände, Ofen-Ereignisse und den Asche-Zähler auf (0_userdata.0.Kaminofen.Braende / Ereignisse / Asche_Geleert).

## 0.34.2

- Kaminofen: Phase direkt vom fire+ – aus der LED-Farbe (Grün blinkt = Anheizen mit Fortschritt in %, Grün = Regelbetrieb, Gelb = Holz nachlegen, Violett = Gluterhaltung, Orange = Glutabbrand). Fehlercodes des fire+ werden im Klartext angezeigt (bisher fälschlich als „Gluterhaltung“). Anheiz-Fortschritt aus parser.0.Anheizen (Item 11).
- Kaminofen: Stufe (Eco/Mitte/Power), Abbrand-Modus, fire+ PUK, Bedienart und empfohlene Holzauflage laut fire+-Bedienseite.
- Kaminofen: Hinweis „Ofentür offen“, Übertemperatur nach der fire+-Grenze (Tmax), Betriebsstunden.

## 0.34.1

- Eingebettete Seiten (z. B. evcc) werden unter den Unterreitern im selben Verhältnis verkleinert, damit sie ganz in die Kachel passen – auch wenn ein eigener Zoom eingestellt ist.

## 0.34.0

- Seiten unter den Unterreitern passen wieder ohne Verschieben aufs Tablet (Verbrauch, Wohnmobil, Kaminofen, Haustür; evcc wird auf 85 % verkleinert). PV-Prognose-Balken nutzen die ganze Höhe. Zählerstand Wasser mit Uhrzeit der Ablesung. App: WireGuard unterwegs beim Öffnen automatisch einschalten.

## 0.33.0

- Doorbird ohne App: Beim Klingeln zeigt das Dashboard das Livebild im Vollbild – mit Ton, Licht und Tür öffnen (über Tedee bzw. das Doorbird-Relais). Der Adapter reicht Bild und Ton weiter, die Zugangsdaten bleiben verschlüsselt im Adapter. Auf der Haustürseite gibt es einen Knopf „Live“. Beim Klingeln ist der Ton gleich an (falls der Browser es zulässt, sonst blinkt „Ton antippen“).

## 0.32.0

- Tablet/PC: 6 Hauptreiter (Start, Licht & Rollos, Klima, Energie, Unterwegs, Haustür) mit Unterreitern – die bisherigen Seiten werden automatisch nach Inhalt einsortiert. Ruhige Farbwelt auf allen Seiten: kräftige Farben gedämpft, Rot bleibt für echte Probleme und den Netzbezug. Abschaltbar mit "reiterGruppen": false in der Dashboard-Konfiguration.

## 0.31.2

- Startseite: Das Haus-Symbol steht fest im oberen Drittel der Karte und wandert nicht mehr, wenn ein Fenster aufgeht (nur bei sehr vielen offenen Fenstern rückt es nach oben). „Haustür aufgesperrt“ wird auf dem Tablet nicht mehr angezeigt. Energieseite neu: dezente Farben (nur das Netz kräftig), im Haus steht die Herkunft des Stroms, Kacheln mit „jetzt“, Tagesbilanz als zwei Balken („Woher kam der Strom?“ / „Wohin ging er?“), PV-Prognose für 5 Tage als Balken und Stromkosten heute.

## 0.31.1

- Anwesenheit: Die Kachel „Handy-App“ erscheint jetzt – das Dashboard hat die Werte der App bisher nicht abonniert.

## 0.31.0

- Anwesenheit über die Handy-App: Die App meldet selbst, ob das Handy im Heim-WLAN ist (praktisch kein Akku, kein VPN nötig) – zählt wie UniFi. Neue Kachel „Handy-App“ in der Anwesenheit, Fritzbox-Kachel zeigt „nicht nötig“, solange UniFi das Handy sieht. radar2-Zeitpunkt _lastHere wird jetzt gelesen. Handy-Startseite übernimmt den Namen aus der App. Handy-Startseite: das Abschließen der Haustür wird nicht mehr als offen gewertet, nur eine offen stehende Haustür zählt; Wohnmobil zeigt Bordspannung in Volt und „vor X Min“.

## 0.30.0

- Handy: eigene Startseite, die sich nach Anwesenheit umstellt (zu Hause: Licht, Knöpfe, Auto, Wohnmobil, Energie – unterwegs: Schließzustand mit Haustür abschließen, Garage, Klingelbild). Neue Leiste unten mit Start, Licht/Kamera, Wohnmobil, Auto und Mehr.

## 0.29.2

- Tavascan: Beim Abstecken sofort „Aus / 100 %“ wie im alten Script (Relais fallen ab, kein PV / 20 % von evcc), nach der Verzögerung „Sofort / 100 %“ fürs nächste Anstecken; bei evcc-Aussetzern kommt die vorherige Einstellung zurück

## 0.29.0

- TV-Programm: 16 Sender in der Reihenfolge von MagentaTV – Knopf „Senderliste wie MagentaTV“ im Reiter TV-Programm; neue Sender mit eigenen Farben

## 0.28.5

- Anwesenheit: Ist das Handy im UniFi-WLAN, zeigt die Fritzbox-Karte „über UniFi“ statt „nicht gemeldet“ (die Fritzbox sieht es dort nur bei Datenverkehr)

## 0.28.4

- Android-App: In der Seitenübersicht unten die Knöpfe „Neu laden“, „App“ (Einstellungen) und „Beenden“

## 0.28.3

- Android-App: nimmt eigene Zertifikate von Geräten im Heimnetz an (z. B. Node-RED über https) – „Ladestand Wohnmobil“ wird angezeigt

## 0.28.2

- Android-App: Kopfzeile liegt nicht mehr unter der Statusleiste (Android 15); eingebettete Seiten wie Node-RED dürfen Cookies setzen

## 0.28.1

- Handy: statt der schmalen Wischleiste oben ein Knopf mit der aktuellen Seite – antippen öffnet eine Übersicht aller Seiten als große Kacheln

## 0.28.0

- Android-App: Bei jedem Release baut GitHub automatisch eine APK (Vollbild, Bildschirm wach halten, automatisch neu verbinden) und hängt sie an das Release

## 0.27.0

- Dashboard als App fürs Handy: auf Android installierbar – eigenes Symbol, startet ohne Adressleiste im Vollbild

## 0.26.4

- Wandtablet: kein kurzes Aufblitzen mehr beim Übergang vom Bildschirmschoner in den Tiefschlaf

## 0.26.3

- Wandtablet: Erkennungsbereich vor dem Tablet frei einstellbar – nach vorn von/bis, zur Seite links und rechts getrennt

## 0.26.2

- Wandtablet: Tiefschlaf nach 2 Min Bildschirmschoner funktioniert wieder (Fully meldet den Wert bei jeder Abfrage neu, dadurch startete die Uhr immer wieder von vorn)

## 0.26.1

- Anwesenheit: Die tado-Entfernung wird in Worten angezeigt (am Haus, gleich da, in der Nähe, in der Umgebung, weiter weg) statt als irreführende Prozentzahl

## 0.26.0

- Adapter-Wächter im Adapter (ersetzt „homekitcontroler_restart“, für beliebig viele Adapter, mit Schutz gegen Neustart-Schleifen); Fernseher-Kachel wechselt die Sender nur, wenn der Fernseher an ist; „Drucker“-Script wird als Taster-Regel übernommen

## 0.25.1

- Licht & Taster: Bewegungslichter und Taster-Regeln als aufklappbare Karten mit vollen Feldbreiten statt enger Tabelle

## 0.25.0

- Licht & Taster im Adapter: ersetzt die 11 Licht- und Schalter-Scripts (Bewegungslicht Bad/WC, alle Taster als Regeln in einer Tabelle)

## 0.24.1

- Rollos: Beim Übernehmen aus den Scripts kommen die Namen der Rollos aus dem Dashboard (z. B. „Rollo Küche“ statt „Rollo 1“)

## 0.24.0

- Rollos & Markise im Adapter: ersetzt die Scripts „Rolloschaltung“, „Bad Rolloschaltung“ und „Markise“ (Alle schließen mit Aussperrschutz, Taster, Markise mit Volant-Sperre)

## 0.23.3

- Wasser: Fehlablesungen der Kamera (AI-on-the-Edge) werden abgefangen – rückwärts laufende Werte verworfen, unmögliche Sprünge erst nach Bestätigung übernommen, Tageswechsel immer mit dem letzten gültigen Stand

## 0.23.2

- Wasser: Datum im Format des alten Scripts „Wasserzähler“ wird erkannt – kein doppelter Tageswechsel

## 0.23.1

- Wasser: Lief der Adapter um Mitternacht nicht (Update, Neustart), wird der Tageswechsel jetzt nachgeholt – „Heute“ zeigte sonst noch den Verbrauch von gestern

## 0.23.0

- Wandtablet im Adapter: ersetzt die Scripts „FP400_Tablet_Zone“, „Wandtablet“ und „Manuell Tablet“ (Tablet-Zone, Wecken/Helligkeit, Tiefschlaf, Laden 20–80 %, App-Knöpfe)

## 0.22.0

- Eingang & Nacht im Adapter: ersetzt die Scripts „Nachtcheck“, „Türstatus bei Anwesenheit offen“, „Briefkasten“ und „Doorbird“ (Türwächter nutzt jetzt die Anwesenheit aller Personen); Funktionen des Adapters sehen jetzt gegenseitig ihre Werte (z. B. Gang-Licht den Nachtcheck)

## 0.21.0

- Fenster & Heizung im Adapter: ersetzt die 6 Scripts „Heizungssteuerung …“ (Räume in einer Tabelle, kein „zurück im Zeitplan“ mehr nach kurzem Lüften)

## 0.20.9

- Geräte-Kacheln: gleich hoch im vorhandenen Platz, etwas kleinere Schrift, damit zwei Zeilen passen – nichts wird mehr verdeckt

## 0.20.8

- Geräte-Kacheln alle gleich hoch (Platz für zwei Zeilen), nichts springt mehr

## 0.20.7

- Haus-Karte: Präsenz-Radar (FP2/FP400) zählt auch nach 30 Min Dauerpräsenz als „Bewegung jetzt“

## 0.20.6

- Fernseher-Kachel: was gerade auf den Sendern läuft, wechselt alle 6 s (Hauptsender zuerst)

## 0.20.5

- Sicherungsliste: eindeutigere Beschriftung („enthält 2 Anpassungen“, Uhrzeit = Zeitpunkt der Sicherung)

## 0.20.4

- Verbrauchsseite: eindeutigere Zeitangabe „Zähler gelesen …“, Tageswert nur wenn länger unverändert

## 0.20.3

- Licht-Seite: Lampen mit Dimmer zeigen Name und Zustand in einer Zeile, keine überlappende Schrift mehr; Gang-Licht „Auto“/„Hand“

## 0.20.2

- Anwesenheit: eingetragene feste MAC ist maßgeblich – ein anderes Gerät mit derselben IP oder demselben Namen zählt nicht mehr

## 0.20.1

- Startseite: Sonos-Kachel zeigt alle Lautsprecher (auch Wohnzimmer), Gruppen zusammengefasst

## 0.20.0

- Gang-Licht mit Präsenzmelder im Adapter (ersetzt Script Lichtschaltung_Gang_1__OG): Automatik kommt nach dem Ausschalten immer zurück, vergessener Handbetrieb endet von selbst, Anzeige „Automatik/von Hand“ an der Lampe; Startseite lädt Außentemperatur und Notbetrieb zuverlässig

## 0.19.1

- Geräte-Kacheln: kürzerer Fortschrittstext (z. B. Spülmaschine „73 % · noch 24 Min“), Kacheln wachsen statt überzulaufen

## 0.19.0

- Startseite, Haus-Karte: Klartext was offen ist, Lüftungs-Uhr je Fenster, klares „Alles zu“ mit Schließzustand der Haustür

## 0.18.3

- Wasser: Tageswechsel nur einmal pro Tag, erkennt Zurücksetzen durch altes Script („Gestern“ wird nicht mehr mit 0 überschrieben)

## 0.18.2

- Stromausfall als gelber Hinweis statt Vollbild-Alarm

## 0.18.1

- Vollbild-Alarm: Melder wecken das Tablet (Fully) und zeigen formatfüllend ALARM in Rot

## 0.18.0

- Kaminofen-Schutz (ersetzt Script Kaminofenschaltung): Dunstabzug bei brennendem Ofen nur mit offenem Fenster, automatischer Notbetrieb wenn der Ofen sich 2 Min nicht meldet

## 0.17.11

- Dunstabzug: Licht wird am Leistungssprung erkannt, kein Hin-und-her mehr; Rollo: richtige Tageszeit auch ohne Systemkoordinaten

## 0.17.10

- Hausspeicher: nutzbare Energie bis zur echten Untergrenze (Reserve + 4 %), Notstrom-Reichweite

## 0.17.9

- Hausspeicher: richtige Begründung (Reserve / Sonne reicht nicht), Modul-Kapazität mit Werten

## 0.17.8

- Protokollstufe standardmäßig „error“; bestehende Instanz wird einmalig umgestellt

## 0.17.7

- PV-Dach: Stromfluss zeigt die Stärke (Dicke, Leuchten, Tempo, Punkte)

## 0.17.6

- Tavascan: nach dem Abstecken direkt now/100 % ohne „off“, Standby wird bis zur Annahme wiederholt; PV-Dach mit Blick nach Norden, Sonne mit Strahlen und Tageslauf

## 0.17.5

- Tavascan: kurze evcc-Störungen schalten den Ladepunkt nicht mehr auf „off“ (Abstecken 1 Min, Vampir-Schutz 3 Min bestätigt, ungültige Werte ignoriert)

## 0.17.4

- Bearbeiten: Lampen pro Reihe je Raum; Kacheln auf Seiten mit mehreren Kacheln verschieben und Größe ändern

## 0.17.3

- Rollo- und Markisen-Karten: Sonne mit Strahlen gezeichnet

## 0.17.2

- Anwesenheit: Radar hält nach Verlassen des UniFi-WLANs nicht mehr fest – Gehen wird schneller erkannt

## 0.17.1

- Kaminofen-Seite: alle Werte werden geladen, Karte läuft nicht mehr über, „Messwert vor …“ zeigt letzte Abfrage

## 0.17.0

- Eigene Kaminofen-Seite statt fire+-Einbettung; Verbrauchsseite zeigt Strom-Tagesverlauf statt Kaminofen; Verlauf zeichnet Kaminzug mit auf

## 0.16.3

- Eingebettete Seiten: Offenhalten je Seite einstellbar

## 0.16.2

- Dunstabzug: Lampen-Symbol, wenn bei laufendem Lüfter das Licht an ist

## 0.16.1

- Dunstabzug: erkennt Licht zusätzlich zur Lüfterstufe

## 0.16.0

- Energie-Modul zeichnet Tageskurve PV/Haus auf; Hausspeicher-Seite mit Karte „Heute“; Zeitstempel auf Wohnmobil- und Strom-Kacheln

## 0.15.3

- Unsichtbare eingebettete Seiten (EVCC, Kaminofen, Wohnmobil) werden nach 1 Minute geschlossen – Tablet reagiert schneller

## 0.15.2

- Tempo-Messung des Geräts im Zahnrad (WebView-Version, Reaktionszeit, Auslastung)

## 0.15.1

- Tedee-Ereignis 50 „Laden beendet“ bekannt

## 0.15.0

- Eigene Kacheln unter den bestehenden Dashboard-Seiten

## 0.14.1

- Leere Probe-Ordner (anwesenheit, probe, tv) werden bei der Installation nicht mehr angelegt

## 0.14.0

- Sicherung der Dashboard-Anpassungen: als Datei herunterladen/einspielen, jede Nacht 7 Stände im Adapter

## 0.13.3

- Admin: Reiter „Übersicht“ mit allen Funktionen, Probebetrieb und zu stoppenden Scripts

## 0.13.2

- Waschküche: Waschampel aus Solar-Prognose und Überschuss, letzter Lauf, Flusensieb-Erinnerung

## 0.13.1

- Tedee-Ereignis 46 „Laden gestartet“ bekannt

## 0.13.0

- Schritt 7 Haushaltsgeräte (Waschmaschine, Trockner, Spülmaschine, Waschküche-HTML) und Schritt 8 Zähler (Tibber, Wasser, Rundung)

## 0.12.2

- Akku-Ringe zeigen „lädt“ an (z. B. Tedee-Schloss)

## 0.12.1

- Anwesenheit: MAC des Handys aus UniFi auch für die Fritzbox verwenden (z. B. nach Umstellung auf feste MAC)

## 0.12.0

- Schritt 5b: Lampen, Räume, Seiten und Kacheln anlegen; ziehen und Größe ändern; PIN-Sperre fürs Bearbeiten

## 0.11.1

- Bearbeiten: offene Änderungen werden bei „Fertig“ übernommen

## 0.11.0

- Schritt 5a: Bearbeiten-Modus im Dashboard (Namen, Symbole, Datenpunkte, Ausblenden; gespeichert in dashboard.anpassungen)

## 0.10.2

- Weitere Fritzboxen: eigene Anmeldung (Benutzer/Passwort, verschlüsselt)

## 0.10.1

- Solar-Prognose: beim Neustart kein zusätzlicher Abruf, wenn die Prognose noch aktuell ist (Forecast.Solar-Limit)

## 0.10.0

- Schritt 6d: Tavascan-Statistik (Ladesession, Monat, gesamt, Reichweite, Ersparnis) im Adapter (mit Probebetrieb)

## 0.9.0

- Schritt 6c: Sonos im Adapter – Lautsprecher, Gruppen, Favoriten, Ein/Aus-Knopf, Lautstärke-Regel mit Alexa (mit Probebetrieb)

## 0.8.1

- Mehr Zeit beim Beenden (Tedee-Webhook sauber abmelden, kein SIGKILL)

## 0.8.0

- Schritt 6b: Fritzbox (WLAN/Gast-WLAN/AB, Anruflisten, externe IP, Gast-Passwort) im Adapter (mit Probebetrieb)

## 0.7.0

- Schritt 6a: Solar-Prognose, Energie-Tagesbilanz, Abregelung, Pollenflug und Kaminofen-Verlauf im Adapter (mit Probebetrieb)

## 0.6.0

- Schritt 4c: Tavascan-Ladesteuerung über evcc im Adapter (mit Probebetrieb)

## 0.5.0

- Schritt 4b: Warmwasser (Boost, Legionellenschutz) und Zirkulation im Adapter (mit Probebetrieb)

## 0.4.0

- Schritt 4a: TV-Programm und Heizung Sommer/Winter im Adapter (mit Probebetrieb)

## 0.3.0

- Schritt 3: Haustür im Adapter – Tedee-Bridge und -Aktivität, Doorbird-Zutritt, Türlicht; Probebetrieb, Übernahme aus den Scripts

## 0.2.1

- Keine Fritzbox-Warnung mehr, wenn UniFi das Handy sieht

## 0.2.0

- Schritt 2: Anwesenheit im Adapter – Admin-Reiter, verschlüsseltes Fritzbox-Passwort, Probebetrieb mit Vergleich, Übernahme aus dem Script

## 0.1.5

- Dashboard 220: „Details“-Marken an PV-Anlage und Akku

## 0.1.4

- Dashboard 219: Hausspeicher & PV-Dach (Akku-Gesundheit, Notstrom, Ladegründe, Dachflächen), Stromausfall-Warnung

## 0.1.3

- Bilder aus ioBroker-Dateien (Tavascan, go-e) werden beim Import in den Adapter übernommen – unabhängig vom Admin

## 0.1.2

- Symbole, Schrift, Karte, Hintergrund und Bilder (Tavascan, go-e) kommen wieder aus 0_userdata.0 – auch ohne Internet

## 0.1.1

- Dashboard-Stand 217: Rollo-Fahrt live, Haustür-Verlauf, Anwesenheits-Details

## 0.1.0

- Erste Version: Dashboard wird vom Adapter ausgeliefert, Konfiguration liegt in ioBroker
