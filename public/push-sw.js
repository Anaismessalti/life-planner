// Ajouté au service worker de l'appli : affiche les rappels envoyés par le service (appli fermée).
self.addEventListener('push', (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: 'Plan & Bloom', body: event.data ? event.data.text() : '' };
  }
  // Sur iPhone, chaque message reçu DOIT afficher une notification (sinon iOS coupe l'abonnement).
  event.waitUntil(
    self.registration.showNotification(d.title || 'Plan & Bloom', {
      body: d.body || '',
      tag: d.tag,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      data: { url: d.url || '' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL('./' + (event.notification.data?.url || ''), self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          c.navigate?.(target).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
