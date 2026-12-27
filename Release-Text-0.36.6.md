## 0.36.6

### Tavascan: Winter-Nachladen greift zuverlässiger
- Das Nachladen auf die Winter-Reserve (aus 0.36.5) griff nur, wenn evcc genau „pv“ oder „minpv“ meldete. Jetzt greift es in **jedem Modus außer „Aus“ und „Sofort“**.
- Im Log steht nach dem Start eine Zeile **„Start-Prüfung“** mit Ladestand (evcc und VW-Cloud), Modus, Limit und ob gerade geladen wird.
- Liegt der Ladestand unter der Reserve und wird trotzdem nicht nachgeladen, **steht der Grund im Log**.

### Installation
Über `https://github.com/Robbi12/ioBroker.smarthome-dashboard/tarball/0.36.6` installieren.
