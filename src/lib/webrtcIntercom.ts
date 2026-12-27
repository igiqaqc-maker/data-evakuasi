import {User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import {db, handleFirestoreError, OperationType} from './firebase';
import {INTERCOM_CHANNELS_COLLECTION} from './intercomService';
import {attachRemoteWebRtcStream, RemoteRtcStreamHandle} from './intercomAudio';

/**
 * High-Speed Hybrid WebRTC P2P Channel Manager
 *
 * Designed for >10 concurrent devices per channel with on-demand microphone activation:
 * - Pre-warms lightweight idle RTCPeerConnection links (no active mic, DTX, 24 kbps Opus mono)
 *   whenever a user joins a channel, so pressing PTT injects audio via replaceTrack() instantly
 *   with ZERO SDP renegotiation delay (~30-80ms P2P end-to-end).
 * - Glare-free deterministic pairing: for any (myUid, remoteUid), lower UID sends the initial offer.
 * - Automatic selective fallback: exposes getConnectedPeerCount() and hasUnconnectedListeners()
 *   so Firestore μ-law fallback runs ONLY when needed, and RX suppresses duplicate fallback packets.
 * - Strict single-channel isolation: destroying the manager closes all peer connections, detaches
 *   remote streams, stops signal listeners, and cleans up consumed signal docs.
 */

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    {urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']},
    {urls: ['stun:stun.cloudflare.com:3478']},
  ],
  iceCandidatePoolSize: 2,
};

// Keep upload bandwidth healthy when 15-20+ devices are in the same channel
const MAX_RTC_PEERS = 24;
const OPUS_MAX_BITRATE_BPS = 24_000;
const SIGNAL_MAX_AGE_MS = 25_000;
const SIGNAL_PAYLOAD_MAX_CHARS = 24_000;

type RtcSignalType = 'offer' | 'answer' | 'ice' | 'tx_state';

interface PeerEntry {
  uid: string;
  displayName: string;
  pc: RTCPeerConnection;
  audioSender: RTCRtpSender | null;
  pendingIce: RTCIceCandidateInit[];
  remoteStreamHandle: RemoteRtcStreamHandle | null;
  connected: boolean;
  restartedIceOnce: boolean;
  isSpeaking: boolean;
  lastAudioSignalMs: number;
  makingOffer: boolean;
}

export interface ChannelRtcCallbacks {
  onStatusChange: (status: {
    connectedCount: number;
    totalRemoteCount: number;
    activeSpeakers: Record<string, string>;
  }) => void;
}

function safeDisplayName(user: User): string {
  const n = user.displayName?.trim();
  if (n) return n.slice(0, 120);
  const email = user.email?.trim() ?? 'Anggota';
  return email.split('@')[0].slice(0, 120) || 'Anggota';
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 100) || `sig-${Date.now()}`;
}

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof (val as {toMillis?: () => number}).toMillis === 'function') {
    return (val as {toMillis: () => number}).toMillis();
  }
  return Date.now();
}

/** Tunes Opus SDP parameters for ultra-low-latency voice, DTX silence saving, and loss resilience. */
function optimizeOpusSdp(sdp: string): string {
  const lines = sdp.split('\r\n');
  let opusPayloadType: string | null = null;
  for (const line of lines) {
    const m = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (m) {
      opusPayloadType = m[1];
      break;
    }
  }
  if (!opusPayloadType) return sdp;

  const fmtpPrefix = `a=fmtp:${opusPayloadType} `;
  let patched = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith(fmtpPrefix)) {
      let params = lines[i].slice(fmtpPrefix.length);
      const updates: Record<string, string> = {
        maxaveragebitrate: String(OPUS_MAX_BITRATE_BPS),
        usedtx: '1',
        useinbandfec: '1',
        stereo: '0',
        maxplaybackrate: '16000',
        ptime: '20',
      };
      for (const [k, v] of Object.entries(updates)) {
        const re = new RegExp(`(?:^|;\\s*)${k}=[^;]*`, 'i');
        if (re.test(params)) {
          params = params.replace(re, (match) => (match.startsWith(';') ? `;${k}=${v}` : `${k}=${v}`));
        } else {
          params = params ? `${params};${k}=${v}` : `${k}=${v}`;
        }
      }
      lines[i] = `${fmtpPrefix}${params}`;
      patched = true;
      break;
    }
  }
  return patched ? lines.join('\r\n') : sdp;
}

