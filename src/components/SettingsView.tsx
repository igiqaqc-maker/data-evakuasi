import React, {useEffect, useState} from 'react';
import {
  Link2,
  MapPin,
  Crosshair,
  Database,
  ClipboardList,
  FileDown,
  FileSpreadsheet,
  RotateCcw,
  Plus,
  Trash2,
  Save,
  ExternalLink,
  ShieldCheck,
  KeyRound,
  LogOut,
  AlertTriangle,
} from 'lucide-react';
import {
  AppSettings,
  AssemblyPointCoordinate,
  DEFAULT_GOOGLE_FORM_RESPONSE_URL,
  EvacuationSnapshot,
  PollingIntervalSec,
} from '../types/evacuation';
import {getHighAccuracyGps} from '../lib/gps';
import {buildGoogleSheetOpenUrl} from '../lib/sheets';
import {PWAInstallButton} from './PWAInstallButton';

interface SettingsViewProps {
  userEmail: string;
  hasSheetsWriteAuth: boolean;
  isOnline: boolean;
  settings: AppSettings;
  lastSyncedAt: string | null;
  snapshot: EvacuationSnapshot;
  offlineCheckinCount: number;
  formResponseCount: number;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onRestoreCsvSeed: () => Promise<void>;
  onOpenUniqueLog: () => void;
  onExportPdf: () => void;
  onExportExcel: () => void;
  onRequestResetSession: () => void;
  onRequestResetResponse: () => void;
  onReauthorizeSheets: () => Promise<void>;
  onLogout: () => Promise<void>;
}

const INTERVALS: PollingIntervalSec[] = [3, 5, 10, 15];

