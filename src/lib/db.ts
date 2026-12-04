import {DBSchema, IDBPDatabase, openDB} from 'idb';
import {
  AppSettings,
  CheckinRecord,
  EmployeeRecord,
} from '../types/evacuation';
import {parseCsvTextToEmployees, parseCsvTextToRawRows} from './sheets';

interface EvacuationDB extends DBSchema {
  employees: {
    key: string;
    value: EmployeeRecord;
  };
  formResponses: {
    key: string;
    value: CheckinRecord;
  };
  offlineCheckins: {
    key: string;
    value: CheckinRecord;
  };
  meta: {
    key: string;
    value: {
      key: string;
      value: unknown;
    };
  };
}

const DB_NAME = 'data-evakuasi-pwa-db';
const DB_VERSION = 2;
const FALLBACK_STORAGE_KEY = 'data-evakuasi-pwa-fallback-v3';

export const DEFAULT_RESPONSES_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1wq-lBYZ4KNsNowftQB1U_o6DG4tiZmuyIErngAtHZGM/edit?usp=sharing';

export const DEFAULT_MASTER_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1m8SV80G4T9bJTcfahskE8srLRWIeTuFtNfxrBcjAy40/edit?usp=sharing';

// Bump schema version so existing caches reset legacy default coordinates to empty []
const SETTINGS_SCHEMA_VERSION = 3;

export const DEFAULT_SETTINGS: AppSettings = {
  responsesSheetUrl: DEFAULT_RESPONSES_SHEET_URL,
  masterSheetUrl: DEFAULT_MASTER_SHEET_URL,
  pollingIntervalSec: 3,
  assemblyPoints: [],
};

// Optional offline CSV fallback when user explicitly restores default CSV while offline
const FALLBACK_MASTER_CSV = `AYI ANDRIANA
DIAN HAERANI
GUNAWAN SEKARMAJI
LANI SETIANI
PONIJAN
SITI RAHMAH YULIANI
SULISTYO
TRI ASTUTI YULIANTINI
AGUS SUSANTO
CUCU CUANDI
RIAN SUMARNA
SOLIHIN SUPRIATNA
AGUS SETIADI
AI WIWIN WINAWATI
ANA MUSTOPA
CEPI ADANG SUHERMAN
DINAR NUGRAHA
FUJI KANIA RIZKI
NANA JUHANA
ANDRI CIPTA SAPUTRA
BUDI HERWANTO
CECE MUSTOPA
DEDE MAESAROH
ECEP RAHMAT HIDAYAT
ENENG NENGSIH
FITRI OKTARINI
GINA RAHMAWATI KAMILAH
HARIZAL AMRI`;

export interface LocalCacheState {
  employees: EmployeeRecord[];
  formResponses: CheckinRecord[];
  offlineCheckins: CheckinRecord[];
  settings: AppSettings;
  lastSyncedAt: string | null;
  rawMasterRows: string[][];
}

interface FallbackPersistedBlob {
  employees: EmployeeRecord[];
  formResponses: CheckinRecord[];
  offlineCheckins: CheckinRecord[];
  settings: AppSettings;
  settingsVersion: number;
  lastSyncedAt: string | null;
  rawMasterRows: string[][];
}

// In-memory store guarantees cache operations never throw even if both IndexedDB and localStorage are restricted
let memoryFallback: FallbackPersistedBlob = {
  employees: [],
  formResponses: [],
  offlineCheckins: [],
  settings: {...DEFAULT_SETTINGS, assemblyPoints: []},
  settingsVersion: SETTINGS_SCHEMA_VERSION,
  lastSyncedAt: null,
  rawMasterRows: [],
};

let dbPromise: Promise<IDBPDatabase<EvacuationDB> | null> | null = null;
let idbDisabled = false;

