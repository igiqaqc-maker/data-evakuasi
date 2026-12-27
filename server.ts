import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type {IncomingMessage} from 'node:http';
import type {Duplex} from 'node:stream';
import express from 'express';
import {WebSocket, WebSocketServer} from 'ws';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
}

interface ClientInfo {
  ws: WebSocket;
  uid: string;
  email: string;
  displayName: string;
  slot: number;
  channelId: string;
  speaking: boolean;
  lastAudioAt: number;
  lastSeenAt: number;
  frameWindowStart: number;
  frameCount: number;
}

const PORT = Number(process.env.PORT || 3000);
const OWNER_EMAIL = 'igiqaqc@gmail.com';
const WS_PATH = '/ws/intercom';
const FRAME_TYPE_AUDIO = 0x01;
const FRAME_TYPE_PING = 0x02;
const MAX_AUDIO_PAYLOAD_BYTES = 2048;
const SLOW_CLIENT_BUFFER_LIMIT = 8192; // Drop frame for slow peer so lag NEVER builds up
const MAX_FRAMES_PER_SECOND = 160;
const STALE_SPEAKING_MS = 2200;
const AUTH_TIMEOUT_MS = 10_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const CLIENT_IDLE_TIMEOUT_MS = 45_000;
const CHANNEL_ID_RE = /^[a-zA-Z0-9_-]{1,100}$/;

const CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');
let firebaseConfig: FirebaseAppletConfig = {
  projectId: process.env.FIREBASE_PROJECT_ID || '',
  firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID || '(default)',
};

try {
  if (fs.existsSync(CONFIG_PATH)) {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) as Partial<FirebaseAppletConfig>;
    if (parsed.projectId) firebaseConfig.projectId = parsed.projectId;
    if (parsed.firestoreDatabaseId) firebaseConfig.firestoreDatabaseId = parsed.firestoreDatabaseId;
  }
} catch {
  // Fallback to env vars
}

// --- Google Public Cert Cache & Firebase ID Token Verifier (No Admin SDK Needed) ---

const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;
const approvedMemberCache = new Map<string, {approved: boolean; expiresAt: number}>();

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const m = cacheControl.match(/max-age=(\d+)/i);
  if (!m) return 3600;
  const sec = Number(m[1]);
  return Number.isFinite(sec) && sec > 60 ? Math.min(sec, 21600) : 3600;
}

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const res = await fetch(CERTS_URL);
  if (!res.ok) {
    if (Object.keys(cachedCerts).length > 0) return cachedCerts;
    throw new Error('Gagal memuat sertifikat verifikasi akun.');
  }
  const data = (await res.json()) as Record<string, string>;
  cachedCerts = data;
  certsExpiresAt = now + parseMaxAgeSeconds(res.headers.get('cache-control')) * 1000;
  return cachedCerts;
}

