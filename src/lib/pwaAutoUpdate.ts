import {registerSW} from 'virtual:pwa-register';

declare const __APP_BUILD_ID__: string | undefined;

const CURRENT_BUILD_ID =
  typeof __APP_BUILD_ID__ !== 'undefined' && __APP_BUILD_ID__ ? String(__APP_BUILD_ID__) : '';

const UPDATE_CHECK_INTERVAL_MS = 60_000;
const RELOAD_COOLDOWN_KEY = 'data-evakuasi-last-auto-reload';
const MIN_RELOAD_GAP_MS = 10_000;

let isPttBusy = false;
let pendingReload = false;
let reloadInProgress = false;
let swRegistrationRef: ServiceWorkerRegistration | null = null;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;

function canReloadNow(): boolean {
  try {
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

function triggerImmediateReload(): void {
  if (reloadInProgress) return;
  if (isPttBusy) {
    pendingReload = true;
    return;
  }
  if (!canReloadNow()) return;

  reloadInProgress = true;
  pendingReload = false;
  try {
    window.sessionStorage.setItem(RELOAD_COOLDOWN_KEY, String(Date.now()));
  } catch {
    // Ignore
  }
  window.location.reload();
}

/**
 * Prevents auto-reload from interrupting an active PTT voice transmission.
 * If an update became ready mid-speech, reloads immediately once transmission ends.
 */
export function setPwaAutoUpdateBusy(busy: boolean): void {
  isPttBusy = busy;
  if (!busy && pendingReload) {
    window.setTimeout(() => {
      if (!isPttBusy && pendingReload) {
        triggerImmediateReload();
      }
    }, 350);
  }
}

async function checkRemoteBuildVersion(): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine || !CURRENT_BUILD_ID) return;

  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
      },
    });
    if (!res.ok) return;
    const data = (await res.json()) as {buildId?: string};
    if (data?.buildId && String(data.buildId) !== CURRENT_BUILD_ID) {
      // Force SW to fetch new worker and reload all installed devices cleanly
      if (swRegistrationRef) {
        try {
          await swRegistrationRef.update();
        } catch {
          // Ignore update race
        }
      }
      if (updateSWFn) {
        try {
          await updateSWFn(false);
        } catch {
          // Ignore
        }
      }
      triggerImmediateReload();
    }
  } catch {
    // Offline or transient network error — ignore silently
  }
}

export function initPwaAutoUpdate(): void {
  if (typeof window === 'undefined') return;

  let hadControllerOnBoot = Boolean(navigator.serviceWorker?.controller);

  updateSWFn = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (updateSWFn) {
        void updateSWFn(false).finally(() => {
          triggerImmediateReload();
        });
      } else {
        triggerImmediateReload();
      }
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      swRegistrationRef = registration;
      void registration.update();
    },
    onOfflineReady() {
      console.info('Data Evakuasi siap digunakan secara offline dan auto-update aktif.');
    },
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadControllerOnBoot) {
        // First install claim — no need to disrupt initial load
        hadControllerOnBoot = true;
        return;
      }
      triggerImmediateReload();
    });
  }

  const runUpdateCheck = () => {
    if (!navigator.onLine) return;
    if (swRegistrationRef) {
      void swRegistrationRef.update().catch(() => {});
    }
    void checkRemoteBuildVersion();
  };

  // Check immediately on foreground resume, network restore, and periodically
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runUpdateCheck();
    }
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

  // Initial lightweight check shortly after mount
  window.setTimeout(runUpdateCheck, 4000);
}