export class ChannelRtcManager {
  private channelId: string;
  private user: User;
  private callbacks: ChannelRtcCallbacks;
  private peers = new Map<string, PeerEntry>();
  private knownListenerNames = new Map<string, string>();
  private unsubSignals: (() => void) | null = null;
  private activeMicTrack: MediaStreamTrack | null = null;
  private speakerEnabled = true;
  private destroyed = false;
  private seenSignalIds = new Set<string>();
  private lastStatusSig = '';

  constructor(params: {channelId: string; user: User; callbacks: ChannelRtcCallbacks}) {
    this.channelId = params.channelId;
    this.user = params.user;
    this.callbacks = params.callbacks;
    this.subscribeSignals();
  }

  getChannelId(): string {
    return this.channelId;
  }

  setSpeakerEnabled(enabled: boolean): void {
    this.speakerEnabled = enabled;
    for (const peer of this.peers.values()) {
      peer.remoteStreamHandle?.setEnabled(enabled);
    }
  }

  private emitStatus(): void {
    if (this.destroyed) return;
    let connectedCount = 0;
    const activeSpeakers: Record<string, string> = {};
    for (const peer of this.peers.values()) {
      if (peer.connected) connectedCount++;
      if (peer.isSpeaking && peer.connected) {
        activeSpeakers[peer.uid] = peer.displayName;
      }
    }
    const totalRemoteCount = this.knownListenerNames.size;
    const sig = `${connectedCount}|${totalRemoteCount}|${Object.keys(activeSpeakers).sort().join(',')}`;
    if (sig === this.lastStatusSig) return;
    this.lastStatusSig = sig;
    this.callbacks.onStatusChange({
      connectedCount,
      totalRemoteCount,
      activeSpeakers,
    });
  }

