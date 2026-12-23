export const MAX_TX_DURATION_MS = 60_000;
export const LIVE_SAMPLE_RATE = 8000;
export const LIVE_CHUNK_SAMPLES = 3200; // 400 ms per real-time voice packet (~4.3 KB base64)
export const MIN_FINAL_CHUNK_SAMPLES = 800; // 100 ms minimum trailing flush
export const ULAW_MIME_TYPE = 'audio/ulaw;rate=8000';
export const MAX_AUDIO_BASE64_CHARS = 740_000;

export interface LiveVoiceChunk {
  base64: string;
  mimeType: string;
  durationMs: number;
  seq: number;
  streamId: string;
  isFinal: boolean;
}

export interface ActiveLiveMicStreamer {
  stop: () => Promise<void>;
  cancel: () => void;
}

export interface AudioPlaybackHandle {
  promise: Promise<void>;
  stop: () => void;
}

type WebkitAudioWindow = Window &
  typeof globalThis & {
    webkitAudioContext?: typeof AudioContext;
  };

let sharedAudioCtx: AudioContext | null = null;

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx) return sharedAudioCtx;
  const Ctx = window.AudioContext || (window as WebkitAudioWindow).webkitAudioContext;
  if (!Ctx) return null;
  try {
    sharedAudioCtx = new Ctx();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function isRadioAudioUnlocked(): boolean {
  return Boolean(sharedAudioCtx && sharedAudioCtx.state === 'running');
}

export async function unlockRadioAudio(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

function clampVolume(vol: number): number {
  if (!Number.isFinite(vol)) return 0.85;
  return Math.max(0, Math.min(1, vol));
}

function scheduleToneSequence(
  notes: Array<{
    freq: number;
    durationSec: number;
    delaySec: number;
    gain?: number;
    type?: OscillatorType;
  }>,
  volume: number,
): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx || ctx.state !== 'running') return;
  const masterVol = clampVolume(volume);
  if (masterVol <= 0.01) return;

  const now = ctx.currentTime;
  for (const note of notes) {
    try {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = note.type ?? 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.delaySec);

      const peak = Math.min(0.28, (note.gain ?? 0.16) * masterVol);
      const start = now + note.delaySec;
      const end = start + note.durationSec;

      gainNode.gain.setValueAtTime(0.0001, start);
      gainNode.gain.exponentialRampToValueAtTime(Math.max(0.0005, peak), start + 0.008);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.01);
    } catch {
      // Ignore Web Audio scheduling errors
    }
  }
}

/** Crisp Handy Talky PTT transmit-open chirp */
export function playTxStartTone(volume = 0.85): void {
  scheduleToneSequence(
    [
      {freq: 1220, durationSec: 0.045, delaySec: 0, gain: 0.15, type: 'triangle'},
      {freq: 1580, durationSec: 0.06, delaySec: 0.045, gain: 0.17, type: 'triangle'},
    ],
    volume,
  );
}

/** Gentle squelch-open tone before incoming live voice stream */
export function playRxStartTone(volume = 0.85): void {
  scheduleToneSequence(
    [
      {freq: 960, durationSec: 0.045, delaySec: 0, gain: 0.12, type: 'sine'},
      {freq: 1280, durationSec: 0.055, delaySec: 0.045, gain: 0.14, type: 'sine'},
    ],
    volume,
  );
}

/** Classic Handy Talky roger beep at end of transmission */
export function playRogerBeep(volume = 0.85): void {
  scheduleToneSequence(
    [
      {freq: 1480, durationSec: 0.055, delaySec: 0, gain: 0.14, type: 'sine'},
      {freq: 1140, durationSec: 0.075, delaySec: 0.058, gain: 0.14, type: 'sine'},
    ],
    volume,
  );
}

export function normalizeAudioMimeType(raw?: string): string {
  const cleaned = (raw ?? '').trim().slice(0, 80);
  if (cleaned.startsWith('audio/') && cleaned.length >= 5) {
    return cleaned;
  }
  return ULAW_MIME_TYPE;
}

// ============================================================================
// G.711 μ-law Codec (8kHz mono telephony / digital radio voice standard)
// Zero external dependencies, works identically across iOS Safari, Android, Desktop
// ============================================================================

const ULAW_BIAS = 0x84;
const ULAW_CLIP = 32635;