function base64UrlDecode(input: string): Buffer {
  const norm = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

function safeDisplayName(rawName: unknown, email: string): string {
  if (typeof rawName === 'string' && rawName.trim().length > 0) {
    return rawName.trim().slice(0, 120);
  }
  return (email.split('@')[0] || 'Anggota').slice(0, 120);
}

async function verifyFirebaseIdToken(
  token: string,
  requestedName?: unknown,
): Promise<VerifiedFirebaseUser> {
  if (!firebaseConfig.projectId) {
    throw new Error('Konfigurasi Firebase projectId tidak ditemukan di server.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Format token login tidak valid.');
  }

  let header: {alg?: string; kid?: string};
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf-8')) as typeof header;
    payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf-8')) as typeof payload;
  } catch {
    throw new Error('Payload token tidak dapat dibaca.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Algoritma atau ID kunci token tidak valid.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${firebaseConfig.projectId}`;
  if (payload.aud !== firebaseConfig.projectId || payload.iss !== expectedIssuer) {
    throw new Error('Token tidak cocok dengan proyek aplikasi ini.');
  }
  if (!payload.sub || !CHANNEL_ID_RE.test(payload.sub)) {
    throw new Error('Identitas pengguna tidak valid.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sesi login telah kedaluwarsa.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 120) {
    throw new Error('Waktu token tidak valid.');
  }
  if (typeof payload.email !== 'string' || payload.email.length < 3) {
    throw new Error('Email akun tidak tersedia di token.');
  }

  let certs = await getGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Kunci verifikasi token tidak ditemukan.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const signature = base64UrlDecode(parts[2]);
  if (!verifier.verify(cert, signature)) {
    throw new Error('Tanda tangan token tidak valid.');
  }

  const email = payload.email.trim();
  const emailVerified = payload.email_verified === true;

  // Enforce same authorization model as firestore.rules (Owner or APPROVED member)
  const isOwner = emailVerified && email.toLowerCase() === OWNER_EMAIL;
  if (!isOwner) {
    const cached = approvedMemberCache.get(payload.sub);
    let approved = false;
    if (cached && cached.expiresAt > Date.now()) {
      approved = cached.approved;
    } else {
      const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
      const projId = encodeURIComponent(firebaseConfig.projectId);
      const uidEnc = encodeURIComponent(payload.sub);
      const url = `https://firestore.googleapis.com/v1/projects/${projId}/databases/${dbId}/documents/user_access_requests/${uidEnc}`;
      const res = await fetch(url, {
        headers: {Authorization: `Bearer ${token}`},
      });
      if (res.ok) {
        const docJson = (await res.json()) as {
          fields?: {status?: {stringValue?: string}};
        };
        approved = docJson.fields?.status?.stringValue === 'APPROVED';
      }
      approvedMemberCache.set(payload.sub, {
        approved,
        expiresAt: Date.now() + (approved ? 300_000 : 15_000),
      });
    }
    if (!approved) {
      throw new Error('Akun belum disetujui untuk mengakses interkom.');
    }
  }

  return {
    uid: payload.sub,
    email,
    displayName: safeDisplayName(requestedName ?? payload.name, email),
    emailVerified,
  };
}

// --- In-Memory Zero-Delay Channel Rooms ---

const rooms = new Map<string, Map<WebSocket, ClientInfo>>();
const clients = new Map<WebSocket, ClientInfo>();
let nextSlotCounter = 1;

function allocateSlot(channelId: string): number {
  const room = rooms.get(channelId);
  const used = new Set<number>();
  if (room) {
    for (const c of room.values()) used.add(c.slot);
  }
  for (let i = 0; i < 65530; i++) {
    const candidate = nextSlotCounter;
    nextSlotCounter = nextSlotCounter >= 65534 ? 1 : nextSlotCounter + 1;
    if (!used.has(candidate)) return candidate;
  }
  return 1;
}

function getOrCreateRoom(channelId: string): Map<WebSocket, ClientInfo> {
  let room = rooms.get(channelId);
  if (!room) {
    room = new Map();
    rooms.set(channelId, room);
  }
  return room;
}

function sendJson(ws: WebSocket, obj: unknown): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(obj));
  } catch {
    // Ignore transient socket close race
  }
}

function broadcastJson(channelId: string, obj: unknown, exclude?: WebSocket): void {
  const room = rooms.get(channelId);
  if (!room || room.size === 0) return;
  const serialized = JSON.stringify(obj);
  for (const [peerWs] of room) {
    if (peerWs === exclude || peerWs.readyState !== WebSocket.OPEN) continue;
    try {
      peerWs.send(serialized);
    } catch {
      // Ignore closed peer
    }
  }
}

function serializePeer(c: ClientInfo) {
  return {
    slot: c.slot,
    uid: c.uid,
    displayName: c.displayName,
    email: c.email,
    speaking: c.speaking,
  };
}

function leaveCurrentRoom(client: ClientInfo): void {
  const room = rooms.get(client.channelId);
  if (!room) return;
  const wasSpeaking = client.speaking;
  client.speaking = false;
  room.delete(client.ws);
  if (wasSpeaking) {
    broadcastJson(
      client.channelId,
      {
        type: 'peer:tx',
        uid: client.uid,
        slot: client.slot,
        displayName: client.displayName,
        active: false,
      },
      client.ws,
    );
  }
  broadcastJson(
    client.channelId,
    {type: 'peer:left', uid: client.uid, slot: client.slot},
    client.ws,
  );
  if (room.size === 0) {
    rooms.delete(client.channelId);
  }
}

