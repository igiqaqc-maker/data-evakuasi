import React, {useEffect, useMemo, useState} from 'react';
import {Crosshair, MapPin, UserPlus, X, Check} from 'lucide-react';
import {CheckinRecord, DEFAULT_ASSEMBLY_POINT_NAMES, EmployeeRecord} from '../types/evacuation';
import {normalizeName} from '../lib/sheets';
import {getHighAccuracyGps} from '../lib/gps';

interface FieldCheckinModalProps {
  open: boolean;
  initialEmployeeName?: string;
  employees: EmployeeRecord[];
  absentNames: Set<string>;
  availableLocations: string[];
  recorderEmail: string;
  onSaveCheckin: (record: CheckinRecord) => Promise<void>;
  onClose: () => void;
}

export const FieldCheckinModal: React.FC<FieldCheckinModalProps> = ({
  open,
  initialEmployeeName = '',
  employees,
  absentNames,
  availableLocations,
  recorderEmail,
  onSaveCheckin,
  onClose,
}) => {
  const [employeeName, setEmployeeName] = useState(initialEmployeeName);
  const [selectedLocation, setSelectedLocation] = useState<string>('Tikum Depan');
  const [customLocation, setCustomLocation] = useState('');
  const [notes, setNotes] = useState('');
  const [geoCode, setGeoCode] = useState('');
  const [geoStamp, setGeoStamp] = useState('');
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);

  useEffect(() => {
    if (open) {
      setEmployeeName(initialEmployeeName);
      setSelectedLocation('Tikum Depan');
      setCustomLocation('');
      setNotes('');
      setGeoCode('');
      setGeoStamp('');
      setGpsAccuracy(null);
      setGpsError(null);
      setFormError(null);
      setShowSuggestions(false);
    }
  }, [open, initialEmployeeName]);

  const locationOptions = useMemo(() => {
    const merged = new Set<string>([...DEFAULT_ASSEMBLY_POINT_NAMES, ...availableLocations]);
    return Array.from(merged).filter((loc) => loc.toLowerCase() !== 'others');
  }, [availableLocations]);

  const filteredSuggestions = useMemo(() => {
    const q = employeeName.trim().toLowerCase();
    const sorted = [...employees].sort((a, b) => {
      const aAbsent = absentNames.has(a.normalizedName) ? 0 : 1;
      const bAbsent = absentNames.has(b.normalizedName) ? 0 : 1;
      if (aAbsent !== bAbsent) return aAbsent - bAbsent;
      return a.name.localeCompare(b.name);
    });
    if (!q) return sorted.slice(0, 8);
    return sorted
      .filter(
        (e) => e.name.toLowerCase().includes(q) || e.nik.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [employees, absentNames, employeeName]);

  if (!open) return null;

  const handleCaptureGps = async () => {
    setLocatingGps(true);
    setGpsError(null);
    try {
      const result = await getHighAccuracyGps({
        targetAccuracyMeters: 10,
        maxDurationMs: 5500,
        onProgress: (sample) => {
          setGeoCode(sample.geoCode);
          setGeoStamp(sample.geoStamp);
          setGpsAccuracy(Math.round(sample.accuracy));
        },
      });
      setGeoCode(result.geoCode);
      setGeoStamp(result.geoStamp);
      setGpsAccuracy(Math.round(result.accuracy));
    } catch (err) {
      setGpsError(err instanceof Error ? err.message : 'Gagal mengambil GPS.');
    } finally {
      setLocatingGps(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = employeeName.trim();
    if (!trimmedName) {
      setFormError('Nama Karyawan wajib diisi.');
      return;
    }

    if (selectedLocation === 'Others' && !customLocation.trim()) {
      setFormError(
        'Lokasi / kegiatan manual wajib diisi saat memilih "Others" (contoh: Klinik, Pos Security, Dinas Luar, Cuti).',
      );
      return;
    }

    setSaving(true);
    try {
      const now = new Date();
      const norm = normalizeName(trimmedName);
      const record: CheckinRecord = {
        id: `offline_${Date.now()}_${norm.replace(/[^A-Z0-9]/g, '_').slice(0, 32)}`,
        employeeName: trimmedName,
        normalizedName: norm,
        assemblyPoint: selectedLocation === 'Others' ? 'Others' : selectedLocation,
        customLocation: selectedLocation === 'Others' ? customLocation.trim() : undefined,
        timestamp: now.toISOString(),
        timestampMs: now.getTime(),
        geoCode: geoCode || undefined,
        geoStamp: geoStamp || undefined,
        notes: notes.trim() || undefined,
        source: 'OFFLINE LAPANGAN',
        recordedBy: recorderEmail,
      };
      await onSaveCheckin(record);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal menyimpan check-in offline.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkin-modal-title"
    >
      <div className="w-full sm:max-w-lg bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-5 h-5 text-red-600 shrink-0" />
            <div>
              <h2 id="checkin-modal-title" className="font-display text-base font-bold text-slate-900">
                Check-in Lapangan (Offline)
              </h2>
              <p className="text-xs text-slate-500">
                Tersimpan permanen di IndexedDB dengan aturan anti-duplikasi
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form check-in"
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {formError && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800 font-medium">
              {formError}
            </div>
          )}

          {/* Nama Karyawan with smart dropdown suggestions */}
          <div className="space-y-1.5 relative">
            <label htmlFor="checkin-name" className="block text-xs font-bold text-slate-800">
              Nama Karyawan <span className="text-red-600">*</span>
            </label>
            <input
              id="checkin-name"
              type="text"
              value={employeeName}
              onChange={(e) => {
                setEmployeeName(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              placeholder="Ketik atau pilih nama karyawan..."
              autoComplete="off"
              className="w-full px-3.5 py-2.5 min-h-[44px] bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
            {showSuggestions && filteredSuggestions.length > 0 && (
              <div className="border border-slate-200 rounded-lg bg-white shadow-md max-h-44 overflow-y-auto divide-y divide-slate-100">
                {filteredSuggestions.map((emp) => {
                  const isAbsent = absentNames.has(emp.normalizedName);
                  return (
                    <button
                      key={emp.id}
                      type="button"
                      onClick={() => {
                        setEmployeeName(emp.name);
                        setShowSuggestions(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-center justify-between gap-2 text-xs cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{emp.name}</div>
                        <div className="text-slate-500 font-mono">
                          {emp.nik} · {emp.department}
                        </div>
                      </div>
                      <span
                        className={`font-semibold whitespace-nowrap ${
                          isAbsent ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {isAbsent ? 'Belum Hadir' : 'Sudah Hadir'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Dropdown Lokasi Titik Kumpul */}
          <div className="space-y-1.5">
            <label htmlFor="checkin-location" className="block text-xs font-bold text-slate-800">
              Lokasi Titik Kumpul <span className="text-red-600">*</span>
            </label>
            <select
              id="checkin-location"
              value={selectedLocation}
              onChange={(e) => setSelectedLocation(e.target.value)}
              className="w-full px-3.5 py-2.5 min-h-[44px] bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:border-blue-600"
            >
              {locationOptions.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
              <option value="Others">Others (Lokasi / Kegiatan Lain)</option>
            </select>
          </div>

          {/* Mandatory Manual Input when Others is selected */}
          {selectedLocation === 'Others' && (
            <div className="space-y-1.5 bg-amber-50 border border-amber-200 rounded-lg p-3.5">
              <label
                htmlFor="checkin-custom-location"
                className="block text-xs font-bold text-amber-950"
              >
                Lokasi Lain atau Kegiatan Lain <span className="text-red-600">*</span>
              </label>
              <input
                id="checkin-custom-location"
                type="text"
                required
                value={customLocation}
                onChange={(e) => setCustomLocation(e.target.value)}
                placeholder="Contoh: Klinik, Pos Security, Dinas Luar, Cuti"
                className="w-full px-3.5 py-2.5 min-h-[44px] bg-white border border-amber-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-amber-600"
              />
              <p className="text-[11px] text-amber-900">
                Wajib diisi untuk mencatat keberadaan karyawan di luar titik kumpul standar.
              </p>
            </div>
          )}

          {/* GPS Capture */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-800">Koordinat GPS Lapangan</label>
              <button
                type="button"
                onClick={handleCaptureGps}
                disabled={locatingGps}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <Crosshair className="w-3.5 h-3.5" />
                {locatingGps ? 'Mengambil GPS...' : 'Ambil GPS'}
              </button>
            </div>
            {geoCode ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-mono text-emerald-900">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="truncate">{geoCode}</span>
                </div>
                {gpsAccuracy !== null && (
                  <span className="font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                    ±{gpsAccuracy} m
                  </span>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Opsional — tekan <strong>Ambil GPS</strong> untuk merekam koordinat titik kumpul
                secara otomatis.
              </p>
            )}
            {gpsError && <p className="text-xs text-red-700">{gpsError}</p>}
          </div>

          {/* Catatan Petugas */}
          <div className="space-y-1.5">
            <label htmlFor="checkin-notes" className="block text-xs font-bold text-slate-800">
              Catatan Petugas <span className="text-slate-400 font-normal">(opsional)</span>
            </label>
            <textarea
              id="checkin-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contoh: Kondisi sehat, membawa tas P3K, atau keterangan tambahan..."
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 min-h-[44px] text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Check-in'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
