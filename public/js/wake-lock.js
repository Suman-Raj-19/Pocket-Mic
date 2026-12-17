(() => {
  'use strict';

  let sentinel = null;
  let wanted = false;

  async function requestLock() {
    if (!wanted || !('wakeLock' in navigator)) return;
    if (document.visibilityState !== 'visible') return;
    if (sentinel && !sentinel.released) return;
    try {
      sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        sentinel = null;
      });
    } catch (_err) {
      // Ignore unsupported or battery-saver denial
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wanted) {
      requestLock();
    }
  });

  window.PocketMicWakeLock = {
    enable() {
      wanted = true;
      requestLock();
    },
    disable() {
      wanted = false;
      if (sentinel) {
        sentinel.release().catch(() => {});
        sentinel = null;
      }
    },
  };
})();