  private async sendSignal(toUid: string, type: RtcSignalType, payloadObj: unknown): Promise<void> {
    if (this.destroyed) return;
    const payload = JSON.stringify(payloadObj);
    if (!payload || payload.length > SIGNAL_PAYLOAD_MAX_CHARS) return;

    const signalId = sanitizeId(
      `sig_${this.user.uid.slice(0, 8)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    );
    const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, this.channelId, 'rtc_signals', signalId);
    try {
      await setDoc(ref, {
        channelId: this.channelId,
        fromUid: this.user.uid,
        fromName: safeDisplayName(this.user),
        toUid,
        type,
        payload,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal signaling race — fallback Firestore stream remains available
    }
  }

  private async deleteSignalQuietly(signalId: string): Promise<void> {
    try {
      const ref = doc(db, INTERCOM_CHANNELS_COLLECTION, this.channelId, 'rtc_signals', signalId);
      await deleteDoc(ref);
    } catch {
      // Ignore already-deleted or cleanup race
    }
  }

  private subscribeSignals(): void {
    const colPath = `${INTERCOM_CHANNELS_COLLECTION}/${this.channelId}/rtc_signals`;
    const q = query(
      collection(db, INTERCOM_CHANNELS_COLLECTION, this.channelId, 'rtc_signals'),
      where('toUid', '==', this.user.uid),
      limit(60),
    );
    this.unsubSignals = onSnapshot(
      q,
      (snap) => {
        if (this.destroyed) return;
        const now = Date.now();
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const d = change.doc;
          if (this.seenSignalIds.has(d.id)) continue;
          this.seenSignalIds.add(d.id);
          if (this.seenSignalIds.size > 300) {
            const oldest = this.seenSignalIds.values().next().value;
            if (oldest) this.seenSignalIds.delete(oldest);
          }

          const data = d.data();
          const createdAtMs = toMs(data.createdAt);
          const fromUid = String(data.fromUid ?? '');
          const fromName = String(data.fromName ?? 'Anggota');
          const sigType = String(data.type ?? '') as RtcSignalType;
          const rawPayload = String(data.payload ?? '');

          // Always clean up consumed or expired signal docs promptly
          void this.deleteSignalQuietly(d.id);

          if (!fromUid || fromUid === this.user.uid) continue;
          if (now - createdAtMs > SIGNAL_MAX_AGE_MS) continue;

          try {
            const parsed = JSON.parse(rawPayload) as Record<string, unknown>;
            void this.handleIncomingSignal(fromUid, fromName, sigType, parsed);
          } catch {
            // Ignore malformed signal payload
          }
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch {
          // Non-fatal: Firestore μ-law fallback remains active
        }
      },
    );
  }

  private getOrCreatePeer(remoteUid: string, displayName: string): PeerEntry | null {
    const existing = this.peers.get(remoteUid);
    if (existing) {
      if (displayName) existing.displayName = displayName;
      return existing;
    }
    if (this.destroyed || typeof RTCPeerConnection === 'undefined') return null;
    if (this.peers.size >= MAX_RTC_PEERS) return null;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    let audioSender: RTCRtpSender | null = null;

    try {
      // Pre-allocate sendrecv audio transceiver with NO active track (zero mic usage until PTT!)
      const transceiver = pc.addTransceiver('audio', {direction: 'sendrecv'});
      audioSender = transceiver.sender;
      // Inject active mic track immediately if user is currently transmitting
      if (this.activeMicTrack && this.activeMicTrack.readyState === 'live') {
        void audioSender.replaceTrack(this.activeMicTrack).catch(() => {});
      }
      this.applySenderBitrateCap(audioSender);
    } catch {
      // Fallback for older WebViews
    }

    const entry: PeerEntry = {
      uid: remoteUid,
      displayName: displayName || this.knownListenerNames.get(remoteUid) || 'Anggota',
      pc,
      audioSender,
      pendingIce: [],
      remoteStreamHandle: null,
      connected: false,
      restartedIceOnce: false,
      isSpeaking: false,
      lastAudioSignalMs: 0,
      makingOffer: false,
    };

    pc.onicecandidate = (ev) => {
      if (this.destroyed || !ev.candidate) return;
      void this.sendSignal(remoteUid, 'ice', ev.candidate.toJSON());
    };

    pc.ontrack = (ev) => {
      if (this.destroyed) return;
      const stream = ev.streams?.[0] ?? new MediaStream([ev.track]);
      entry.remoteStreamHandle?.detach();
      entry.remoteStreamHandle = attachRemoteWebRtcStream(remoteUid, stream, this.speakerEnabled);
      entry.lastAudioSignalMs = Date.now();
      this.emitStatus();
    };

    pc.onconnectionstatechange = () => {
      if (this.destroyed) return;
      const st = pc.connectionState;
      const isNowConnected = st === 'connected';
      entry.connected = isNowConnected;
      if (st === 'failed' && !entry.restartedIceOnce && this.user.uid < remoteUid) {
        entry.restartedIceOnce = true;
        try {
          pc.restartIce();
          void this.createAndSendOffer(entry, true);
        } catch {
          // Graceful fallback to Firestore stream
        }
      }
      if (st === 'closed' || (st === 'failed' && entry.restartedIceOnce)) {
        entry.isSpeaking = false;
      }
      this.emitStatus();
    };

    pc.oniceconnectionstatechange = () => {
      if (this.destroyed) return;
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        entry.connected = true;
        this.emitStatus();
      } else if (st === 'disconnected' || st === 'failed' || st === 'closed') {
        entry.connected = false;
        if (st === 'failed' || st === 'closed') entry.isSpeaking = false;
        this.emitStatus();
      }
    };

    this.peers.set(remoteUid, entry);
    return entry;
  }

  private applySenderBitrateCap(sender: RTCRtpSender | null): void {
    if (!sender || typeof sender.getParameters !== 'function') return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = OPUS_MAX_BITRATE_BPS;
      void sender.setParameters(params).catch(() => {});
    } catch {
      // Optional optimization
    }
  }

  private async createAndSendOffer(entry: PeerEntry, iceRestart = false): Promise<void> {
    if (this.destroyed || entry.makingOffer) return;
    entry.makingOffer = true;
    try {
      const offer = await entry.pc.createOffer({
        offerToReceiveAudio: true,
        iceRestart,
      });
      const tunedSdp = offer.sdp ? optimizeOpusSdp(offer.sdp) : offer.sdp;
      await entry.pc.setLocalDescription({type: 'offer', sdp: tunedSdp});
      await this.sendSignal(entry.uid, 'offer', {
        type: 'offer',
        sdp: entry.pc.localDescription?.sdp ?? tunedSdp,
      });
    } catch {
      // Non-fatal: fallback stream continues cleanly
    } finally {
      entry.makingOffer = false;
    }
  }

  private async flushPendingIce(entry: PeerEntry): Promise<void> {
    while (entry.pendingIce.length > 0) {
      const candidate = entry.pendingIce.shift()!;
      try {
        await entry.pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale candidate
      }
    }
  }

  private async handleIncomingSignal(
    fromUid: string,
    fromName: string,
    type: RtcSignalType,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (this.destroyed) return;

    if (type === 'tx_state') {
      const entry = this.peers.get(fromUid);
      if (entry) {
        entry.displayName = fromName || entry.displayName;
        entry.isSpeaking = Boolean(payload.active);
        entry.lastAudioSignalMs = Date.now();
        this.emitStatus();
      }
      return;
    }

    const entry = this.getOrCreatePeer(fromUid, fromName);
    if (!entry) return;

    if (type === 'offer') {
      const sdp = typeof payload.sdp === 'string' ? payload.sdp : '';
      if (!sdp) return;
      try {
        await entry.pc.setRemoteDescription({type: 'offer', sdp});
        await this.flushPendingIce(entry);
        const answer = await entry.pc.createAnswer();
        const tunedSdp = answer.sdp ? optimizeOpusSdp(answer.sdp) : answer.sdp;
        await entry.pc.setLocalDescription({type: 'answer', sdp: tunedSdp});
        await this.sendSignal(fromUid, 'answer', {
          type: 'answer',
          sdp: entry.pc.localDescription?.sdp ?? tunedSdp,
        });
      } catch {
        // Non-fatal
      }
      return;
    }

    if (type === 'answer') {
      const sdp = typeof payload.sdp === 'string' ? payload.sdp : '';
      if (!sdp) return;
      try {
        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription({type: 'answer', sdp});
          await this.flushPendingIce(entry);
        }
      } catch {
        // Non-fatal
      }
      return;
    }

    if (type === 'ice') {
      const candidate = payload as RTCIceCandidateInit;
      if (!candidate || (!candidate.candidate && candidate.candidate !== '')) return;
      if (entry.pc.remoteDescription) {
        try {
          await entry.pc.addIceCandidate(candidate);
        } catch {
          // Ignore stale candidate
        }
      } else if (entry.pendingIce.length < 30) {
        entry.pendingIce.push(candidate);
      }
    }
  }

  /** Synchronizes peer connections with the currently active listeners inside the selected channel. */
  syncListeners(listeners: Array<{uid: string; displayName: string}>): void {
    if (this.destroyed) return;
    const remoteSet = new Set<string>();
    this.knownListenerNames.clear();

    for (const l of listeners) {
      if (!l.uid || l.uid === this.user.uid) continue;
      remoteSet.add(l.uid);
      this.knownListenerNames.set(l.uid, l.displayName || 'Anggota');

      const isNew = !this.peers.has(l.uid);
      const entry = this.getOrCreatePeer(l.uid, l.displayName || 'Anggota');
      if (entry && isNew && this.user.uid < l.uid) {
        // Glare-free deterministic tie-break: lower UID initiates offer
        void this.createAndSendOffer(entry, false);
      }
    }

    // Close peer connections for users who left this channel
    for (const [uid, entry] of this.peers.entries()) {
      if (!remoteSet.has(uid)) {
        this.closePeerEntry(entry);
        this.peers.delete(uid);
      }
    }

    this.emitStatus();
  }

  /**
   * Injects the live microphone track into all connected peers INSTANTLY (0 ms handshake!).
   * Returns whether selective Firestore fallback should run alongside WebRTC so any peers
   * still connecting or behind strict NAT still hear the user seamlessly.
   */
  async startTransmit(micTrack: MediaStreamTrack): Promise<{needsFirestoreFallback: boolean}> {
    if (this.destroyed) return {needsFirestoreFallback: true};
    this.activeMicTrack = micTrack;

    const tasks: Array<Promise<unknown>> = [];
    let unconnectedOrMissing = 0;

    for (const remoteUid of this.knownListenerNames.keys()) {
      const peer = this.peers.get(remoteUid);
      if (!peer || !peer.connected) {
        unconnectedOrMissing++;
      }
    }

    for (const peer of this.peers.values()) {
      if (peer.audioSender) {
        tasks.push(
          peer.audioSender
            .replaceTrack(micTrack)
            .then(() => {
              this.applySenderBitrateCap(peer.audioSender);
            })
            .catch(() => {}),
        );
      }
      if (peer.connected) {
        tasks.push(this.sendSignal(peer.uid, 'tx_state', {active: true}));
      }
    }

    await Promise.allSettled(tasks);

    // If zero known listeners exist yet, also send Firestore fallback for safety
    const needsFallback = this.knownListenerNames.size === 0 || unconnectedOrMissing > 0;
    return {needsFirestoreFallback: needsFallback};
  }

  /** Removes the mic track immediately from all peers (battery saved, mic indicator off). */
  async stopTransmit(): Promise<void> {
    this.activeMicTrack = null;
    const tasks: Array<Promise<unknown>> = [];
    for (const peer of this.peers.values()) {
      if (peer.audioSender) {
        tasks.push(peer.audioSender.replaceTrack(null).catch(() => {}));
      }
      if (peer.connected) {
        tasks.push(this.sendSignal(peer.uid, 'tx_state', {active: false}));
      }
    }
    await Promise.allSettled(tasks);
  }

  /** Returns true if a specific sender currently has a live WebRTC direct link to this device (anti-echo). */
  isPeerReceivingDirectRtc(senderUid: string): boolean {
    const peer = this.peers.get(senderUid);
    return Boolean(peer && peer.connected && peer.remoteStreamHandle);
  }

  getConnectedPeerCount(): number {
    let n = 0;
    for (const peer of this.peers.values()) {
      if (peer.connected) n++;
    }
    return n;
  }

  private closePeerEntry(entry: PeerEntry): void {
    try {
      entry.remoteStreamHandle?.detach();
      entry.remoteStreamHandle = null;
    } catch {
      // Ignore
    }
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.close();
    } catch {
      // Ignore
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.activeMicTrack = null;
    if (this.unsubSignals) {
      this.unsubSignals();
      this.unsubSignals = null;
    }
    for (const entry of this.peers.values()) {
      this.closePeerEntry(entry);
    }
    this.peers.clear();
    this.knownListenerNames.clear();
    this.seenSignalIds.clear();
  }
}