function readFallbackBlob(): FallbackPersistedBlob {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<FallbackPersistedBlob>;
        memoryFallback = {
          employees: Array.isArray(parsed.employees) ? parsed.employees : [],
          formResponses: Array.isArray(parsed.formResponses) ? parsed.formResponses : [],
          offlineCheckins: Array.isArray(parsed.offlineCheckins) ? parsed.offlineCheckins : [],
          settings: normalizeSettings(parsed.settings, Number(parsed.settingsVersion ?? 1)).settings,
          settingsVersion: SETTINGS_SCHEMA_VERSION,
          lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
          rawMasterRows: Array.isArray(parsed.rawMasterRows) ? parsed.rawMasterRows : [],
        };
      }
    }
  } catch {
    // localStorage unavailable in sandboxed iframe; rely on memoryFallback
  }
  return memoryFallback;
}

function writeFallbackBlob(next: FallbackPersistedBlob): void {
  memoryFallback = next;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore quota or SecurityError in restricted storage environments
  }
}

function normalizeSettings(
  savedSettings: Partial<AppSettings> | undefined,
  savedVersion: number,
): {settings: AppSettings; needsMigration: boolean} {
  const needsMigration = savedVersion < SETTINGS_SCHEMA_VERSION;
  const settings: AppSettings = {
    responsesSheetUrl:
      savedSettings?.responsesSheetUrl?.trim() || DEFAULT_RESPONSES_SHEET_URL,
    masterSheetUrl:
      savedSettings?.masterSheetUrl?.trim() || DEFAULT_MASTER_SHEET_URL,
    pollingIntervalSec: needsMigration
      ? 3
      : (savedSettings?.pollingIntervalSec ?? DEFAULT_SETTINGS.pollingIntervalSec),
    assemblyPoints: needsMigration
      ? []
      : Array.isArray(savedSettings?.assemblyPoints)
        ? savedSettings.assemblyPoints.map((ap) => ({
            name: ap.name,
            lat: typeof ap.lat === 'number' && Number.isFinite(ap.lat) ? ap.lat : null,
            lng: typeof ap.lng === 'number' && Number.isFinite(ap.lng) ? ap.lng : null,
            isAutoCalibrated: ap.isAutoCalibrated,
          }))
        : [],
  };
  return {settings, needsMigration};
}

function hasRequiredStores(db: IDBPDatabase<EvacuationDB>): boolean {
  const names = db.objectStoreNames;
  return (
    names.contains('employees') &&
    names.contains('formResponses') &&
    names.contains('offlineCheckins') &&
    names.contains('meta')
  );
}

async function tryGetDb(): Promise<IDBPDatabase<EvacuationDB> | null> {
  if (idbDisabled || typeof indexedDB === 'undefined') {
    return null;
  }

  if (!dbPromise) {
    dbPromise = openDB<EvacuationDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('employees')) {
          db.createObjectStore('employees', {keyPath: 'id'});
        }
        if (!db.objectStoreNames.contains('formResponses')) {
          db.createObjectStore('formResponses', {keyPath: 'id'});
        }
        if (!db.objectStoreNames.contains('offlineCheckins')) {
          db.createObjectStore('offlineCheckins', {keyPath: 'id'});
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', {keyPath: 'key'});
        }
      },
      blocked() {
        idbDisabled = true;
      },
      terminated() {
        dbPromise = null;
      },
    })
      .then((db) => {
        if (!hasRequiredStores(db)) {
          db.close();
          idbDisabled = true;
          return null;
        }
        return db;
      })
      .catch(() => {
        idbDisabled = true;
        dbPromise = null;
        return null;
      });
  }

  return dbPromise;
}

function markIdbFailed(): void {
  idbDisabled = true;
  dbPromise = null;
}

