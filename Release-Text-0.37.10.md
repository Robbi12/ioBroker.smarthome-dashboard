## 0.37.10 – FP2: neue Zone automatisch finden

**Neu**
- Option **„immer die neueste Zone des FP2 nehmen“** im Reiter „Wandtablet“. Speichert man die Zone in der Aqara-App neu, legt der FP2 sie in HomeKit mit neuer Nummer an. Bisher wachte das Tablet dann nicht mehr auf, bis man den neuen Datenpunkt eingetragen hatte. Jetzt sucht der Adapter den neuesten Zonen-Sensor selbst (beim Start und alle 5 Minuten) und wechselt automatisch, mit Hinweis im Log.
- Nur sinnvoll, wenn im FP2 genau eine Zone angelegt ist.

Enthält alle Neuerungen aus 0.37.4 bis 0.37.9.

**Nach dem Update**
- Reiter „Wandtablet“ → „immer die neueste Zone des FP2 nehmen“ anhaken → speichern. Im Log steht dann, welcher Sensor genommen wird.
