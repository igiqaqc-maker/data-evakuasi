import React, {useCallback, useRef, useState} from 'react';
import {
  Radio,
  Mic,
  MicOff,
  Lock,
  Volume2,
  VolumeX,
  Headphones,
  Bell,
  BellOff,
  Plus,
  Trash2,
  Users,
  WifiOff,
  AlertTriangle,
  X,
} from 'lucide-react';
import {IntercomChannelDoc, IntercomListenerDoc} from '../types/evacuation';
import {isChannelSpeakerActive} from '../lib/intercomService';
import {MAX_VOLUME_BOOST} from '../lib/intercomAudio';
import {WsConnectionState} from '../lib/wsIntercom';

export type IntercomTalkMode = 'ptt' | 'lock';

export interface ActiveChannelBroadcast {
  channelId: string;
  channelCode: string;
  channelName: string;
  speakerName: string;
}

function formatTxTimer(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface IncomingIntercomBannerProps {
  liveBroadcasts: ActiveChannelBroadcast[];
  speakerEnabled: boolean;
  isOnIntercomTab: boolean;
  activeChannelId: string;
  onSelectChannel: (channelId: string) => void;
  onOpenIntercomTab: () => void;
}

export const IncomingIntercomBanner: React.FC<IncomingIntercomBannerProps> = ({
  liveBroadcasts,
  speakerEnabled,
  isOnIntercomTab,
  activeChannelId,
  onSelectChannel,
  onOpenIntercomTab,
}) => {
  if (!speakerEnabled || liveBroadcasts.length === 0) return null;

  const primary = liveBroadcasts[0];
  const isDifferentChannel = primary.channelId !== activeChannelId;
  if (isOnIntercomTab && !isDifferentChannel && liveBroadcasts.length === 1) return null;

  const extraCount = liveBroadcasts.length - 1;

  return (
    <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600" />
        </span>
        <div className="min-w-0 text-xs text-emerald-950">
          <span className="font-bold">
            RX LIVE · {primary.channelCode} {primary.channelName}
          </span>{' '}
          <span className="text-emerald-800">
            — {primary.speakerName} sedang berbicara
            {extraCount > 0 ? ` (+${extraCount} channel aktif lainnya)` : ''}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {isDifferentChannel && (
          <button
            type="button"
            onClick={() => onSelectChannel(primary.channelId)}
            className="px-2.5 py-1.5 min-h-[34px] rounded-lg border border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100 text-[11px] font-bold cursor-pointer whitespace-nowrap"
          >
            Balas di {primary.channelCode}
          </button>
        )}
        {!isOnIntercomTab && (
          <button
            type="button"
            onClick={onOpenIntercomTab}
            className="px-3 py-1.5 min-h-[34px] rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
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
  playingSpeakersByChannel: Record<string, string>;
  intercomError: string | null;
  wsConnectionState?: WsConnectionState;
  wsLatencyMs?: number | null;
  onSelectChannel: (channelId: string) => void;
  onChangeTalkMode: (mode: IntercomTalkMode) => void;
  onToggleSpeaker: () => void;
  onToggleRogerBeep: () => void;
  onToggleHeadsetPtt: () => void;
  onChangeVolume: (vol: number) => void;
  onStartTransmit: () => Promise<void>;
  onStopTransmitAndSend: () => Promise<void>;
  onCancelTransmit: () => void;
  onCreateChannel: (params: {code: string; name: string; description: string}) => Promise<void>;
  onRequestDeleteChannel: (channel: IntercomChannelDoc) => void;
}

const VOLUME_PRESETS = [
  {label: '100%', value: 1.0},
  {label: '200%', value: 2.0},
  {label: 'MAX 300%', value: MAX_VOLUME_BOOST},
];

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
  playingSpeakersByChannel,
  intercomError,
  wsConnectionState = 'offline',
  wsLatencyMs = null,
  onSelectChannel,
  onChangeTalkMode,
  onToggleSpeaker,
  onToggleRogerBeep,
  onToggleHeadsetPtt,
  onChangeVolume,
  onStartTransmit,
  onStopTransmitAndSend,
  onCancelTransmit,
  onCreateChannel,
  onRequestDeleteChannel,
}) => {
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const pointerActiveRef = useRef(false);

  const activeChannel =
    channels.find((c) => c.id === activeChannelId) ?? channels[0] ?? null;

  const remoteSpeakerName =
    activeChannel &&
    isChannelSpeakerActive(activeChannel) &&
    activeChannel.activeSpeakerUid !== currentUserUid
      ? activeChannel.activeSpeakerName ?? activeChannel.activeSpeakerEmail ?? 'Anggota'
      : null;

  const activeChannelLiveSpeaker =
    (activeChannel ? playingSpeakersByChannel[activeChannel.id] : null) ?? remoteSpeakerName;

  // All approved users can ALWAYS transmit on any active channel without being locked out
  const canStartTx = isOnline && !isSendingAudio;

  const handlePttPointerDown = useCallback(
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

  const handlePttPointerEnd = useCallback(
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

  const handleLockClick = useCallback(() => {
    if (talkMode !== 'lock') return;
    if (isTransmitting) {
      void onStopTransmitAndSend();
    } else if (canStartTx) {
      void onStartTransmit().catch(() => {});
    }
  }, [talkMode, isTransmitting, canStartTx, onStartTransmit, onStopTransmitAndSend]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!newCode.trim() || !newName.trim()) {
      setFormError('Kode dan nama channel wajib diisi.');
      return;
    }
    setCreating(true);
    try {
      await onCreateChannel({
        code: newCode.trim(),
        name: newName.trim(),
        description: newDesc.trim(),
      });
      setNewCode('');
      setNewName('');
      setNewDesc('');
      setAddFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal membuat channel baru.');
    } finally {
      setCreating(false);
    }
  };

  const volumePct = Math.round(volume * 100);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <section className="rounded-2xl bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#60A5FA] text-white p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Radio className="w-6 h-6 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display font-extrabold text-lg sm:text-xl leading-tight">
                Interkom Handy Talky
              </h1>
              <p className="text-xs text-blue-100 mt-0.5">
                Komunikasi suara hanya terhubung sesuai channel yang dipilih (TX &amp; RX terpisah) dengan loudspeaker booster hingga 300%.
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/95 text-slate-900 text-xs font-bold shrink-0">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                !isOnline
                  ? 'bg-amber-500'
                  : isTransmitting
                    ? 'bg-red-600 animate-pulse'
                    : activeChannelLiveSpeaker
                      ? 'bg-emerald-600 animate-pulse'
                      : 'bg-slate-400'
              }`}
            />
            <span className="font-mono">
              {!isOnline
                ? 'OFFLINE'
                : isTransmitting
                  ? 'TX LIVE'
                  : activeChannelLiveSpeaker
                    ? `RX ${activeChannel?.code ?? 'CH'}`
                    : activeChannel?.code ?? 'STANDBY'}
            </span>
          </div>
        </div>
      </section>

      {/* Honest Offline RF Hardware Limitation Notice */}
      {!isOnline && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3">
          <WifiOff className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950 space-y-1">
            <div className="font-bold">
              Koneksi Internet Terputus — Gunakan Handy Talky (Radio Frekuensi) Fisik
            </div>
            <p className="text-amber-900 leading-relaxed">
              Ponsel dan browser web tidak memiliki perangkat keras pemancar radio VHF/UHF sehingga
              tidak dapat mengirim suara melalui jaringan radio frekuensi (RF) saat internet mati
              total. Untuk komunikasi suara tanpa internet di area bencana, gunakan unit Handy Talky
              RF fisik. Fitur peta, daftar karyawan, dan check-in offline di aplikasi ini tetap dapat
              digunakan normal.
            </p>
          </div>
        </div>
      )}

      {intercomError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex items-start gap-2.5 text-xs text-red-900">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{intercomError}</span>
        </div>
      )}

      {/* Main Grid: Channels & Listeners (left) | Live PTT Console (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Channel Selector & Standby Devices */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display font-bold text-sm text-slate-900">
                  Daftar Channel Radio
                </h2>
                <p className="text-[11px] text-slate-500">
                  Anda hanya mendengar dan berbicara di channel yang sedang dipilih.
                </p>
              </div>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    setAddFormOpen((v) => !v);
                    setFormError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                >
                  {addFormOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  {addFormOpen ? 'Tutup' : 'Tambah Channel'}
                </button>
              )}
            </div>

            {isOwner && addFormOpen && (
              <form
                onSubmit={(e) => void handleCreateSubmit(e)}
                className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
              >
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="CH 05"
                    maxLength={20}
                    className="col-span-1 px-2.5 py-2 text-xs font-mono uppercase rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Nama channel"
                    maxLength={80}
                    className="col-span-2 px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <input
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Deskripsi singkat (opsional)"
                  maxLength={240}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {formError && <p className="text-[11px] font-semibold text-red-700">{formError}</p>}
                <button
                  type="submit"
                  disabled={creating}
                  className="w-full py-2 min-h-[38px] rounded-lg bg-[#1E40AF] hover:bg-[#1E3A8A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {creating ? 'Menyimpan...' : 'Simpan Channel Baru'}
                </button>
              </form>
            )}

            <div className="space-y-2">
              {channels.length === 0 ? (
                <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded-xl">
                  {isOnline
                    ? 'Memuat daftar channel interkom...'
                    : 'Offline — daftar channel belum tersedia.'}
                </div>
              ) : (
                channels.map((ch) => {
                  const selected = ch.id === activeChannelId;
                  const chRxSpeaker = selected ? playingSpeakersByChannel[ch.id] ?? null : null;
                  const chSpeaking = Boolean(chRxSpeaker) || (selected && Boolean(remoteSpeakerName));
                  return (
                    <div
                      key={ch.id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                        selected
                          ? 'bg-[#0B1F4D] border-[#0B1F4D] text-white'
                          : 'bg-white border-slate-200 text-slate-900 hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectChannel(ch.id)}
                        disabled={isTransmitting && !selected}
                        className="flex-1 min-w-0 text-left flex items-center gap-2.5 cursor-pointer disabled:opacity-60"
                      >
                        <span
                          className={`px-2 py-1 rounded-md text-[11px] font-mono font-bold shrink-0 ${
                            selected
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-100 text-slate-800 border border-slate-200'
                          }`}
                        >
                          {ch.code}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold truncate">{ch.name}</span>
                            {selected && chSpeaking && (
                              <span
                                className="w-2 h-2 rounded-full shrink-0 animate-pulse bg-emerald-300"
                                title="Sedang menerima suara di channel ini"
                              />
                            )}
                          </div>
                          <p
                            className={`text-[11px] truncate ${
                              selected ? 'text-blue-100' : 'text-slate-500'
                            }`}
                          >
                            {chRxSpeaker
                              ? `RX LIVE: ${chRxSpeaker}`
                              : ch.description || (selected ? 'Terhubung (TX & RX)' : 'Pilih untuk terhubung')}
                          </p>
                        </div>
                      </button>

                      {isOwner && !ch.isDefault && (
                        <button
                          type="button"
                          onClick={() => onRequestDeleteChannel(ch)}
                          title={`Hapus ${ch.name}`}
                          className={`p-2 rounded-lg shrink-0 cursor-pointer transition-colors ${
                            selected
                              ? 'text-blue-100 hover:bg-white/15 hover:text-white'
                              : 'text-slate-400 hover:bg-red-50 hover:text-red-700'
                          }`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Standby Listeners */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-600" />
                <h2 className="font-display font-bold text-sm text-slate-900">
                  Perangkat Standby
                </h2>
              </div>
              <span className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                {listeners.length} aktif
              </span>
            </div>

            {listeners.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Belum ada perangkat lain yang terdeteksi standby di channel ini.
              </p>
            ) : (
              <ul className="space-y-1.5 max-h-48 overflow-y-auto">
                {listeners.map((l) => (
                  <li
                    key={l.id}
                    className="flex items-center justify-between gap-2 text-xs px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-100"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="font-semibold text-slate-900 truncate">
                        {l.displayName}
                        {l.uid === currentUserUid ? ' (Anda)' : ''}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-500 truncate max-w-[120px]">
                      {l.email}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Right: Main Handy Talky PTT Console */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5 shadow-2xs">
            {/* Active Channel & Audio Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Channel Aktif (TX &amp; RX Terhubung)
                  </span>
                  {isOnline && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                        wsConnectionState === 'connected'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : wsConnectionState === 'connecting' || wsConnectionState === 'reconnecting'
                            ? 'bg-amber-50 border-amber-200 text-amber-700'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          wsConnectionState === 'connected'
                            ? 'bg-emerald-500'
                            : wsConnectionState === 'connecting' || wsConnectionState === 'reconnecting'
                              ? 'bg-amber-500 animate-pulse'
                              : 'bg-slate-400'
                        }`}
                      />
                      {wsConnectionState === 'connected'
                        ? wsLatencyMs !== null
                          ? `LIVE WS · ${wsLatencyMs} ms`
                          : 'LIVE WS'
                        : wsConnectionState === 'connecting' || wsConnectionState === 'reconnecting'
                          ? 'MENGHUBUNGKAN...'
                          : 'TERPUTUS'}
                    </span>
                  )}
                </div>
                <div className="font-display font-extrabold text-lg text-slate-900 truncate">
                  {activeChannel ? `${activeChannel.code} · ${activeChannel.name}` : 'CH 01 · Memuat...'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleSpeaker}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border text-xs font-bold cursor-pointer ${
                    speakerEnabled
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      : 'bg-slate-100 border-slate-300 text-slate-600'
                  }`}
                >
                  {speakerEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  {speakerEnabled ? 'Speaker Selalu ON' : 'Mute'}
                </button>

                <button
                  type="button"
                  onClick={onToggleHeadsetPtt}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border text-xs font-bold cursor-pointer ${
                    headsetPttEnabled
                      ? 'bg-blue-50 border-blue-300 text-blue-800'
                      : 'bg-slate-100 border-slate-300 text-slate-600'
                  }`}
                >
                  <Headphones className="w-3.5 h-3.5" />
                  {headsetPttEnabled ? 'Headset ON' : 'Headset OFF'}
                </button>

                <button
                  type="button"
                  onClick={onToggleRogerBeep}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border text-xs font-bold cursor-pointer ${
                    rogerBeepEnabled
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-slate-100 border-slate-300 text-slate-600'
                  }`}
                >
                  {rogerBeepEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                  Beep
                </button>
              </div>
            </div>

            {/* Boosted Loudspeaker Volume Slider (0% – 300%) + Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-700 inline-flex items-center gap-1.5">
                  <Volume2 className="w-4 h-4 text-[#1E40AF]" />
                  Booster Volume Loudspeaker
                </span>
                <span
                  className={`font-mono font-extrabold tabular-nums ${
                    volumePct > 150 ? 'text-[#1E40AF]' : 'text-slate-800'
                  }`}
                >
                  {volumePct}%{volumePct > 100 ? ' (BOOST)' : ''}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={Math.round(MAX_VOLUME_BOOST * 100)}
                  step={10}
                  value={volumePct}
                  onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                  aria-label="Booster volume speaker interkom hingga 300%"
                  className="flex-1 accent-[#1E40AF] cursor-pointer"
                />
              </div>
              <div className="flex items-center gap-1.5">
                {VOLUME_PRESETS.map((preset) => {
                  const isActive = Math.abs(volume - preset.value) < 0.05;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onChangeVolume(preset.value)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-bold border cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#0B1F4D] border-[#0B1F4D] text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
                <span className="ml-auto text-[10px] text-slate-500 hidden sm:inline">
                  Limiter anti-pecah aktif
                </span>
              </div>
            </div>

            {/* Dual Talk Mode Switcher */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => onChangeTalkMode('ptt')}
                disabled={isTransmitting}
                className={`py-2 px-3 min-h-[40px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 ${
                  talkMode === 'ptt'
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                Tekan &amp; Tahan (PTT)
              </button>
              <button
                type="button"
                onClick={() => onChangeTalkMode('lock')}
                disabled={isTransmitting}
                className={`py-2 px-3 min-h-[40px] rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 ${
                  talkMode === 'lock'
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                Kunci Bicara
              </button>
            </div>

            {/* Live Status Indicator */}
            <div
              className={`rounded-xl border px-4 py-3 text-center text-xs font-bold ${
                isTransmitting
                  ? 'bg-red-50 border-red-300 text-red-800'
                  : activeChannelLiveSpeaker
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : !isOnline
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              {isTransmitting ? (
                <span>
                  SEDANG MENYIARKAN SUARA DI {activeChannel?.code ?? 'CH 01'} ·{' '}
                  <span className="font-mono tabular-nums">{formatTxTimer(txElapsedMs)}</span>
                </span>
              ) : isSendingAudio ? (
                <span>Menutup transmisi &amp; mengirim Roger Beep...</span>
              ) : activeChannelLiveSpeaker ? (
                <span>
                  MENERIMA (RX) {activeChannel?.code} — {activeChannelLiveSpeaker} berbicara
                </span>
              ) : !isOnline ? (
                <span>Offline — gunakan Handy Talky (RF) fisik untuk bicara tanpa internet</span>
              ) : talkMode === 'ptt' ? (
                <span>Siap — tekan &amp; tahan tombol di bawah untuk bicara di {activeChannel?.code ?? 'CH 01'}</span>
              ) : (
                <span>Siap — ketuk sekali untuk mengunci mikrofon (hands-free)</span>
              )}
            </div>

            {/* Center Push-to-Talk Control (ALWAYS enabled online — open channel access) */}
            <div className="flex flex-col items-center justify-center py-3 gap-4">
              <button
                type="button"
                disabled={!canStartTx && !isTransmitting}
                onPointerDown={handlePttPointerDown}
                onPointerUp={handlePttPointerEnd}
                onPointerCancel={handlePttPointerEnd}
                onLostPointerCapture={handlePttPointerEnd}
                onClick={handleLockClick}
                onContextMenu={(e) => e.preventDefault()}
                className={`w-44 h-44 sm:w-48 sm:h-48 rounded-full border-4 flex flex-col items-center justify-center gap-2 select-none touch-none transition-all cursor-pointer shadow-lg disabled:opacity-55 ${
                  isTransmitting
                    ? 'bg-red-600 border-red-300 text-white scale-[0.97] ring-8 ring-red-200'
                    : !isOnline
                      ? 'bg-slate-200 border-slate-300 text-slate-500'
                      : 'bg-gradient-to-b from-[#1E40AF] to-[#0B1F4D] border-sky-300 text-white hover:brightness-110 active:scale-[0.97]'
                }`}
              >
                {isTransmitting ? (
                  <Mic className="w-12 h-12 animate-pulse" />
                ) : !isOnline ? (
                  <MicOff className="w-12 h-12" />
                ) : talkMode === 'lock' ? (
                  <Lock className="w-11 h-11" />
                ) : (
                  <Mic className="w-12 h-12" />
                )}

                <span className="font-display font-extrabold text-sm tracking-wide uppercase">
                  {isTransmitting
                    ? talkMode === 'lock'
                      ? 'BERHENTI'
                      : 'TX ON AIR'
                    : isSendingAudio
                      ? 'MENUTUP...'
                      : !isOnline
                        ? 'OFFLINE'
                        : talkMode === 'lock'
                          ? 'MULAI BICARA'
                          : 'TAHAN BICARA'}
                </span>

                <span className="font-mono text-xs opacity-90 tabular-nums">
                  {isTransmitting
                    ? formatTxTimer(txElapsedMs)
                    : activeChannel?.code ?? 'CH 01'}
                </span>
              </button>

              {/* Live Mic Audio Level Bar */}
              <div className="w-full max-w-xs space-y-1">
                <div className="h-2.5 w-full rounded-full bg-slate-100 border border-slate-200 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-75 ${
                      isTransmitting ? 'bg-red-600' : 'bg-slate-300'
                    }`}
                    style={{width: `${isTransmitting ? Math.max(8, Math.round(micLevel * 100)) : 0}%`}}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                  <span>MIC LEVEL</span>
                  <span>{isTransmitting ? `${Math.round(micLevel * 100)}%` : 'IDLE'}</span>
                </div>
              </div>

              {isTransmitting && (
                <button
                  type="button"
                  onClick={onCancelTransmit}
                  className="px-4 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Batal Transmisi
                </button>
              )}
            </div>

            {/* Physical Headset Hint */}
            {headsetPttEnabled && (
              <div className="rounded-xl bg-blue-50/70 border border-blue-200 px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-blue-950">
                <Headphones className="w-4 h-4 text-[#1E40AF] shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  <strong>Kontrol Headset Aktif:</strong> tahan tombol fisik on/off pada headset
                  saat berbicara lalu lepas untuk mengirim (untuk headset Bluetooth standar, tekan
                  1× mulai bicara dan 1× lagi untuk mengirim).
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
