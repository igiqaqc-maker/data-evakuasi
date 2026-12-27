import React, {useCallback, useRef} from 'react';
import {Lock, Mic, MicOff} from 'lucide-react';
import {IntercomTalkMode} from './IntercomView';

interface FloatingPttButtonProps {
  isOnline: boolean;
  channelCode: string;
  talkMode: IntercomTalkMode;
  isTransmitting: boolean;
  isSending: boolean;
  elapsedMs: number;
  isRxLive: boolean;
  headsetPttEnabled: boolean;
  onStartTransmit: () => Promise<void>;
  onStopTransmitAndSend: () => Promise<void>;
}

function formatMiniTimer(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const FloatingPttButton: React.FC<FloatingPttButtonProps> = ({
  isOnline,
  channelCode,
  talkMode,
  isTransmitting,
  isSending,
  elapsedMs,
  isRxLive,
  headsetPttEnabled,
  onStartTransmit,
  onStopTransmitAndSend,
}) => {
  const pointerActiveRef = useRef(false);
  const canStartTx = isOnline && !isSending;

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (talkMode !== 'ptt') return;
      e.preventDefault();
      if (!canStartTx || pointerActiveRef.current) return;
      pointerActiveRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture
      }
      void onStartTransmit().catch(() => {
        pointerActiveRef.current = false;
      });
    },
    [talkMode, canStartTx, onStartTransmit],
  );

  const handlePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (talkMode !== 'ptt' || !pointerActiveRef.current) return;
      e.preventDefault();
      pointerActiveRef.current = false;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      void onStopTransmitAndSend();
    },
    [talkMode, onStopTransmitAndSend],
  );

  const handleClick = useCallback(() => {
    if (talkMode !== 'lock') return;
    if (isTransmitting) {
      void onStopTransmitAndSend();
    } else if (canStartTx) {
      void onStartTransmit().catch(() => {});
    }
  }, [talkMode, isTransmitting, canStartTx, onStartTransmit, onStopTransmitAndSend]);

  const title =
    talkMode === 'ptt'
      ? `Tahan untuk bicara (${channelCode})${headsetPttEnabled ? ' · Headset aktif' : ''}`
      : isTransmitting
        ? `Ketuk untuk berhenti & kirim (${channelCode})`
        : `Ketuk untuk mulai bicara (${channelCode})`;

  const subLabel = isTransmitting
    ? formatMiniTimer(elapsedMs)
    : isSending
      ? '...'
      : isRxLive
        ? 'RX'
        : channelCode;

  return (
    <button
      type="button"
      disabled={!canStartTx && !isTransmitting}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onClick={handleClick}
      onContextMenu={(e) => e.preventDefault()}
      title={title}
      aria-label={title}
      className={`fixed right-4 bottom-20 md:bottom-6 z-40 w-16 h-16 rounded-full border-2 shadow-xl flex flex-col items-center justify-center gap-0.5 select-none touch-none transition-all cursor-pointer disabled:opacity-55 ${
        isTransmitting
          ? 'bg-red-600 border-red-200 text-white scale-95 ring-4 ring-red-400/70'
          : isRxLive
            ? 'bg-emerald-600 border-emerald-200 text-white ring-4 ring-emerald-400/60 animate-pulse'
            : !isOnline
              ? 'bg-slate-400 border-slate-200 text-slate-100'
              : 'bg-gradient-to-b from-[#1E40AF] to-[#0B1F4D] border-sky-200 text-white hover:brightness-110 active:scale-95'
      }`}
    >
      {isTransmitting ? (
        <Mic className="w-6 h-6 animate-pulse shrink-0" />
      ) : !isOnline ? (
        <MicOff className="w-6 h-6 shrink-0" />
      ) : talkMode === 'lock' ? (
        <Lock className="w-5 h-5 shrink-0" />
      ) : (
        <Mic className="w-6 h-6 shrink-0" />
      )}
      <span className="font-mono text-[10px] font-bold leading-none tracking-tight tabular-nums">
        {subLabel}
      </span>
    </button>
  );
};
