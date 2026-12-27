import {User} from 'firebase/auth';

/**
 * Zero-Delay Binary WebSocket Intercom Client
 *
 * Connects directly to `/ws/intercom` on the same origin (Express + ws relay in asia-southeast1):
 * - Binary frame 0x01: [0x01, seq(1B), ...rawUlawBytes] TX -> [0x01, seq(1B), slot(2B BE), ...rawUlawBytes] RX
 * - Binary frame 0x02: 5-byte ping/pong echo for live RTT latency readout
 * - JSON messages: rare control events only (auth, join, tx, peer:joined, peer:left, peer:tx)
 * - Strict single-channel isolation enforced by the server
 */

const WS_PATH = '/ws/intercom';
const FRAME_TYPE_AUDIO = 0x01;
const FRAME_TYPE_PING = 0x02;
const MAX_TX_BUFFERED_BYTES = 4096; // Drop TX frame on momentary stall instead of building lag
const PING_INTERVAL_MS = 4000;

export interface WsPeerInfo {
  slot: number;
  uid: string;
  displayName: string;
  email: string;
  speaking: boolean;
}

export type WsConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface WsIntercomCallbacks {
  onConnectionState?: (state: WsConnectionState) => void;
  onLatencyMs?: (rttMs: number | null) => void;
  onPeersChange?: (peers: WsPeerInfo[]) => void;
  onActiveSpeakersChange?: (speakers: Record<number, string>) => void;
  onAudioFrame?: (params: {
    slot: number;
    seq: number;
    ulawBytes: Uint8Array;
    senderName: string;
  }) => void;
  onError?: (message: string) => void;
}

function buildWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${WS_PATH}`;
}

function safeDisplayName(user: User): string {
  const n = user.displayName?.trim();
  if (n) return n.slice(0, 120);
  const email = user.email?.trim() ?? 'Anggota';
  return (email.split('@')[0] || 'Anggota').slice(0, 120);
}

export class WsIntercomClient {
  private user: User;
  private channelId: string;
  private callbacks: WsIntercomCallbacks;
  private ws: WebSocket | null = null;
  private destroyed = false;
  private ready = false;
  private mySlot = 0;
  private peersBySlot = new Map<number, WsPeerInfo>();
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private lastPingSentAt = 0;
  private forceTokenRefreshNext = false;
  private txBufReusable = new Uint8Array(1024);
  private pingBuf = new Uint8Array(5);

  private handleOnlineBound: () => void;
  private handleVisibilityBound: () => void;

  constructor(params: {user: User; channelId: string; callbacks: WsIntercomCallbacks}) {
    this.user = params.user;
    this.channelId = params.channelId;
    this.callbacks = params.callbacks;

    this.handleOnlineBound = () => {
      if (!this.destroyed && (!this.ws || this.ws.readyState > WebSocket.OPEN)) {
        this.reconnectAttempt = 0;
        this.connect();
      }
    };
    this.handleVisibilityBound = () => {
      if (
        !this.destroyed &&
        document.visibilityState === 'visible' &&
        (!this.ws || this.ws.readyState > WebSocket.OPEN)
      ) {
        this.reconnectAttempt = 0;
        this.connect();
      }
    };

    window.addEventListener('online', this.handleOnlineBound);
    document.addEventListener('visibilitychange', this.handleVisibilityBound);
    this.connect();
  }

  private emitPeers(): void {
    const list = Array.from(this.peersBySlot.values());
    this.callbacks.onPeersChange?.(list);

    const speakers: Record<number, string> = {};
    for (const p of list) {
      if (p.speaking) {
        speakers[p.slot] = p.displayName || 'Anggota';
      }
    }
    this.callbacks.onActiveSpeakersChange?.(speakers);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const sendPing = () => {
      if (this.destroyed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const now = Math.floor(performance.now()) >>> 0;
      this.lastPingSentAt = performance.now();
      this.pingBuf[0] = FRAME_TYPE_PING;
      this.pingBuf[1] = (now >>> 24) & 0xff;
      this.pingBuf[2] = (now >>> 16) & 0xff;
      this.pingBuf[3] = (now >>> 8) & 0xff;
      this.pingBuf[4] = now & 0xff;
      try {
        this.ws.send(this.pingBuf);
      } catch {
        // Handled by onclose
      }
    };
    sendPing();
    this.pingTimer = window.setInterval(sendPing, PING_INTERVAL_MS);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    if (!navigator.onLine) {
      this.callbacks.onConnectionState?.('offline');
      return;
    }
    const delays = [250, 600, 1500, 4000, 8000, 15000];
    const delay = delays[Math.min(this.reconnectAttempt, delays.length - 1)];
    this.reconnectAttempt++;
    this.callbacks.onConnectionState?.('reconnecting');
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private connect(): void {
    if (this.destroyed) return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }

    this.ready = false;
    this.callbacks.onConnectionState?.(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(buildWsUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.destroyed || this.ws !== ws) {
        ws.close();
        return;
      }
      const forceRefresh = this.forceTokenRefreshNext;
      this.forceTokenRefreshNext = false;
      void this.user
        .getIdToken(forceRefresh)
        .then((token) => {
          if (this.destroyed || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          ws.send(
            JSON.stringify({
              type: 'auth',
              token,
              channelId: this.channelId,
              displayName: safeDisplayName(this.user),
            }),
          );
          this.startPingLoop();
        })
        .catch(() => {
          ws.close();
        });
    };

    ws.onmessage = (event) => {
      if (this.destroyed || this.ws !== ws) return;

      if (event.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event.data);
        if (bytes.length < 2) return;
        const frameType = bytes[0];

        if (frameType === FRAME_TYPE_PING && bytes.length === 5) {
          if (this.lastPingSentAt > 0) {
            const rtt = Math.max(1, Math.round(performance.now() - this.lastPingSentAt));
            this.callbacks.onLatencyMs?.(rtt);
          }
          return;
        }

        if (frameType === FRAME_TYPE_AUDIO && bytes.length > 4) {
          const seq = bytes[1];
          const slot = (bytes[2] << 8) | bytes[3];
          const ulawBytes = bytes.subarray(4);
          const peer = this.peersBySlot.get(slot);
          const senderName = peer?.displayName || 'Anggota';
          if (peer && !peer.speaking) {
            peer.speaking = true;
            this.emitPeers();
          }
          this.callbacks.onAudioFrame?.({slot, seq, ulawBytes, senderName});
        }
        return;
      }

      if (typeof event.data !== 'string') return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');
      if (type === 'ready') {
        this.ready = true;
        this.reconnectAttempt = 0;
        this.mySlot = Number(msg.slot || 0);
        this.peersBySlot.clear();
        const incomingPeers = Array.isArray(msg.peers) ? msg.peers : [];
        for (const p of incomingPeers) {
          if (!p || typeof p !== 'object') continue;
          const info = p as Partial<WsPeerInfo>;
          if (typeof info.slot !== 'number' || typeof info.uid !== 'string') continue;
          this.peersBySlot.set(info.slot, {
            slot: info.slot,
            uid: info.uid,
            displayName: String(info.displayName ?? 'Anggota'),
            email: String(info.email ?? ''),
            speaking: Boolean(info.speaking),
          });
        }
        this.callbacks.onConnectionState?.('connected');
        this.emitPeers();
        return;
      }

      if (type === 'peer:joined') {
        const info = msg.peer as Partial<WsPeerInfo> | undefined;
        if (info && typeof info.slot === 'number' && typeof info.uid === 'string') {
          this.peersBySlot.set(info.slot, {
            slot: info.slot,
            uid: info.uid,
            displayName: String(info.displayName ?? 'Anggota'),
            email: String(info.email ?? ''),
            speaking: Boolean(info.speaking),
          });
          this.emitPeers();
        }
        return;
      }

      if (type === 'peer:left') {
        const slot = Number(msg.slot || 0);
        if (this.peersBySlot.delete(slot)) {
          this.emitPeers();
        }
        return;
      }

      if (type === 'peer:tx') {
        const slot = Number(msg.slot || 0);
        const active = Boolean(msg.active);
        const peer = this.peersBySlot.get(slot);
        if (peer) {
          peer.speaking = active;
          if (typeof msg.displayName === 'string' && msg.displayName) {
            peer.displayName = msg.displayName;
          }
          this.emitPeers();
        }
        return;
      }

      if (type === 'error') {
        const code = String(msg.code || '');
        const message = String(msg.message || 'Gangguan koneksi interkom.');
        if (code === 'unauthorized' || code === 'auth_timeout') {
          this.forceTokenRefreshNext = true;
        }
        this.callbacks.onError?.(message);
      }
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.stopPingLoop();
      this.ws = null;
      this.ready = false;
      this.callbacks.onLatencyMs?.(null);
      if (ev.code === 4003) {
        this.forceTokenRefreshNext = true;
      }
      if (!this.destroyed) {
        this.peersBySlot.clear();
        this.emitPeers();
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      // onclose immediately follows
    };
  }

  /** Instant channel switch over the already-open WebSocket (zero reconnect delay!). */
  switchChannel(nextChannelId: string): void {
    if (!nextChannelId || nextChannelId === this.channelId) return;
    this.channelId = nextChannelId;
    this.peersBySlot.clear();
    this.emitPeers();

    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.ready) {
      this.ws.send(JSON.stringify({type: 'join', channelId: nextChannelId}));
    }
  }

  /** Sends a tiny raw binary G.711 μ-law voice frame (~322 bytes for 40ms). */
  sendAudioFrame(seq: number, ulawBytes: Uint8Array): boolean {
    if (
      this.destroyed ||
      !this.ready ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN ||
      ulawBytes.length === 0
    ) {
      return false;
    }
    // Drop frame instead of queuing stale speech during a momentary radio dip
    if (this.ws.bufferedAmount > MAX_TX_BUFFERED_BYTES) {
      return false;
    }

    const totalLen = ulawBytes.length + 2;
    if (this.txBufReusable.length < totalLen) {
      this.txBufReusable = new Uint8Array(totalLen + 128);
    }
    this.txBufReusable[0] = FRAME_TYPE_AUDIO;
    this.txBufReusable[1] = seq & 0xff;
    this.txBufReusable.set(ulawBytes, 2);
    try {
      this.ws.send(this.txBufReusable.subarray(0, totalLen));
      return true;
    } catch {
      return false;
    }
  }

  setTxActive(active: boolean): void {
    if (this.destroyed || !this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({type: 'tx', active}));
    } catch {
      // Non-fatal
    }
  }

  isConnected(): boolean {
    return Boolean(this.ready && this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  getMySlot(): number {
    return this.mySlot;
  }

  getPeerCount(): number {
    return this.peersBySlot.size;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;
    this.stopPingLoop();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    window.removeEventListener('online', this.handleOnlineBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityBound);
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close(1000, 'Client closed');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.peersBySlot.clear();
  }
}