function parseOptionalCoord(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  userEmail,
  hasSheetsWriteAuth,
  isOnline,
  settings,
  lastSyncedAt,
  snapshot,
  offlineCheckinCount,
  formResponseCount,
  onSaveSettings,
  onRestoreCsvSeed,
  onOpenUniqueLog,
  onExportPdf,
  onExportExcel,
  onRequestResetSession,
  onRequestResetResponse,
  onReauthorizeSheets,
  onLogout,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [newPointName, setNewPointName] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [gpsBusyIdx, setGpsBusyIdx] = useState<number | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const responsesDirectUrl = buildGoogleSheetOpenUrl(draft.responsesSheetUrl);
  const masterDirectUrl = buildGoogleSheetOpenUrl(draft.masterSheetUrl);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings(draft);
      setSavedFeedback(true);
      window.setTimeout(() => setSavedFeedback(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdatePoint = (idx: number, patch: Partial<AssemblyPointCoordinate>) => {
    setDraft((prev) => {
      const nextPoints = [...prev.assemblyPoints];
      nextPoints[idx] = {
        ...nextPoints[idx],
        ...patch,
        isAutoCalibrated:
          patch.isAutoCalibrated !== undefined ? patch.isAutoCalibrated : false,
      };
      return {...prev, assemblyPoints: nextPoints};
    });
  };

  const handleCaptureGpsForPoint = async (idx: number) => {
    setGpsBusyIdx(idx);
    try {
      const res = await getHighAccuracyGps({targetAccuracyMeters: 10, maxDurationMs: 5500});
      handleUpdatePoint(idx, {
        lat: res.lat,
        lng: res.lng,
        isAutoCalibrated: false,
      });
    } catch {
      // Ignore if denied or unavailable
    } finally {
      setGpsBusyIdx(null);
    }
  };

  const handleAddPoint = () => {
    const trimmed = newPointName.trim();
    if (!trimmed) return;
    setDraft((prev) => ({
      ...prev,
      assemblyPoints: [
        ...prev.assemblyPoints,
        {
          name: trimmed,
          lat: null,
          lng: null,
          isAutoCalibrated: true,
        },
      ],
    }));
    setNewPointName('');
  };

  const handleRemovePoint = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      assemblyPoints: prev.assemblyPoints.filter((_, i) => i !== idx),
    }));
  };

  const handleReauthClick = async () => {
    setAuthBusy(true);
    try {
      await onReauthorizeSheets();
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-extrabold text-slate-900 tracking-tight">
          Pengaturan Pusat Komando
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Khusus Owner Program: kelola URL Google Sheets, reset response, interval sinkronisasi,
          koordinat titik kumpul, cache offline, dan laporan.
        </p>
      </div>

      {/* 0. Owner Account & Google Sheets Write Authorization Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 truncate">{userEmail}</div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              Izin Tulis/Reset Google Sheets API v4:{' '}
              <span
                className={
                  hasSheetsWriteAuth ? 'text-emerald-700 font-bold' : 'text-amber-800 font-bold'
                }
              >
                {hasSheetsWriteAuth ? 'Aktif di sesi ini' : 'Akan diminta saat Reset / Approve'}
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={authBusy || !isOnline}
            onClick={() => void handleReauthClick()}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {authBusy ? 'Memverifikasi...' : 'Otorisasi Google Sheets'}
          </button>
          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Keluar
          </button>
        </div>
      </section>

      {/* 1. Data Sources, Polling Interval & Assembly Coordinates Form */}
      <form onSubmit={handleSave} className="space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Link2 className="w-5 h-5 text-emerald-700" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Akses Langsung Google Sheets
            </h2>
          </div>

          <div className="space-y-3.5">
            <div className="space-y-1">
              <label htmlFor="responses-url" className="block text-xs font-bold text-slate-800">
                URL / ID Google Sheets Respons Form
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="responses-url"
                  type="text"
                  value={draft.responsesSheetUrl}
                  onChange={(e) => setDraft({...draft, responsesSheetUrl: e.target.value})}
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                  className="flex-1 px-3.5 py-2.5 min-h-[42px] bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                />
                {responsesDirectUrl && (
                  <a
                    href={responsesDirectUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[42px] text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap shrink-0"
                  >
                    Buka Sheets
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                Kolom standar: Timestamp, Nama Karyawan, Lokasi Titik Kumpul, GeoStamp, GeoCode,
                GeoAddress.
              </p>
            </div>

            <div className="space-y-1">
              <label htmlFor="master-url" className="block text-xs font-bold text-slate-800">
                URL / ID Google Sheets Master Karyawan
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="master-url"
                  type="text"
                  value={draft.masterSheetUrl}
                  onChange={(e) => setDraft({...draft, masterSheetUrl: e.target.value})}
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                  className="flex-1 px-3.5 py-2.5 min-h-[42px] bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                />
                {masterDirectUrl && (
                  <a
                    href={masterDirectUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[42px] text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg whitespace-nowrap shrink-0"
                  >
                    Buka Sheets
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                Seluruh baris data dibaca langsung mulai dari baris pertama (Row 1) tanpa melewati
                baris awal.
              </p>
            </div>

            <div className="pt-2 space-y-1.5">
              <span className="block text-xs font-bold text-slate-800">
                Interval Polling Sinkronisasi Otomatis
              </span>
              <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
                {INTERVALS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setDraft({...draft, pollingIntervalSec: sec})}
                    className={`px-4 py-1.5 text-xs font-mono font-bold rounded-md cursor-pointer ${
                      draft.pollingIntervalSec === sec
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {sec} detik
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 2. Assembly Point Coordinates Editor (Empty by Default) */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <MapPin className="w-5 h-5 text-red-600" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Koordinat Titik Kumpul (Peta Leaflet)
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              Secara default daftar ini kosong. Posisi dan koordinat titik kumpul otomatis terisi
              dari data GPS yang masuk, atau Anda dapat menambahkan koordinat manual di bawah ini.
            </p>
          </div>

          {draft.assemblyPoints.length === 0 ? (
            <div className="p-5 bg-slate-50 border border-dashed border-slate-300 rounded-lg text-center space-y-1">
              <p className="text-xs font-semibold text-slate-700">
                Belum ada koordinat titik kumpul manual yang diatur.
              </p>
              <p className="text-[11px] text-slate-500">
                Peta hanya menampilkan titik kumpul yang memiliki data posisi/koordinat masuk atau
                titik yang Anda tambahkan di bawah.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {draft.assemblyPoints.map((pt, idx) => (
                <div
                  key={`${pt.name}_${idx}`}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-3 bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <div className="sm:col-span-4">
                    <input
                      type="text"
                      value={pt.name}
                      onChange={(e) => handleUpdatePoint(idx, {name: e.target.value})}
                      aria-label="Nama titik kumpul"
                      placeholder="Nama titik kumpul"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <input
                      type="number"
                      step="0.000001"
                      value={pt.lat ?? ''}
                      onChange={(e) =>
                        handleUpdatePoint(idx, {lat: parseOptionalCoord(e.target.value)})
                      }
                      aria-label="Latitude"
                      placeholder="Latitude (kosong)"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <input
                      type="number"
                      step="0.000001"
                      value={pt.lng ?? ''}
                      onChange={(e) =>
                        handleUpdatePoint(idx, {lng: parseOptionalCoord(e.target.value)})
                      }
                      aria-label="Longitude"
                      placeholder="Longitude (kosong)"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdatePoint(idx, {isAutoCalibrated: !pt.isAutoCalibrated})
                      }
                      title={
                        pt.isAutoCalibrated
                          ? 'Aktif mengikuti GPS HP pengirim (klik untuk kunci manual)'
                          : 'Koordinat dikunci manual (klik untuk ikut GPS HP pengirim)'
                      }
                      className={`px-2 py-1.5 min-h-[36px] text-[10px] font-bold rounded-lg border cursor-pointer whitespace-nowrap ${
                        pt.isAutoCalibrated
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      {pt.isAutoCalibrated ? 'Auto GPS' : 'Manual'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCaptureGpsForPoint(idx)}
                      disabled={gpsBusyIdx === idx}
                      title="Ambil GPS presisi tinggi dari perangkat saat ini"
                      className="p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center bg-white border border-slate-300 rounded-lg text-blue-700 hover:bg-blue-50 cursor-pointer disabled:opacity-50"
                    >
                      <Crosshair className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemovePoint(idx)}
                      title="Hapus titik kumpul"
                      className="p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center bg-white border border-red-200 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <input
              type="text"
              value={newPointName}
              onChange={(e) => setNewPointName(e.target.value)}
              placeholder="Tambah titik kumpul manual (mis. Tikum Depan)..."
              className="flex-1 px-3.5 py-2 min-h-[40px] bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
            />
            <button
              type="button"
              onClick={handleAddPoint}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Tambah Titik
            </button>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
            <span className="text-xs text-emerald-700 font-semibold">
              {savedFeedback ? 'Pengaturan berhasil disimpan ke IndexedDB.' : ''}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          </div>
        </section>
      </form>

      {/* 3. Reset Response (Google Sheets Respons Form & Google Form) */}
      <section className="bg-white border border-red-200 rounded-xl p-5 space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <h2 className="font-display text-base font-bold text-slate-900">
              Reset Response (Google Sheets &amp; Google Form)
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Menghapus seluruh baris data respons kehadiran (Row 2 ke bawah, header Row 1 tetap
              dipertahankan) di Google Sheets Respons Form sekaligus membersihkan cache respons
              lokal untuk memulai sesi evakuasi baru.
            </p>
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-[11px] font-mono text-slate-700 break-all">
          <div>
            <span className="font-sans font-bold text-slate-800">Google Sheets Respons: </span>
            {settings.responsesSheetUrl}
          </div>
          <div>
            <span className="font-sans font-bold text-slate-800">Google Form: </span>
            {DEFAULT_GOOGLE_FORM_RESPONSE_URL}
          </div>
        </div>

        <p className="text-[11px] text-slate-500 leading-relaxed">
          Catatan API Google: Penghapusan baris respons di Google Sheets dilakukan otomatis via
          Google Sheets API v4. Karena Google Forms API tidak menyediakan endpoint hapus respons
          secara jarak jauh, gunakan tombol &ldquo;Buka Google Form&rdquo; jika Anda juga ingin
          mengosongkan ringkasan respons internal di dashboard Google Form.
        </p>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <button
            type="button"
            disabled={!isOnline}
            onClick={onRequestResetResponse}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
            Reset Response
          </button>
          <a
            href={DEFAULT_GOOGLE_FORM_RESPONSE_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap"
          >
            Buka Google Form
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </section>

      {/* 4. Offline Cache Status, PWA Install, Unique Log, Reports & Local Session Reset */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Database className="w-5 h-5 text-slate-800" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Status Cache Offline & PWA
            </h2>
          </div>

          <div className="space-y-2 text-xs text-slate-700 font-mono tabular-nums">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="font-sans text-slate-500">Status Jaringan</span>
              <span className={isOnline ? 'text-emerald-700 font-bold' : 'text-amber-800 font-bold'}>
                {isOnline ? 'ONLINE' : 'MODE OFFLINE'}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="font-sans text-slate-500">Master Karyawan (IndexedDB)</span>
              <span>{snapshot.totalMaster} orang</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="font-sans text-slate-500">Respons Google Sheets</span>
              <span>{formResponseCount} baris</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="font-sans text-slate-500">Check-in Offline Lapangan</span>
              <span>{offlineCheckinCount} baris</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="font-sans text-slate-500">Cache Terakhir</span>
              <span>
                {lastSyncedAt
                  ? new Intl.DateTimeFormat('id-ID', {
                      dateStyle: 'short',
                      timeStyle: 'medium',
                    }).format(new Date(lastSyncedAt))
                  : '-'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <PWAInstallButton variant="full" />
            <button
              type="button"
              onClick={() => void onRestoreCsvSeed()}
              className="px-3.5 py-2.5 min-h-[44px] text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
            >
              Muat Ulang Data Master CSV Offline
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              Log Data Unik, Ekspor Laporan & Reset Sesi Lokal
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Unduh laporan manajemen lengkap (KPI, grafik ringkasan, daftar hadir, dan belum
              terdata) atau buka Log Data Unik untuk audit kehadiran terbaru.
            </p>

            <div className="grid grid-cols-1 gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenUniqueLog}
                className="w-full inline-flex items-center justify-between px-4 py-2.5 min-h-[44px] text-xs font-bold text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <ClipboardList className="w-4 h-4 text-blue-700" />
                  Buka Log Data Unik
                </span>
                <span className="font-mono text-slate-600 tabular-nums">
                  {snapshot.uniqueEvacuationCount} catatan
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onExportPdf}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[44px] text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                >
                  <FileDown className="w-4 h-4" />
                  Ekspor PDF
                </button>
                <button
                  type="button"
                  onClick={onExportExcel}
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[44px] text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Ekspor Excel
                </button>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onRequestResetSession}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reset Sesi Lokal (Tanpa Menghapus Google Sheets)
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
