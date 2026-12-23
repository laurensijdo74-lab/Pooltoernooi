/* Optional FCM push integration for the existing POOL LIVE pages. */
const POOL_PUSH_SDK = 'https://www.gstatic.com/firebasejs/13.1.0/';

async function poolPushSetup(options = {}) {
  const cfg = window.POOL_ONLINE_CONFIG || {};
  const firebase = cfg.firebase || {};
  const vapidKey = options.vapidKey || window.POOL_PUSH_CONFIG?.vapidKey || cfg.messaging?.vapidKey || '';
  const tournamentId = String(options.tournamentId || window.POOL_ONLINE?.state?.remoteId || '').trim();
  if (!cfg.enabled || !firebase.projectId || !vapidKey || !tournamentId) {
    return { enabled: false, reason: 'configuratie-ontbreekt' };
  }
  if (!('serviceWorker' in navigator) || !('Notification' in window)) {
    return { enabled: false, reason: 'browser-ondersteunt-geen-push' };
  }
  try {
    const permission = Notification.permission === 'granted'
      ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') return { enabled: false, reason: 'toestemming-geweigerd' };
    const [{ initializeApp, getApps }, { getMessaging, getToken, onMessage }, { getFunctions, httpsCallable }, { getAuth, signInAnonymously }]
      = await Promise.all([
        import(POOL_PUSH_SDK + 'firebase-app.js'),
        import(POOL_PUSH_SDK + 'firebase-messaging.js'),
        import(POOL_PUSH_SDK + 'firebase-functions.js'),
        import(POOL_PUSH_SDK + 'firebase-auth.js')
      ]);
    const app = getApps().find(item => item.options?.projectId === firebase.projectId)
      || initializeApp(firebase, `pool-live-push-${firebase.projectId}`);
    const auth = getAuth(app);
    await auth.authStateReady();
    if (!auth.currentUser) await signInAnonymously(auth);
    const worker = new URL('./push/firebase-messaging-sw.js', import.meta.url);
    const registration = await navigator.serviceWorker.register(worker, { scope: new URL('./', worker).href });
    const messaging = getMessaging(app);
    const token = await getToken(messaging, { vapidKey, serviceWorkerRegistration: registration });
    if (!token) return { enabled: false, reason: 'geen-token' };
    const functions = getFunctions(app, cfg.messaging?.region || 'europe-west1');
    const register = httpsCallable(functions, 'registerPushToken');
    await register({ token, tournamentId, userAgent: navigator.userAgent });
    onMessage(messaging, payload => {
      window.dispatchEvent(new CustomEvent('pool-push-message', { detail: payload }));
    });
    return { enabled: true, tokenRegistered: true, tournamentId };
  } catch (error) {
    console.warn('POOL LIVE push is niet geactiveerd', error);
    return { enabled: false, reason: error?.message || 'onbekende-fout' };
  }
}

window.POOL_PUSH = { setup: poolPushSetup };

function addPushButton() {
  if (document.getElementById('pool-push-enable')) return;
  if (!window.POOL_PUSH_CONFIG?.vapidKey && !window.POOL_ONLINE_CONFIG?.messaging?.vapidKey) return;
  const online = window.POOL_ONLINE;
  if (!online || !online.state?.remoteId) return;
  const button = document.createElement('button');
  button.id = 'pool-push-enable';
  button.type = 'button';
  button.textContent = /beheer\.html$/i.test(location.pathname) ? '🔔 Meldingen' : '🔔 Live-meldingen';
  button.title = 'Pushmeldingen voor dit toernooi inschakelen';
  Object.assign(button.style, {
    position: 'fixed', right: '14px', bottom: '14px', zIndex: '2147483000',
    border: '1px solid #17613f', borderRadius: '999px', padding: '10px 14px',
    background: '#17613f', color: '#fff', font: '700 14px system-ui', cursor: 'pointer',
    boxShadow: '0 6px 20px #0004'
  });
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = '⏳ Verbinden…';
    const tournamentId = window.__pool?.T?.id || online.state.remoteId || '';
    const result = await poolPushSetup({ tournamentId });
    button.textContent = result.enabled ? '🔔 Meldingen aan' : '🔕 Meldingen niet actief';
    button.title = result.enabled ? 'Pushmeldingen zijn ingeschakeld' : (result.reason || 'Niet actief');
    if (!result.enabled) button.disabled = false;
  });
  document.body.appendChild(button);
}

window.addEventListener('pool-online-status', addPushButton);
window.addEventListener('pool-online-ready', addPushButton);
setTimeout(addPushButton, 1200);