function linear16ToUlaw(sampleInt16: number): number {
  let pcm = sampleInt16;
  let sign = 0;
  if (pcm < 0) {
    sign = 0x80;
    pcm = -pcm;
  }
  if (pcm > ULAW_CLIP) pcm = ULAW_CLIP;
  pcm += ULAW_BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (pcm & expMask) === 0 && exponent > 0; exponent -= 1, expMask >>= 1) {
    // find highest bit
  }
  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  const ulawByte = ~(sign | (exponent << 4) | mantissa);
  return ulawByte & 0xff;
}

// Precomputed 256-entry lookup table for fast decoding to Float32 [-1, 1]
const ULAW_DECODE_TABLE = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let t = ((mantissa << 3) + ULAW_BIAS) << exponent;
  t -= ULAW_BIAS;
  const int16Val = sign ? -t : t;
  ULAW_DECODE_TABLE[i] = Math.max(-1, Math.min(1, int16Val / 32768));
}

function encodeFloatSamplesToUlawBase64(samples: Float32Array): string {
  const ulaw = new Uint8Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    ulaw[i] = linear16ToUlaw(int16);
  }
  let binary = '';
  const chunk = 0x4000;
  for (let i = 0; i < ulaw.length; i += chunk) {
    const sub = ulaw.subarray(i, i + chunk);
    binary += String.fromCharCode(...sub);
  }
  return window.btoa(binary);
}

function decodeUlawBase64ToFloat32(base64: string): Float32Array {
  const cleaned = base64.replace(/\s+/g, '');
  const binary = window.atob(cleaned);
  const out = new Float32Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = ULAW_DECODE_TABLE[binary.charCodeAt(i) & 0xff];
  }
  // Smooth 3ms cosine fade at chunk edges (24 samples @ 8kHz) to eliminate clicks/pops
  const fadeLen = Math.min(24, Math.floor(out.length / 4));
  for (let i = 0; i < fadeLen; i += 1) {
    const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeLen));
    out[i] *= gain;
    out[out.length - 1 - i] *= gain;
  }
  return out;
}

/**
 * Downsamples raw microphone PCM (typically 44.1kHz or 48kHz) to 8kHz mono using
 * box-filter averaging (reduces high-frequency aliasing noise cleanly).
 */
function downsampleTo8kHz(
  input: Float32Array,
  inputRate: number,
  targetRate: number,
): Float32Array {
  if (inputRate <= targetRate) return input;
  const ratio = inputRate / targetRate;
  const outLength = Math.floor(input.length / ratio);
  if (outLength <= 0) return new Float32Array(0);
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    const count = Math.max(1, end - start);
    for (let j = start; j < end; j += 1) {
      sum += input[j];
    }
    out[i] = sum / count;
  }
  return out;
}

/**
 * Starts continuous real-time microphone streaming.
 * Emits live ~400ms G.711 μ-law audio chunks WHILE the speaker is still talking
 * so listeners hear voice live in real time without waiting for PTT release.
 */
