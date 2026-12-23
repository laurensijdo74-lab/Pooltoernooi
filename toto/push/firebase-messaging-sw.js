// This scope serves message delivery independently of the Kijken shell.
self.addEventListener('notificationclick', event => {
  const data = event.notification.data;
  if (!data?.poolToto) return;
  event.notification.close();
  const url = new URL('../../kijken/', self.location.href);
  if (data.tournamentId) url.searchParams.set('tournament', data.tournamentId);
  event.waitUntil(self.clients.openWindow(url.href));
});

importScripts('https://www.gstatic.com/firebasejs/13.1.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.1.0/firebase-messaging-compat.js');
importScripts('./push-firebase-config.js');

firebase.initializeApp(self.POOL_FIREBASE_CONFIG);
firebase.messaging().onBackgroundMessage(payload => {
  if (payload.notification) return; // FCM already displays notification messages.
  const data = payload.data || {};
  const icon = new URL('../../kijken/pool-live-red-192.png', self.location.href).href;
  return self.registration.showNotification(data.title || 'POOL LIVE', {
    body: data.body || 'Nieuwe toernooi-informatie beschikbaar.', icon,
    data: { poolToto: true, tournamentId: data.tournamentId || '' }
  });
});
