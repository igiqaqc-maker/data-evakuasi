import {User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  DEFAULT_INTERCOM_CHANNELS,
  IntercomChannelDoc,
  IntercomListenerDoc,
  IntercomTransmissionDoc,
} from '../types/evacuation';
import {db, handleFirestoreError, OperationType} from './firebase';
import {MAX_AUDIO_BASE64_CHARS, normalizeAudioMimeType} from './intercomAudio';

export const INTERCOM_CHANNELS_COLLECTION = 'intercom_channels';
export const FLOOR_LOCK_STALE_MS = 65_000;
export const LISTENER_ACTIVE_WINDOW_MS = 95_000;

function tsToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'seconds' in val) {
    const sec = Number((val as {seconds: unknown}).seconds);
    if (!Number.isNaN(sec)) return sec * 1000;
  }
  return Date.now();
}

function nullableTsToMs(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'seconds' in val) {
    const sec = Number((val as {seconds: unknown}).seconds);
    if (!Number.isNaN(sec)) return sec * 1000;
  }
  return null;
}

export function resolveIntercomDisplayName(user: User): string {
  const fromProfile = (user.displayName ?? '').trim();
  if (fromProfile.length >= 1) return fromProfile.slice(0, 120);
  const emailPrefix = (user.email ?? 'Pengguna').split('@')[0].trim();
  return (emailPrefix || 'Pengguna').slice(0, 120);
}

export function isChannelSpeakerActive(
  channel: IntercomChannelDoc | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!channel || !channel.activeSpeakerUid) return false;
  if (!channel.speakingStartedAtMs) return true;
  return nowMs - channel.speakingStartedAtMs <= FLOOR_LOCK_STALE_MS;
}

function mapChannelDoc(docId: string, raw: Record<string, unknown>): IntercomChannelDoc {
  return {
    id: String(raw.id ?? docId),
    code: String(raw.code ?? 'CH'),
    name: String(raw.name ?? 'Channel'),
    description: String(raw.description ?? ''),
    isDefault: Boolean(raw.isDefault),
    createdByEmail: String(raw.createdByEmail ?? ''),
    activeSpeakerUid:
      typeof raw.activeSpeakerUid === 'string' && raw.activeSpeakerUid.length > 0
        ? raw.activeSpeakerUid
        : null,
    activeSpeakerName:
      typeof raw.activeSpeakerName === 'string' && raw.activeSpeakerName.length > 0
        ? raw.activeSpeakerName
        : null,
    activeSpeakerEmail:
      typeof raw.activeSpeakerEmail === 'string' && raw.activeSpeakerEmail.length > 0
        ? raw.activeSpeakerEmail
        : null,
    speakingStartedAtMs: nullableTsToMs(raw.speakingStartedAt),
    createdAtMs: tsToMs(raw.createdAt),
    updatedAtMs: tsToMs(raw.updatedAt),
  };
}

function sortChannels(channels: IntercomChannelDoc[]): IntercomChannelDoc[] {
  const defaultOrder = new Map<string, number>(
    DEFAULT_INTERCOM_CHANNELS.map((seed, idx) => [seed.id, idx]),
  );
  return [...channels].sort((a, b) => {
    const aIdx = defaultOrder.get(a.id);
    const bIdx = defaultOrder.get(b.id);
    if (aIdx !== undefined && bIdx !== undefined) return aIdx - bIdx;
    if (aIdx !== undefined) return -1;
    if (bIdx !== undefined) return 1;
    return a.createdAtMs - b.createdAtMs;
  });
}

/**
 * Ensures the 4 built-in channels (Komando, Evakuasi, Medis, Darurat) exist in Firestore.
 * Safe to call from any approved user on first mount (idempotent, never overwrites existing docs).
 */
export async function ensureDefaultIntercomChannels(user: User): Promise<void> {
  if (!user.email) return;
  for (const seed of DEFAULT_INTERCOM_CHANNELS) {
    const path = `${INTERCOM_CHANNELS_COLLECTION}/${seed.id}`;
    const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, seed.id);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          id: seed.id,
          code: seed.code,
          name: seed.name,
          description: seed.description,
          isDefault: true,
          createdByEmail: user.email,
          activeSpeakerUid: null,
          activeSpeakerName: null,
          activeSpeakerEmail: null,
          speakingStartedAt: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Ignore race condition if another device seeded the same default channel simultaneously
      void path;
    }
  }
}

