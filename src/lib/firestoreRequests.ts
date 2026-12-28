import {User} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ApprovalStatus,
  DetectedFormat,
  FirestoreRowItem,
  SheetWriteRequestDoc,
  UserAccessRequestDoc,
  UserAccessStatus,
} from '../types/evacuation';
import {db, handleFirestoreError, OperationType} from './firebase';

const ACCESS_COLLECTION = 'user_access_requests';
const SHEET_REQUESTS_COLLECTION = 'sheet_write_requests';

/**
 * Extracts a concise Indonesian message from structured handleFirestoreError JSON strings.
 */
export function formatFirestoreErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  let inner = raw;
  if (raw.startsWith('{') && raw.includes('"error"')) {
    try {
      const parsed = JSON.parse(raw) as {error?: string};
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        inner = parsed.error.trim();
      }
    } catch {
      // Keep raw string
    }
  }
  const lower = inner.toLowerCase();
  if (lower.includes('quota exceeded')) {
    return 'Kuota harian gratis Firestore terlampaui. Kuota akan reset otomatis besok (tengah malam waktu Pasifik).';
  }
  if (lower.includes('permission') || lower.includes('insufficient')) {
    return `${fallback} (Izin akses ditolak — pastikan akun login sudah benar dan koneksi stabil).`;
  }
  if (lower.includes('unavailable') || lower.includes('offline') || lower.includes('network')) {
    return `${fallback} (Koneksi internet terganggu, silakan coba lagi).`;
  }
  return inner || fallback;
}

function timestampToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

function mapUserAccessDoc(id: string, data: Record<string, unknown>): UserAccessRequestDoc {
  return {
    id,
    uid: String(data.uid ?? id),
    email: String(data.email ?? ''),
    displayName: String(data.displayName ?? ''),
    requestNote: typeof data.requestNote === 'string' ? data.requestNote : undefined,
    status: (data.status as UserAccessStatus) ?? 'PENDING',
    reviewNote: typeof data.reviewNote === 'string' ? data.reviewNote : undefined,
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : undefined,
    createdAtMs: timestampToMs(data.createdAt),
    updatedAtMs: timestampToMs(data.updatedAt),
  };
}

function mapSheetRequestDoc(id: string, data: Record<string, unknown>): SheetWriteRequestDoc {
  const rawRows = Array.isArray(data.rows) ? (data.rows as FirestoreRowItem[]) : [];
  return {
    id,
    rows: rawRows,
    fileName: String(data.fileName ?? ''),
    detectedFormat: (data.detectedFormat as DetectedFormat) ?? 'csv',
    rowCount: Number(data.rowCount ?? rawRows.length),
    columnCount: Number(data.columnCount ?? 1),
    spreadsheetId: String(data.spreadsheetId ?? ''),
    uploaderEmail: String(data.uploaderEmail ?? ''),
    uploaderUid: String(data.uploaderUid ?? ''),
    uploaderName: String(data.uploaderName ?? ''),
    status: (data.status as ApprovalStatus) ?? 'PENDING',
    reviewNote: typeof data.reviewNote === 'string' ? data.reviewNote : undefined,
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : undefined,
    createdAtMs: timestampToMs(data.createdAt),
    updatedAtMs: timestampToMs(data.updatedAt),
  };
}

/**
 * Subscribe to a non-owner user's own access approval status in real time.
 */
