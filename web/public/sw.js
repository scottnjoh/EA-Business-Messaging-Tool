// Phone alerts: runs in the phone's browser even when EA Meet is closed. It only shows
// alerts and opens the right chat when one is tapped; it never stores or changes the app.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let m = {};
  try {
    m = e.data.json();
  } catch {
    /* shown as a plain alert below: phones require that something shows */
  }
  e.waitUntil(self.registration.showNotification(m.title || 'EA Meet', {
    body: m.body || '',
    tag: m.tag,
    renotify: !!m.tag,
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
    vibrate: m.call ? [400, 200, 400, 200, 400, 200, 400] : [150],
    requireInteraction: !!m.call,
    data: { ws: m.ws, conv: m.conv },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { ws, conv } = e.notification.data || {};
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    if (open) {
      open.postMessage({ openChat: { ws, conv } });
      return open.focus();
    }
    return self.clients.openWindow(conv ? `./#/app?ws=${encodeURIComponent(ws)}&chat=${encodeURIComponent(conv)}` : './#/app');
  })());
});
