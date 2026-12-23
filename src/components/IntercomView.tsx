import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Bell,
  BellOff,
  Headphones,
  Lock,
  Mic,
  MicOff,
  Plus,
  Radio,
  Send,
  Square,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  IntercomChannelDoc,
  IntercomListenerDoc,
} from '../types/evacuation';
import {MAX_TX_DURATION_MS} from '../lib/intercomAudio';
import {isChannelSpeakerActive} from '../lib/intercomService';

export type IntercomTalkMode = 'ptt' | 'lock';

function formatTimerMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface IncomingIntercomBannerProps {
  activeChannel: IntercomChannelDoc | null;
  remoteSpeakerName: string | null;
  playingSpeakerName: string | null;
  speakerEnabled: boolean;
  audioNeedsUnlock: boolean;
  isOnIntercomTab: boolean;
  onUnlockAudio: () => void;
  onToggleSpeaker: () => void;
  onOpenIntercomTab: () => void;
}

export const IncomingIntercomBanner: React.FC<IncomingIntercomBannerProps> = ({
  activeChannel,
  remoteSpeakerName,
  playingSpeakerName,
  speakerEnabled,
  audioNeedsUnlock,
  isOnIntercomTab,
  onUnlockAudio,
  onToggleSpeaker,
  onOpenIntercomTab,
}) => {
  const hasLiveSignal = Boolean(remoteSpeakerName || playingSpeakerName);
  if (!hasLiveSignal && !audioNeedsUnlock) return null;

  const speakerLabel = playingSpeakerName ?? remoteSpeakerName ?? 'Anggota';
  const channelLabel = activeChannel
    ? `${activeChannel.code} · ${activeChannel.name}`
    : 'Interkom';

  return (
    <div
      role="status"
      className={`rounded-xl border px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3 ${
        audioNeedsUnlock
          ? 'bg-amber-50 border-amber-300 text-amber-950'
          : 'bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#2563EB] border-blue-900 text-white'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
            audioNeedsUnlock
              ? 'bg-amber-200 text-amber-900'
              : 'bg-emerald-400/20 border border-emerald-300/40 text-emerald-200'
          }`}
        >
          <Radio className={`w-5 h-5 ${hasLiveSignal ? 'animate-pulse' : ''}`} />
        </div>
        <div className="min-w-0">
          {audioNeedsUnlock ? (
            <>
              <div className="text-xs font-extrabold uppercase tracking-wide">
                Speaker Radio Perlu Diaktifkan
              </div>
              <div className="text-xs text-amber-900 truncate">
                Ada suara masuk di {channelLabel}. Ketuk tombol di kanan agar audio terdengar otomatis.
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-blue-100">
                <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                <span>
                  {playingSpeakerName
                    ? 'RX · Menerima Suara'
                    : 'TX Masuk · Rekan Sedang Bicara'}
                </span>
                <span className="font-mono opacity-85">{channelLabel}</span>
              </div>
              <div className="text-sm font-bold truncate mt-0.5">{speakerLabel}</div>
            </>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {audioNeedsUnlock ? (
          <button
            type="button"
            onClick={onUnlockAudio}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            Aktifkan Speaker
          </button>
        ) : (
          <button
            type="button"
            onClick={onToggleSpeaker}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
          >
            {speakerEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            {speakerEnabled ? 'Speaker ON' : 'Mute'}
          </button>
        )}

        {!isOnIntercomTab && (
          <button
            type="button"
            onClick={onOpenIntercomTab}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-white text-slate-900 hover:bg-blue-50 text-xs font-bold cursor-pointer"
          >
            Buka Interkom
          </button>
        )}
      </div>
    </div>
  );
};

interface IntercomViewProps {
  currentUserUid: string;
  isOwner: boolean;
  isOnline: boolean;
  channels: IntercomChannelDoc[];
  activeChannelId: string;
  listeners: IntercomListenerDoc[];
  isTransmitting: boolean;
  isSendingAudio: boolean;
  micLevel: number;
  txElapsedMs: number;
  talkMode: IntercomTalkMode;
  speakerEnabled: boolean;
  rogerBeepEnabled: boolean;
  headsetPttEnabled: boolean;
  volume: number;
  audioNeedsUnlock: boolean;
  playingSpeakerName: string | null;
  intercomError: string | null;
  onSelectChannel: (channelId: string) => void;
  onChangeTalkMode: (mode: IntercomTalkMode) => void;
  onToggleSpeaker: () => void;
  onToggleRogerBeep: () => void;
  onToggleHeadsetPtt: () => void;
  onChangeVolume: (vol: number) => void;
  onUnlockAudio: () => void;
  onStartTransmit: () => Promise<void>;
  onStopTransmitAndSend: () => Promise<void>;
  onCancelTransmit: () => void;
  onCreateChannel: (params: {code: string; name: string; description: string}) => Promise<void>;
  onRequestDeleteChannel: (channel: IntercomChannelDoc) => void;
}

export const IntercomView: React.FC<IntercomViewProps> = ({
  currentUserUid,
  isOwner,
  isOnline,
  channels,
  activeChannelId,
  listeners,
  isTransmitting,
  isSendingAudio,
  micLevel,
  txElapsedMs,
  talkMode,
  speakerEnabled,
  rogerBeepEnabled,
  headsetPttEnabled,
  volume,
  audioNeedsUnlock,
  playingSpeakerName,
  intercomError,
  onSelectChannel,
  onChangeTalkMode,
  onToggleSpeaker,
  onToggleRogerBeep,
  onToggleHeadsetPtt,
  onChangeVolume,
  onUnlockAudio,
  onStartTransmit,
  onStopTransmitAndSend,
  onCancelTransmit,
  onCreateChannel,
  onRequestDeleteChannel,
}) => {
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [showAddChannel, setShowAddChannel] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [channelFormError, setChannelFormError] = useState<string | null>(null);

  const pttPointerActiveRef = useRef(false);
  const spaceKeyActiveRef = useRef(false);

  // Refresh floor-lock staleness indicator periodically
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 3000);
    return () => window.clearInterval(id);
  }, []);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) ?? channels[0] ?? null,
    [channels, activeChannelId],
  );

  const remoteSpeakerName = useMemo(() => {
    if (!activeChannel) return null;
    if (!isChannelSpeakerActive(activeChannel, nowTick)) return null;
    if (activeChannel.activeSpeakerUid === currentUserUid) return null;
    return activeChannel.activeSpeakerName ?? activeChannel.activeSpeakerEmail ?? 'Anggota';
  }, [activeChannel, currentUserUid, nowTick]);

  const isBusyByOther = Boolean(remoteSpeakerName) && !isTransmitting;
  const canStartTx = isOnline && !isSendingAudio && !isBusyByOther;

  const radioStatus = useMemo(() => {
    if (!isOnline) {
      return {label: 'OFFLINE', detail: 'Menunggu koneksi internet untuk siaran suara', tone: 'slate'};
    }
    if (isTransmitting) {
      return {label: 'TX · MENGIRIM', detail: 'Mikrofon aktif — suara langsung disiarkan ke seluruh perangkat', tone: 'red'};
    }
    if (isSendingAudio) {
      return {label: 'MENGIRIM...', detail: 'Mengirim transmisi suara ke channel', tone: 'amber'};
    }
    if (playingSpeakerName) {
      return {
        label: 'RX · MENERIMA',
        detail: `Menerima suara langsung dari ${playingSpeakerName}`,
        tone: 'emerald',
      };
    }
    if (remoteSpeakerName) {
      return {
        label: 'SALURAN SIBUK',
        detail: `${remoteSpeakerName} sedang berbicara di channel ini`,
        tone: 'amber',
      };
    }
    return {
      label: speakerEnabled ? 'STANDBY · SIAP' : 'SPEAKER MUTE',
      detail: speakerEnabled
        ? 'Terhubung — suara masuk otomatis terdengar langsung di perangkat ini'
        : 'Speaker dimatikan sementara — nyalakan agar suara terdengar',
      tone: speakerEnabled ? 'blue' : 'slate',
    };
  }, [isOnline, isTransmitting, isSendingAudio, playingSpeakerName, remoteSpeakerName, speakerEnabled]);

  // PTT hold pointer handlers
  const handlePttPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (talkMode !== 'ptt' || !canStartTx || pttPointerActiveRef.current) return;
      pttPointerActiveRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture unsupported errors
      }
      void onStartTransmit().catch(() => {
        pttPointerActiveRef.current = false;
      });
    },
    [talkMode, canStartTx, onStartTransmit],
  );

  const handlePttPointerEnd = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (talkMode !== 'ptt' || !pttPointerActiveRef.current) return;
      e.preventDefault();
      pttPointerActiveRef.current = false;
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

  // Desktop Spacebar shortcut for PTT mode (only when not typing in an input/textarea)
  useEffect(() => {
    if (talkMode !== 'ptt') return;

    const isEditableElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isEditableElement(e.target)) return;
      if (!canStartTx || spaceKeyActiveRef.current) return;
      e.preventDefault();
      spaceKeyActiveRef.current = true;
      void onStartTransmit().catch(() => {
        spaceKeyActiveRef.current = false;
      });
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || !spaceKeyActiveRef.current) return;
      e.preventDefault();
      spaceKeyActiveRef.current = false;
      void onStopTransmitAndSend();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [talkMode, canStartTx, onStartTransmit, onStopTransmitAndSend]);

  const handleOpenAddChannelForm = () => {
    const nextNum = channels.length + 1;
    setNewCode(`CH ${String(nextNum).padStart(2, '0')}`);
    setNewName('');
    setNewDesc('');
    setChannelFormError(null);
    setShowAddChannel(true);
  };

  const handleSubmitNewChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setChannelFormError(null);
    if (!newCode.trim() || !newName.trim()) {
      setChannelFormError('Kode channel dan nama channel wajib diisi.');
      return;
    }
    setCreatingChannel(true);
    try {
      await onCreateChannel({
        code: newCode.trim(),
        name: newName.trim(),
        description: newDesc.trim() || 'Channel koordinasi operasional lapangan',
      });
      setShowAddChannel(false);
      setNewCode('');
      setNewName('');
      setNewDesc('');
    } catch (err) {
      setChannelFormError(
        err instanceof Error ? err.message : 'Gagal membuat channel interkom baru.',
      );
    } finally {
      setCreatingChannel(false);
    }
  };

  // Visual equalizer bar heights driven by live micLevel
  const meterBars = useMemo(() => {
    const weights = [0.45, 0.72, 0.92, 1, 0.88, 0.98, 0.75, 0.5];
    return weights.map((w) => {
      if (!isTransmitting) return 14;
      const base = Math.max(18, Math.round(micLevel * w));
      return Math.min(100, base);
    });
  }, [isTransmitting, micLevel]);

  return (
    <div className="space-y-5">
      {/* Audio Autoplay Unlock Prompt */}
      {audioNeedsUnlock && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <Volume2 className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-amber-950">
                Aktifkan Speaker Radio di Perangkat Ini
              </div>
              <p className="text-xs text-amber-900 mt-0.5">
                Browser menahan suara otomatis sebelum ada sentuhan pertama. Ketuk tombol di kanan agar suara interkom langsung terdengar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onUnlockAudio}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shrink-0"
          >
            <Volume2 className="w-4 h-4" />
            Aktifkan Speaker Radio
          </button>
        </div>
      )}

      {/* Main 2-Column Tactical Radio Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Channels & Standby Listeners */}
        <section className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3.5 bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#60A5FA] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-white min-w-0">
                <Radio className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <h2 className="font-display font-bold text-sm leading-tight truncate">
                    Channel Interkom HT
                  </h2>
                  <p className="text-[11px] text-blue-100 truncate">
                    {channels.length} saluran aktif tersedia
                  </p>
                </div>
              </div>
              {isOwner && (
                <button
                  type="button"
                  onClick={handleOpenAddChannelForm}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-white text-[#0B1F4D] hover:bg-blue-50 text-xs font-bold cursor-pointer shrink-0 shadow-2xs"
                >
                  <Plus className="w-4 h-4" />
                  Tambah Channel
                </button>
              )}
            </div>

            {/* Owner Add Channel Form */}
            {isOwner && showAddChannel && (
              <form
                onSubmit={(e) => void handleSubmitNewChannel(e)}
                className="p-4 bg-blue-50/70 border-b border-blue-200 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-slate-900">Buat Channel Interkom Baru</div>
                  <button
                    type="button"
                    onClick={() => setShowAddChannel(false)}
                    className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                    aria-label="Tutup form"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Kode
                    </label>
                    <input
                      type="text"
                      value={newCode}
                      onChange={(e) => setNewCode(e.target.value)}
                      placeholder="CH 05"
                      maxLength={20}
                      className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nama Channel
                    </label>
                    <input
                      type="text"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="Contoh: Logistik / Gudang"
                      maxLength={80}
                      className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Keterangan Singkat (Opsional)
                  </label>
                  <input
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Koordinasi area atau regu khusus"
                    maxLength={240}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {channelFormError && (
                  <p className="text-xs font-semibold text-red-700">{channelFormError}</p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddChannel(false)}
                    disabled={creatingChannel}
                    className="px-3 py-2 min-h-[38px] rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={creatingChannel}
                    className="px-4 py-2 min-h-[38px] rounded-lg bg-[#0B1F4D] hover:bg-[#1E3A8A] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    {creatingChannel ? 'Menyimpan...' : 'Simpan Channel'}
                  </button>
                </div>
              </form>
            )}

            {/* Channel List */}
            <div className="divide-y divide-slate-100">
              {channels.map((ch) => {
                const isSelected = ch.id === activeChannel?.id;
                const speakerLive = isChannelSpeakerActive(ch, nowTick);
                const liveSpeakerLabel =
                  speakerLive && ch.activeSpeakerName ? ch.activeSpeakerName : null;

                return (
                  <div
                    key={ch.id}
                    className={`flex items-center justify-between gap-2 px-3.5 py-3 transition-colors ${
                      isSelected ? 'bg-blue-50/90' : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isTransmitting}
                      onClick={() => onSelectChannel(ch.id)}
                      className="flex-1 flex items-start gap-3 text-left min-w-0 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <div
                        className={`px-2.5 py-1.5 rounded-lg font-mono text-xs font-extrabold shrink-0 border ${
                          isSelected
                            ? 'bg-[#0B1F4D] text-white border-[#0B1F4D]'
                            : 'bg-slate-100 text-slate-800 border-slate-200'
                        }`}
                      >
                        {ch.code}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-sm font-bold truncate ${
                              isSelected ? 'text-[#0B1F4D]' : 'text-slate-900'
                            }`}
                          >
                            {ch.name}
                          </span>
                          {liveSpeakerLabel && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-700 shrink-0">
                              <span className="w-2 h-2 rounded-full bg-red-600 animate-ping" />
                              ON AIR
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {liveSpeakerLabel
                            ? `${liveSpeakerLabel} sedang berbicara...`
                            : ch.description || 'Saluran komunikasi suara'}
                        </p>
                      </div>
                    </button>

                    {isOwner && !ch.isDefault && (
                      <button
                        type="button"
                        disabled={isTransmitting}
                        onClick={() => onRequestDeleteChannel(ch)}
                        title={`Hapus ${ch.code} ${ch.name}`}
                        className="p-2 min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Standby Devices / Listeners on Selected Channel */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-slate-900">
                <Users className="w-4 h-4 text-blue-700" />
                <h3 className="text-xs font-bold uppercase tracking-wider">
                  Perangkat Standby ({activeChannel?.code ?? 'CH'})
                </h3>
              </div>
              <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                {listeners.length} aktif
              </span>
            </div>

            {listeners.length === 0 ? (
              <p className="text-xs text-slate-500">
                Menghubungkan status standby perangkat di saluran ini...
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {listeners.map((listener) => {
                  const isMe = listener.uid === currentUserUid;
                  return (
                    <div
                      key={listener.uid}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold ${
                        isMe
                          ? 'bg-blue-50 border-blue-200 text-[#0B1F4D]'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="truncate max-w-[160px]">{listener.displayName}</span>
                      {isMe && <span className="text-[10px] text-blue-700 font-bold">(Anda)</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Pure Live Handy Talky Transceiver Deck (no transmission history) */}
        <section className="lg:col-span-7">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            {/* Radio Digital Display Header */}
            <div className="p-4 sm:p-5 bg-gradient-to-r from-[#0B1F4D] via-[#1E3A8A] to-[#2563EB] text-white space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-extrabold tracking-wider px-2 py-0.5 rounded bg-white/20 text-white">
                      {activeChannel?.code ?? 'CH 01'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${
                        radioStatus.tone === 'red'
                          ? 'text-red-200'
                          : radioStatus.tone === 'emerald'
                            ? 'text-emerald-200'
                            : radioStatus.tone === 'amber'
                              ? 'text-amber-200'
                              : 'text-blue-100'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          radioStatus.tone === 'red'
                            ? 'bg-red-400 animate-ping'
                            : radioStatus.tone === 'emerald'
                              ? 'bg-emerald-400 animate-pulse'
                              : radioStatus.tone === 'amber'
                                ? 'bg-amber-300 animate-pulse'
                                : 'bg-sky-300'
                        }`}
                      />
                      {radioStatus.label}
                    </span>
                  </div>
                  <h2 className="font-display font-extrabold text-xl sm:text-2xl leading-tight mt-1.5 truncate">
                    {activeChannel?.name ?? 'Komando Utama'}
                  </h2>
                  <p className="text-xs text-blue-100 mt-0.5">{radioStatus.detail}</p>
                </div>

                {/* Speaker, Headset PTT & Roger Beep Controls */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onToggleSpeaker}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      speakerEnabled
                        ? 'bg-white text-[#0B1F4D] border-white hover:bg-blue-50'
                        : 'bg-white/10 text-blue-100 border-white/25 hover:bg-white/20'
                    }`}
                  >
                    {speakerEnabled ? (
                      <Volume2 className="w-4 h-4 text-emerald-700" />
                    ) : (
                      <VolumeX className="w-4 h-4 text-red-300" />
                    )}
                    {speakerEnabled ? 'Speaker ON' : 'Mute'}
                  </button>

                  <button
                    type="button"
                    onClick={onToggleHeadsetPtt}
                    title="Aktifkan kontrol PTT lewat tombol fisik on/off headset"
                    className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      headsetPttEnabled
                        ? 'bg-emerald-500/25 text-white border-emerald-300/60 hover:bg-emerald-500/35'
                        : 'bg-transparent text-blue-200 border-white/20 hover:bg-white/10'
                    }`}
                  >
                    <Headphones className="w-4 h-4" />
                    Headset {headsetPttEnabled ? 'ON' : 'OFF'}
                  </button>

                  <button
                    type="button"
                    onClick={onToggleRogerBeep}
                    title="Aktif/nonaktifkan nada roger beep Handy Talky"
                    className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      rogerBeepEnabled
                        ? 'bg-white/20 text-white border-white/30 hover:bg-white/30'
                        : 'bg-transparent text-blue-200 border-white/20 hover:bg-white/10'
                    }`}
                  >
                    {rogerBeepEnabled ? (
                      <Bell className="w-4 h-4" />
                    ) : (
                      <BellOff className="w-4 h-4" />
                    )}
                    Beep
                  </button>
                </div>
              </div>

              {/* Volume Bar */}
              <div className="flex items-center gap-3 pt-2 border-t border-white/15">
                <span className="text-[11px] font-semibold text-blue-100 shrink-0">
                  Volume Speaker
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(volume * 100)}
                  onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                  aria-label="Volume Speaker Interkom"
                  className="flex-1 accent-sky-300 cursor-pointer h-2"
                />
                <span className="font-mono text-xs font-bold text-white tabular-nums w-10 text-right">
                  {Math.round(volume * 100)}%
                </span>
              </div>
            </div>

            {/* Radio Body: Talk Mode Switcher & Dual PTT / Lock Controls */}
            <div className="p-5 sm:p-6 space-y-5">
              {/* Dual Mode Segmented Switch */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  disabled={isTransmitting}
                  onClick={() => onChangeTalkMode('ptt')}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                    talkMode === 'ptt'
                      ? 'bg-white text-[#0B1F4D] shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Mic className="w-4 h-4 shrink-0" />
                  <span>Tekan &amp; Tahan (PTT)</span>
                </button>
                <button
                  type="button"
                  disabled={isTransmitting}
                  onClick={() => onChangeTalkMode('lock')}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 min-h-[42px] rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                    talkMode === 'lock'
                      ? 'bg-white text-[#0B1F4D] shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>Kunci Bicara</span>
                </button>
              </div>

              {/* Offline Warning & Honest RF Radio Fallback Guidance */}
              {!isOnline && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950">
                  <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      Jaringan Internet Terputus — Gunakan Radio HT Fisik (RF)
                    </div>
                    <p className="text-amber-900 leading-relaxed">
                      Perangkat smartphone dan browser web tidak memiliki pemancar Radio Frequency (VHF/UHF) bawaan. Saat internet mati total, alihkan komunikasi suara ke unit Handy Talky (RF) fisik pada saluran yang sesuai (<strong>{activeChannel?.code ?? 'CH 01'} · {activeChannel?.name ?? 'Komando Utama'}</strong>). Pencatatan Check-in Evakuasi di aplikasi tetap berjalan offline.
                    </p>
                  </div>
                </div>
              )}

              {/* Mic / Send Error Message */}
              {intercomError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
                  {intercomError}
                </div>
              )}

              {/* Live Audio Level Bars + TX Timer */}
              <div className="flex flex-col items-center gap-2">
                <div
                  className="h-10 flex items-end justify-center gap-1.5"
                  aria-hidden="true"
                >
                  {meterBars.map((heightPct, idx) => (
                    <span
                      key={idx}
                      style={{height: `${heightPct}%`}}
                      className={`w-2 rounded-full transition-all duration-75 ${
                        isTransmitting
                          ? 'bg-red-600'
                          : playingSpeakerName
                            ? 'bg-emerald-500 animate-pulse'
                            : 'bg-slate-200'
                      }`}
                    />
                  ))}
                </div>
                <div className="font-mono text-xs font-bold tabular-nums text-slate-600">
                  {isTransmitting
                    ? `LIVE STREAM · ${formatTimerMs(txElapsedMs)} / ${formatTimerMs(MAX_TX_DURATION_MS)}`
                    : isSendingAudio
                      ? 'Menyelesaikan siaran...'
                      : remoteSpeakerName
                        ? `Saluran digunakan oleh ${remoteSpeakerName}`
                        : `Siaran suara real-time · Maks. ${Math.round(MAX_TX_DURATION_MS / 1000)} detik per sesi`}
                </div>
              </div>

              {/* Primary Talk Controls */}
              {talkMode === 'ptt' ? (
                <div className="flex flex-col items-center gap-3">
                  <button
                    type="button"
                    disabled={!canStartTx && !isTransmitting}
                    onPointerDown={handlePttPointerDown}
                    onPointerUp={handlePttPointerEnd}
                    onPointerCancel={handlePttPointerEnd}
                    onLostPointerCapture={handlePttPointerEnd}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`w-44 h-44 sm:w-48 sm:h-48 rounded-full flex flex-col items-center justify-center gap-2 text-white font-display font-extrabold select-none touch-none transition-all cursor-pointer shadow-lg focus:outline-none focus:ring-4 ${
                      isTransmitting
                        ? 'bg-red-600 scale-95 ring-8 ring-red-200 shadow-red-300/60'
                        : canStartTx
                          ? 'bg-gradient-to-b from-[#1E3A8A] to-[#0B1F4D] hover:from-[#1D4ED8] hover:to-[#1E3A8A] active:scale-95 focus:ring-blue-200'
                          : 'bg-slate-400 cursor-not-allowed opacity-75'
                    }`}
                  >
                    {isTransmitting ? (
                      <Mic className="w-12 h-12 animate-pulse" />
                    ) : !isOnline || isBusyByOther ? (
                      <MicOff className="w-11 h-11 opacity-85" />
                    ) : (
                      <Mic className="w-11 h-11" />
                    )}
                    <span className="text-sm uppercase tracking-wider px-3 text-center leading-tight">
                      {isTransmitting
                        ? 'Sedang Bicara Live'
                        : isBusyByOther
                          ? 'Saluran Sibuk'
                          : 'Tahan Untuk Bicara'}
                    </span>
                    <span className="text-[11px] font-mono font-semibold text-white/80">
                      {isTransmitting ? 'ON AIR · LIVE' : 'PTT REAL-TIME'}
                    </span>
                  </button>
                  <p className="text-xs text-slate-500 text-center max-w-sm">
                    Tekan dan tahan tombol (atau <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono text-[11px]">Spasi</kbd>) untuk berbicara langsung secara real-time—suara Anda otomatis terdengar di semua perangkat saat Anda berbicara.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  {!isTransmitting ? (
                    <button
                      type="button"
                      disabled={!canStartTx}
                      onClick={() => void onStartTransmit()}
                      className={`w-full max-w-sm inline-flex items-center justify-center gap-3 px-6 py-4 min-h-[60px] rounded-2xl text-white font-display font-extrabold text-base transition-all cursor-pointer shadow-md ${
                        canStartTx
                          ? 'bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#2563EB] hover:brightness-110'
                          : 'bg-slate-400 cursor-not-allowed opacity-75'
                      }`}
                    >
                      <Lock className="w-5 h-5 shrink-0" />
                      <span>
                        {isBusyByOther ? 'Saluran Sedang Digunakan' : 'Mulai Bicara Live (Kunci)'}
                      </span>
                    </button>
                  ) : (
                    <div className="w-full max-w-sm grid grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={onCancelTransmit}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-3.5 min-h-[54px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        <Square className="w-4 h-4" />
                        Putus
                      </button>
                      <button
                        type="button"
                        onClick={() => void onStopTransmitAndSend()}
                        className="col-span-2 inline-flex items-center justify-center gap-2 px-4 py-3.5 min-h-[54px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-extrabold cursor-pointer shadow-md"
                      >
                        <Send className="w-4 h-4" />
                        Selesai Bicara (Ganti)
                      </button>
                    </div>
                  )}
                  <p className="text-xs text-slate-500 text-center max-w-sm">
                    Mode hands-free real-time: ketuk sekali untuk mulai bicara langsung tanpa menahan tombol, lalu ketuk <strong>Selesai Bicara</strong> saat selesai.
                  </p>
                </div>
              )}

              {/* Headset PTT Guidance */}
              {headsetPttEnabled && (
                <div className="rounded-xl border border-blue-100 bg-blue-50/70 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-slate-700">
                  <Headphones className="w-4 h-4 text-[#1E40AF] shrink-0 mt-0.5" />
                  <span>
                    <strong>Kontrol Headset Aktif:</strong> tahan tombol fisik on/off pada headset saat berbicara lalu lepas untuk mengirim (untuk headset Bluetooth standar, tekan 1× mulai bicara dan 1× lagi untuk mengirim).
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
