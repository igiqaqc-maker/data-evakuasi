import React, {useMemo, useState} from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  ShieldCheck,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import {
  SheetWriteRequestDoc,
  UserAccessRequestDoc,
} from '../types/evacuation';
import {decodeRequestRowsToMatrix} from '../lib/firestoreRequests';

interface ApprovalNotificationBannerProps {
  pendingAccessCount: number;
  pendingUploadCount: number;
  isOnApprovalTab: boolean;
  browserNotifPermission: NotificationPermission | 'unsupported';
  onOpenApprovalTab: () => void;
  onRequestBrowserNotification: () => void;
}

export const ApprovalNotificationBanner: React.FC<ApprovalNotificationBannerProps> = ({
  pendingAccessCount,
  pendingUploadCount,
  isOnApprovalTab,
  browserNotifPermission,
  onOpenApprovalTab,
  onRequestBrowserNotification,
}) => {
  const totalPending = pendingAccessCount + pendingUploadCount;
  if (totalPending === 0) return null;

  const summaryParts: string[] = [];
  if (pendingAccessCount > 0) {
    summaryParts.push(`${pendingAccessCount} permintaan login email baru`);
  }
  if (pendingUploadCount > 0) {
    summaryParts.push(`${pendingUploadCount} permintaan unggah CSV/XLS/XLSX`);
  }

  return (
    <div
      role="alert"
      className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <BellRing className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="min-w-0 text-xs">
          <div className="font-bold text-amber-950">
            Notifikasi Approval Owner ({totalPending} menunggu tindakan)
          </div>
          <div className="text-amber-900 mt-0.5">
            Terdapat {summaryParts.join(' dan ')} yang memerlukan persetujuan Anda.
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {browserNotifPermission === 'default' && (
          <button
            type="button"
            onClick={onRequestBrowserNotification}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold text-amber-950 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Bell className="w-3.5 h-3.5" />
            Aktifkan Notifikasi Browser
          </button>
        )}
        {!isOnApprovalTab && (
          <button
            type="button"
            onClick={onOpenApprovalTab}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
          >
            Buka Halaman Approval
          </button>
        )}
      </div>
    </div>
  );
};

interface ApprovalViewProps {
  accessRequests: UserAccessRequestDoc[];
  sheetRequests: SheetWriteRequestDoc[];
  browserNotifPermission: NotificationPermission | 'unsupported';
  busyActionId: string | null;
  approvalLoadError?: string | null;
  onRequestBrowserNotification: () => void;
  onApproveUserAccess: (req: UserAccessRequestDoc, note: string) => Promise<void>;
  onRejectUserAccess: (req: UserAccessRequestDoc, note: string) => Promise<void>;
  onApproveSheetUpload: (req: SheetWriteRequestDoc, note: string) => void;
  onRejectSheetUpload: (req: SheetWriteRequestDoc, note: string) => Promise<void>;
}

function formatDateTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const ApprovalView: React.FC<ApprovalViewProps> = ({
  accessRequests,
  sheetRequests,
  browserNotifPermission,
  busyActionId,
  approvalLoadError,
  onRequestBrowserNotification,
  onApproveUserAccess,
  onRejectUserAccess,
  onApproveSheetUpload,
  onRejectSheetUpload,
}) => {
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});

  const pendingAccess = useMemo(
    () => accessRequests.filter((r) => r.status === 'PENDING'),
    [accessRequests],
  );
  const resolvedAccess = useMemo(
    () => accessRequests.filter((r) => r.status !== 'PENDING'),
    [accessRequests],
  );
  const pendingUploads = useMemo(
    () => sheetRequests.filter((r) => r.status === 'PENDING'),
    [sheetRequests],
  );
  const resolvedUploads = useMemo(
    () => sheetRequests.filter((r) => r.status !== 'PENDING'),
    [sheetRequests],
  );

  const getNote = (id: string) => notesMap[id] ?? '';
  const setNote = (id: string, val: string) =>
    setNotesMap((prev) => ({
      ...prev,
      [id]: val,
    }));

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-slate-900 tracking-tight">
            Halaman Approval Pemilik
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Setujui permintaan login email pengguna baru serta permintaan unggah file CSV/XLS/XLSX ke
            Google Sheets Master Karyawan.
          </p>
        </div>

        {browserNotifPermission !== 'unsupported' && (
          <button
            type="button"
            onClick={onRequestBrowserNotification}
            disabled={browserNotifPermission === 'granted'}
            className={`inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[42px] text-xs font-bold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-default ${
              browserNotifPermission === 'granted'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
            }`}
          >
            <Bell className="w-4 h-4" />
            {browserNotifPermission === 'granted'
              ? 'Notifikasi Browser Aktif'
              : 'Aktifkan Notifikasi Browser'}
          </button>
        )}
      </div>

      {approvalLoadError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 leading-relaxed"
        >
          {approvalLoadError}
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Login Email Menunggu</div>
          <div className="font-mono text-2xl font-extrabold text-amber-700 tabular-nums mt-1">
            {pendingAccess.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Unggahan File Menunggu</div>
          <div className="font-mono text-2xl font-extrabold text-blue-700 tabular-nums mt-1">
            {pendingUploads.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-semibold text-slate-500">Pengguna Disetujui</div>
          <div className="font-mono text-2xl font-extrabold text-emerald-700 tabular-nums mt-1">
            {accessRequests.filter((r) => r.status === 'APPROVED').length}
          </div>
        </div>
      </div>

      {/* Section 1: Pending User Email Login Approvals */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-700" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Persetujuan Login Email Pengguna Baru
            </h2>
          </div>
          <span className="font-mono text-xs font-bold tabular-nums text-amber-800">
            {pendingAccess.length} menunggu
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {pendingAccess.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Tidak ada permintaan login email baru yang menunggu persetujuan saat ini.
            </div>
          ) : (
            pendingAccess.map((req) => {
              const isBusy = busyActionId === req.id;
              return (
                <div key={req.id} className="p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 break-all">{req.email}</div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {req.displayName}
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDateTime(req.createdAtMs)}
                        </span>
                      </div>
                      {req.requestNote && (
                        <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 mt-2">
                          Catatan: {req.requestNote}
                        </div>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 whitespace-nowrap shrink-0">
                      <Clock className="w-3.5 h-3.5" />
                      Menunggu Approval
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={getNote(req.id)}
                      onChange={(e) => setNote(req.id, e.target.value)}
                      placeholder="Catatan persetujuan / alasan penolakan (opsional)..."
                      className="flex-1 px-3 py-2 min-h-[40px] bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onApproveUserAccess(req, getNote(req.id))}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <UserCheck className="w-4 h-4" />
                        Approve Akses
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onRejectUserAccess(req, getNote(req.id))}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] bg-white hover:bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <UserX className="w-4 h-4" />
                        Tolak
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Section 2: Pending CSV / XLS / XLSX Upload Approvals */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-700" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Persetujuan Unggahan File CSV / XLS / XLSX
            </h2>
          </div>
          <span className="font-mono text-xs font-bold tabular-nums text-blue-800">
            {pendingUploads.length} menunggu
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {pendingUploads.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Tidak ada permintaan unggahan file CSV / XLS / XLSX dari pengguna lain.
            </div>
          ) : (
            pendingUploads.map((req) => {
              const isBusy = busyActionId === req.id;
              const previewRows = decodeRequestRowsToMatrix(req.rows).slice(0, 5);
              return (
                <div key={req.id} className="p-5 space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 break-all">
                        {req.fileName}{' '}
                        <span className="font-mono text-xs uppercase text-blue-700">
                          ({req.detectedFormat})
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">
                        Pengirim:{' '}
                        <span className="font-semibold text-slate-800">{req.uploaderEmail}</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="font-mono tabular-nums">
                          {req.rowCount} baris × {req.columnCount} kolom
                        </span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDateTime(req.createdAtMs)}
                        </span>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 whitespace-nowrap shrink-0">
                      <Clock className="w-3.5 h-3.5" />
                      Menunggu Approval
                    </span>
                  </div>

                  {/* Preview first 5 rows */}
                  {previewRows.length > 0 && (
                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-mono">
                            <th className="py-1.5 px-2.5 w-12">Baris</th>
                            {Array.from({length: Math.min(6, req.columnCount)}).map((_, colIdx) => (
                              <th key={colIdx} className="py-1.5 px-2.5">
                                Kolom {colIdx + 1}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {previewRows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              <td className="py-1.5 px-2.5 font-mono text-slate-400">
                                #{rIdx + 1}
                              </td>
                              {Array.from({length: Math.min(6, req.columnCount)}).map(
                                (_, colIdx) => (
                                  <td
                                    key={colIdx}
                                    className="py-1.5 px-2.5 text-slate-800 truncate max-w-[180px]"
                                  >
                                    {row[colIdx] ?? ''}
                                  </td>
                                ),
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={getNote(req.id)}
                      onChange={(e) => setNote(req.id, e.target.value)}
                      placeholder="Catatan review (opsional)..."
                      className="flex-1 px-3 py-2 min-h-[40px] bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onApproveSheetUpload(req, getNote(req.id))}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {isBusy ? 'Mengunggah...' : 'Approve & Unggah Otomatis'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onRejectSheetUpload(req, getNote(req.id))}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] bg-white hover:bg-red-50 border border-red-200 text-red-700 text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" />
                        Tolak
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Section 3: History of Approved/Rejected Users & Uploads */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Daftar Akses Pengguna ({resolvedAccess.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {resolvedAccess.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 text-center">
                Belum ada riwayat persetujuan akun pengguna.
              </div>
            ) : (
              resolvedAccess.map((req) => {
                const isBusy = busyActionId === req.id;
                const isApproved = req.status === 'APPROVED';
                return (
                  <div
                    key={req.id}
                    className="p-4 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{req.email}</div>
                      <div className="text-slate-500 mt-0.5">
                        <span
                          className={
                            isApproved
                              ? 'text-emerald-700 font-bold'
                              : 'text-red-700 font-bold'
                          }
                        >
                          {isApproved ? 'Disetujui' : 'Ditolak'}
                        </span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDateTime(req.updatedAtMs)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        isApproved
                          ? void onRejectUserAccess(req, 'Akses dicabut oleh pemilik.')
                          : void onApproveUserAccess(req, 'Akses diaktifkan kembali.')
                      }
                      className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        isApproved
                          ? 'border-red-200 text-red-700 hover:bg-red-50'
                          : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                      }`}
                    >
                      {isApproved ? 'Cabut Akses' : 'Approve'}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Riwayat Unggahan File ({resolvedUploads.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {resolvedUploads.length === 0 ? (
              <div className="p-5 text-xs text-slate-500 text-center">
                Belum ada riwayat unggahan file yang diproses.
              </div>
            ) : (
              resolvedUploads.slice(0, 20).map((req) => (
                <div key={req.id} className="p-4 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 truncate">{req.fileName}</span>
                    <span
                      className={`font-bold whitespace-nowrap ${
                        req.status === 'ACCEPTED' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {req.status === 'ACCEPTED' ? 'Disetujui & Diunggah' : 'Ditolak'}
                    </span>
                  </div>
                  <div className="text-slate-500">
                    {req.uploaderEmail} ·{' '}
                    <span className="font-mono tabular-nums">{req.rowCount} baris</span> ·{' '}
                    <span className="font-mono tabular-nums">
                      {formatDateTime(req.updatedAtMs)}
                    </span>
                  </div>
                  {req.reviewNote && (
                    <div className="text-slate-600 italic">Catatan: {req.reviewNote}</div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
