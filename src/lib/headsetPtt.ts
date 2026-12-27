/**
 * Physical Headset On/Off Button Controller for Handy Talky PTT
 *
 * Supports two complementary pathways so both PTT/wired headsets and standard Bluetooth headsets work:
 * 1. Hardware keydown / keyup listener (HeadsetHook, MediaPlayPause, MediaPlay, MediaPause, LaunchMediaPlayer, MediaStop)
 *    — Hold the headset button while speaking, release to broadcast immediately.
 * 2. Web Media Session API fallback (silent audio keep-alive claiming OS headset button focus)
 *    — For standard Bluetooth/wired headsets whose OS driver only emits single-click play/pause events,
 *      with 450ms deduplication so hardware key + Media Session never double-toggle.
 */

const HARDWARE_PTT_KEYS = new Set([
  'HeadsetHook',
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'LaunchMediaPlayer',
  'MediaStop',
]);

const DEDUPE_MS = 450;

export interface HeadsetPttCallbacks {
  isTransmitting: () => boolean;
  canStartTransmit: () => boolean;
  onStartTransmit: () => Promise<void>;
  onStopTransmitAndSend: () => Promise<void>;
}

/** Generates a tiny valid 1-second silent PCM WAV data URL (8kHz 8-bit mono) for Media Session focus. */
function createSilentWavDataUrl(): string {
  const sampleRate = 8000;
  const numSamples = 8000; // 1s
  const buffer = new ArrayBuffer(44 + numSamples);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples, true);
  for (let i = 0; i < numSamples; i++) view.setUint8(44 + i, 128);

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export class HeadsetPttController {
  private callbacks: HeadsetPttCallbacks;
  private enabled = false;
  private hwKeyHeld = false;
  private lastEventTs = 0;
  private channelLabel = 'Interkom HT';
  private audioBusy = false;
  private silentAudio: HTMLAudioElement | null = null;
  private keyDownListener: ((e: KeyboardEvent) => void) | null = null;
  private keyUpListener: ((e: KeyboardEvent) => void) | null = null;

  constructor(callbacks: HeadsetPttCallbacks) {
    this.callbacks = callbacks;
  }

  updateCallbacks(callbacks: HeadsetPttCallbacks): void {
    this.callbacks = callbacks;
  }

  setChannelLabel(label: string): void {
    this.channelLabel = label;
    this.syncMediaSessionMetadata();
  }

  /**
   * Yields Android/Pixel AudioFocus cleanly while live voice RX or TX is active so the
   * silent MediaSession keep-alive <audio> never ducks or silences the main loudspeaker.
   */
  setAudioBusy(busy: boolean): void {
    if (this.audioBusy === busy) return;
    this.audioBusy = busy;
    if (!this.silentAudio) return;
    if (busy) {
      try {
        if (!this.silentAudio.paused) {
          this.silentAudio.pause();
        }
      } catch {
        // Ignore
      }
    } else if (this.enabled) {
      this.keepSilentAudioPlaying();
    }
  }

  private syncMediaSessionMetadata(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `PTT · ${this.channelLabel}`,
        artist: 'Data Evakuasi Interkom',
        album: 'Komunikasi Suara Lapangan',
      });
    } catch {
      // Ignore MediaMetadata errors on older browsers
    }
  }

  private toggleFromMediaSession = (): void => {
    const now = Date.now();
    if (now - this.lastEventTs < DEDUPE_MS) return;
    this.lastEventTs = now;
    if (this.hwKeyHeld) return;

    if (this.callbacks.isTransmitting()) {
      void this.callbacks.onStopTransmitAndSend();
    } else if (this.callbacks.canStartTransmit()) {
      void this.callbacks.onStartTransmit().catch(() => {});
    }
    this.keepSilentAudioPlaying();
  };

  private keepSilentAudioPlaying(): void {
    if (!this.enabled || !this.silentAudio || this.audioBusy) return;
    if (this.silentAudio.paused) {
      void this.silentAudio.play().catch(() => {
        // Autoplay policy will retry on next user gesture
      });
    }
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'playing';
      } catch {
        // Ignore
      }
    }
  }

  ensureActiveOnGesture(): void {
    if (!this.enabled || this.audioBusy) return;
    this.keepSilentAudioPlaying();
  }

  async enable(): Promise<void> {
    if (this.enabled || typeof window === 'undefined') return;
    this.enabled = true;

    // 1. Hardware keydown / keyup hold-to-talk
    this.keyDownListener = (e: KeyboardEvent) => {
      if (!this.enabled || !HARDWARE_PTT_KEYS.has(e.key)) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;

      e.preventDefault();
      if (e.repeat || this.hwKeyHeld) return;
      this.hwKeyHeld = true;
      this.lastEventTs = Date.now();

      if (!this.callbacks.isTransmitting() && this.callbacks.canStartTransmit()) {
        void this.callbacks.onStartTransmit().catch(() => {
          this.hwKeyHeld = false;
        });
      }
    };

    this.keyUpListener = (e: KeyboardEvent) => {
      if (!this.enabled || !HARDWARE_PTT_KEYS.has(e.key)) return;
      e.preventDefault();
      if (!this.hwKeyHeld) return;
      this.hwKeyHeld = false;
      this.lastEventTs = Date.now();

      if (this.callbacks.isTransmitting()) {
        void this.callbacks.onStopTransmitAndSend();
      }
    };

    window.addEventListener('keydown', this.keyDownListener, {passive: false});
    window.addEventListener('keyup', this.keyUpListener, {passive: false});

    // 2. Web Media Session API silent keep-alive fallback
    try {
      if (!this.silentAudio) {
        this.silentAudio = new Audio(createSilentWavDataUrl());
        this.silentAudio.loop = true;
        this.silentAudio.volume = 0.001;
      }
      this.keepSilentAudioPlaying();
      if ('mediaSession' in navigator) {
        this.syncMediaSessionMetadata();
        const actions: MediaSessionAction[] = ['play', 'pause', 'stop', 'nexttrack', 'previoustrack'];
        for (const action of actions) {
          try {
            navigator.mediaSession.setActionHandler(action, this.toggleFromMediaSession);
          } catch {
            // Action unsupported by this browser
          }
        }
      }
    } catch {
      // Non-fatal fallback setup
    }
  }

  disable(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.hwKeyHeld = false;

    if (this.keyDownListener) {
      window.removeEventListener('keydown', this.keyDownListener);
      this.keyDownListener = null;
    }
    if (this.keyUpListener) {
      window.removeEventListener('keyup', this.keyUpListener);
      this.keyUpListener = null;
    }

    if (this.silentAudio) {
      try {
        this.silentAudio.pause();
      } catch {
        // Ignore
      }
    }
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      const actions: MediaSessionAction[] = ['play', 'pause', 'stop', 'nexttrack', 'previoustrack'];
      for (const action of actions) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // Ignore
        }
      }
    }
  }

  destroy(): void {
    this.disable();
    this.silentAudio = null;
  }
}
