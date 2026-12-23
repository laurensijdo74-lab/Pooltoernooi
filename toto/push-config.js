/*
 * Optional public FCM web configuration.
 * Put the Web Push certificate key from Firebase Console here before enabling
 * push. It is public by design; never put a service-account key in this file.
 */
window.POOL_PUSH_CONFIG = window.POOL_PUSH_CONFIG || {
  vapidKey: ''
};
