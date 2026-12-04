import React, {useMemo, useState} from 'react';
import {ClipboardList, Search, Trash2, X} from 'lucide-react';
import {CheckinRecord, CheckinSource} from '../types/evacuation';

interface UniqueLogModalProps {
  open: boolean;
  uniqueCheckins: CheckinRecord[];
  onDeleteOfflineEntry: (id: string) => Promise<void>;
  onClose: () => void;
}

function formatDateTime(ms: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(ms));
}

export const UniqueLogModal: React.FC<UniqueLogModalProps> = ({
  open,
  uniqueCheckins,
  onDeleteOfflineEntry,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | CheckinSource>('ALL');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return uniqueCheckins.filter((rec) => {
      if (sourceFilter !== 'ALL' && rec.source !== sourceFilter) return false;
      if (!q) return true;
      const loc =
        rec.assemblyPoint === 'Others' && rec.customLocation
          ? rec.customLocation
          : rec.assemblyPoint;
      return (
        rec.employeeName.toLowerCase().includes(q) ||
        loc.toLowerCase().includes(q) ||
        rec.source.toLowerCase().includes(q) ||
        (rec.notes ?? '').toLowerCase().includes(q)
      );
    });
  }, [uniqueCheckins, search, sourceFilter]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unique-log-title"
    >
      <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ClipboardList className="w-5 h-5 text-blue-700 shrink-0" />
            <div>
              <h2 id="unique-log-title" className="font-display text-base font-bold text-slate-900">
                Log Data Unik Kehadiran ({uniqueCheckins.length})
              </h2>
              <p className="text-xs text-slate-500">
                Menampilkan satu catatan kehadiran paling terbaru per nama karyawan (anti-duplikasi)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup log data unik"
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center bg-white p-0.5 rounded-lg border border-slate-200 self-start">
            {(['ALL', 'GOOGLE FORM', 'OFFLINE LAPANGAN'] as const).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  sourceFilter === src
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {src === 'ALL' ? 'Semua Sumber' : src}
              </button>
            ))}
          </div>

          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, titik kumpul, catatan..."
              className="w-full pl-9 pr-3 py-2 min-h-[38px] bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Belum ada catatan kehadiran unik yang cocok dengan pencarian Anda.
            </div>
          ) : (
            filtered.map((rec) => {
              const resolvedLoc =
                rec.assemblyPoint === 'Others' && rec.customLocation
                  ? `${rec.customLocation} (Others)`
                  : rec.assemblyPoint;
              return (
                <div
                  key={rec.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-bold text-slate-900">{rec.employeeName}</span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`text-xs font-mono font-bold ${
                          rec.source === 'GOOGLE FORM' ? 'text-blue-700' : 'text-amber-800'
                        }`}
                      >
                        {rec.source}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                      <span className="font-semibold text-slate-800">{resolvedLoc}</span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatDateTime(rec.timestampMs)}
                      </span>
                      {rec.geoCode && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-slate-500">GPS {rec.geoCode}</span>
                        </>
                      )}
                    </div>
                    {rec.notes && (
                      <p className="text-xs text-slate-600">Catatan: {rec.notes}</p>
                    )}
                  </div>

                  {rec.source === 'OFFLINE LAPANGAN' && (
                    <button
                      type="button"
                      onClick={() => void onDeleteOfflineEntry(rec.id)}
                      title="Hapus catatan offline ini"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors cursor-pointer self-start sm:self-center shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span className="font-mono tabular-nums">
            Menampilkan {filtered.length} dari {uniqueCheckins.length} entri unik
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 min-h-[38px] bg-slate-900 text-white font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
