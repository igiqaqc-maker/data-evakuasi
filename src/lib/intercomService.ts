import {User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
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
export const SPEAKER_LOCK_TIMEOUT_MS = 65_000;
export const LISTENER_ACTIVE_WINDOW_MS = 75_000;

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as {toMillis?: () => number}).toMillis === 'function') {
    return (val as {toMillis: () => number}).toMillis();
  }
  return Date.now();
}

function toNullableMs(val: unknown): number | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as {toMillis?: () => number}).toMillis === 'function') {
    return (val as {toMillis: () => number}).toMillis();
  }
  return null;
}

function getSafeUserDisplayName(user: User): string {
  const name = user.displayName?.trim();
  if (name) return name.slice(0, 120);
  const email = user.email?.trim() ?? 'Anggota';
  return email.split('@')[0].slice(0, 120) || 'Anggota';
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 100);
  return cleaned || `ch-${Date.now()}`;
}

export function isChannelSpeakerActive(channel: IntercomChannelDoc | null): boolean {
  if (!channel || !channel.activeSpeakerUid || !channel.speakingStartedAtMs) return false;
  return Date.now() - channel.speakingStartedAtMs < SPEAKER_LOCK_TIMEOUT_MS;
}

/**
 * Ensures the 4 built-in default Intercom channels exist in Firestore.
 * Uses deterministic IDs so repeated calls are idempotent and safe.
 */
export async function ensureDefaultIntercomChannels(user: User): Promise<void> {
  const email = user.email?.trim();
  if (!email) return;
  for (const seed of DEFAULT_INTERCOM_CHANNELS) {
    const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, seed.id);
    try {
      await setDoc(
        ref,
        {
          id: seed.id,
          code: seed.code,
          name: seed.name,
          description: seed.description,
          isDefault: true,
          createdByEmail: email,
          activeSpeakerUid: null,
          activeSpeakerName: null,
          activeSpeakerEmail: null,
          speakingStartedAt: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        {merge: false},
      );
    } catch {
      // Expected permission-denied if channel doc already exists (cannot recreate)
    }
  }
}

