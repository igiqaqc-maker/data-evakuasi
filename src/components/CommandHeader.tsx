import React, {useState} from 'react';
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
} from 'lucide-react';
import {PollingIntervalSec, SyncStatus} from '../types/evacuation';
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
  onChangeInterval: (sec: PollingIntervalSec) => void;
  onTogglePolling: () => void;
  onManualSync: () => void;
  onRequestResetAndResync: () => void;
  onOpenFieldCheckin: () => void;
  onOpenApproval: () => void;
  onLogout: () => void;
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

export const CommandHeader: React.FC<CommandHeaderProps> = ({
  userEmail,
  isOwner,
  pendingApprovalCount,
  syncStatus,
  isSyncing,
  isOnline,
  lastSyncedAt,
  pollingIntervalSec,
  onChangeInterval,
  onTogglePolling,
  onManualSync,
  onRequestResetAndResync,
  onOpenFieldCheckin,
  onOpenApproval,
  onLogout,
}) => {
  // Account & install info panel is collapsible so the pinned command bar stays compact on mobile
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);

  const statusMeta =
    syncStatus === 'LIVE'
      ? {label: 'LIVE', color: 'text-emerald-700', dot: 'bg-emerald-600'}
      : syncStatus === 'OFFLINE'
        ? {label: 'OFFLINE', color: 'text-amber-800', dot: 'bg-amber-600'}
        : {label: 'DIHENTIKAN', color: 'text-slate-600', dot: 'bg-slate-500'};

  return (
    <div className="sticky top-0 z-30 shadow-xs">
      <header className="bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#7DD3FC] border-b border-blue-900/40">
        <div className="px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-3 h-14">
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

            <button
              type="button"
              onClick={onRequestResetAndResync}
              disabled={isSyncing}
              title="Hapus cache lokal dan sinkronisasi ulang ke Google Sheets"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              Reset
            </button>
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

      {/* Permanently Pinned / Sticky Command Control Bar (< xl): Interval, Mulai, Sinkron, Reset, Check-in */}
      <section
        aria-label="Menu Kontrol Tetap Sinkronisasi"
        className="xl:hidden bg-white/95 backdrop-blur-md border-b border-slate-200 px-2.5 sm:px-4 lg:px-6 py-2 space-y-1.5"
      >
        <div className="flex items-center gap-1.5 min-w-0">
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
                className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-mono font-semibold rounded-md cursor-pointer tabular-nums ${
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

        {/* Row 2: Mulai, Sinkron, Reset, and Check-in (mobile) */}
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
