import {registerSW} from 'virtual:pwa-register';

declare const __APP_BUILD_ID__: string | undefined;

const CURRENT_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__ ? String(__APP_BUILD_ID__) : '';

// Permanent aggressive update cadence across all installed devices
const UPDATE_CHECK_INTERVAL_MS = 30_000;
const RELOAD_COOLDOWN_KEY = 'data-evakuasi-last-auto-reload';
const RELOADED_BUILD_KEY = 'data-evakuasi-reloaded-build-id';
const MIN_RELOAD_GAP_MS = 10_000;

let isPttBusy = false;
let pendingReload = false;
let pendingTargetBuildId: string | null = null;
let reloadInProgress = false;
let checkInFlight = false;
let swRegistrationRef: ServiceWorkerRegistration | null = null;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;

function canReloadNow(targetBuildId?: string | null): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    // Prevent looping forever if a CDN node is still finishing rollout of the same build
    if (targetBuildId) {
      const alreadyAttempted = window.sessionStorage.getItem(RELOADED_BUILD_KEY);
      if (alreadyAttempted === targetBuildId) {
        return false;
      }
    }
    const lastStr = window.sessionStorage.getItem(RELOAD_COOLDOWN_KEY);
    if (lastStr) {
      const elapsed = Date.now() - Number(lastStr);
      if (Number.isFinite(elapsed) && elapsed < MIN_RELOAD_GAP_MS) {
        return false;
      }
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
  return true;
}

/**
 * Deletes stale Workbox precache & runtime app caches (NEVER touches IndexedDB offline
 * evacuation data, localStorage settings, or Firebase login sessions).
 */
async function clearStaleAppCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(
      keys
        .filter((k) => !k.includes('osmdroid-street-tiles') && !k.includes('google-fonts') && !k.includes('gstatic-fonts'))
        .map((k) => window.caches.delete(k)),
    );
  } catch {
    // Ignore cache API errors on restricted webviews
  }
}

async function activateWaitingWorker(registration: ServiceWorkerRegistration | null): Promise<void> {
  if (!registration?.waiting) return;
  try {
    registration.waiting.postMessage({type: 'SKIP_WAITING'});
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = window.setTimeout(done, 1500);
      navigator.serviceWorker?.addEventListener(
        'controllerchange',
        () => {
          window.clearTimeout(timer);
          done();
        },
        {once: true},
      );
    });
  } catch {
    // Ignore waiting worker activation races
  }
}

async function performFreshReload(targetBuildId?: string | null): Promise<void> {
  if (reloadInProgress) return;
  if (!canReloadNow(targetBuildId)) return;

  reloadInProgress = true;
  pendingReload = false;
  try {
    window.sessionStorage.setItem(RELOAD_COOLDOWN_KEY, String(Date.now()));
    if (targetBuildId) {
      window.sessionStorage.setItem(RELOADED_BUILD_KEY, targetBuildId);
    }
  } catch {
    // Ignore
  }

  await activateWaitingWorker(swRegistrationRef);
  await clearStaleAppCaches();
  window.location.reload();
}

function triggerImmediateReload(targetBuildId?: string | null): void {
  if (reloadInProgress) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  if (isPttBusy) {
    pendingReload = true;
    pendingTargetBuildId = targetBuildId ?? pendingTargetBuildId;
    return;
  }
  void performFreshReload(targetBuildId);
}

/**
 * Prevents auto-reload from interrupting an active PTT voice transmission.
 * As soon as speech ends, applies the pending update immediately.
 */
export function setPwaAutoUpdateBusy(busy: boolean): void {
  isPttBusy = busy;
  if (!busy && pendingReload) {
    const target = pendingTargetBuildId;
    window.setTimeout(() => {
      if (!isPttBusy && pendingReload) {
        triggerImmediateReload(target);
      }
    }, 350);
  }
}

async function checkRemoteBuildVersion(): Promise<void> {
  if (
    typeof window === 'undefined' ||
    !navigator.onLine ||
    !CURRENT_BUILD_ID ||
    checkInFlight ||
    reloadInProgress
  ) {
    return;
  }

  checkInFlight = true;
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) return;
    const data = (await res.json()) as {buildId?: string};
    const remoteBuildId = data?.buildId ? String(data.buildId) : '';
    if (!remoteBuildId) return;

    if (remoteBuildId === CURRENT_BUILD_ID) {
      // Clear guard once this build matches live server version
      try {
        window.sessionStorage.removeItem(RELOADED_BUILD_KEY);
      } catch {
        // Ignore
      }
      return;
    }

    // Remote deployment is newer: pull fresh Service Worker & force cache-clean reload
    if (swRegistrationRef) {
      try {
        await swRegistrationRef.update();
      } catch {
        // Ignore transient SW update race
      }
    }
    if (updateSWFn) {
      try {
        await updateSWFn(false);
      } catch {
        // Ignore
      }
    }
    triggerImmediateReload(remoteBuildId);
  } catch {
    // Offline or transient network error — keep running offline safely
  } finally {
    checkInFlight = false;
  }
}

export function initPwaAutoUpdate(): void {
  if (typeof window === 'undefined') return;

  let hadControllerOnBoot = Boolean(navigator.serviceWorker?.controller);

  // Enforce updateViaCache: 'none' inside onRegisteredSW so Android Chrome / Pixel
  // never reverts sw.js to 24-hour HTTP caching.
  updateSWFn = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (updateSWFn) {
        void updateSWFn(false).finally(() => {
          triggerImmediateReload(null);
        });
      } else {
        triggerImmediateReload(null);
      }
    },
    onRegisteredSW(swUrl, registration) {
      if (!registration) return;
      swRegistrationRef = registration;
      if (import.meta.env.PROD && 'serviceWorker' in navigator && swUrl) {
        void navigator.serviceWorker
          .register(swUrl, {scope: '/', updateViaCache: 'none'})
          .then((freshReg) => {
            swRegistrationRef = freshReg;
            return freshReg.update();
          })
          .catch(() => {
            void registration.update().catch(() => {});
          });
      } else {
        void registration.update().catch(() => {});
      }
    },
    onOfflineReady() {
      console.info('Data Evakuasi siap offline dengan pembaruan otomatis permanen aktif.');
    },
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadControllerOnBoot) {
        // First install claim — do not reload initial session
        hadControllerOnBoot = true;
        return;
      }
      triggerImmediateReload(null);
    });
  }

  const runUpdateCheck = () => {
    if (!navigator.onLine || reloadInProgress) return;
    if (swRegistrationRef) {
      void swRegistrationRef.update().catch(() => {});
    }
    void checkRemoteBuildVersion();
  };

  // Permanent triggers across all installed mobile/desktop devices
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runUpdateCheck();
    }
  });

  window.addEventListener('pageshow', () => {
    // Catches iOS Safari & Android Pixel home-screen bfcache resume
    runUpdateCheck();
  });

  window.addEventListener('online', () => {
    runUpdateCheck();
  });

  window.addEventListener('focus', () => {
    runUpdateCheck();
  });

  window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      runUpdateCheck();
    }
  }, UPDATE_CHECK_INTERVAL_MS);

  // Fast initial check right after boot
  window.setTimeout(runUpdateCheck, 1500);
}
