/**
 * Zero-Delay Real-Time Handy Talky Audio Engine
 * (AudioWorklet Binary G.711 μ-law + Interactive Web Audio + Google Pixel Loudspeaker Safe)
 *
 * Key architecture for zero growing delay & rock-solid stability:
 * - Interactive Web Audio sink (`latencyHint: 'interactive'`) for ~10-25ms output latency.
 * - AudioWorklet capture on dedicated audio thread (with ScriptProcessor(512) fallback):
 *   20ms opening burst (160B) + 40ms steady-state raw binary μ-law frames (320B).
 * - Multi-speaker parallel playback tracks (`Map<senderSlot, SpeakerTrack>`):
 *   multiple users talking on the same channel mix cleanly without stepping on each other.
 * - Hard 160ms max drift clamp: if mobile network stalls or hiccups, stale buffered audio
 *   is snapped forward immediately so delay can NEVER accumulate into multi-second lag.
 * - Dedicated TX micAudioCtx closed immediately on TX stop so Android/Pixel exits
 *   MODE_IN_COMMUNICATION cleanly and restores loud main loudspeaker output.
 * - Up to 300% loudspeaker booster (190Hz high-pass clarity + Gain 0..3.0x + limiter) +
 *   unmuted PCM WAV <audio> fallback if Web Audio is temporarily suspended by the OS.
 */

export const ULAW_MIME_TYPE = 'audio/ulaw;rate=8000';
export const TARGET_SAMPLE_RATE = 8000;
export const FIRST_CHUNK_SAMPLES = 160; // 20ms instant opening burst @ 8kHz (160 bytes!)
export const CHUNK_SAMPLES = 320; // 40ms crisp steady-state frames @ 8kHz (320 bytes!)
export const MAX_TX_DURATION_MS = 60_000; // 60s continuous talk safety cap
export const MAX_AUDIO_BASE64_CHARS = 740_000;
export const MAX_VOLUME_BOOST = 3.0; // 300% speaker volume boost
export const DEFAULT_VOLUME_BOOST = 2.0; // 200% loud default for field clarity

// Tight jitter cushion & hard ceiling so delay can NEVER build up
const INITIAL_JITTER_SEC = 0.022;
const MAX_QUEUE_DRIFT_SEC = 0.16;

// Dedicated RX loudspeaker context (never touched by getUserMedia / mic capture)
let playbackAudioCtx: AudioContext | null = null;
let masterBoostGain: GainNode | null = null;
let masterCompressor: DynamicsCompressorNode | null = null;
let masterHighPass: BiquadFilterNode | null = null;
let masterVolume = DEFAULT_VOLUME_BOOST;
let stateChangeBound = false;
let deviceChangeBound = false;

export type AudioRouteMode = 'speaker' | 'headset';

export interface AudioRouteInfo {
  mode: AudioRouteMode;
  outputDeviceId: string;
  inputDeviceId: string;
  label: string;
}

const HEADSET_DEVICE_RE =
  /headset|headphone|earphone|earbud|airpod|bluetooth|hands[- ]?free|wired|usb audio|aux|buds|sony|jbl|bose|sennheiser|soundcore|jabra|plantronics|anker|beats/i;
const BUILTIN_DEVICE_RE =
  /built[- ]?in|internal\s+(mic|speaker)|speakerphone|earpiece|receiver|laptop\s+(mic|speaker)|microphone\s+array|realtek.*speaker/i;

let currentAudioRoute: AudioRouteInfo = {
  mode: 'speaker',
  outputDeviceId: '',
  inputDeviceId: '',
  label: 'Speaker Perangkat',
};
let activeFallbackAudioEl: HTMLAudioElement | null = null;
const audioRouteListeners = new Set<(info: AudioRouteInfo) => void>();

function isExternalHeadsetDevice(device: MediaDeviceInfo): boolean {
  const id = (device.deviceId || '').trim().toLowerCase();
  if (!id || id === 'default' || id === 'communications') return false;
  const label = (device.label || '').trim();
  if (!label) return false;
  if (BUILTIN_DEVICE_RE.test(label) && !/bluetooth|usb|wired|airpod|headset|headphone|earphone|earbud/i.test(label)) {
    return false;
  }
  return HEADSET_DEVICE_RE.test(label);
}

