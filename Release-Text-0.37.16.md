## 0.37.16 – Sonos: Lautstärke bleibt beim Einschalten auf 11

**Behoben**
- Beim Einschalten ging die Küche auf 11 und sprang gleich wieder auf 30. Das kurze „gestoppt“ beim Laden eines Senders wurde als Ausschalten gewertet. Jetzt zählt ein Stopp erst nach 8 Sekunden, eine ausstehende Alexa-Lautstärke wird verworfen, und 6 Sekunden nach dem Start wird die Lautstärke noch einmal geprüft.
- Nach Start/Stopp per Alexa fragt der Adapter die Box beim Einschalten direkt, ob sie spielt.

Enthält alle Neuerungen aus 0.37.4 bis 0.37.15.

**Nach dem Update**
- Nichts weiter zu tun.
