import {User} from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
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
  onData: (docData: UserAccessRequestDoc | null) => void,
  onError?: (err: Error) => void,
): () => void {
  const docPath = `${ACCESS_COLLECTION}/${user.uid}`;
  const ref = doc(db, ACCESS_COLLECTION, user.uid);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapUserAccessDoc(snap.id, snap.data() as Record<string, unknown>));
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
 */
export function subscribeAllUserAccessRequests(
  onData: (items: UserAccessRequestDoc[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const q = query(collection(db, ACCESS_COLLECTION), orderBy('updatedAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) =>
        mapUserAccessDoc(d.id, d.data() as Record<string, unknown>),
      );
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
 */
export async function submitUserAccessRequest(params: {
  user: User;
  requestNote?: string;
}): Promise<void> {
  const {user, requestNote} = params;
  if (!user.email) {
    throw new Error('Akun Google harus memiliki alamat email terverifikasi.');
  }
  const docPath = `${ACCESS_COLLECTION}/${user.uid}`;
  const ref = doc(db, ACCESS_COLLECTION, user.uid);

  const safeName = (user.displayName || user.email.split('@')[0] || 'Pengguna').slice(0, 120);
  const safeNote = requestNote?.trim().slice(0, 300);

  const payload: Record<string, unknown> = {
    uid: user.uid,
    email: user.email,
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
  const safeName = (user.displayName || user.email?.split('@')[0] || 'Pengguna').slice(0, 120);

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
      reviewedBy: ownerEmail.slice(0, 255),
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
    uploaderEmail: user.email.slice(0, 255),
    uploaderUid: user.uid.slice(0, 128),
    uploaderName: (user.displayName || user.email.split('@')[0] || 'Pengguna').slice(0, 120),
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
    ? query(colRef, orderBy('createdAt', 'desc'))
    : query(colRef, where('uploaderUid', '==', user.uid));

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
      reviewedBy: approverEmail.slice(0, 255),
      reviewNote: (reviewNote?.trim() || '').slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}
