## 0.37.3

### Fenster & Heizung
- Ofen kühlt ab → „Kaminofen abgekühlt – Heizung wieder an“ (nicht mehr die Fenster-Meldung, wenn das Fenster schon vorher zu war)

### Aus 0.37.2

### Dunstabzug
- Anzeige blieb nach dem Ausschalten auf „Booster + Licht“ hängen – behoben
- Eingefrorene Messwerte zählen als aus

### Aus 0.37.1

### Klima
- tado: „ausgeschaltet“ statt „heizt 100 %“ bei Soll „Aus“

### Aus 0.37.0

### Wandtablet
- Akku knapp → Laden schon vor dem Tiefschlaf (im Tiefschlaf kommen kaum Akkuwerte)
- Laden zuverlässiger: Prüfung alle 5 Min, Warnung wenn der Stecker an ist, der Akku aber nicht lädt

### Aus 0.36.98

### Anwesenheit
- tado „zu Hause“ hält die Person anwesend, auch wenn das WLAN das Handy nicht sieht (vorher „gleich da“)
- tado-Geofencing: „im Geofence-Bereich“ statt „am Haus“ bei zu Hause

### Aus 0.36.96

### Dashboard
- Reiterleiste auch nach dem Aufwecken des Tablets neu eingepasst
- Reiterleiste: „Grundriss“ wird am Tablet nicht mehr abgeschnitten (Prüfung nach dem Laden der Schriften/Uhr)

### Aus 0.36.94

### Dashboard
- Reiterleiste passt sich an (enger, notfalls nur Symbole)
- Esszimmer zeigt die Temperatur des Wohnzimmers (offener Durchgang)

### Aus 0.36.93

### Grundriss
- „Alles aus“-Hinweis rechts oben statt links über dem Plan

### Aus 0.36.92

### Fritzbox
- Anrufmonitor auch an einer anderen Fritzbox (IP-Feld im Reiter Fritzbox)

### Aus 0.36.91

### Grundriss
- Automatischer Etagenwechsel (nur Etagen mit Licht, neues Licht → sofort dorthin, Antippen = 60 s Pause), „Alles aus“-Übersicht, Etagen-Punkte

### Aus 0.36.90

### tado
- Batterie schwach → Systemmeldung (⚠) und Hinweis „Batterie“ im Raum der Klima-Seite (alle Geräte eines Raums)

### Aus 0.36.89