export function subscribeMyAccessRequest(
  user: User,
  onData: (docData: UserAccessRequestDoc | null, meta?: {fromCache: boolean}) => void,
  onError?: (err: Error) => void,
): () => void {
  const docPath = `${ACCESS_COLLECTION}/${user.uid}`;
  const ref = doc(db, ACCESS_COLLECTION, user.uid);

  return onSnapshot(
    ref,
    (snap) => {
      const fromCache = snap.metadata.fromCache;
      if (!snap.exists()) {
        onData(null, {fromCache});
        return;
      }
      onData(mapUserAccessDoc(snap.id, snap.data() as Record<string, unknown>), {fromCache});
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

/**
 * Subscribe to ALL user access requests (Owner igiqaqc@gmail.com only).
 * Uses limit(200) + client-side sorting so it never depends on custom Firestore indexes
 * and never silently drops documents missing an updatedAt field.
 */
export function subscribeAllUserAccessRequests(
  onData: (items: UserAccessRequestDoc[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const q = query(collection(db, ACCESS_COLLECTION), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapUserAccessDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, ACCESS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

/**
 * Creates a PENDING first-time access request for the signed-in non-owner user.
 * Checks document existence first so an offline cache miss can never accidentally
 * overwrite an existing PENDING/APPROVED/REJECTED document and trigger PERMISSION_DENIED.
 */
export async function submitUserAccessRequest(params: {
  user: User;
  requestNote?: string;
}): Promise<void> {
  const {user, requestNote} = params;
  const normalizedEmail = user.email?.trim().toLowerCase();
  if (!normalizedEmail) {
    throw new Error('Akun harus memiliki alamat email yang valid.');
  }
  const docPath = `${ACCESS_COLLECTION}/${user.uid}`;
  const ref = doc(db, ACCESS_COLLECTION, user.uid);

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      return;
    }
  } catch {
    // Proceed to create attempt; Firestore rules still guard against unauthorized writes
  }

  const safeName = (
    user.displayName?.trim() ||
    normalizedEmail.split('@')[0] ||
    'Pengguna'
  ).slice(0, 120);
  const safeNote = requestNote?.trim().slice(0, 300);

  const payload: Record<string, unknown> = {
    uid: user.uid,
    email: normalizedEmail,
    displayName: safeName,
    status: 'PENDING',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (safeNote) {
    payload.requestNote = safeNote;
  }

  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

/**
 * Re-submits a previously REJECTED user access request back to PENDING.
 */
export async function resubmitUserAccessRequest(params: {
  user: User;
  requestNote?: string;
}): Promise<void> {
  const {user, requestNote} = params;
  const docPath = `${ACCESS_COLLECTION}/${user.uid}`;
  const ref = doc(db, ACCESS_COLLECTION, user.uid);
  const safeName = (
    user.displayName?.trim() ||
    user.email?.trim().split('@')[0] ||
    'Pengguna'
  ).slice(0, 120);

  try {
    await updateDoc(ref, {
      status: 'PENDING',
      displayName: safeName,
      requestNote: (requestNote?.trim() || 'Pengajuan ulang akses aplikasi.').slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

/**
 * Owner (igiqaqc@gmail.com) approves or rejects a user's access request.
 */
export async function updateUserAccessStatus(params: {
  targetUid: string;
  status: 'APPROVED' | 'REJECTED';
  ownerEmail: string;
  reviewNote?: string;
}): Promise<void> {
  const {targetUid, status, ownerEmail, reviewNote} = params;
  const docPath = `${ACCESS_COLLECTION}/${targetUid}`;
  const ref = doc(db, ACCESS_COLLECTION, targetUid);

  try {
    await updateDoc(ref, {
      status,
      reviewedBy: ownerEmail.trim().toLowerCase().slice(0, 255),
      reviewNote: (reviewNote?.trim() || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

// =========================================================================
// Sheet Write Requests (CSV / XLS / XLSX Upload Approval Queue)
// =========================================================================

export function encodeMatrixToFirestoreRows(rows: string[][]): FirestoreRowItem[] {
  return rows.slice(0, 5000).map((row) => ({
    cells: row.slice(0, 50).map((c) => String(c ?? '')),
  }));
}

export function decodeRequestRowsToMatrix(rows: FirestoreRowItem[]): string[][] {
  return rows.map((item) => (Array.isArray(item.cells) ? item.cells.map((c) => String(c ?? '')) : []));
}

export async function createSheetWriteRequest(params: {
  user: User;
  rows: string[][];
  fileName: string;
  detectedFormat: DetectedFormat;
  spreadsheetId: string;
}): Promise<string> {
  const {user, rows, fileName, detectedFormat, spreadsheetId} = params;
  if (!user.email) {
    throw new Error('Akun tidak memiliki alamat email terverifikasi.');
  }

  const sanitizedRows = encodeMatrixToFirestoreRows(rows);
  if (sanitizedRows.length === 0) {
    throw new Error('File tidak memiliki baris data untuk dikirim.');
  }

  const columnCount = Math.min(
    50,
    Math.max(1, ...sanitizedRows.map((r) => r.cells.length)),
  );

  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const docPath = `${SHEET_REQUESTS_COLLECTION}/${requestId}`;
  const ref = doc(db, SHEET_REQUESTS_COLLECTION, requestId);

  const payload = {
    rows: sanitizedRows,
    fileName: fileName.trim().slice(0, 255),
    detectedFormat,
    rowCount: sanitizedRows.length,
    columnCount,
    spreadsheetId: spreadsheetId.trim().slice(0, 128),
    uploaderEmail: user.email.trim().toLowerCase().slice(0, 255),
    uploaderUid: user.uid.slice(0, 128),
    uploaderName: (user.displayName?.trim() || user.email.split('@')[0] || 'Pengguna').slice(0, 120),
    status: 'PENDING' as ApprovalStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return requestId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export function subscribeSheetWriteRequests(
  user: User,
  isOwner: boolean,
  onData: (items: SheetWriteRequestDoc[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const colRef = collection(db, SHEET_REQUESTS_COLLECTION);
  const q = isOwner
    ? query(colRef, limit(100))
    : query(colRef, where('uploaderUid', '==', user.uid), limit(50));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapSheetRequestDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, SHEET_REQUESTS_COLLECTION);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function updateSheetWriteRequestStatus(params: {
  requestId: string;
  status: 'ACCEPTED' | 'REJECTED';
  approverEmail: string;
  reviewNote?: string;
}): Promise<void> {
  const {requestId, status, approverEmail, reviewNote} = params;
  const docPath = `${SHEET_REQUESTS_COLLECTION}/${requestId}`;
  const ref = doc(db, SHEET_REQUESTS_COLLECTION, requestId);

  try {
    await updateDoc(ref, {
      status,
      reviewedBy: approverEmail.trim().toLowerCase().slice(0, 255),
      reviewNote: (reviewNote?.trim() || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}
