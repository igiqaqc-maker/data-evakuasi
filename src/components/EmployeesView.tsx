import React, {useMemo, useRef, useState} from 'react';
import {
  Search,
  Upload,
  UserCheck,
  UserX,
  FileSpreadsheet,
  Clock,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import {
  EvacuationSnapshot,
  OWNER_EMAIL,
  ParsedSpreadsheetFile,
  SheetWriteRequestDoc,
} from '../types/evacuation';
import {parseSpreadsheetFile} from '../lib/sheets';

export type EmployeeStatusFilter = 'absent' | 'present' | 'all';

interface EmployeesViewProps {
  isOwner: boolean;
  hasMasterSheetUrl: boolean;
  userUploadRequests: SheetWriteRequestDoc[];
  snapshot: EvacuationSnapshot;
  statusFilter: EmployeeStatusFilter;
  onChangeFilter: (filter: EmployeeStatusFilter) => void;
  onQuickCheckinEmployee: (employeeName: string) => void;
  onFileParsed: (parsed: ParsedSpreadsheetFile) => Promise<void>;
}

function formatTime(ms: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export const EmployeesView: React.FC<EmployeesViewProps> = ({
  isOwner,
  hasMasterSheetUrl,
  userUploadRequests,
  snapshot,
  statusFilter,
  onChangeFilter,
  onQuickCheckinEmployee,
  onFileParsed,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastUploadedInfo, setLastUploadedInfo] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.mergedEmployees.filter((item) => {
      if (statusFilter === 'absent' && item.isPresent) return false;
      if (statusFilter === 'present' && !item.isPresent) return false;
      if (!q) return true;
      return (
        item.employee.name.toLowerCase().includes(q) ||
        item.employee.nik.toLowerCase().includes(q) ||
        item.employee.department.toLowerCase().includes(q) ||
        item.activeAssemblyPoint.toLowerCase().includes(q)
      );
    });
  }, [snapshot.mergedEmployees, statusFilter, searchQuery]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    setLastUploadedInfo(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      await onFileParsed(parsed);
      if (isOwner) {
        setLastUploadedInfo(
          `File ${parsed.fileName} (${parsed.detectedFormat.toUpperCase()} · ${parsed.rowCount} baris termasuk Row 1 · ${parsed.employees.length} karyawan unik) siap diproses.`,
        );
      } else {
        setLastUploadedInfo(
          `Permintaan unggah ${parsed.fileName} (${parsed.rowCount} baris) telah dikirim ke ${OWNER_EMAIL} untuk approval. Setelah disetujui, data akan otomatis diunggah ke Google Sheets Master Karyawan.`,
        );
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Gagal memproses file spreadsheet.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-slate-900 tracking-tight">
            Manajemen Karyawan & Status Kehadiran
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Pantau daftar master karyawan dari Google Sheets (mulai baris 1), filter status
            evakuasi, atau unggah file CSV/XLS/XLSX.
          </p>
        </div>

        <div className="shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xls,.xlsx"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading || (!isOwner && !hasMasterSheetUrl)}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Upload className="w-4 h-4" />
            {uploading
              ? 'Memproses File...'
              : isOwner
                ? 'Unggah CSV / XLS / XLSX'
                : 'Ajukan Unggah CSV / XLS / XLSX'}
          </button>
        </div>
      </div>

      {/* Role-aware Upload Workflow Info */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex items-start gap-2.5 min-w-0">
          <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <div className="text-slate-700 leading-relaxed">
            {isOwner ? (
              <>
                <strong className="text-slate-900">Mode Owner ({OWNER_EMAIL}):</strong> Unggahan
                file CSV / XLS / XLSX dapat langsung memperbarui Google Sheets Master Karyawan
                (termasuk Row 1) setelah konfirmasi, sekaligus menyegarkan cache lokal.
              </>
            ) : (
              <>
                <strong className="text-slate-900">Alur Approval Unggahan File:</strong> Setiap
                unggahan file CSV / XLS / XLSX akan otomatis mengirim notifikasi ke pemilik{' '}
                <span className="font-mono font-semibold text-slate-900">{OWNER_EMAIL}</span>.
                Setelah disetujui, aplikasi akan otomatis mengunggah data tersebut ke Google Sheets
                Master Karyawan.
              </>
            )}
          </div>
        </div>
      </div>

      {uploadError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-red-800">
          {uploadError}
        </div>
      )}

      {lastUploadedInfo && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-900 font-medium">
          {lastUploadedInfo}
        </div>
      )}

      {/* Non-owner's real-time upload approval status tracker */}
      {!isOwner && userUploadRequests.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <h2 className="font-display text-xs font-bold text-slate-900">
              Status Pengajuan Unggahan File Anda
            </h2>
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              {userUploadRequests.length} pengajuan
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {userUploadRequests.slice(0, 5).map((req) => (
              <div
                key={req.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">
                    {req.fileName}{' '}
                    <span className="font-mono text-[11px] text-slate-500">
                      ({req.rowCount} baris)
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                    Dikirim: {formatTime(req.createdAtMs)}
                    {req.reviewNote ? ` · Catatan: ${req.reviewNote}` : ''}
                  </div>
                </div>
                <div className="shrink-0">
                  {req.status === 'PENDING' ? (
                    <span className="inline-flex items-center gap-1.5 font-bold text-amber-800 whitespace-nowrap">
                      <Clock className="w-3.5 h-3.5" />
                      Menunggu Approval {OWNER_EMAIL}
                    </span>
                  ) : req.status === 'ACCEPTED' ? (
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 whitespace-nowrap">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Disetujui &amp; Diunggah Otomatis
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-bold text-red-700 whitespace-nowrap">
                      <XCircle className="w-3.5 h-3.5" />
                      Ditolak Pemilik
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Bar & Live Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 self-start"
          role="tablist"
          aria-label="Filter status kehadiran karyawan"
        >
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'absent'}
            onClick={() => onChangeFilter('absent')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'absent'
                ? 'bg-white text-red-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Belum Hadir ({snapshot.absentCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'present'}
            onClick={() => onChangeFilter('present')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'present'
                ? 'bg-white text-emerald-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sudah Hadir ({snapshot.presentCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'all'}
            onClick={() => onChangeFilter('all')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              statusFilter === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Semua ({snapshot.totalMaster})
          </button>
        </div>

        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama, NIK, departemen, atau titik kumpul..."
            className="w-full pl-9 pr-3 py-2.5 min-h-[42px] bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
          />
        </div>
      </div>

      {/* Employee List Table (Desktop) & Card List (Mobile) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredList.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">
              Tidak ada karyawan yang cocok dengan filter saat ini.
            </p>
            <p className="text-xs text-slate-500">
              Coba ubah kata kunci pencarian, pilih tab lain, atau tekan Sinkron Manual untuk
              menarik Master Karyawan dari Google Sheets.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Nama Karyawan</th>
                    <th className="py-3 px-4">NIK / Departemen</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Titik Kumpul</th>
                    <th className="py-3 px-4">Sumber & Waktu</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredList.map((item) => (
                    <tr key={item.employee.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {item.employee.name}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <span className="font-mono">{item.employee.nik}</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span>{item.employee.department}</span>
                      </td>
                      <td className="py-3 px-4 text-xs font-bold">
                        {item.isPresent ? (
                          <span className="inline-flex items-center gap-1.5 text-emerald-700">
                            <UserCheck className="w-4 h-4" />
                            Sudah Hadir
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-red-700">
                            <UserX className="w-4 h-4" />
                            Belum Hadir
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-800">
                        {item.activeAssemblyPoint}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 font-mono tabular-nums">
                        {item.latestCheckin ? (
                          <>
                            <span
                              className={
                                item.latestCheckin.source === 'GOOGLE FORM'
                                  ? 'text-blue-700 font-semibold'
                                  : 'text-amber-800 font-semibold'
                              }
                            >
                              {item.latestCheckin.source}
                            </span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <span>{formatTime(item.latestCheckin.timestampMs)}</span>
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onQuickCheckinEmployee(item.employee.name)}
                          className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                            item.isPresent
                              ? 'border-slate-200 text-slate-700 hover:bg-slate-100'
                              : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                          }`}
                        >
                          {item.isPresent ? 'Perbarui Lokasi' : 'Check-in Lapangan'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Tap List */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredList.map((item) => (
                <div key={item.employee.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 truncate">
                        {item.employee.name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        <span className="font-mono">{item.employee.nik}</span> ·{' '}
                        {item.employee.department}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-bold whitespace-nowrap ${
                        item.isPresent ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {item.isPresent ? 'Sudah Hadir' : 'Belum Hadir'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-slate-800">
                        {item.activeAssemblyPoint}
                      </span>
                      {item.latestCheckin && (
                        <span className="font-mono text-slate-500 ml-1.5">
                          · {item.latestCheckin.source}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onQuickCheckinEmployee(item.employee.name)}
                      className="px-3 py-2 min-h-[40px] text-xs font-bold rounded-lg border border-slate-300 bg-white text-slate-900 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {item.isPresent ? 'Perbarui' : 'Check-in'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
