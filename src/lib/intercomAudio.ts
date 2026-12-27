/**
 * Ultra-Low-Latency Real-Time Handy Talky Audio Engine
 * (Pure TypeScript + Web Audio API + Google Pixel Loudspeaker Reliability)
 *
 * Key optimizations:
 * - Fast TX streaming: 80ms opening burst + 150ms steady-state G.711 μ-law 8kHz packets
 *   with 1024-sample ScriptProcessor capture (~21ms @ 48kHz) for near-instant delivery.
 * - Isolated TX/RX AudioContexts: microphone capture runs on a dedicated micAudioCtx
 *   that closes immediately on TX end, preventing Google Pixel / Android Chrome from
 *   trapping loudspeaker output inside quiet MODE_IN_COMMUNICATION (earpiece) routing.
 * - Hardware-safe Pixel RX recovery: detects suspended/interrupted or frozen currentTime
 *   on playbackAudioCtx and rebuilds the AudioContext + master boosted bus seamlessly.
 * - Boosted WAV <audio> fallback: if Web Audio is temporarily suspended by mobile OS,
 *   incoming μ-law packets play directly via soft-limited PCM WAV <audio> on STREAM_MUSIC
 *   loudspeaker instead of dropping words silently.
 * - High-output Speaker Booster: up to 300% gain (3.0x) routed through a 190Hz high-pass
 *   voice-clarity filter + DynamicsCompressorNode anti-clipping limiter.
 */

export const ULAW_MIME_TYPE = 'audio/ulaw;rate=8000';
export const TARGET_SAMPLE_RATE = 8000;
export const FIRST_CHUNK_SAMPLES = 640; // 80ms opening burst @ 8kHz for instant first syllable
export const CHUNK_SAMPLES = 1200; // 150ms steady-state packets @ 8kHz (was 400ms)
export const MAX_TX_DURATION_MS = 60_000; // 60s continuous talk safety cap
export const MAX_AUDIO_BASE64_CHARS = 740_000;
export const MAX_VOLUME_BOOST = 3.0; // 300% speaker volume boost
export const DEFAULT_VOLUME_BOOST = 2.0; // 200% loud default for field clarity

// Dedicated RX loudspeaker context (never touched by getUserMedia / mic capture)
let playbackAudioCtx: AudioContext | null = null;
let masterBoostGain: GainNode | null = null;
let masterCompressor: DynamicsCompressorNode | null = null;
let masterHighPass: BiquadFilterNode | null = null;
let masterVolume = DEFAULT_VOLUME_BOOST;
let stateChangeBound = false;
let deviceChangeBound = false;
let lastObservedTime = -1;
let lastObservedWallMs = 0;

/** Hints mobile OS to prefer the main loudspeaker (STREAM_MUSIC / playback) over earpiece. */
function preferLoudspeakerAudioSession(): void {
  try {
    const nav = navigator as unknown as {
      audioSession?: {type?: string};
    };
    if (nav?.audioSession && typeof nav.audioSession === 'object') {
      nav.audioSession.type = 'playback';
    }
  } catch {
    // Unsupported browser — ignore safely
  }
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext ||
    null
  );
}

function resetPlaybackBusRefs(): void {
  try {
    masterHighPass?.disconnect();
    masterBoostGain?.disconnect();
    masterCompressor?.disconnect();
  } catch {
    // Ignore disconnect races
  }
  masterHighPass = null;
  masterBoostGain = null;
  masterCompressor = null;
}

function createFreshPlaybackContext(): AudioContext | null {
  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) return null;
  preferLoudspeakerAudioSession();
  try {
    // Use 'playback' latencyHint on Android/Pixel for rock-solid hardware loudspeaker routing
    return new AudioCtx({latencyHint: 'playback'});
  } catch {
    try {
      return new AudioCtx();
    } catch {
      return null;
    }
  }
}

function destroyPlaybackContext(): void {
  resetPlaybackBusRefs();
  if (playbackAudioCtx) {
    const old = playbackAudioCtx;
    playbackAudioCtx = null;
    stateChangeBound = false;
    lastObservedTime = -1;
    lastObservedWallMs = 0;
    try {
      void old.close().catch(() => {});
    } catch {
      // Ignore
    }
  }
}

