import React, {useCallback, useRef, useState} from 'react';
import {
  Play,
  Square,
  RefreshCw,
  RotateCcw,
  WifiOff,
  UserCircle2,
  UserPlus,
  BellRing,
  LogOut,
  X,
  Mic,
  MicOff,
  Lock,
  Headphones,
} from 'lucide-react';
import {PollingIntervalSec, SyncStatus} from '../types/evacuation';
import {IntercomTalkMode} from './IntercomView';
import {PWAInstallButton} from './PWAInstallButton';

interface CommandHeaderProps {
  userEmail: string;
  isOwner: boolean;
  pendingApprovalCount: number;
  syncStatus: SyncStatus;
  isSyncing: boolean;
  isOnline: boolean;
  lastSyncedAt: string | null;
  pollingIntervalSec: PollingIntervalSec;
  showQuickPtt: boolean;
  pttChannelCode: string;
  pttTalkMode: IntercomTalkMode;
  isPttTransmitting: boolean;
  isPttSending: boolean;
  pttElapsedMs: number;
  pttRemoteSpeakerName: string | null;
  pttPlayingSpeakerName: string | null;
  headsetPttEnabled: boolean;
  onChangeInterval: (sec: PollingIntervalSec) => void;
  onTogglePolling: () => void;
  onManualSync: () => void;
  onRequestResetAndResync: () => void;
  onOpenFieldCheckin: () => void;
  onOpenApproval: () => void;
  onLogout: () => void;
  onStartPttTransmit: () => Promise<void>;
  onStopPttTransmitAndSend: () => Promise<void>;
}

const INTERVALS: PollingIntervalSec[] = [3, 5, 10, 15];