async function detectPreferredAudioDevices(): Promise<AudioRouteInfo> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return {
      mode: 'speaker',
      outputDeviceId: '',
      inputDeviceId: '',
      label: 'Speaker Perangkat',
    };
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const headsetOutput = devices.find(
      (d) => d.kind === 'audiooutput' && isExternalHeadsetDevice(d),
    );
    const headsetInput = devices.find(
      (d) => d.kind === 'audioinput' && isExternalHeadsetDevice(d),
    );

    if (headsetOutput || headsetInput) {
      return {
        mode: 'headset',
        outputDeviceId: headsetOutput?.deviceId ?? '',
        inputDeviceId: headsetInput?.deviceId ?? '',
        label: headsetOutput?.label || headsetInput?.label || 'Headset / Earphone',
      };
    }
  } catch {
    // Ignore enumerateDevices errors on restricted browsers
  }
  return {
    mode: 'speaker',
    outputDeviceId: '',
    inputDeviceId: '',
    label: 'Speaker Perangkat',
  };
}

function notifyAudioRouteListeners(next: AudioRouteInfo): void {
  const changed =
    currentAudioRoute.mode !== next.mode ||
    currentAudioRoute.outputDeviceId !== next.outputDeviceId ||
    currentAudioRoute.inputDeviceId !== next.inputDeviceId ||
    currentAudioRoute.label !== next.label;
  currentAudioRoute = next;
  if (changed) {
    for (const cb of audioRouteListeners) {
      try {
        cb(next);
      } catch {
        // Ignore subscriber error
      }
    }
  }
}

async function applySinkIdSafe(target: unknown, sinkId: string): Promise<void> {
  if (!target || typeof target !== 'object') return;
  const sinkable = target as {setSinkId?: (id: string) => Promise<void>};
  if (typeof sinkable.setSinkId !== 'function') return;
  try {
    await sinkable.setSinkId(sinkId);
  } catch {
    // Unsupported device or browser restriction — fall back silently
  }
}

/**
 * Detects whether an earphone/headset is connected and routes Web Audio + HTMLAudio fallback
 * output to it (`setSinkId`), otherwise uses the device loudspeaker by default.
 */
export async function applyPreferredAudioOutputRoute(): Promise<AudioRouteInfo> {
  preferLoudspeakerAudioSession();
  const route = await detectPreferredAudioDevices();
  const targetSinkId = route.mode === 'headset' ? route.outputDeviceId : '';
  if (playbackAudioCtx && (playbackAudioCtx.state as string) !== 'closed') {
    await applySinkIdSafe(playbackAudioCtx, targetSinkId);
  }
  if (activeFallbackAudioEl) {
    await applySinkIdSafe(activeFallbackAudioEl, targetSinkId);
  }
  notifyAudioRouteListeners(route);
  return route;
}

export function getCurrentAudioRoute(): AudioRouteInfo {
  return currentAudioRoute;
}

function ensureDeviceChangeListener(): void {
  if (
    deviceChangeBound ||
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices?.addEventListener
  ) {
    return;
  }
  deviceChangeBound = true;
  try {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      void applyPreferredAudioOutputRoute().finally(() => {
        void recoverPlaybackAudio();
      });
    });
  } catch {
    // Ignore unsupported devicechange
  }
}

export function subscribeAudioRouteChange(cb: (info: AudioRouteInfo) => void): () => void {
  ensureDeviceChangeListener();
  audioRouteListeners.add(cb);
  cb(currentAudioRoute);
  void applyPreferredAudioOutputRoute();
  return () => {
    audioRouteListeners.delete(cb);
  };
}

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
    return new AudioCtx({latencyHint: 'interactive'});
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
  ensureDeviceChangeListener();
}

function getPlaybackAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  preferLoudspeakerAudioSession();

  if (playbackAudioCtx && (playbackAudioCtx.state as string) === 'closed') {
    destroyPlaybackContext();
  }

  if (!playbackAudioCtx) {
    playbackAudioCtx = createFreshPlaybackContext();
    if (playbackAudioCtx) {
      bindContextListeners(playbackAudioCtx);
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
    masterCompressor.knee.value = 8;
    masterCompressor.ratio.value = 12;
    masterCompressor.attack.value = 0.001;
    masterCompressor.release.value = 0.06;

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
      masterBoostGain.gain.setTargetAtTime(clamped, playbackAudioCtx.currentTime, 0.01);
    } catch {
      masterBoostGain.gain.value = clamped;
    }
  }
}

export async function unlockRadioAudio(): Promise<boolean> {
  const ctx = getPlaybackAudioContext();
  if (!ctx) return false;
  getMasterOutputBus(ctx);
  void applyPreferredAudioOutputRoute();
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
    return (ctx.state as AudioContextState) === 'running';
  } catch {
    return false;
  }
}

/**
 * Non-blocking loudspeaker health check & recovery (no artificial 90ms stall!).
 * Rebuilds playbackAudioCtx only if Android/Pixel left it closed or stuck.
 */