function bindContextListeners(ctx: AudioContext): void {
  if (!stateChangeBound) {
    stateChangeBound = true;
    ctx.addEventListener('statechange', () => {
      if (playbackAudioCtx !== ctx) return;
      const st = ctx.state as string;
      if (st === 'suspended' || st === 'interrupted') {
        void ctx.resume().catch(() => {});
      }
    });
  }
  if (
    !deviceChangeBound &&
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices?.addEventListener
  ) {
    deviceChangeBound = true;
    try {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        // Re-verify loudspeaker output when Bluetooth/wired headset plugs or unplugs
        void recoverPlaybackAudio();
      });
    } catch {
      // Ignore unsupported devicechange
    }
  }
}

function getPlaybackAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  preferLoudspeakerAudioSession();

  if (playbackAudioCtx) {
    if ((playbackAudioCtx.state as string) === 'closed') {
      destroyPlaybackContext();
    } else if (playbackAudioCtx.state === 'running') {
      // Detect silent Pixel AudioFlinger freeze where state stays 'running' but clock stops
      const now = Date.now();
      if (lastObservedWallMs > 0) {
        const wallDelta = now - lastObservedWallMs;
        const audioDelta = playbackAudioCtx.currentTime - lastObservedTime;
        if (wallDelta > 450 && audioDelta <= 0.001) {
          destroyPlaybackContext();
        }
      }
      if (playbackAudioCtx) {
        lastObservedTime = playbackAudioCtx.currentTime;
        lastObservedWallMs = now;
      }
    }
  }

  if (!playbackAudioCtx) {
    playbackAudioCtx = createFreshPlaybackContext();
    if (playbackAudioCtx) {
      bindContextListeners(playbackAudioCtx);
      lastObservedTime = playbackAudioCtx.currentTime;
      lastObservedWallMs = Date.now();
    }
  }

  return playbackAudioCtx;
}

/**
 * Shared loudspeaker master bus:
 * source -> HighPass (190Hz voice clarity) -> Boost Gain (0..3.0x) -> DynamicsCompressor -> destination
 */
function getMasterOutputBus(ctx: AudioContext): AudioNode {
  if (!masterHighPass || !masterBoostGain || !masterCompressor) {
    masterHighPass = ctx.createBiquadFilter();
    masterHighPass.type = 'highpass';
    masterHighPass.frequency.value = 190;
    masterHighPass.Q.value = 0.7;

    masterBoostGain = ctx.createGain();
    masterBoostGain.gain.value = masterVolume;

    masterCompressor = ctx.createDynamicsCompressor();
    masterCompressor.threshold.value = -8;
    masterCompressor.knee.value = 10;
    masterCompressor.ratio.value = 12;
    masterCompressor.attack.value = 0.002;
    masterCompressor.release.value = 0.09;

    masterHighPass.connect(masterBoostGain);
    masterBoostGain.connect(masterCompressor);
    masterCompressor.connect(ctx.destination);
  }
  return masterHighPass;
}

export function setMasterRadioVolume(vol: number): void {
  const clamped = Math.max(
    0,
    Math.min(MAX_VOLUME_BOOST, Number.isFinite(vol) ? vol : DEFAULT_VOLUME_BOOST),
  );
  masterVolume = clamped;
  if (masterBoostGain && playbackAudioCtx && (playbackAudioCtx.state as string) !== 'closed') {
    try {
      masterBoostGain.gain.setTargetAtTime(clamped, playbackAudioCtx.currentTime, 0.015);
    } catch {
      masterBoostGain.gain.value = clamped;
    }
  }
}

export async function unlockRadioAudio(): Promise<boolean> {
  const ctx = getPlaybackAudioContext();
  if (!ctx) return false;
  getMasterOutputBus(ctx);
  if (ctx.state === 'running') {
    return true;
  }
  try {
    await ctx.resume();
    // Play a 1-sample silent buffer to satisfy mobile Safari / Android Chrome unlock heuristics
    const buf = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
    };
    src.start(0);
    lastObservedTime = ctx.currentTime;
    lastObservedWallMs = Date.now();
    const ok = (ctx.state as AudioContextState) === 'running';
    if (ok) {
      syncAllRemoteRtcRouting(ctx);
    }
    return ok;
  } catch {
    return false;
  }
}