function joinRoom(client: ClientInfo, nextChannelId: string): void {
  if (!CHANNEL_ID_RE.test(nextChannelId)) {
    sendJson(client.ws, {type: 'error', code: 'invalid_channel', message: 'ID channel tidak valid.'});
    return;
  }
  if (client.channelId && client.channelId !== nextChannelId) {
    leaveCurrentRoom(client);
  }
  client.channelId = nextChannelId;
  client.slot = allocateSlot(nextChannelId);
  client.speaking = false;
  const room = getOrCreateRoom(nextChannelId);
  room.set(client.ws, client);

  const peers = Array.from(room.values())
    .filter((p) => p.ws !== client.ws)
    .map(serializePeer);

  sendJson(client.ws, {
    type: 'ready',
    uid: client.uid,
    slot: client.slot,
    channelId: nextChannelId,
    peers,
  });

  broadcastJson(
    nextChannelId,
    {type: 'peer:joined', peer: serializePeer(client)},
    client.ws,
  );
}

// --- Express + Vite + HTTP Server ---

async function bootstrap(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      clients: clients.size,
      channels: rooms.size,
    });
  });

  const server = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: {
          server,
          path: '/__vite_hmr',
        },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Always serve version.json, sw.js, and manifest without stale HTTP cache
    const noStoreFiles = new Set(['/version.json', '/sw.js', '/manifest.webmanifest']);
    app.use((req, res, next) => {
      if (noStoreFiles.has(req.path)) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
      next();
    });

    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith(WS_PATH)) {
        next();
        return;
      }
      if (noStoreFiles.has(req.path)) {
        res.status(404).end();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false, // Zero compression latency for tiny 320-byte audio packets!
    maxPayload: 8192,
  });

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = request.url || '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname !== WS_PATH) {
      // Leave non-intercom upgrades (if any) untouched in dev, destroy otherwise
      if (isProd) {
        socket.destroy();
      }
      return;
    }

    // Disable Nagle's algorithm so 40ms voice frames dispatch immediately with 0ms TCP delay
    if ('setNoDelay' in socket && typeof (socket as {setNoDelay?: (v: boolean) => void}).setNoDelay === 'function') {
      (socket as {setNoDelay: (v: boolean) => void}).setNoDelay(true);
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    let client: ClientInfo | null = null;
    let authInFlight = false;

    const authTimer = setTimeout(() => {
      if (!client) {
        sendJson(ws, {type: 'error', code: 'auth_timeout', message: 'Batas waktu autentikasi habis.'});
        ws.close(4001, 'Auth timeout');
      }
    }, AUTH_TIMEOUT_MS);

    ws.on('pong', () => {
      if (client) client.lastSeenAt = Date.now();
    });

    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
      if (client) client.lastSeenAt = Date.now();
      if (isBinary) {
        const buf = Buffer.isBuffer(data)
          ? data
          : Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data);

        if (buf.length < 2) return;
        const frameType = buf[0];

        // Ultra-fast binary ping/pong RTT echo (works even before auth)
        if (frameType === FRAME_TYPE_PING && buf.length === 5) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(buf, {binary: true});
          }
          return;
        }

        if (!client || frameType !== FRAME_TYPE_AUDIO) return;
        const payloadLen = buf.length - 2;
        if (payloadLen < 1 || payloadLen > MAX_AUDIO_PAYLOAD_BYTES) return;

        // Per-socket flood guard
        const now = Date.now();
        if (now - client.frameWindowStart >= 1000) {
          client.frameWindowStart = now;
          client.frameCount = 0;
        }
        client.frameCount++;
        if (client.frameCount > MAX_FRAMES_PER_SECOND) return;

        client.lastAudioAt = now;
        client.lastSeenAt = now;
        if (!client.speaking) {
          client.speaking = true;
          broadcastJson(
            client.channelId,
            {
              type: 'peer:tx',
              uid: client.uid,
              slot: client.slot,
              displayName: client.displayName,
              active: true,
            },
            ws,
          );
        }

        const room = rooms.get(client.channelId);
        if (!room || room.size <= 1) return;

        // Build ONE zero-copy relay frame: [0x01, seq, slotHi, slotLo, ...rawUlawBytes]
        const out = Buffer.allocUnsafe(payloadLen + 4);
        out[0] = FRAME_TYPE_AUDIO;
        out[1] = buf[1];
        out[2] = (client.slot >> 8) & 0xff;
        out[3] = client.slot & 0xff;
        buf.copy(out, 4, 2);

        for (const [peerWs] of room) {
          if (peerWs === ws || peerWs.readyState !== WebSocket.OPEN) continue;
          // Drop frame for congested/stalled peer instead of accumulating multi-second lag
          if (peerWs.bufferedAmount > SLOW_CLIENT_BUFFER_LIMIT) continue;
          peerWs.send(out, {binary: true});
        }
        return;
      }

      // JSON control frame
      let msg: Record<string, unknown>;
      try {
        const text = Buffer.isBuffer(data)
          ? data.toString('utf-8')
          : Array.isArray(data)
            ? Buffer.concat(data).toString('utf-8')
            : Buffer.from(data).toString('utf-8');
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'auth') {
        if (authInFlight) return;
        const token = typeof msg.token === 'string' ? msg.token.trim() : '';
        const channelId = typeof msg.channelId === 'string' ? msg.channelId.trim() : '';
        if (!token || !CHANNEL_ID_RE.test(channelId)) {
          sendJson(ws, {type: 'error', code: 'bad_auth', message: 'Token atau channel tidak valid.'});
          ws.close(4002, 'Bad auth');
          return;
        }
        authInFlight = true;
        void verifyFirebaseIdToken(token, msg.displayName)
          .then((verified) => {
            clearTimeout(authTimer);
            if (ws.readyState !== WebSocket.OPEN) return;
            if (client) {
              client.displayName = verified.displayName;
              joinRoom(client, channelId);
              return;
            }
            client = {
              ws,
              uid: verified.uid,
              email: verified.email,
              displayName: verified.displayName,
              slot: 1,
              channelId: '',
              speaking: false,
              lastAudioAt: 0,
              lastSeenAt: Date.now(),
              frameWindowStart: Date.now(),
              frameCount: 0,
            };
            clients.set(ws, client);
            joinRoom(client, channelId);
          })
          .catch((err: unknown) => {
            clearTimeout(authTimer);
            const message =
              err instanceof Error ? err.message : 'Verifikasi akun gagal.';
            sendJson(ws, {type: 'error', code: 'unauthorized', message});
            ws.close(4003, 'Unauthorized');
          })
          .finally(() => {
            authInFlight = false;
          });
        return;
      }

      if (!client) {
        sendJson(ws, {type: 'error', code: 'unauthenticated', message: 'Harap autentikasi terlebih dahulu.'});
        return;
      }

      if (type === 'join') {
        const channelId = typeof msg.channelId === 'string' ? msg.channelId.trim() : '';
        joinRoom(client, channelId);
        return;
      }

      if (type === 'tx') {
        const active = Boolean(msg.active);
        if (active !== client.speaking) {
          client.speaking = active;
          if (active) client.lastAudioAt = Date.now();
          broadcastJson(
            client.channelId,
            {
              type: 'peer:tx',
              uid: client.uid,
              slot: client.slot,
              displayName: client.displayName,
              active,
            },
            ws,
          );
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (client) {
        leaveCurrentRoom(client);
        clients.delete(ws);
        client = null;
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimer);
      if (client) {
        leaveCurrentRoom(client);
        clients.delete(ws);
        client = null;
      }
    });
  });

  // Reap dead mobile connections cleanly (accepts app-level binary pings, audio, JSON, or WS pong)
  const heartbeatInterval = setInterval(() => {
    const now = Date.now();
    for (const [ws, client] of clients) {
      if (now - client.lastSeenAt > CLIENT_IDLE_TIMEOUT_MS) {
        leaveCurrentRoom(client);
        clients.delete(ws);
        ws.terminate();
        continue;
      }
      try {
        ws.ping();
      } catch {
        // Handled on next tick / close
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  // Clear stuck speaking flags if a device loses uplink abruptly
  const staleTxInterval = setInterval(() => {
    const now = Date.now();
    for (const client of clients.values()) {
      if (client.speaking && now - client.lastAudioAt > STALE_SPEAKING_MS) {
        client.speaking = false;
        broadcastJson(
          client.channelId,
          {
            type: 'peer:tx',
            uid: client.uid,
            slot: client.slot,
            displayName: client.displayName,
            active: false,
          },
          client.ws,
        );
      }
    }
  }, 800);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
    clearInterval(staleTxInterval);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Intercom Relay] Server running on http://0.0.0.0:${PORT} (WS: ${WS_PATH})`);
  });
}

void bootstrap();