export async function startLiveMicStream(options: {
  onChunk: (chunk: LiveVoiceChunk) => void;
  onLevel?: (level0to100: number) => void;
  onElapsed?: (elapsedMs: number) => void;
  onAutoStop?: () => void;
  maxDurationMs?: number;
}): Promise<ActiveLiveMicStreamer> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    throw new Error(
      'Browser perangkat ini tidak mendukung akses mikrofon (getUserMedia). Gunakan Chrome, Edge, atau Safari versi terbaru melalui HTTPS.',
    );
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
  } catch (err: unknown) {
    const name = (err as {name?: string})?.name ?? '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      throw new Error(
        'Izin mikrofon ditolak. Aktifkan izin Mikrofon untuk situs ini di pengaturan browser lalu coba lagi.',
      );
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      throw new Error('Mikrofon tidak ditemukan pada perangkat ini.');
    }
    throw new Error(
      err instanceof Error
        ? `Gagal mengakses mikrofon: ${err.message}`
        : 'Gagal mengakses mikrofon perangkat.',
    );
  }

  const ctx = getOrCreateAudioContext();
  if (!ctx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Web Audio API tidak didukung di browser ini.');
  }
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  analyser.smoothingTimeConstant = 0.72;

  // ScriptProcessorNode provides universal live PCM capture on iOS Safari, Android Chrome, and Desktop
  const processor = ctx.createScriptProcessor(2048, 1, 1);
  // Silent output sink so ScriptProcessorNode fires onaudioprocess without local mic echo
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  source.connect(analyser);
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  const streamId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const startedAt = Date.now();
  const maxDurationMs = Math.min(MAX_TX_DURATION_MS, options.maxDurationMs ?? MAX_TX_DURATION_MS);

  let seq = 0;
  let stopped = false;
  let sampleRing = new Float32Array(0);
  let rafId: number | null = null;

  const emitSamples = (samples: Float32Array, isFinal: boolean) => {
    if (samples.length === 0) return;
    const durationMs = Math.max(100, Math.min(35_000, Math.round((samples.length / LIVE_SAMPLE_RATE) * 1000)));
    const base64 = encodeFloatSamplesToUlawBase64(samples);
    if (base64.length < 16 || base64.length > MAX_AUDIO_BASE64_CHARS) return;
    seq += 1;
    options.onChunk({
      base64,
      mimeType: ULAW_MIME_TYPE,
      durationMs,
      seq,
      streamId,
      isFinal,
    });
  };

  processor.onaudioprocess = (ev) => {
    if (stopped) return;
    const raw = ev.inputBuffer.getChannelData(0);
    const down = downsampleTo8kHz(raw, ctx.sampleRate, LIVE_SAMPLE_RATE);
    if (down.length === 0) return;

    const merged = new Float32Array(sampleRing.length + down.length);
    merged.set(sampleRing, 0);
    merged.set(down, sampleRing.length);
    sampleRing = merged;

    while (sampleRing.length >= LIVE_CHUNK_SAMPLES) {
      const slice = sampleRing.subarray(0, LIVE_CHUNK_SAMPLES);
      sampleRing = sampleRing.slice(LIVE_CHUNK_SAMPLES);
      emitSamples(slice, false);
    }
  };

  if (options.onLevel) {
    const data = new Uint8Array(analyser.frequencyBinCount);
    const pumpLevel = () => {
      if (stopped) return;
      analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i += 1) {
        const n = (data[i] - 128) / 128;
        sumSq += n * n;
      }
      const rms = Math.sqrt(sumSq / data.length);
      options.onLevel?.(Math.min(100, Math.round(rms * 320)));
      rafId = window.requestAnimationFrame(pumpLevel);
    };
    rafId = window.requestAnimationFrame(pumpLevel);
  }

  const elapsedTimer = window.setInterval(() => {
    if (!stopped) {
      options.onElapsed?.(Date.now() - startedAt);
    }
  }, 120);

  const cleanup = () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    window.clearInterval(elapsedTimer);
    window.clearTimeout(autoStopTimer);
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      analyser.disconnect();
      processor.disconnect();
      silentGain.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore
      }
    });
    options.onLevel?.(0);
  };

  const stopInternal = (flushRemaining: boolean) => {
    if (stopped) return;
    stopped = true;
    if (flushRemaining && sampleRing.length >= MIN_FINAL_CHUNK_SAMPLES) {
      emitSamples(sampleRing, true);
    }
    sampleRing = new Float32Array(0);
    cleanup();
  };

  const autoStopTimer = window.setTimeout(() => {
    if (!stopped) {
      stopInternal(true);
      options.onAutoStop?.();
    }
  }, maxDurationMs);

  return {
    stop: async () => {
      stopInternal(true);
    },
    cancel: () => {
      stopInternal(false);
    },
  };
}

// ============================================================================
// Gapless Live Voice Stream Receiver (Web Audio Scheduler)
// ============================================================================

export class LiveVoiceStreamPlayer {
  private gainNode: GainNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private volume = 0.9;
  private rogerBeepEnabled = true;
  private streamActive = false;
  private currentSpeakerName: string | null = null;
  private idleTimer: number | null = null;
  private onStateChange: (speakerName: string | null) => void;
  private onNeedsUnlock: () => void;

  constructor(options: {
    onStateChange: (speakerName: string | null) => void;
    onNeedsUnlock: () => void;
  }) {
    this.onStateChange = options.onStateChange;
    this.onNeedsUnlock = options.onNeedsUnlock;
  }