/**
 * Forces loudspeaker health verification and rebuilds the playback AudioContext if Android/Pixel
 * left the audio sink stalled or muted after closing the microphone or switching background state.
 */
export async function recoverPlaybackAudio(): Promise<boolean> {
  preferLoudspeakerAudioSession();
  const ctx = getPlaybackAudioContext();
  if (!ctx) return false;

  if (ctx.state === 'running') {
    // Probe whether audio clock actually advances (catches silent Pixel AudioTrack stalls)
    const t0 = ctx.currentTime;
    await new Promise((r) => window.setTimeout(r, 90));
    if (playbackAudioCtx === ctx && ctx.state === 'running' && ctx.currentTime <= t0 + 0.005) {
      destroyPlaybackContext();
    }
  }

  const ok = await unlockRadioAudio();
  if (playbackAudioCtx) {
    syncAllRemoteRtcRouting(ok ? playbackAudioCtx : null);
  }
  return ok;
}

// --- Remote WebRTC Stream Routing (Shared 300% Boosted Bus + Pixel Fallback) ---

export interface RemoteRtcStreamHandle {
  setEnabled: (enabled: boolean) => void;
  detach: () => void;
}

interface RemoteRtcEntry {
  peerUid: string;
  stream: MediaStream;
  audioEl: HTMLAudioElement;
  ctx: AudioContext | null;
  srcNode: MediaStreamAudioSourceNode | null;
  enabled: boolean;
}

const activeRemoteRtcEntries = new Map<string, RemoteRtcEntry>();

function applyRemoteRtcEntryRouting(entry: RemoteRtcEntry, ctx: AudioContext | null): void {
  const canUseWebAudio = Boolean(ctx && ctx.state === 'running');
  if (!entry.enabled) {
    entry.audioEl.muted = true;
    try {
      entry.srcNode?.disconnect();
    } catch {
      // Ignore
    }
    entry.srcNode = null;
    entry.ctx = null;
    return;
  }

  if (canUseWebAudio && ctx) {
    try {
      if (entry.ctx !== ctx || !entry.srcNode) {
        try {
          entry.srcNode?.disconnect();
        } catch {
          // Ignore
        }
        entry.srcNode = ctx.createMediaStreamSource(entry.stream);
        entry.ctx = ctx;
      }
      entry.srcNode.disconnect();
      entry.srcNode.connect(getMasterOutputBus(ctx));
      // Keep hidden <audio> muted while Web Audio plays boosted 300% output (Chrome decoder trick)
      entry.audioEl.muted = true;
      void entry.audioEl.play().catch(() => {});
      return;
    } catch {
      // Fall through to unmuted direct HTMLAudio output for Pixel reliability
    }
  }

  // Fallback: unmute hidden <audio> directly so Android/Pixel STREAM_MUSIC loudspeaker fires immediately
  try {
    entry.srcNode?.disconnect();
  } catch {
    // Ignore
  }
  entry.srcNode = null;
  entry.ctx = null;
  entry.audioEl.muted = masterVolume <= 0.01;
  entry.audioEl.volume = 1.0;
  void entry.audioEl.play().catch(() => {});
}

function syncAllRemoteRtcRouting(ctx: AudioContext | null): void {
  for (const entry of activeRemoteRtcEntries.values()) {
    applyRemoteRtcEntryRouting(entry, ctx);
  }
}

export function attachRemoteWebRtcStream(
  peerUid: string,
  stream: MediaStream,
  enabled = true,
): RemoteRtcStreamHandle {
  const existing = activeRemoteRtcEntries.get(peerUid);
  if (existing) {
    try {
      existing.srcNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      existing.audioEl.pause();
      existing.audioEl.srcObject = null;
    } catch {
      // Ignore
    }
    activeRemoteRtcEntries.delete(peerUid);
  }

  const audioEl = new Audio();
  audioEl.autoplay = true;
  (audioEl as HTMLAudioElement & {playsInline?: boolean}).playsInline = true;
  audioEl.srcObject = stream;
  audioEl.muted = true;

  const entry: RemoteRtcEntry = {
    peerUid,
    stream,
    audioEl,
    ctx: null,
    srcNode: null,
    enabled,
  };
  activeRemoteRtcEntries.set(peerUid, entry);

  const ctx = getPlaybackAudioContext();
  if (ctx && ctx.state !== 'running') {
    void ctx.resume().then(() => {
      if (activeRemoteRtcEntries.get(peerUid) === entry) {
        applyRemoteRtcEntryRouting(entry, ctx);
      }
    }).catch(() => {});
  }
  applyRemoteRtcEntryRouting(entry, ctx);

  return {
    setEnabled: (nextEnabled: boolean) => {
      entry.enabled = nextEnabled;
      const curCtx = getPlaybackAudioContext();
      applyRemoteRtcEntryRouting(entry, curCtx);
    },
    detach: () => {
      if (activeRemoteRtcEntries.get(peerUid) === entry) {
        activeRemoteRtcEntries.delete(peerUid);
      }
      try {
        entry.srcNode?.disconnect();
      } catch {
        // Ignore
      }
      try {
        entry.audioEl.pause();
        entry.audioEl.srcObject = null;
      } catch {
        // Ignore
      }
    },
  };
}

