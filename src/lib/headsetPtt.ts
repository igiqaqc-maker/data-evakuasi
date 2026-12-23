/**
 * Headset Physical Button PTT Controller
 *
 * Supports two complementary pathways so both PTT/wired headsets and standard Bluetooth headsets work:
 * 1. Hardware Hold-to-Talk (`keydown` / `keyup` on `HeadsetHook`, `MediaPlayPause`, `LaunchMediaPlayer`, etc.)
 *    — Hold the headset button while speaking, release to broadcast immediately.
 * 2. Web Media Session API fallback (silent audio keep-alive claiming OS headset button focus)
 *    — For standard Bluetooth/wired headsets whose OS driver only emits single-click play/pause events,
 *      first click starts speaking, second click finishes & broadcasts.
 */

export interface HeadsetPttCallbacks {
  isTransmitting: () => boolean;
  canStartTransmit: () => boolean;
  onStartTransmit: () => Promise<void>;
  onStopTransmitAndSend: () => Promise<void>;
}

const HEADSET_HARDWARE_KEYS = new Set([
  'HeadsetHook',
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'LaunchMediaPlayer',
  'MediaStop',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

/** Creates a tiny 1-second silent 8kHz mono PCM WAV Blob URL (zero network, ~16KB RAM). */
function createSilentWavBlobUrl(): string {
  const sampleRate = 8000;
  const numSamples = sampleRate; // 1 second
  const dataSize = numSamples * 2; // 16-bit mono
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  // PCM samples default to 0 (silence)

  const blob = new Blob([buffer], {type: 'audio/wav'});
  return URL.createObjectURL(blob);
}

export class HeadsetPttController {
  private callbacks: HeadsetPttCallbacks;
  private enabled = false;
  private channelLabel = 'Interkom HT';
  private keepAliveAudio: HTMLAudioElement | null = null;
  private keepAliveUrl: string | null = null;
  private activeHardwareKey: string | null = null;
  private lastHardwareEventAt = 0;
  private lastMediaActionAt = 0;
  private attachedKeyListeners = false;

  constructor(callbacks: HeadsetPttCallbacks) {
    this.callbacks = callbacks;
  }

  public updateCallbacks(callbacks: HeadsetPttCallbacks): void {
    this.callbacks = callbacks;
  }

  public setChannelLabel(label: string): void {
    this.channelLabel = label;
    this.syncMediaMetadata();
  }

  public async enable(): Promise<boolean> {
    this.enabled = true;
    this.attachKeyboardListeners();
    this.registerMediaSessionHandlers();
    const claimed = await this.startKeepAliveAudio();
    this.syncMediaMetadata();
    return claimed;
  }

  public disable(): void {
    this.enabled = false;
    this.activeHardwareKey = null;
    this.detachKeyboardListeners();
    this.clearMediaSessionHandlers();
    this.stopKeepAliveAudio();
  }

  public destroy(): void {
    this.disable();
  }

  /** Re-kick silent audio keep-alive after a user gesture if browser initially paused it */
  public ensureActiveOnGesture(): void {
    if (!this.enabled) return;
    if (this.keepAliveAudio && this.keepAliveAudio.paused) {
      void this.keepAliveAudio.play().catch(() => {});
    } else if (!this.keepAliveAudio) {
      void this.startKeepAliveAudio();
    }
  }

  private async startKeepAliveAudio(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    if (!this.keepAliveUrl) {
      this.keepAliveUrl = createSilentWavBlobUrl();
    }
    if (!this.keepAliveAudio) {
      const audio = new Audio(this.keepAliveUrl);
      audio.loop = true;
      audio.volume = 0.01;
      audio.setAttribute('playsinline', 'true');
      this.keepAliveAudio = audio;
    }
    try {
      await this.keepAliveAudio.play();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
      return true;
    } catch {
      return false;
    }
  }

  private stopKeepAliveAudio(): void {
    if (this.keepAliveAudio) {
      try {
        this.keepAliveAudio.pause();
        this.keepAliveAudio.src = '';
      } catch {
        // Ignore
      }
      this.keepAliveAudio = null;
    }
    if (this.keepAliveUrl) {
      URL.revokeObjectURL(this.keepAliveUrl);
      this.keepAliveUrl = null;
    }
  }

  private syncMediaMetadata(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `PTT · ${this.channelLabel}`,
        artist: 'Data Evakuasi Handy Talky',
        album: 'Tombol Headset Siap',
      });
    } catch {
      // Ignore MediaMetadata errors on unsupported browsers
    }
  }

  private handleMediaSessionToggle = () => {
    if (!this.enabled) return;
    const now = Date.now();
    // Ignore duplicate event if hardware keydown/keyup already handled this press
    if (now - this.lastHardwareEventAt < 450) return;
    // Debounce rapid double-triggers from Bluetooth AVRCP
    if (now - this.lastMediaActionAt < 320) return;
    this.lastMediaActionAt = now;

    if (this.callbacks.isTransmitting()) {
      void this.callbacks.onStopTransmitAndSend().finally(() => {
        this.ensureKeepAliveRunning();
      });
    } else if (this.callbacks.canStartTransmit()) {
      void this.callbacks.onStartTransmit().finally(() => {
        this.ensureKeepAliveRunning();
      });
    } else {
      this.ensureKeepAliveRunning();
    }
  };

  private ensureKeepAliveRunning(): void {
    if (!this.enabled) return;
    if (this.keepAliveAudio && this.keepAliveAudio.paused) {
      void this.keepAliveAudio.play().catch(() => {});
    }
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'playing';
      } catch {
        // Ignore
      }
    }
  }

  private registerMediaSessionHandlers(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const actions: MediaSessionAction[] = ['play', 'pause', 'stop', 'nexttrack', 'previoustrack'];
    for (const action of actions) {
      try {
        navigator.mediaSession.setActionHandler(action, this.handleMediaSessionToggle);
      } catch {
        // Action not supported by this browser
      }
    }
  }

  private clearMediaSessionHandlers(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const actions: MediaSessionAction[] = ['play', 'pause', 'stop', 'nexttrack', 'previoustrack'];
    for (const action of actions) {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch {
        // Ignore
      }
    }
    try {
      navigator.mediaSession.playbackState = 'none';
    } catch {
      // Ignore
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.enabled || isEditableTarget(e.target)) return;
    if (!HEADSET_HARDWARE_KEYS.has(e.key)) return;

    e.preventDefault();
    this.lastHardwareEventAt = Date.now();
    if (e.repeat || this.activeHardwareKey !== null) return;

    this.activeHardwareKey = e.key;
    if (!this.callbacks.isTransmitting() && this.callbacks.canStartTransmit()) {
      void this.callbacks.onStartTransmit().catch(() => {
        this.activeHardwareKey = null;
      });
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if (!this.enabled) return;
    if (this.activeHardwareKey === null || e.key !== this.activeHardwareKey) return;

    e.preventDefault();
    this.lastHardwareEventAt = Date.now();
    this.activeHardwareKey = null;

    if (this.callbacks.isTransmitting()) {
      void this.callbacks.onStopTransmitAndSend().finally(() => {
        this.ensureKeepAliveRunning();
      });
    }
  };

  private onWindowBlur = () => {
    if (this.activeHardwareKey !== null) {
      this.activeHardwareKey = null;
      if (this.callbacks.isTransmitting()) {
        void this.callbacks.onStopTransmitAndSend();
      }
    }
  };

  private attachKeyboardListeners(): void {
    if (this.attachedKeyListeners || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    this.attachedKeyListeners = true;
  }

  private detachKeyboardListeners(): void {
    if (!this.attachedKeyListeners || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.attachedKeyListeners = false;
  }
}