export async function recoverPlaybackAudio(): Promise<boolean> {
  preferLoudspeakerAudioSession();
  const ctx = getPlaybackAudioContext();
  if (!ctx) return false;
  void applyPreferredAudioOutputRoute();
  if (ctx.state === 'running') {
    return true;
  }
  return unlockRadioAudio();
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
    gainNode.gain.exponentialRampToValueAtTime(peak, now + n.startOffset + 0.006);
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

export function playTxStartTone(volume = DEFAULT_VOLUME_BOOST): void {
  playBeepSequence(
    [
      {freq: 980, startOffset: 0, duration: 0.032, gain: 0.14, type: 'triangle'},
      {freq: 1320, startOffset: 0.032, duration: 0.04, gain: 0.16, type: 'triangle'},
    ],
    volume,
  );
}

export function playRxStartTone(volume = DEFAULT_VOLUME_BOOST): void {
  playBeepSequence([{freq: 760, startOffset: 0, duration: 0.034, gain: 0.11, type: 'sine'}], volume);
}

export function playRogerBeep(volume = DEFAULT_VOLUME_BOOST): void {
  playBeepSequence(
    [
      {freq: 1480, startOffset: 0, duration: 0.055, gain: 0.15, type: 'sine'},
      {freq: 1120, startOffset: 0.06, duration: 0.07, gain: 0.13, type: 'sine'},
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
  const boosted = Math.tanh(sampleFloat * 1.5);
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
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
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

function encodeUlawBytes(samples8k: Float32Array): Uint8Array {
  const out = new Uint8Array(samples8k.length);
  for (let i = 0; i < samples8k.length; i++) {
    out[i] = linearToUlaw(samples8k[i]);
  }
  return out;
}

// Inline AudioWorklet processor running on the dedicated real-time audio thread
const WORKLET_PROCESSOR_CODE = `
class PttUlawCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 8000;
    this.acc = 0;
    this.accCount = 0;
    this.pos = 0;
    this.firstSent = false;
    this.outBuf = new Float32Array(320);
    this.outIdx = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    const ratio = this.ratio;
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i];
      this.accCount++;
      this.pos += 1;
      if (this.pos >= ratio) {
        this.pos -= ratio;
        this.outBuf[this.outIdx++] = this.accCount > 0 ? this.acc / this.accCount : 0;
        this.acc = 0;
        this.accCount = 0;
        const target = this.firstSent ? 320 : 160;
        if (this.outIdx >= target) {
          const chunk = this.outBuf.slice(0, target);
          this.port.postMessage(chunk, [chunk.buffer]);
          this.outIdx = 0;
          this.firstSent = true;
        }
      }
    }
    return true;
  }
}
registerProcessor('ptt-ulaw-capture', PttUlawCaptureProcessor);
`;

let workletBlobUrl: string | null = null;
function getWorkletBlobUrl(): string {
  if (!workletBlobUrl) {
    const blob = new Blob([WORKLET_PROCESSOR_CODE], {type: 'application/javascript'});
    workletBlobUrl = URL.createObjectURL(blob);
  }
  return workletBlobUrl;
}

export interface BinaryMicFrame {
  seq: number;
  ulawBytes: Uint8Array;
}

export interface ActiveLiveMicStreamer {
  getMicTrack: () => MediaStreamTrack | null;
  stop: () => Promise<void>;
  cancel: () => void;
}

export interface StartBinaryMicStreamOptions {
  onFrame: (frame: BinaryMicFrame) => void;
  onLevel?: (level01: number) => void;
  onElapsed?: (elapsedMs: number) => void;
  onAutoStop?: () => void;
}

/**
 * Starts ultra-low-latency microphone streaming on an ISOLATED micAudioCtx using
 * AudioWorklet (dedicated real-time audio thread) with ScriptProcessor(512) fallback.
 * Sends a 20ms opening burst (160B) followed by 40ms raw μ-law frames (320B).
 */
export async function startBinaryMicStream(
  options: StartBinaryMicStreamOptions,
): Promise<ActiveLiveMicStreamer> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Browser ini tidak mendukung akses mikrofon untuk Interkom PTT.');
  }

  const preferred = await detectPreferredAudioDevices();
  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
    ...(preferred.mode === 'headset' && preferred.inputDeviceId
      ? {deviceId: {ideal: preferred.inputDeviceId}}
      : {}),
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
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

  // Re-evaluate output/input device labels now that mic permission is active
  void applyPreferredAudioOutputRoute();

  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Web Audio API tidak tersedia pada perangkat ini.');
  }

  // Dedicated TX AudioContext (isolated from RX playbackAudioCtx to avoid Pixel earpiece trap)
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
  source.connect(analyser);

  const silentGain = micCtx.createGain();
  silentGain.gain.value = 0;

  let seq = 0;
  let closed = false;
  let cancelled = false;
  const startedAt = Date.now();
  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  const fallbackQueue: number[] = [];

  const emitFloatSamples = (samples: Float32Array) => {
    if (closed || cancelled || samples.length < 40) return;
    const ulawBytes = encodeUlawBytes(samples);
    options.onFrame({seq: seq & 0xff, ulawBytes});
    seq = (seq + 1) & 0xff;
  };

  let usedWorklet = false;
  if (typeof AudioWorkletNode !== 'undefined' && micCtx.audioWorklet?.addModule) {
    try {
      await micCtx.audioWorklet.addModule(getWorkletBlobUrl());
      workletNode = new AudioWorkletNode(micCtx, 'ptt-ulaw-capture');
      workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (ev.data && ev.data.length > 0) {
          emitFloatSamples(ev.data);
        }
      };
      source.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(micCtx.destination);
      usedWorklet = true;
    } catch {
      usedWorklet = false;
    }
  }

  if (!usedWorklet) {
    try {
      scriptNode = micCtx.createScriptProcessor(512, 1, 1);
    } catch {
      scriptNode = micCtx.createScriptProcessor(1024, 1, 1);
    }
    scriptNode.onaudioprocess = (event: AudioProcessingEvent) => {
      if (closed || cancelled) return;
      const rawPcm = event.inputBuffer.getChannelData(0);
      const pcm8k = downsampleTo8k(rawPcm, micCtx.sampleRate);
      for (let i = 0; i < pcm8k.length; i++) fallbackQueue.push(pcm8k[i]);
      let target = seq === 0 ? FIRST_CHUNK_SAMPLES : CHUNK_SAMPLES;
      while (fallbackQueue.length >= target) {
        const batch = Float32Array.from(fallbackQueue.splice(0, target));
        emitFloatSamples(batch);
        target = CHUNK_SAMPLES;
      }
    };
    source.connect(scriptNode);
    scriptNode.connect(silentGain);
    silentGain.connect(micCtx.destination);
  }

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
    if (flushTail && !cancelled && fallbackQueue.length >= 80) {
      const tail = Float32Array.from(fallbackQueue.splice(0, fallbackQueue.length));
      const ulawBytes = encodeUlawBytes(tail);
      options.onFrame({seq: seq & 0xff, ulawBytes});
    }
    fallbackQueue.length = 0;
    try {
      if (workletNode) {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      }
      if (scriptNode) {
        scriptNode.onaudioprocess = null;
        scriptNode.disconnect();
      }
      source.disconnect();
      analyser.disconnect();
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
    // Close dedicated TX context asynchronously so Android/Pixel releases MODE_IN_COMMUNICATION cleanly
    void micCtx.close().catch(() => {});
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

// --- Zero-Delay Multi-Speaker Binary μ-law Stream Player (+ Pixel WAV <audio> Fallback) ---

interface SpeakerTrack {
  slot: number;
  senderName: string;
  nextStartTime: number;
  activeSources: Set<AudioBufferSourceNode>;
  endTimer: number | null;
  playedStartTone: boolean;
}

export interface MultiSpeakerPlayerCallbacks {
  onActiveSpeakersChange?: (primarySpeaker: string | null) => void;
}

export class MultiSpeakerStreamPlayer {
  private callbacks: MultiSpeakerPlayerCallbacks;
  private tracks = new Map<number, SpeakerTrack>();
  private activeCtx: AudioContext | null = null;
  private rogerBeepEnabled = true;
  private currentPrimarySpeaker: string | null = null;
  private fallbackQueue: Array<{url: string; senderName: string}> = [];
  private fallbackPlaying = false;
  private fallbackAudio: HTMLAudioElement | null = null;

  constructor(callbacks: MultiSpeakerPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  setRogerBeepEnabled(enabled: boolean): void {
    this.rogerBeepEnabled = enabled;
  }

  private emitPrimarySpeaker(): void {
    let next: string | null = null;
    for (const t of this.tracks.values()) {
      if (t.activeSources.size > 0) {
        next = t.senderName;
        break;
      }
    }
    if (!next && this.fallbackPlaying) {
      next = this.currentPrimarySpeaker;
    }
    if (this.currentPrimarySpeaker !== next) {
      this.currentPrimarySpeaker = next;
      this.callbacks.onActiveSpeakersChange?.(next);
    }
  }

  private getOrCreateTrack(slot: number, senderName: string): SpeakerTrack {
    let track = this.tracks.get(slot);
    if (!track) {
      track = {
        slot,
        senderName,
        nextStartTime: 0,
        activeSources: new Set(),
        endTimer: null,
        playedStartTone: false,
      };
      this.tracks.set(slot, track);
    } else if (senderName) {
      track.senderName = senderName;
    }
    return track;
  }

  private scheduleTrackIdle(track: SpeakerTrack): void {
    if (track.endTimer !== null) window.clearTimeout(track.endTimer);
    track.endTimer = window.setTimeout(() => {
      track.endTimer = null;
      if (track.activeSources.size === 0) {
        if (track.playedStartTone && this.rogerBeepEnabled) {
          playRogerBeep(masterVolume);
        }
        this.tracks.delete(track.slot);
        this.emitPrimarySpeaker();
      }
    }, 340);
  }

  private decodeRawUlaw(ulawBytes: Uint8Array): Float32Array<ArrayBuffer> {
    const floatSamples = new Float32Array(new ArrayBuffer(ulawBytes.length * 4));
    for (let i = 0; i < ulawBytes.length; i++) {
      floatSamples[i] = ULAW_DECODE_TABLE[ulawBytes[i]];
    }
    // Micro 12-sample cosine edge fade prevents clicks without softening consonants
    const fadeLen = Math.min(12, Math.floor(floatSamples.length / 8));
    for (let i = 0; i < fadeLen; i++) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeLen));
      floatSamples[i] *= gain;
      floatSamples[floatSamples.length - 1 - i] *= gain;
    }
    return floatSamples;
  }

  private playViaHtmlAudioFallback(floatSamples: Float32Array, senderName: string): void {
    if (typeof Audio === 'undefined' || masterVolume <= 0.01) return;
    try {
      const wavBlob = createBoostedWavBlob(floatSamples, masterVolume);
      const url = URL.createObjectURL(wavBlob);
      this.fallbackQueue.push({url, senderName});
      // Tight cap so fallback never accumulates > 120ms of lag
      while (this.fallbackQueue.length > 3) {
        const dropped = this.fallbackQueue.shift();
        if (dropped) URL.revokeObjectURL(dropped.url);
      }
      this.drainFallbackQueue();
    } catch {
      // Ignore
    }
  }

  private drainFallbackQueue(): void {
    if (this.fallbackPlaying || this.fallbackQueue.length === 0) return;
    const item = this.fallbackQueue.shift()!;
    this.fallbackPlaying = true;
    this.currentPrimarySpeaker = item.senderName;
    this.callbacks.onActiveSpeakersChange?.(item.senderName);

    const audio = this.fallbackAudio ?? new Audio();
    this.fallbackAudio = audio;
    activeFallbackAudioEl = audio;
    void applySinkIdSafe(
      audio,
      currentAudioRoute.mode === 'headset' ? currentAudioRoute.outputDeviceId : '',
    );
    audio.volume = 1.0;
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
        this.emitPrimarySpeaker();
      }
    };

    audio.onended = finish;
    audio.onerror = finish;
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => finish());
    }
  }

  enqueueRawUlawFrame(params: {
    slot: number;
    ulawBytes: Uint8Array;
    senderName: string;
  }): void {
    if (params.ulawBytes.length === 0 || masterVolume <= 0.01) return;
    const floatSamples = this.decodeRawUlaw(params.ulawBytes);

    const ctx = getPlaybackAudioContext();
    if (ctx && this.activeCtx !== ctx) {
      this.activeCtx = ctx;
      for (const t of this.tracks.values()) {
        t.nextStartTime = 0;
        t.activeSources.clear();
      }
    }

    if (!ctx || ctx.state !== 'running') {
      if (ctx) {
        void ctx.resume().catch(() => {});
      }
      this.playViaHtmlAudioFallback(floatSamples, params.senderName);
      return;
    }

    const buffer = ctx.createBuffer(1, floatSamples.length, TARGET_SAMPLE_RATE);
    buffer.copyToChannel(floatSamples, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(getMasterOutputBus(ctx));

    const track = this.getOrCreateTrack(params.slot, params.senderName);
    const now = ctx.currentTime;

    // Instant burst start OR hard drift snap (max 160ms queue!)
    if (track.nextStartTime <= now + 0.004) {
      track.nextStartTime = now + INITIAL_JITTER_SEC;
      if (!track.playedStartTone && this.rogerBeepEnabled) {
        track.playedStartTone = true;
        playRxStartTone(masterVolume);
      }
    } else if (track.nextStartTime - now > MAX_QUEUE_DRIFT_SEC) {
      // Snap forward immediately — mathematically guarantees delay CANNOT grow!
      track.nextStartTime = now + INITIAL_JITTER_SEC;
    }

    if (track.endTimer !== null) {
      window.clearTimeout(track.endTimer);
      track.endTimer = null;
    }

    const startAt = track.nextStartTime;
    track.nextStartTime = startAt + buffer.duration;
    track.activeSources.add(src);
    this.emitPrimarySpeaker();

    src.onended = () => {
      track.activeSources.delete(src);
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
      const remainingSec = track.nextStartTime - ctx.currentTime;
      if (track.activeSources.size === 0 && remainingSec <= 0.03) {
        this.scheduleTrackIdle(track);
      }
    };

    try {
      src.start(startAt);
    } catch {
      track.activeSources.delete(src);
      try {
        src.disconnect();
      } catch {
        // Ignore
      }
      this.playViaHtmlAudioFallback(floatSamples, params.senderName);
    }
  }

  stop(): void {
    for (const track of this.tracks.values()) {
      if (track.endTimer !== null) {
        window.clearTimeout(track.endTimer);
        track.endTimer = null;
      }
      for (const src of track.activeSources) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // Ignore
        }
      }
      track.activeSources.clear();
    }
    this.tracks.clear();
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
    this.currentPrimarySpeaker = null;
    this.callbacks.onActiveSpeakersChange?.(null);
  }
}