function playBeepSequence(
  notes: Array<{
    freq: number;
    startOffset: number;
    duration: number;
    gain: number;
    type?: OscillatorType;
  }>,
  volume: number,
): void {
  const ctx = getPlaybackAudioContext();
  if (!ctx || ctx.state !== 'running' || volume <= 0.01) return;
  const now = ctx.currentTime;
  const beepScale = Math.min(1.4, Math.max(0.2, volume));
  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = n.type ?? 'sine';
    osc.frequency.setValueAtTime(n.freq, now + n.startOffset);
    const peak = Math.max(0.001, Math.min(0.4, n.gain * beepScale));
    gainNode.gain.setValueAtTime(0.0001, now + n.startOffset);
    gainNode.gain.exponentialRampToValueAtTime(peak, now + n.startOffset + 0.008);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + n.startOffset + n.duration);
    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.onended = () => {
      try {
        osc.disconnect();
        gainNode.disconnect();
      } catch {
        // Ignore
      }
    };
    osc.start(now + n.startOffset);
    osc.stop(now + n.startOffset + n.duration + 0.01);
  }
}

/** Short HT push-to-talk transmit start chirp */
export function playTxStartTone(volume = DEFAULT_VOLUME_BOOST): void {
  playBeepSequence(
    [
      {freq: 980, startOffset: 0, duration: 0.038, gain: 0.16, type: 'triangle'},
      {freq: 1320, startOffset: 0.038, duration: 0.048, gain: 0.18, type: 'triangle'},
    ],
    volume,
  );
}

/** Subtle squelch-open tone when remote transmission begins */
export function playRxStartTone(volume = DEFAULT_VOLUME_BOOST): void {
  playBeepSequence([{freq: 760, startOffset: 0, duration: 0.04, gain: 0.12, type: 'sine'}], volume);
}

/** Classic Handy Talky Roger Beep ("over") */
export function playRogerBeep(volume = DEFAULT_VOLUME_BOOST): void {
  playBeepSequence(
    [
      {freq: 1480, startOffset: 0, duration: 0.065, gain: 0.17, type: 'sine'},
      {freq: 1120, startOffset: 0.07, duration: 0.08, gain: 0.15, type: 'sine'},
    ],
    volume,
  );
}

export function normalizeAudioMimeType(rawMime: string): string {
  const cleaned = (rawMime || '').trim().toLowerCase();
  if (!cleaned.startsWith('audio/')) return ULAW_MIME_TYPE;
  return cleaned.slice(0, 80);
}

// --- Pure TS G.711 μ-law Codec ---

const MULAW_BIAS = 0x84;
const MULAW_CLIP = 32635;

function linearToUlaw(sampleFloat: number): number {
  // Soft preamp boost + tanh limiter on TX so quiet microphones sound strong & clear
  const boosted = Math.tanh(sampleFloat * 1.45);
  const clamped = Math.max(-1, Math.min(1, boosted));
  let sample = Math.round(clamped * 32767);
  let sign = 0;
  if (sample < 0) {
    sign = 0x80;
    sample = -sample;
  }
  if (sample > MULAW_CLIP) sample = MULAW_CLIP;
  sample += MULAW_BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (sample & expMask) === 0 && exponent > 0; expMask >>= 1) {
    exponent--;
  }
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