export async function loadLocalCache(): Promise<LocalCacheState> {
  const db = await tryGetDb();
  if (db) {
    try {
      const employees = await db.getAll('employees');
      const formResponses = await db.getAll('formResponses');
      const offlineCheckins = await db.getAll('offlineCheckins');
      const settingsEntry = await db.get('meta', 'settings');
      const settingsVersionEntry = await db.get('meta', 'settingsVersion');
      const lastSyncedEntry = await db.get('meta', 'lastSyncedAt');
      const rawMasterEntry = await db.get('meta', 'rawMasterRows');

      const rawMasterRows: string[][] = Array.isArray(rawMasterEntry?.value)
        ? (rawMasterEntry.value as string[][])
        : [];

      const savedSettings = settingsEntry?.value as Partial<AppSettings> | undefined;
      const savedVersion = Number(settingsVersionEntry?.value ?? 1);
      const {settings, needsMigration} = normalizeSettings(savedSettings, savedVersion);

      if (needsMigration) {
        const tx = db.transaction(['meta'], 'readwrite');
        await tx.objectStore('meta').put({key: 'settings', value: settings});
        await tx.objectStore('meta').put({key: 'settingsVersion', value: SETTINGS_SCHEMA_VERSION});
        await tx.done;
      }

      const lastSyncedAt = (lastSyncedEntry?.value as string | null) ?? null;

      writeFallbackBlob({
        employees,
        formResponses,
        offlineCheckins,
        settings,
        settingsVersion: SETTINGS_SCHEMA_VERSION,
        lastSyncedAt,
        rawMasterRows,
      });

      return {
        employees,
        formResponses,
        offlineCheckins,
        settings,
        lastSyncedAt,
        rawMasterRows,
      };
    } catch {
      markIdbFailed();
    }
  }

  const fb = readFallbackBlob();
  return {
    employees: fb.employees,
    formResponses: fb.formResponses,
    offlineCheckins: fb.offlineCheckins,
    settings: fb.settings,
    lastSyncedAt: fb.lastSyncedAt,
    rawMasterRows: fb.rawMasterRows,
  };
}

export async function saveEmployeesCache(
  employees: EmployeeRecord[],
  rawMasterRows?: string[][],
): Promise<string> {
  const now = new Date().toISOString();
  const fb = readFallbackBlob();
  writeFallbackBlob({
    ...fb,
    employees,
    rawMasterRows: rawMasterRows ?? fb.rawMasterRows,
    lastSyncedAt: now,
  });

  const db = await tryGetDb();
  if (db) {
    try {
      const tx = db.transaction(['employees', 'meta'], 'readwrite');
      await tx.objectStore('employees').clear();
      for (const emp of employees) {
        await tx.objectStore('employees').put(emp);
      }
      if (rawMasterRows) {
        await tx.objectStore('meta').put({key: 'rawMasterRows', value: rawMasterRows});
      }
      await tx.objectStore('meta').put({key: 'lastSyncedAt', value: now});
      await tx.done;
    } catch {
      markIdbFailed();
    }
  }
  return now;
}

export async function saveFormResponsesCache(responses: CheckinRecord[]): Promise<string> {
  const now = new Date().toISOString();
  const fb = readFallbackBlob();
  writeFallbackBlob({
    ...fb,
    formResponses: responses,
    lastSyncedAt: now,
  });

  const db = await tryGetDb();
  if (db) {
    try {
      const tx = db.transaction(['formResponses', 'meta'], 'readwrite');
      await tx.objectStore('formResponses').clear();
      for (const rec of responses) {
        await tx.objectStore('formResponses').put(rec);
      }
      await tx.objectStore('meta').put({key: 'lastSyncedAt', value: now});
      await tx.done;
    } catch {
      markIdbFailed();
    }
  }
  return now;
}

/**
 * Saves an offline field check-in with strict anti-duplication by normalizedName.
 * Updates/replaces the previous offline check-in for the same employee.
 */
export async function upsertOfflineCheckin(record: CheckinRecord): Promise<CheckinRecord[]> {
  const now = new Date().toISOString();
  const fb = readFallbackBlob();
  const nextOffline = [
    ...fb.offlineCheckins.filter((item) => item.normalizedName !== record.normalizedName),
    record,
  ];
  writeFallbackBlob({
    ...fb,
    offlineCheckins: nextOffline,
    lastSyncedAt: now,
  });

  const db = await tryGetDb();
  if (db) {
    try {
      const existing = await db.getAll('offlineCheckins');
      const tx = db.transaction(['offlineCheckins', 'meta'], 'readwrite');
      const store = tx.objectStore('offlineCheckins');
      for (const item of existing) {
        if (item.normalizedName === record.normalizedName) {
          await store.delete(item.id);
        }
      }
      await store.put(record);
      await tx.objectStore('meta').put({key: 'lastSyncedAt', value: now});
      await tx.done;
      return await db.getAll('offlineCheckins');
    } catch {
      markIdbFailed();
    }
  }
  return nextOffline;
}

