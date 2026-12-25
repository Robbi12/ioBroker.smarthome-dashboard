// Smarthome-Dashboard: minimaler Service Worker – nötig, damit Android die Seite als App installiert.
// Speichert bewusst nichts zwischen: die Werte sollen immer live vom ioBroker kommen.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* Netzwerk wie gewohnt */ });