const ULAW_DECODE_TABLE = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const mu = ~i & 0xff;
  const sign = mu & 0x80;
  const exponent = (mu >> 4) & 0x07;
  const mantissa = mu & 0x0f;
  let t = ((mantissa << 3) + MULAW_BIAS) << exponent;
  t -= MULAW_BIAS;
  ULAW_DECODE_TABLE[i] = (sign ? -t : t) / 32768;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Builds a soft-limited, volume-boosted 16-bit PCM WAV Blob from float samples (8kHz mono). */
function createBoostedWavBlob(floatSamples: Float32Array, volumeBoost: number): Blob {
  const numSamples = floatSamples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  const gain = Math.max(0.1, Math.min(MAX_VOLUME_BOOST, volumeBoost));
  for (let i = 0; i < numSamples; i++) {
    const amplified = Math.tanh(floatSamples[i] * gain);
    const s = Math.max(-1, Math.min(1, amplified));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }

  return new Blob([buffer], {type: 'audio/wav'});
}

/**
 * Downsamples raw microphone PCM (typically 44.1kHz or 48kHz) to 8kHz mono using
 * box-filter averaging to minimize aliasing distortion on voice frequencies.
 */
function downsampleTo8k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_SAMPLE_RATE) return input;
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outLength);
  let offsetBuffer = 0;
  for (let i = 0; i < outLength; i++) {
    const nextOffsetBuffer = Math.round((i + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let j = offsetBuffer; j < nextOffsetBuffer && j < input.length; j++) {
      accum += input[j];
      count++;
    }
    output[i] = count > 0 ? accum / count : 0;
    offsetBuffer = nextOffsetBuffer;
  }
  return output;
}

function encodeUlawChunk(samples8k: Float32Array): {base64: string; durationMs: number} {
  const ulawBytes = new Uint8Array(samples8k.length);
  for (let i = 0; i < samples8k.length; i++) {
    ulawBytes[i] = linearToUlaw(samples8k[i]);
  }
  // Keep durationMs >= 100 to match firestore.rules constraint even on the fast 80ms first burst
  const durationMs = Math.max(
    100,
    Math.min(35_000, Math.round((samples8k.length / TARGET_SAMPLE_RATE) * 1000)),
  );
  return {
    base64: uint8ToBase64(ulawBytes),
    durationMs,
  };
}

export interface LiveVoiceChunk {
  streamId: string;
  seq: number;
  mimeType: string;
  base64: string;
  durationMs: number;
}

export interface ActiveLiveMicStreamer {
  getMicTrack: () => MediaStreamTrack | null;
  stop: () => Promise<void>;
  cancel: () => void;
}

export interface StartLiveMicStreamOptions {
  onChunk: (chunk: LiveVoiceChunk) => void;
  shouldEmitChunk?: () => boolean;
  onLevel?: (level01: number) => void;
  onElapsed?: (elapsedMs: number) => void;
  onAutoStop?: () => void;
}