export function subscribeIntercomChannels(
  onData: (channels: IntercomChannelDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const colRef = collection(db, INTERCOM_CHANNELS_COLLECTION);
  return onSnapshot(
    colRef,
    (snapshot) => {
      const byId = new Map<string, IntercomChannelDoc>();
      snapshot.docs.forEach((docSnap) => {
        const mapped = mapChannelDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
        byId.set(mapped.id, mapped);
      });

      // Fallback seed preview if Firestore hasn't finished initial default creation yet
      const now = Date.now();
      for (const seed of DEFAULT_INTERCOM_CHANNELS) {
        if (!byId.has(seed.id)) {
          byId.set(seed.id, {
            id: seed.id,
            code: seed.code,
            name: seed.name,
            description: seed.description,
            isDefault: true,
            createdByEmail: 'system@evakuasi',
            activeSpeakerUid: null,
            activeSpeakerName: null,
            activeSpeakerEmail: null,
            speakingStartedAtMs: null,
            createdAtMs: now,
            updatedAtMs: now,
          });
        }
      }

      onData(sortChannels(Array.from(byId.values())));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, INTERCOM_CHANNELS_COLLECTION);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export async function createCustomIntercomChannel(params: {
  user: User;
  code: string;
  name: string;
  description: string;
}): Promise<IntercomChannelDoc> {
  if (!params.user.email) {
    throw new Error('Akun pengguna tidak memiliki alamat email yang valid.');
  }
  const cleanCode = params.code.trim().toUpperCase().slice(0, 20);
  const cleanName = params.name.trim().slice(0, 80);
  const cleanDesc = params.description.trim().slice(0, 240);

  if (!cleanCode) {
    throw new Error('Kode channel (contoh: CH 05) wajib diisi.');
  }
  if (!cleanName) {
    throw new Error('Nama channel wajib diisi.');
  }

  const randomSuffix = Math.random().toString(36).slice(2, 7);
  const channelId = `ch_${Date.now()}_${randomSuffix}`;
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${channelId}`;

  try {
    await setDoc(doc(db, INTERCOM_CHANNELS_COLLECTION, channelId), {
      id: channelId,
      code: cleanCode,
      name: cleanName,
      description: cleanDesc,
      isDefault: false,
      createdByEmail: params.user.email,
      activeSpeakerUid: null,
      activeSpeakerName: null,
      activeSpeakerEmail: null,
      speakingStartedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const now = Date.now();
    return {
      id: channelId,
      code: cleanCode,
      name: cleanName,
      description: cleanDesc,
      isDefault: false,
      createdByEmail: params.user.email,
      activeSpeakerUid: null,
      activeSpeakerName: null,
      activeSpeakerEmail: null,
      speakingStartedAtMs: null,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCustomIntercomChannel(channelId: string): Promise<void> {
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${channelId}`;
  try {
    await deleteDoc(doc(db, INTERCOM_CHANNELS_COLLECTION, channelId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function acquireChannelFloor(params: {
  channelId: string;
  user: User;
}): Promise<void> {
  if (!params.user.email) return;
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${params.channelId}`;
  try {
    await updateDoc(doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId), {
      activeSpeakerUid: params.user.uid,
      activeSpeakerName: resolveIntercomDisplayName(params.user),
      activeSpeakerEmail: params.user.email,
      speakingStartedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    // Non-fatal if doc hasn't finished seeding yet, but log structured error
    try {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } catch {
      // Allow voice transmission to continue gracefully even if floor lock update raced
    }
  }
}

export async function releaseChannelFloor(channelId: string): Promise<void> {
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${channelId}`;
  try {
    await updateDoc(doc(db, INTERCOM_CHANNELS_COLLECTION, channelId), {
      activeSpeakerUid: null,
      activeSpeakerName: null,
      activeSpeakerEmail: null,
      speakingStartedAt: null,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Best-effort floor release (never block UI cleanup)
    void path;
  }
}

export async function sendIntercomTransmission(params: {
  channelId: string;
  user: User;
  mimeType: string;
  audioBase64: string;
  durationMs: number;
  customTxId?: string;
}): Promise<string> {
  if (!params.user.email) {
    throw new Error('Akun pengguna tidak memiliki alamat email yang valid.');
  }
  if (params.audioBase64.length < 16) {
    throw new Error('Rekaman suara terlalu singkat untuk dikirim.');
  }
  if (params.audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
    throw new Error('Ukuran rekaman suara melebihi batas maksimum. Coba bicara lebih singkat.');
  }

  const sanitizedCustomId = params.customTxId
    ? params.customTxId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120)
    : '';
  const txId =
    sanitizedCustomId || `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${params.channelId}/transmissions/${txId}`;
  const durationInt = Math.min(35_000, Math.max(100, Math.round(params.durationMs)));

  try {
    await setDoc(doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId, 'transmissions', txId), {
      channelId: params.channelId,
      senderUid: params.user.uid,
      senderName: resolveIntercomDisplayName(params.user),
      senderEmail: params.user.email,
      mimeType: normalizeAudioMimeType(params.mimeType),
      audioBase64: params.audioBase64,
      durationMs: durationInt,
      createdAt: serverTimestamp(),
    });
    return txId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeChannelTransmissions(
  channelId: string,
  onData: (transmissions: IntercomTransmissionDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${channelId}/transmissions`;
  const q = query(
    collection(db, INTERCOM_CHANNELS_COLLECTION, channelId, 'transmissions'),
    orderBy('createdAt', 'desc'),
    limit(25),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: IntercomTransmissionDoc[] = snapshot.docs.map((docSnap) => {
        const raw = docSnap.data() as Record<string, unknown>;
        return {
          id: docSnap.id,
          channelId: String(raw.channelId ?? channelId),
          senderUid: String(raw.senderUid ?? ''),
          senderName: String(raw.senderName ?? 'Pengguna'),
          senderEmail: String(raw.senderEmail ?? ''),
          mimeType: String(raw.mimeType ?? 'audio/webm'),
          audioBase64: String(raw.audioBase64 ?? ''),
          durationMs: Number(raw.durationMs ?? 1000),
          createdAtMs: tsToMs(raw.createdAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}

export async function heartbeatChannelListener(params: {
  channelId: string;
  user: User;
}): Promise<void> {
  if (!params.user.email) return;
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${params.channelId}/listeners/${params.user.uid}`;
  try {
    await setDoc(doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId, 'listeners', params.user.uid), {
      uid: params.user.uid,
      displayName: resolveIntercomDisplayName(params.user),
      email: params.user.email,
      lastSeen: serverTimestamp(),
    });
  } catch {
    // Non-fatal heartbeat failure when offline or switching channels
    void path;
  }
}

export async function removeChannelListener(params: {
  channelId: string;
  uid: string;
}): Promise<void> {
  try {
    await deleteDoc(doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId, 'listeners', params.uid));
  } catch {
    // Ignore cleanup errors on tab close / channel switch
  }
}

export function subscribeChannelListeners(
  channelId: string,
  onData: (listeners: IntercomListenerDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${channelId}/listeners`;
  const colRef = collection(db, INTERCOM_CHANNELS_COLLECTION, channelId, 'listeners');
  return onSnapshot(
    colRef,
    (snapshot) => {
      const now = Date.now();
      const activeListeners: IntercomListenerDoc[] = snapshot.docs
        .map((docSnap) => {
          const raw = docSnap.data() as Record<string, unknown>;
          return {
            id: docSnap.id,
            uid: String(raw.uid ?? docSnap.id),
            displayName: String(raw.displayName ?? 'Pengguna'),
            email: String(raw.email ?? ''),
            lastSeenMs: tsToMs(raw.lastSeen),
          };
        })
        .filter((item) => now - item.lastSeenMs <= LISTENER_ACTIVE_WINDOW_MS)
        .sort((a, b) => b.lastSeenMs - a.lastSeenMs);

      onData(activeListeners);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    },
  );
}