function formatCompactTime(iso: string | null): string {
  if (!iso) return 'Belum disinkron';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatMiniTimer(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CommandHeader: React.FC<CommandHeaderProps> = ({
  userEmail,
  isOwner,
  pendingApprovalCount,
  syncStatus,
  isSyncing,
  isOnline,
  lastSyncedAt,
  pollingIntervalSec,
  showQuickPtt,
  pttChannelCode,
  pttTalkMode,
  isPttTransmitting,
  isPttSending,
  pttElapsedMs,
  pttRemoteSpeakerName,
  pttPlayingSpeakerName,
  headsetPttEnabled,
  onChangeInterval,
  onTogglePolling,
  onManualSync,
  onRequestResetAndResync,
  onOpenFieldCheckin,
  onOpenApproval,
  onLogout,
  onStartPttTransmit,
  onStopPttTransmitAndSend,
}) => {
  // Account & install info panel is collapsible so the pinned command bar stays compact on mobile
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const pttPointerActiveRef = useRef(false);

  const statusMeta =
    syncStatus === 'LIVE'
      ? {label: 'LIVE', color: 'text-emerald-700', dot: 'bg-emerald-600'}
      : syncStatus === 'OFFLINE'
        ? {label: 'OFFLINE', color: 'text-amber-800', dot: 'bg-amber-600'}
        : {label: 'DIHENTIKAN', color: 'text-slate-600', dot: 'bg-slate-500'};

  const isBusyByOther = Boolean(pttRemoteSpeakerName) && !isPttTransmitting;
  const canStartTx = isOnline && !isPttSending && !isBusyByOther;

  const handleQuickPttPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (pttTalkMode !== 'ptt') return;
      e.preventDefault();
      if (!canStartTx || pttPointerActiveRef.current) return;
      pttPointerActiveRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture
      }
      void onStartPttTransmit().catch(() => {
        pttPointerActiveRef.current = false;
      });
    },
    [pttTalkMode, canStartTx, onStartPttTransmit],
  );

  const handleQuickPttPointerEnd = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (pttTalkMode !== 'ptt' || !pttPointerActiveRef.current) return;
      e.preventDefault();
      pttPointerActiveRef.current = false;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      void onStopPttTransmitAndSend();
    },
    [pttTalkMode, onStopPttTransmitAndSend],
  );

  const handleQuickPttClick = useCallback(() => {
    if (pttTalkMode !== 'lock') return;
    if (isPttTransmitting) {
      void onStopPttTransmitAndSend();
    } else if (canStartTx) {
      void onStartPttTransmit();
    }
  }, [pttTalkMode, isPttTransmitting, canStartTx, onStartPttTransmit, onStopPttTransmitAndSend]);

  const pttButtonTitle =
    pttTalkMode === 'ptt'
      ? `Tahan untuk bicara (${pttChannelCode}) · Mode PTT${headsetPttEnabled ? ' + Headset' : ''}`
      : isPttTransmitting
        ? `Ketuk untuk selesai & kirim suara (${pttChannelCode})`
        : `Ketuk untuk mulai bicara terkunci (${pttChannelCode})`;

  const renderQuickPttButton = (size: 'desktop' | 'mobile') => {
    const isRxLive = Boolean(pttPlayingSpeakerName || pttRemoteSpeakerName) && !isPttTransmitting;
    const isDesktop = size === 'desktop';

    const label = isPttTransmitting
      ? pttTalkMode === 'lock'
        ? `Kirim ${formatMiniTimer(pttElapsedMs)}`
        : `TX ${formatMiniTimer(pttElapsedMs)}`
      : isPttSending
        ? 'Kirim...'
        : isBusyByOther
          ? 'Sibuk'
          : pttTalkMode === 'lock'
            ? `PTT ${pttChannelCode}`
            : `PTT ${pttChannelCode}`;

    return (
      <button
        type="button"
        disabled={!canStartTx && !isPttTransmitting}
        onPointerDown={handleQuickPttPointerDown}
        onPointerUp={handleQuickPttPointerEnd}
        onPointerCancel={handleQuickPttPointerEnd}
        onLostPointerCapture={handleQuickPttPointerEnd}
        onClick={handleQuickPttClick}
        onContextMenu={(e) => e.preventDefault()}
        title={pttButtonTitle}
        aria-label={pttButtonTitle}
        className={`w-full inline-flex items-center justify-center gap-1.5 font-bold rounded-lg border select-none touch-none transition-all cursor-pointer whitespace-nowrap disabled:opacity-55 ${
          isDesktop ? 'px-2.5 py-1 min-h-[28px] text-[11px]' : 'px-2 py-1.5 min-h-[38px] text-[11px] sm:text-xs'
        } ${
          isPttTransmitting
            ? 'bg-red-600 border-red-700 text-white shadow-sm ring-2 ring-red-300/80'
            : isRxLive
              ? 'bg-emerald-700 border-emerald-800 text-white'
              : 'bg-gradient-to-r from-[#0B1F4D] to-[#1E40AF] border-[#0B1F4D] text-white hover:brightness-110 active:scale-[0.98]'
        }`}
      >
        {isPttTransmitting ? (
          <Mic className="w-3.5 h-3.5 shrink-0 animate-pulse" />
        ) : !isOnline || isBusyByOther ? (
          <MicOff className="w-3.5 h-3.5 shrink-0" />
        ) : pttTalkMode === 'lock' ? (
          <Lock className="w-3 h-3 shrink-0" />
        ) : (
          <Mic className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="font-mono tracking-tight truncate">{label}</span>
        {headsetPttEnabled && !isPttTransmitting && isDesktop && (
          <Headphones className="w-3 h-3 opacity-80 shrink-0" />
        )}
      </button>
    );
  };

  return (
    <div className="sticky top-0 z-30 shadow-xs">
      <header className="bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#7DD3FC] border-b border-blue-900/40">
        <div
          className={`px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-3 ${
            showQuickPtt ? 'min-h-[52px] xl:min-h-[68px] py-1.5' : 'h-14'
          }`}
        >
          {/* Left: Brand on mobile + Live sync status & offline cache info */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="flex md:hidden items-center gap-2 shrink-0">
              <img
                src="/icon.svg"
                alt="Data Evakuasi"
                className="w-7 h-7 rounded-md border border-white/30 bg-white"
              />
              <span className="font-display font-extrabold text-sm text-white whitespace-nowrap">
                Data Evakuasi
              </span>
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-bold tracking-wide whitespace-nowrap shrink-0 px-2 py-0.5 rounded-md bg-white/95 border border-white/60 shadow-2xs ${statusMeta.color}`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${statusMeta.dot} ${
                    syncStatus === 'LIVE' ? 'animate-pulse' : ''
                  }`}
                />
                {statusMeta.label}
              </span>
              <span className="hidden sm:inline text-blue-200/70" aria-hidden="true">
                ·
              </span>
              <span className="hidden sm:inline text-xs text-white/95 font-mono font-medium tabular-nums truncate">
                {!isOnline
                  ? `Mode Offline · Cache ${formatCompactTime(lastSyncedAt)}`
                  : `Cache ${formatCompactTime(lastSyncedAt)}`}
              </span>
            </div>
          </div>

          {/* Center/Right Desktop Command Controls (>= xl) — Pinned & Sticky with PTT directly above Reset */}
          <div className="hidden xl:flex items-center gap-2 shrink-0">
            <div
              className="inline-flex items-center bg-white/90 p-0.5 rounded-lg border border-white/70 shadow-2xs"
              role="group"
              aria-label="Interval polling sinkronisasi"
            >
              {INTERVALS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => onChangeInterval(sec)}
                  className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    pollingIntervalSec === sec
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-950'
                  }`}
                >
                  {sec}d
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onTogglePolling}
              disabled={!isOnline}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                syncStatus === 'LIVE'
                  ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                  : 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
              }`}
            >
              {syncStatus === 'LIVE' ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  STOP
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Mulai
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onManualSync}
              disabled={!isOnline || isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              Sinkron
            </button>

            {/* Desktop Reset Column: Quick PTT stacked directly above Reset on Peta & Karyawan */}
            <div className="flex flex-col items-stretch gap-1 shrink-0 min-w-[104px]">
              {showQuickPtt && renderQuickPttButton('desktop')}
              <button
                type="button"
                onClick={onRequestResetAndResync}
                disabled={isSyncing}
                title="Hapus cache lokal dan sinkronisasi ulang ke Google Sheets"
                className={`w-full inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  showQuickPtt ? 'py-1 min-h-[28px]' : 'py-1.5 min-h-[36px]'
                }`}
              >
                <RotateCcw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                Reset
              </button>
            </div>
          </div>

          {/* Right: Install + Owner Approval Bell + Desktop Check-in + Account/Info Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden lg:block">
              <PWAInstallButton variant="compact" />
            </div>

            {isOwner && pendingApprovalCount > 0 && (
              <button
                type="button"
                onClick={onOpenApproval}
                title="Buka halaman Approval"
                className="inline-flex items-center gap-1.5 px-2.5 py-2 min-h-[38px] bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <BellRing className="w-4 h-4 text-amber-700 shrink-0" />
                <span className="font-mono tabular-nums">{pendingApprovalCount}</span>
              </button>
            )}

            {/* Desktop/Tablet Check-in button in header (mobile Check-in is inline in the sticky control row) */}
            <button
              type="button"
              onClick={onOpenFieldCheckin}
              className="hidden md:inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>Check-in</span>
            </button>

            <button
              type="button"
              onClick={() => setAccountDrawerOpen((v) => !v)}
              aria-expanded={accountDrawerOpen}
              aria-label="Info akun dan keluar"
              title="Info akun & instalasi"
              className="xl:hidden inline-flex items-center justify-center min-w-[38px] min-h-[38px] rounded-lg border border-sky-300 bg-white/90 text-slate-900 hover:bg-white transition-colors cursor-pointer"
            >
              {accountDrawerOpen ? (
                <X className="w-4 h-4" />
              ) : (
                <UserCircle2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Offline Banner inside sticky header when offline */}
        {!isOnline && (
          <div className="px-4 lg:px-6 py-1 bg-amber-50 border-t border-amber-200 flex items-center justify-between gap-2 text-xs text-amber-900">
            <div className="flex items-center gap-2 min-w-0">
              <WifiOff className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span className="font-semibold">Mode Offline</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums truncate">
                Cache terakhir: {formatCompactTime(lastSyncedAt)}
              </span>
            </div>
            <span className="hidden sm:inline text-amber-800 shrink-0">
              Check-in tersimpan lokal di IndexedDB
            </span>
          </div>
        )}
      </header>

      {/* Collapsible Account & Install Drawer (< xl) so the pinned bar stays ultra-compact */}
      {accountDrawerOpen && (
        <div className="xl:hidden bg-slate-50 border-b border-slate-200 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0 flex-1">
            <div className="font-bold text-slate-900 truncate">{userEmail}</div>
            <div className="text-[11px] text-slate-500 truncate">
              {isOwner ? 'Owner Program' : 'Pengguna Disetujui'} · Cache{' '}
              <span className="font-mono tabular-nums">{formatCompactTime(lastSyncedAt)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Keluar
            </button>
          </div>
        </div>
      )}

      {/* Permanently Pinned / Sticky Command Control Bar (< xl): Interval, Quick PTT directly above Reset, Mulai, Sinkron, Reset, Check-in */}
      <section
        aria-label="Menu Kontrol Tetap Sinkronisasi dan PTT"
        className="xl:hidden bg-white/95 backdrop-blur-md border-b border-slate-200 px-2.5 sm:px-4 lg:px-6 py-2 space-y-1.5"
      >
        {/* Row 1: Interval aligned cols 1–2, Quick PTT aligned in col 3 DIRECTLY above Reset */}
        <div className="grid grid-cols-4 md:grid-cols-3 gap-1.5 sm:gap-2 items-center">
          <div className="col-span-2 flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap shrink-0">
              Interval:
            </span>
            <div
              className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200"
              role="group"
              aria-label="Interval polling sinkronisasi"
            >
              {INTERVALS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => onChangeInterval(sec)}
                  className={`px-1.5 sm:px-2.5 py-1 text-[11px] sm:text-xs font-mono font-semibold rounded-md cursor-pointer tabular-nums ${
                    pollingIntervalSec === sec
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sec}d
                </button>
              ))}
            </div>
          </div>

          {/* Column 3: Aesthetic Quick PTT button directly above Reset on Peta & Karyawan */}
          <div className="col-start-3">
            {showQuickPtt ? (
              renderQuickPttButton('mobile')
            ) : (
              <div className="hidden" aria-hidden="true" />
            )}
          </div>

          {/* Column 4 on mobile: subtle headset readiness hint when PTT is shown */}
          {showQuickPtt && (
            <div className="md:hidden col-start-4 flex items-center justify-center">
              <span
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 truncate"
                title={
                  headsetPttEnabled
                    ? 'Tombol fisik headset aktif untuk PTT'
                    : 'Mode PTT Interkom aktif'
                }
              >
                {headsetPttEnabled && <Headphones className="w-3 h-3 text-[#1E40AF] shrink-0" />}
                <span className="truncate">
                  {pttTalkMode === 'lock' ? 'Kunci' : 'Tahan'}
                </span>
              </span>
            </div>
          )}
        </div>

        {/* Row 2: Mulai, Sinkron, Reset (directly under PTT), and Check-in (mobile) */}
        <div className="grid grid-cols-4 md:grid-cols-3 gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onTogglePolling}
            disabled={!isOnline}
            className={`inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1.5 min-h-[40px] text-[11px] sm:text-xs font-bold rounded-lg border cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              syncStatus === 'LIVE'
                ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                : 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
            }`}
          >
            {syncStatus === 'LIVE' ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>STOP</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>Mulai</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onManualSync}
            disabled={!isOnline || isSyncing}
            className="inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1.5 min-h-[40px] text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Sinkron</span>
          </button>

          <button
            type="button"
            onClick={onRequestResetAndResync}
            disabled={isSyncing}
            className="inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1.5 min-h-[40px] text-[11px] sm:text-xs font-bold rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Reset</span>
          </button>

          {/* Mobile Check-in button aligned inline with Mulai, Sinkron, and Reset */}
          <button
            type="button"
            onClick={onOpenFieldCheckin}
            className="md:hidden inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[40px] bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5 shrink-0" />
            <span>Check-in</span>
          </button>
        </div>
      </section>
    </div>
  );
};