export async function deleteOfflineCheckin(id: string): Promise<CheckinRecord[]> {
  const fb = readFallbackBlob();
  const nextOffline = fb.offlineCheckins.filter((item) => item.id !== id);
  writeFallbackBlob({
    ...fb,
    offlineCheckins: nextOffline,
  });

  const db = await tryGetDb();
  if (db) {
    try {
      await db.delete('offlineCheckins', id);
      return await db.getAll('offlineCheckins');
    } catch {
      markIdbFailed();
    }
  }
  return nextOffline;
}

export async function saveSettingsCache(settings: AppSettings): Promise<void> {
  const fb = readFallbackBlob();
  writeFallbackBlob({
    ...fb,
    settings,
    settingsVersion: SETTINGS_SCHEMA_VERSION,
  });

  const db = await tryGetDb();
  if (db) {
    try {
      const tx = db.transaction(['meta'], 'readwrite');
      await tx.objectStore('meta').put({key: 'settings', value: settings});
      await tx.objectStore('meta').put({key: 'settingsVersion', value: SETTINGS_SCHEMA_VERSION});
      await tx.done;
    } catch {
      markIdbFailed();
    }
  }
}

/**
 * Clears all local data caches (employees, formResponses, offlineCheckins)
 * before re-syncing fresh from configured Google Sheets URLs.
 */
export async function clearAllDataCachesForResync(): Promise<void> {
  const fb = readFallbackBlob();
  writeFallbackBlob({
    ...fb,
    employees: [],
    formResponses: [],
    offlineCheckins: [],
    rawMasterRows: [],
    lastSyncedAt: null,
  });

  const db = await tryGetDb();
  if (db) {
    try {
      const tx = db.transaction(['employees', 'formResponses', 'offlineCheckins', 'meta'], 'readwrite');
      await tx.objectStore('employees').clear();
      await tx.objectStore('formResponses').clear();
      await tx.objectStore('offlineCheckins').clear();
      await tx.objectStore('meta').put({key: 'rawMasterRows', value: []});
      await tx.objectStore('meta').put({key: 'lastSyncedAt', value: null});
      await tx.done;
    } catch {
      markIdbFailed();
    }
  }
}

export async function resetEvacuationSessionCache(): Promise<string> {
  const now = new Date().toISOString();
  const fb = readFallbackBlob();
  writeFallbackBlob({
    ...fb,
    formResponses: [],
    offlineCheckins: [],
    lastSyncedAt: now,
  });

  const db = await tryGetDb();
  if (db) {
    try {
      const tx = db.transaction(['formResponses', 'offlineCheckins', 'meta'], 'readwrite');
      await tx.objectStore('formResponses').clear();
      await tx.objectStore('offlineCheckins').clear();
      await tx.objectStore('meta').put({key: 'lastSyncedAt', value: now});
      await tx.done;
    } catch {
      markIdbFailed();
    }
  }
  return now;
}

export async function restoreSeedEmployeesFromCsv(): Promise<{
  employees: EmployeeRecord[];
  rawMasterRows: string[][];
  syncedAt: string;
}> {
  let csvText = FALLBACK_MASTER_CSV;
  try {
    const res = await fetch('/assets/aistudio/Database_Karyawan_d5bc4b1f');
    if (res.ok) {
      const fetched = await res.text();
      if (fetched.trim().length > 0) csvText = fetched;
    }
  } catch {
    // offline fallback
  }
  const rawMasterRows = parseCsvTextToRawRows(csvText);
  const employees = parseCsvTextToEmployees(csvText);
  const syncedAt = await saveEmployeesCache(employees, rawMasterRows);
  return {employees, rawMasterRows, syncedAt};
}