export function subscribeIntercomChannels(
  onData: (channels: IntercomChannelDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const q = query(collection(db, INTERCOM_CHANNELS_COLLECTION), orderBy('code', 'asc'), limit(40));
  return onSnapshot(
    q,
    (snap) => {
      const list: IntercomChannelDoc[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          code: String(data.code ?? d.id),
          name: String(data.name ?? 'Channel'),
          description: String(data.description ?? ''),
          isDefault: Boolean(data.isDefault),
          createdByEmail: String(data.createdByEmail ?? ''),
          activeSpeakerUid: data.activeSpeakerUid ? String(data.activeSpeakerUid) : null,
          activeSpeakerName: data.activeSpeakerName ? String(data.activeSpeakerName) : null,
          activeSpeakerEmail: data.activeSpeakerEmail ? String(data.activeSpeakerEmail) : null,
          speakingStartedAtMs: toNullableMs(data.speakingStartedAt),
          createdAtMs: toMs(data.createdAt),
          updatedAtMs: toMs(data.updatedAt),
        };
      });
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, INTERCOM_CHANNELS_COLLECTION);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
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
  const email = params.user.email?.trim();
  if (!email) throw new Error('Email akun tidak tersedia.');
  const code = params.code.trim().toUpperCase().slice(0, 20);
  const name = params.name.trim().slice(0, 80);
  const description = params.description.trim().slice(0, 240);
  if (!code || !name) {
    throw new Error('Kode dan nama channel wajib diisi.');
  }

  const slug = sanitizeDocId(`ch-${code.toLowerCase()}-${Date.now().toString(36)}`);
  const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, slug);

  try {
    await setDoc(ref, {
      id: slug,
      code,
      name,
      description,
      isDefault: false,
      createdByEmail: email,
      activeSpeakerUid: null,
      activeSpeakerName: null,
      activeSpeakerEmail: null,
      speakingStartedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = Date.now();
    return {
      id: slug,
      code,
      name,
      description,
      isDefault: false,
      createdByEmail: email,
      activeSpeakerUid: null,
      activeSpeakerName: null,
      activeSpeakerEmail: null,
      speakingStartedAtMs: null,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${INTERCOM_CHANNELS_COLLECTION}/${slug}`);
  }
}

export async function deleteCustomIntercomChannel(channelId: string): Promise<void> {
  const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, channelId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${INTERCOM_CHANNELS_COLLECTION}/${channelId}`);
  }
}

export async function acquireChannelFloor(params: {
  channelId: string;
  user: User;
}): Promise<void> {
  const email = params.user.email?.trim();
  if (!email) return;
  const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId);
  try {
    await updateDoc(ref, {
      activeSpeakerUid: params.user.uid,
      activeSpeakerName: getSafeUserDisplayName(params.user),
      activeSpeakerEmail: email,
      speakingStartedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal floor-lock race
  }
}

export async function releaseChannelFloor(channelId: string): Promise<void> {
  const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, channelId);
  try {
    await updateDoc(ref, {
      activeSpeakerUid: null,
      activeSpeakerName: null,
      activeSpeakerEmail: null,
      speakingStartedAt: null,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal floor-lock cleanup
  }
}

export async function sendIntercomTransmission(params: {
  channelId: string;
  user: User;
  mimeType: string;
  audioBase64: string;
  durationMs: number;
  customTxId?: string;
}): Promise<void> {
  const email = params.user.email?.trim();
  if (!email) throw new Error('Email akun tidak tersedia.');
  const safeMime = normalizeAudioMimeType(params.mimeType);
  const safeBase64 = params.audioBase64.trim();
  if (safeBase64.length < 16 || safeBase64.length > MAX_AUDIO_BASE64_CHARS) {
    throw new Error('Ukuran paket suara tidak valid.');
  }
  const safeDuration = Math.max(100, Math.min(35_000, Math.round(params.durationMs)));
  const txId = sanitizeDocId(
    params.customTxId ?? `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
  );
  const path = `${INTERCOM_CHANNELS_COLLECTION}/${params.channelId}/transmissions/${txId}`;
  const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId, 'transmissions', txId);

  try {
    await setDoc(ref, {
      channelId: params.channelId,
      senderUid: params.user.uid,
      senderName: getSafeUserDisplayName(params.user),
      senderEmail: email,
      mimeType: safeMime,
      audioBase64: safeBase64,
      durationMs: safeDuration,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeChannelTransmissions(
  channelId: string,
  onData: (items: IntercomTransmissionDoc[], isInitial: boolean) => void,
  onError: (err: Error) => void,
): () => void {
  const colPath = `${INTERCOM_CHANNELS_COLLECTION}/${channelId}/transmissions`;
  const q = query(
    collection(db, INTERCOM_CHANNELS_COLLECTION, channelId, 'transmissions'),
    orderBy('createdAt', 'desc'),
    limit(24),
  );
  let initialized = false;
  return onSnapshot(
    q,
    (snap) => {
      if (!initialized) {
        initialized = true;
        const initialList: IntercomTransmissionDoc[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            channelId: String(data.channelId ?? channelId),
            senderUid: String(data.senderUid ?? ''),
            senderName: String(data.senderName ?? 'Anggota'),
            senderEmail: String(data.senderEmail ?? ''),
            mimeType: String(data.mimeType ?? 'audio/ulaw;rate=8000'),
            audioBase64: String(data.audioBase64 ?? ''),
            durationMs: Number(data.durationMs ?? 150),
            createdAtMs: toMs(data.createdAt),
          };
        });
        onData(initialList, true);
        return;
      }

      // Delta-only path: process only newly arrived live chunks with zero redundant mapping
      const addedList: IntercomTransmissionDoc[] = [];
      for (const change of snap.docChanges()) {
        if (change.type !== 'added') continue;
        const d = change.doc;
        const data = d.data();
        addedList.push({
          id: d.id,
          channelId: String(data.channelId ?? channelId),
          senderUid: String(data.senderUid ?? ''),
          senderName: String(data.senderName ?? 'Anggota'),
          senderEmail: String(data.senderEmail ?? ''),
          mimeType: String(data.mimeType ?? 'audio/ulaw;rate=8000'),
          audioBase64: String(data.audioBase64 ?? ''),
          durationMs: Number(data.durationMs ?? 150),
          createdAtMs: toMs(data.createdAt),
        });
      }
      if (addedList.length > 0) {
        onData(addedList, false);
      }
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function heartbeatChannelListener(params: {
  channelId: string;
  user: User;
}): Promise<void> {
  const email = params.user.email?.trim();
  if (!email) return;
  const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId, 'listeners', params.user.uid);
  try {
    await setDoc(ref, {
      uid: params.user.uid,
      displayName: getSafeUserDisplayName(params.user),
      email,
      lastSeen: serverTimestamp(),
    });
  } catch {
    // Non-fatal presence heartbeat failure
  }
}

export async function removeChannelListener(params: {
  channelId: string;
  uid: string;
}): Promise<void> {
  const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, params.channelId, 'listeners', params.uid);
  try {
    await deleteDoc(ref);
  } catch {
    // Non-fatal cleanup
  }
}

export function subscribeChannelListeners(
  channelId: string,
  onData: (listeners: IntercomListenerDoc[]) => void,
  onError: (err: Error) => void,
): () => void {
  const colPath = `${INTERCOM_CHANNELS_COLLECTION}/${channelId}/listeners`;
  const q = query(
    collection(db, INTERCOM_CHANNELS_COLLECTION, channelId, 'listeners'),
    orderBy('lastSeen', 'desc'),
    limit(60),
  );
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const list: IntercomListenerDoc[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            uid: String(data.uid ?? d.id),
            displayName: String(data.displayName ?? 'Anggota'),
            email: String(data.email ?? ''),
            lastSeenMs: toMs(data.lastSeen),
          };
        })
        .filter((l) => now - l.lastSeenMs < LISTENER_ACTIVE_WINDOW_MS);
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}