function makeStreamId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${ts}${rand}`;
}

/**
 * Starts ultra-low-latency real-time microphone streaming on an ISOLATED micAudioCtx.
 * Closing micAudioCtx on stop ensures Android / Google Pixel immediately exits
 * MODE_IN_COMMUNICATION and restores loud main loudspeaker routing for RX playback.
 *
 * Emits an immediate 80ms opening burst, then continuous 150ms G.711 μ-law 8kHz packets.
 */
export async function startLiveMicStream(
  options: StartLiveMicStreamOptions,
): Promise<ActiveLiveMicStreamer> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Browser ini tidak mendukung akses mikrofon untuk Interkom PTT.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (err) {
    const name = (err as {name?: string})?.name ?? '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      throw new Error('Izin mikrofon ditolak. Aktifkan izin mikrofon di browser/perangkat Anda.');
    }
    if (name === 'NotFoundError') {
      throw new Error('Mikrofon tidak ditemukan pada perangkat ini.');
    }
    throw new Error(err instanceof Error ? err.message : 'Gagal mengakses mikrofon.');
  }

  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Web Audio API tidak tersedia pada perangkat ini.');
  }

  // Dedicated TX AudioContext (NEVER share with playbackAudioCtx to avoid Pixel earpiece trap!)
  let micCtx: AudioContext;
  try {
    micCtx = new AudioCtx({latencyHint: 'interactive'});
  } catch {
    micCtx = new AudioCtx();
  }
  if (micCtx.state !== 'running') {
    await micCtx.resume().catch(() => {});
  }

  const source = micCtx.createMediaStreamSource(stream);
  const analyser = micCtx.createAnalyser();
  analyser.fftSize = 256;

  // Small 1024-sample buffer (~21ms @ 48kHz) minimizes capture latency dramatically
  let processor: ScriptProcessorNode;
  try {
    processor = micCtx.createScriptProcessor(1024, 1, 1);
  } catch {
    processor = micCtx.createScriptProcessor(2048, 1, 1);
  }

  const silentGain = micCtx.createGain();
  silentGain.gain.value = 0;

  source.connect(analyser);
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(micCtx.destination);

  const streamId = makeStreamId();
  let seq = 0;
  let closed = false;
  let cancelled = false;
  const startedAt = Date.now();
  const sampleQueue: number[] = [];

  const emitSamples = (arr: number[]) => {
    if (cancelled || arr.length < 160) return;
    if (options.shouldEmitChunk && !options.shouldEmitChunk()) return;
    let floatChunk: Float32Array;
    if (arr.length < 640) {
      floatChunk = new Float32Array(640);
      for (let i = 0; i < arr.length; i++) floatChunk[i] = arr[i];
    } else {
      floatChunk = Float32Array.from(arr);
    }
    const {base64, durationMs} = encodeUlawChunk(floatChunk);
    if (base64.length < 16 || base64.length > MAX_AUDIO_BASE64_CHARS) return;
    options.onChunk({
      streamId,
      seq: seq++,
      mimeType: ULAW_MIME_TYPE,
      base64,
      durationMs,
    });
  };

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (closed || cancelled) return;
    const rawPcm = event.inputBuffer.getChannelData(0);
    const pcm8k = downsampleTo8k(rawPcm, micCtx.sampleRate);
    for (let i = 0; i < pcm8k.length; i++) {
      sampleQueue.push(pcm8k[i]);
    }
    // Immediate 80ms first packet for instant attack, then crisp 150ms live packets
    while (sampleQueue.length >= (seq === 0 ? FIRST_CHUNK_SAMPLES : CHUNK_SAMPLES)) {
      const targetSize = seq === 0 ? FIRST_CHUNK_SAMPLES : CHUNK_SAMPLES;
      const batch = sampleQueue.splice(0, targetSize);
      emitSamples(batch);
    }
  };

  const levelData = new Uint8Array(analyser.frequencyBinCount);
  const meterTimer = window.setInterval(() => {
    if (closed) return;
    const elapsed = Date.now() - startedAt;
    options.onElapsed?.(elapsed);
    analyser.getByteFrequencyData(levelData);
    let sum = 0;
    for (let i = 0; i < levelData.length; i++) sum += levelData[i];
    const avg = levelData.length > 0 ? sum / levelData.length : 0;
    options.onLevel?.(Math.min(1, avg / 90));

    if (elapsed >= MAX_TX_DURATION_MS) {
      void cleanup(true);
      options.onAutoStop?.();
    }
  }, 60);

  const cleanup = async (flushTail: boolean) => {
    if (closed) return;
    closed = true;
    window.clearInterval(meterTimer);
    if (flushTail && !cancelled && sampleQueue.length >= 160) {
      const tail = sampleQueue.splice(0, sampleQueue.length);
      emitSamples(tail);
    } else {
      sampleQueue.length = 0;
    }
    try {
      processor.onaudioprocess = null;
      source.disconnect();
      analyser.disconnect();
      processor.disconnect();
      silentGain.disconnect();
    } catch {
      // Ignore disconnect races
    }
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore
      }
    });
    // Close dedicated mic AudioContext so Android/Pixel releases MODE_IN_COMMUNICATION cleanly
    try {
      await micCtx.close();
    } catch {
      // Ignore
    }
    // Give Android/Pixel a brief beat to switch back to STREAM_MUSIC loudspeaker, then heal RX
    window.setTimeout(() => {
      void recoverPlaybackAudio();
    }, 80);
  };

  const micTrack = stream.getAudioTracks()[0] ?? null;

  return {
    getMicTrack: () => (micTrack && micTrack.readyState === 'live' ? micTrack : null),
    stop: async () => {
      await cleanup(true);
    },
    cancel: () => {
      cancelled = true;
      void cleanup(false);
    },
  };
}

// --- Ultra-Low-Latency Gapless Live Voice Player + Pixel WAV <audio> Fallback ---

export interface LiveVoiceStreamPlayerCallbacks {
  onStateChange?: (speakerName: string | null) => void;
}

export class LiveVoiceStreamPlayer {
  private callbacks: LiveVoiceStreamPlayerCallbacks;
  private nextStartTime = 0;
  private activeCtx: AudioContext | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private rogerBeepEnabled = true;
  private currentSpeakerName: string | null = null;
  private endTimer: number | null = null;
  private streamHasPlayedStartTone = false;
  // Boosted HTMLAudio fallback queue when Web Audio is temporarily unavailable/suspended on Pixel
  private fallbackQueue: Array<{url: string; senderName: string}> = [];
  private fallbackPlaying = false;
  private fallbackAudio: HTMLAudioElement | null = null;

  constructor(callbacks: LiveVoiceStreamPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  isUlawMime(mimeType: string): boolean {
    return (mimeType || '').toLowerCase().includes('ulaw');
  }

  setRogerBeepEnabled(enabled: boolean): void {
    this.rogerBeepEnabled = enabled;
  }

  private setSpeaker(name: string | null): void {
    if (this.currentSpeakerName !== name) {
      this.currentSpeakerName = name;
      this.callbacks.onStateChange?.(name);
    }
  }

  private scheduleIdleEnd(): void {
    if (this.endTimer !== null) window.clearTimeout(this.endTimer);
    this.endTimer = window.setTimeout(() => {
      this.endTimer = null;
      if (this.activeSources.size === 0 && !this.fallbackPlaying && this.fallbackQueue.length === 0) {
        if (this.streamHasPlayedStartTone && this.rogerBeepEnabled) {
          playRogerBeep(masterVolume);
        }
        this.streamHasPlayedStartTone = false;
        this.setSpeaker(null);
      }
    }, 520);
  }

  private decodeUlawPacket(base64: string): Float32Array<ArrayBuffer> | null {
    let bytes: Uint8Array;
    try {
      bytes = base64ToUint8(base64);
    } catch {
      return null;
    }
    if (bytes.length === 0) return null;

    const floatSamples = new Float32Array(new ArrayBuffer(bytes.length * 4));
    for (let i = 0; i < bytes.length; i++) {
      floatSamples[i] = ULAW_DECODE_TABLE[bytes[i]];
    }

    // Crisp micro fade-in/out on packet edges to prevent clicks/pops
    const fadeLen = Math.min(32, Math.floor(floatSamples.length / 6));
    for (let i = 0; i < fadeLen; i++) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeLen));
      floatSamples[i] *= gain;
      floatSamples[floatSamples.length - 1 - i] *= gain;
    }
    return floatSamples;
  }

  private playViaHtmlAudioFallback(floatSamples: Float32Array, senderName: string): boolean {
    if (typeof Audio === 'undefined' || masterVolume <= 0.01) return false;
    try {
      const wavBlob = createBoostedWavBlob(floatSamples, masterVolume);
      const url = URL.createObjectURL(wavBlob);
      this.fallbackQueue.push({url, senderName});
      if (this.fallbackQueue.length > 6) {
        const dropped = this.fallbackQueue.shift();
        if (dropped) URL.revokeObjectURL(dropped.url);
      }
      this.drainFallbackQueue();
      return true;
    } catch {
      return false;
    }
  }

  private drainFallbackQueue(): void {
    if (this.fallbackPlaying || this.fallbackQueue.length === 0) return;
    const item = this.fallbackQueue.shift()!;
    this.fallbackPlaying = true;
    this.setSpeaker(item.senderName);
    if (this.endTimer !== null) {
      window.clearTimeout(this.endTimer);
      this.endTimer = null;
    }

    const audio = this.fallbackAudio ?? new Audio();
    this.fallbackAudio = audio;
    audio.volume = 1.0; // Gain is already baked & soft-limited into the WAV samples
    audio.src = item.url;

    const finish = () => {
      try {
        URL.revokeObjectURL(item.url);
      } catch {
        // Ignore
      }
      this.fallbackPlaying = false;
      if (this.fallbackQueue.length > 0) {
        this.drainFallbackQueue();
      } else {
        this.scheduleIdleEnd();
      }
    };

    audio.onended = finish;
    audio.onerror = finish;
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        finish();
      });
    }
  }

  enqueueUlawPacket(packet: {base64: string; senderName: string}): boolean {
    const floatSamples = this.decodeUlawPacket(packet.base64);
    if (!floatSamples) return true;

    const ctx = getPlaybackAudioContext();
    // If AudioContext was rebuilt (e.g. after Pixel AudioFlinger recovery), reset schedule clock
    if (ctx && this.activeCtx !== ctx) {
      this.activeCtx = ctx;
      this.nextStartTime = 0;
      this.activeSources.clear();
    }

    if (!ctx || ctx.state !== 'running') {
      // Trigger immediate async resume for the next packet, AND try HTMLAudio fallback right away
      if (ctx) {
        void ctx.resume().catch(() => {});
      }
      return this.playViaHtmlAudioFallback(floatSamples, packet.senderName);
    }

    const buffer = ctx.createBuffer(1, floatSamples.length, TARGET_SAMPLE_RATE);
    buffer.copyToChannel(floatSamples, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const bus = getMasterOutputBus(ctx);
    src.connect(bus);

    const now = ctx.currentTime;
    const isNewBurst = this.nextStartTime <= now + 0.008;
    if (isNewBurst) {
      // Ultra-tight 25ms jitter cushion (was 90ms) for near-instant playback
      this.nextStartTime = now + 0.025;
      if (!this.streamHasPlayedStartTone && this.rogerBeepEnabled) {
        this.streamHasPlayedStartTone = true;
        playRxStartTone(masterVolume);
      }
    } else if (this.nextStartTime - now > 0.65) {
      // Aggressive drift clamp (was 2.5s) prevents lag buildup during mobile jitter
      this.nextStartTime = now + 0.025;
    }

    this.setSpeaker(packet.senderName);

    if (this.endTimer !== null) {
      window.clearTimeout(this.endTimer);
      this.endTimer = null;
    }

    const startAt = this.nextStartTime;
    this.nextStartTime = startAt + buffer.duration;
    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
      const remainingMs = Math.max(0, Math.round((this.nextStartTime - ctx.currentTime) * 1000));
      if (this.activeSources.size === 0 && remainingMs <= 40) {
        this.scheduleIdleEnd();
      }
    };

    try {
      src.start(startAt);
      return true;
    } catch {
      this.activeSources.delete(src);
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
      return this.playViaHtmlAudioFallback(floatSamples, packet.senderName);
    }
  }

  stop(): void {
    if (this.endTimer !== null) {
      window.clearTimeout(this.endTimer);
      this.endTimer = null;
    }
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeSources.clear();
    if (this.fallbackAudio) {
      try {
        this.fallbackAudio.pause();
        this.fallbackAudio.src = '';
      } catch {
        // Ignore
      }
    }
    for (const item of this.fallbackQueue) {
      try {
        URL.revokeObjectURL(item.url);
      } catch {
        // Ignore
      }
    }
    this.fallbackQueue = [];
    this.fallbackPlaying = false;
    this.nextStartTime = 0;
    this.streamHasPlayedStartTone = false;
    this.setSpeaker(null);
  }
}

// --- Backward-Compatible Legacy Base64 Audio Clip Playback ---

export interface AudioPlaybackHandle {
  promise: Promise<void>;
  stop: () => void;
}

export function playBase64Audio(params: {
  base64: string;
  mimeType: string;
  volume?: number;
}): AudioPlaybackHandle {
  const safeMime = normalizeAudioMimeType(params.mimeType);
  const bytes = base64ToUint8(params.base64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {type: safeMime});
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.volume = Math.max(0, Math.min(1, params.volume ?? masterVolume));

  let stopped = false;
  const cleanup = () => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  };

  const promise = new Promise<void>((resolve, reject) => {
    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      if (stopped) {
        resolve();
      } else {
        reject(new Error('Gagal memutar klip audio.'));
      }
    };
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err) => {
        cleanup();
        if (stopped) {
          resolve();
        } else {
          reject(err);
        }
      });
    }
  });

  return {
    promise,
    stop: () => {
      stopped = true;
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // Ignore
      }
      cleanup();
    },
  };
}