### Fritzbox / Wandtablet
- Knopf „Anrufmonitor jetzt einschalten (ohne Telefon)“ – wählt #96*5* über die Wählhilfe
- Wandtablet wird bei einem Anruf geweckt (auch aus dem Tiefschlaf) und bleibt an, solange es klingelt
- Anrufmonitor: „Telefon klingelt“ sofort oben im Dashboard (einmalig #96*5* am Telefon wählen)
- Anrufliste nach dem Auflegen sofort aktualisiert

### Aus 0.36.86

### Kaminofen
- Statistik passt auf dem Handy in die Bildschirmbreite

### Aus 0.36.85

### Grundriss
- Wärmekarte: Temperatur wird nur noch über echte Durchgänge übernommen, nicht über normale Türen (Gang Keller war fälschlich wie der Heizraum gefärbt)
- Garagentor schaltbar: Garage antippen → „Garage öffnen/schließen“ mit Sicherheitsabfrage
- Seitenleiste: Tavascan und Musik über den Räumen – auf dem Tablet ganz sichtbar

### Aus 0.36.82

### Tavascan
- Telegram, wenn die Winter-Reserve erreicht ist („lädt jetzt mit PV-Überschuss weiter bis 90 %“)

### Aus 0.36.81

### Grundriss
- Tavascan mit deinem Fahrzeugbild (aus der Lade-Kachel), Leuchten beim Laden, Ladestand-Balken
- Tavascan vor der Garage, sobald angesteckt: Ladestand-Ring, Leistung, Lade-Puls, Karte in der Seitenleiste; antippen = Tavascan-Seite; im Bearbeiten-Modus verschiebbar

### Aus 0.36.79

### Gerät tauschen
- In den Einstellungen: Reiter „Allgemein“ → „Gerät getauscht“ (alte + neue Adresse, „Jetzt ersetzen“, speichern)
- Neuer Datenpunkt `dashboard.geraetTauschen`: „alt → neu“ eintragen – ersetzt die Adresse im Dashboard, Grundriss und in den Adapter-Einstellungen

### Aus 0.36.77

### Protokollstufe
- Bleibt nach dem Speichern der Einstellungen so, wie du sie eingestellt hast (kein Zurückspringen auf „error“, kein doppelter Neustart)

### Aus 0.36.76

### Wohnmobil-Wächter
- „Zündung an“ allein ist keine Bewegung mehr (Landstrom hebt die Bordspannung) – kein Fehlalarm beim Anstecken
- Keine falsche „Wohnmobil unterwegs“-Meldung mehr nach einem Adapter-Neustart
- Hängender Alarm geht aus, wenn die Position 10 Min unverändert ist

### Aus 0.36.74

### Tavascan
- Grund für „Aus“ im Dashboard: „Vampir-Schutz: Hausspeicher X % – zurück auf PV ab 25 %“

### Aus 0.36.73

### Zirkulation
- Übersprungene Läufe stehen mit Grund in der Tagesliste (niemand zu Hause, Urlaubsmodus)

### Aus 0.36.72

### Zirkulation
- Liste der heutigen Läufe in der Kachel „Heute“: Uhrzeit, Grund (Zeitplan, Taster, Dashboard, Heimkommen, Extern) und Dauer

### Aus 0.36.71

### Grundriss
- Lichtschein nach dem Raum, in dem die Lampe steht; durch offene Durchgänge wie Wohnen/Essen reicht er in beide Räume

### Aus 0.36.70

### Grundriss
- Herausgenommene Sonos-Lautsprecher bzw. Dunstabzug kommen nicht mehr von selbst zurück; über „Hinzufügen“ wieder einsetzbar

### Aus 0.36.69

### Grundriss: Türen sichtbar
- Türen holzfarben, mit Kontakt kräftiger, offen orange
- Breite Öffnungen bleiben Durchgang; im Bearbeiten-Modus umschaltbar

### Aus 0.36.68

### Grundriss
- Kachel „Offen“ zweizeilig, nichts läuft mehr aus der Kachel
- Raumnamen weniger gekürzt

### Aus 0.36.67

### Grundriss
- Thermometer und sonstige Geräte nur beim Zoomen
- Rauch-, CO- und Wassermelder nur bei Alarm: rot blinkend und rote Alarm-Kachel

### Aus 0.36.66

### Grundriss
- Auch das allgemeine Gerät „Sonos“ verschwindet, wenn keine Musik läuft; der Player richtet sich nach dem Raum

### Aus 0.36.65

### Grundriss luftiger
- Ausgeschaltetes in der Gesamtansicht ausgeblendet, beim Zoomen wieder da zum Einschalten
- Sonos nur sichtbar, wenn Musik läuft

### Aus 0.36.64

### Grundriss
- Lichtschein bleibt im Raum, nicht mehr durch die Wände
- Lampen lassen sich auf „erhellt ganzen Raum“ stellen (z. B. Küche komplett)

### Aus 0.36.63

### Grundriss: Dunstabzug und Kaminofen
- Dunstabzug in der Küche: Lichtschein bei Licht, Lüfter dreht je Stufe, Dampf steigt auf
- Kaminofen: Flammen, Glut, Wärmeschein in den Raum nach Temperatur, Temperatur und Phase darunter, Hinweis bei offener Tür und „Asche leeren“

### Aus 0.36.62

### Grundriss
- Gesamtansicht ruhiger: Ausgeschaltetes nur als kleiner Punkt, Aktives als Symbol
- Beim Zoomen volle Symbole mit Namen, Symbole wachsen nicht mit
- Lichtschein an jeder eingeschalteten Lampe, nach Helligkeit
- Sonos: automatisch im Raum, Schallwellen wenn Musik läuft, Kachel „Musik“ mit Cover, Pause und Weiter; langes Drücken = Lautstärke
- Fernseher an: bläuliches Flimmern im Raum
- „weiteres Symbol“: dasselbe Gerät mehrfach platzieren (zwei Lichtauslässe, Sub + zwei Boxen)

### Aus 0.36.61

### Grundriss
- Startet immer mit dem Erdgeschoss

### Aus 0.36.60

### Grundriss: Symbole ausblenden
- „Symbol ausblenden“ im Bearbeiten-Modus: das Symbol verschwindet, das Gerät liefert weiter Raumtemperatur, Wärmekarte und Warnungen

### Aus 0.36.59

### Handy: Abfallkalender
- Kachel „Abfall“ auf der Handy-Startseite mit den nächsten zwei Abholungen; heute/morgen gelb hervorgehoben
- Antippen öffnet den ganzen Abfallkalender

### Aus 0.36.58

### Wärmekarte
- Wohnen und Essen werden als ein großer Raum gefärbt; allgemein übernimmt ein Raum ohne Thermometer die Temperatur des offen verbundenen Nachbarraums

### Aus 0.36.57

### Grundriss bei Tag und Nacht
- Tag: Hausschatten wandert mit der Sonne, Fenster auf der Sonnenseite glänzen
- Nacht: Licht fällt durch die Fenster nach draußen (bei geschlossenem Rollo schwächer), Außenlampen leuchten ihre Fläche aus, schwacher Sternenhimmel
- Weicher Farbübergang nach Sonnenhöhe

### Aus 0.36.56

### Grundriss
- Sonnen-/Mondanzeige oben links entfernt; Farben nach Tageszeit und Sonnenlicht bleiben

### Aus 0.36.55

### Grundriss: Zoomen
- Zwei Finger, Mausrad oder Knöpfe unten rechts (+, −, Einpassen), bis vierfach
- Vergrößert mit einem Finger verschieben
- Zoom bleibt beim Wechsel der Geschosse

### Aus 0.36.54

### Grundriss
- Alle Geschosse im selben Maßstab, kein Springen beim Umschalten
- Sonnenlicht aus der richtigen Himmelsrichtung (Ausrichtung unter „Plan bearbeiten“ änderbar)
- Wärmekarte: Räume nach Temperatur blau/rot
- Fenster offen und Heizung an: Raum blinkt rot, Hinweis „Heizung läuft!“
- Rollos als Lamellen über den Fenstern
- Langes Drücken auf eine dimmbare Lampe: Helligkeitsschieber
- Haushaltsgeräte mit drehendem Ring und Restzeit, grün wenn fertig
- Klingel: Haustür blinkt gelb, Hinweis in der Leiste

### Aus 0.36.53

### Grundriss nach Tageszeit
- Tag hell und warm, Dämmerung orange-violett, Nacht dunkelblau
- Sonne auf ihrem Tagesbogen mit Sonnenuntergang; nachts Mond in der aktuellen Phase mit Sternen und Sonnenaufgang

### Licht realistischer
- Räume leuchten nach Helligkeit: 8 % Bewegungslicht glimmt, 50 % leuchtet deutlich
- Licht im Treppenraum scheint leicht ins Geschoss darüber bzw. darunter

### Aus 0.36.52

### Grundriss: Leiste springt nicht mehr
- Nach dem Umschalten der Geschosse schrieben die vorher gezeigten Geschosse weiter in die rechte Leiste, sodass Kacheln und Werte hin und her wechselten. Behoben.

### Aus 0.36.51

### Grundriss: kein Flackern mehr
- Die rechte Leiste wird nur neu gezeichnet, wenn sich ein angezeigter Wert wirklich ändert

### Aus 0.36.50

### Grundriss: Sicherung des vorherigen Plans
- Bei jeder Änderung bleibt der vorherige Plan in `dashboard.grundriss_vorher` erhalten; zum Wiederherstellen zurück nach `dashboard.grundriss` kopieren

### Aus 0.36.49

### Tavascan: Abstecken-Meldung geht nicht mehr verloren
- Die Telegram-Meldung „ausgesteckt“ kommt gleich nach der Bestätigung (1 Min), nicht erst nach 5 Min
- Wird das Auto während eines Adapter-Neustarts (z. B. Update) ausgesteckt, kommt die Meldung danach, genau einmal

### Aus 0.36.48

### Grundriss: Steckdosen
- Steckdosen und Schalter leuchten grün, wenn sie an sind, und zeigen die Leistung
- Ein Tipp schaltet sie

### Aus 0.36.47

### Grundriss
- Schornstein wird als Mauerblock mit zwei Zügen gezeichnet

### Aus 0.36.46

### Grundriss
- Kein Bewegungssymbol mehr unter den Raumnamen; Bewegung zeigen die einzelnen Melder an ihrem Platz

### Aus 0.36.45

### Grundriss: Keller und Obergeschoss
- Weitere Geschosse lassen sich ergänzen, ohne den bestehenden Plan zu überschreiben
- Im Bearbeiten-Modus Räume antippen und umbenennen
- Neue Geräte landen im gewählten Raum

### Aus 0.36.44

### Grundriss: Temperatur auch vom Bewegungsmelder
- Räume ohne Thermometer nehmen die Temperatur von einem anderen Gerät, das sie misst, z. B. vom Bewegungsmelder im Vorhaus

### Aus 0.36.43

### Grundriss aufgeräumt
- Kein Sammelsymbol mehr für Bewegung oder Licht unter dem Raumnamen, wenn die Melder bzw. Lampen im Raum platziert sind

### Aus 0.36.42

### Grundriss: Lampen mit mehreren Kanälen
- „Licht WC“ hat jetzt zwei Symbole, Decke und Spiegel. Beide lassen sich getrennt platzieren und schalten.

### Aus 0.36.41

### Grundriss selbst bearbeiten
- Knopf „Plan bearbeiten“ rechts oben, mit PIN, falls gesetzt
- Geräte, Fenster, Türen und Ofen mit dem Finger verschieben; ein Gerät in einen anderen Raum ziehen ordnet es dort zu
- Fenster und Türen breiter, schmaler, drehen oder löschen; Kontakt und Rollo auswählen
- Geräte, Fenster und Türen hinzufügen
- „Speichern“ übernimmt den Plan dauerhaft
- Platzierte Lampen leuchten im Plan und schalten per Tippen

### Aus 0.36.40

### Grundriss: Kaminofen im Plan
- Eigenes Symbol, glüht orange bei Betrieb und zeigt die Brennraumtemperatur
- Antippen öffnet den Kaminofen

### Aus 0.36.39

### Grundriss: rechte Seite mit Kacheln
- Oben drei Zähler (Licht an, Offen, Bewegung), die farbig werden, wenn etwas zutrifft
- Offene Fenster und Türen mit Raum und „seit …“
- Raumkacheln mit Temperatur und Symbolen, warm getönt bei Licht; antippen öffnet den Raum
- Liste der Lichter, die an sind

### Aus 0.36.38

### Grundriss nutzt die Werte der Kacheln
- Licht an/aus, offen/zu und Bewegung werden genau wie in den Kacheln gelesen: gleicher Hauptwert, gleicher Anzeige-Text, gleiches Symbol.
- Damit stimmt auch das Garagentor (1 = geschlossen), das vorher als offen gezeigt wurde.

### Aus 0.36.36

### Neu (Test): Reiter „Grundriss“
- Räume mit Licht (Raum leuchtet warm), offenen Fenstern und Türen (rot), Bewegung und Temperatur
- Rollos färben das Fenster dunkel
- Raum antippen: alle Geräte des Raums zum Schalten
- Rechts die Listen „Licht an“, „Offen“ und „Bewegung“
- Der Plan selbst liegt nur in ioBroker im Datenpunkt `smarthome-dashboard.0.dashboard.grundriss` (JSON), nicht im Adapter. Ist der Datenpunkt leer, erscheint kein Reiter.

### Enthält auch 0.36.20 bis 0.36.35
- Strom heute mit kW-Skala und „Spitze Haus“
- Tavascan-Ring, Haustür live (Licht, Nachtlicht, Ton), Steckdosen-Leistung, tado-Automatik, Heizung am Handy u. a.

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.37.3` installieren, danach Dashboard bzw. App neu laden.
