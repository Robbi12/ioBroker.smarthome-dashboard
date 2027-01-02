## 0.37.19

**Tavascan: Standby auch nach Stromausfall bzw. evcc-Neustart**

Nach einem Stromausfall oder Neustart von evcc stand der Ladepunkt ohne angestecktes Auto auf den evcc-Standardwerten, z. B. PV / 20 %. Der Adapter hatte den Standby „now / 100 %“ bisher nur beim Abstecken und beim eigenen Start gesetzt.

Jetzt prüft er auch danach: Stellt evcc ohne Auto von sich aus andere Werte ein, setzt der Adapter nach 1 Minute wieder Standby „now / 100 %“. Wählst du den Modus von Hand (Dashboard oder evcc-Oberfläche), bleibt deine Wahl stehen.

Geänderte Dateien: `lib/tavascan.js`, `test/tav-test.js`, `io-package.json`, `package.json`, `CHANGELOG.md`