  public setVolume(vol: number): void {
    this.volume = clampVolume(vol);
    if (this.gainNode) {
      this.gainNode.gain.value = this.volume;
    }
  }

  public setRogerBeepEnabled(enabled: boolean): void {
    this.rogerBeepEnabled = enabled;
  }

  public isUlawMime(mimeType: string): boolean {
    return mimeType.toLowerCase().startsWith('audio/ulaw');
  }

  public enqueueUlawPacket(packet: {
    base64: string;
    senderName: string;
  }): boolean {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return false;

    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
      this.onNeedsUnlock();
      return false;
    }

    if (!this.gainNode) {
      this.gainNode = ctx.createGain();
      this.gainNode.gain.value = this.volume;
      this.gainNode.connect(ctx.destination);
    }

    let samples: Float32Array;
    try {
      samples = decodeUlawBase64ToFloat32(packet.base64);
    } catch {
      return false;
    }
    if (samples.length === 0) return false;

    const buffer = ctx.createBuffer(1, samples.length, LIVE_SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);

    const now = ctx.currentTime;
    const isFreshBurst = !this.streamActive || this.nextStartTime < now - 0.15;

    if (isFreshBurst) {
      if (this.rogerBeepEnabled) {
        playRxStartTone(this.volume);
      }
      // 90ms jitter cushion for smooth gapless live playback across mobile networks
      this.nextStartTime = now + 0.09;
    } else if (this.nextStartTime < now + 0.02) {
      this.nextStartTime = now + 0.02;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gainNode);

    const startTime = this.nextStartTime;
    this.nextStartTime = startTime + buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };

    try {
      source.start(startTime);
    } catch {
      this.activeSources.delete(source);
      return false;
    }

    this.streamActive = true;
    if (this.currentSpeakerName !== packet.senderName) {
      this.currentSpeakerName = packet.senderName;
      this.onStateChange(packet.senderName);
    }

    // Schedule stream-end roger beep shortly after the last scheduled packet finishes
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
    }
    const msUntilEnd = Math.max(250, Math.round((this.nextStartTime - ctx.currentTime) * 1000) + 520);
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null;
      if (this.streamActive) {
        this.streamActive = false;
        this.currentSpeakerName = null;
        this.onStateChange(null);
        if (this.rogerBeepEnabled) {
          playRogerBeep(this.volume);
        }
      }
    }, msUntilEnd);

    return true;
  }

  public stop(): void {
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore stop errors
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    if (this.streamActive || this.currentSpeakerName !== null) {
      this.streamActive = false;
      this.currentSpeakerName = null;
      this.onStateChange(null);
    }
  }
}

/** Fallback player for legacy WebM/MP4 clips from older client sessions */
export function playBase64Audio(options: {
  base64: string;
  mimeType: string;
  volume: number;
}): AudioPlaybackHandle {
  const cleaned = options.base64.replace(/\s+/g, '');
  let binaryStr: string;
  try {
    binaryStr = window.atob(cleaned);
  } catch {
    return {
      promise: Promise.reject(new Error('Format data suara tidak valid.')),
      stop: () => {},
    };
  }

  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i += 1) {
    bytes[i] = binaryStr.charCodeAt(i);
  }

  const blob = new Blob([bytes], {type: normalizeAudioMimeType(options.mimeType)});
  const objectUrl = URL.createObjectURL(blob);
  const audio = new Audio(objectUrl);
  audio.volume = clampVolume(options.volume);
  audio.preload = 'auto';
  audio.setAttribute('playsinline', 'true');

  let settled = false;
  let resolvePromise: (() => void) | null = null;

  const cleanup = () => {
    audio.onended = null;
    audio.onerror = null;
    URL.revokeObjectURL(objectUrl);
  };

  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve;

    audio.onended = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    audio.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Audio tidak dapat diputar oleh browser perangkat ini.'));
    };

    const playResult = audio.play();
    if (playResult && typeof playResult.catch === 'function') {
      playResult.catch((err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        const errorObj =
          err instanceof Error ? err : new Error(String(err || 'Playback blocked'));
        reject(errorObj);
      });
    }
  });

  const stop = () => {
    if (settled) return;
    settled = true;
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch {
      // Ignore pause errors
    }
    cleanup();
    resolvePromise?.();
  };

  return {promise, stop};
}
