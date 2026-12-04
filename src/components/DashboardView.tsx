import React, {useState} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  MapPin,
  FileDown,
  FileSpreadsheet,
  ClipboardList,
} from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import {
  AssemblyPointSummary,
  EvacuationSnapshot,
} from '../types/evacuation';
import {
  AssemblyPointModal,
  EvacuationMap,
  LiveDeviceLocation,
} from './EvacuationMap';
import {
  computeBearingDegrees,
  computeDistanceMeters,
  degreesToCardinalID,
  formatDistanceID,
} from '../lib/gps';

interface DashboardViewProps {
  snapshot: EvacuationSnapshot;
  onJumpToAbsentEmployees: () => void;
  onOpenUniqueLog: () => void;
  onExportPdf: () => void;
  onExportExcel: () => void;
}

const PIE_COLORS = ['#15803D', '#DC2626'];

export const DashboardView: React.FC<DashboardViewProps> = ({
  snapshot,
  onJumpToAbsentEmployees,
  onOpenUniqueLog,
  onExportPdf,
  onExportExcel,
}) => {
  const [selectedPoint, setSelectedPoint] = useState<AssemblyPointSummary | null>(null);
  const [focusedPointName, setFocusedPointName] = useState<string | null>(null);
  const [deviceLocation, setDeviceLocation] = useState<LiveDeviceLocation | null>(null);

  const pieData = [
    {name: 'Sudah Hadir', value: snapshot.presentCount},
    {name: 'Belum Hadir', value: snapshot.absentCount},
  ];

  const barData = snapshot.assemblyPoints.map((ap) => ({
    name: ap.name.length > 14 ? `${ap.name.slice(0, 14)}…` : ap.name,
    fullName: ap.name,
    hadir: ap.presentCount,
  }));

  return (
    <div className="space-y-5">
      {/* Page Title & Quick Report Actions (responsive full-width, zero overlap) */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="font-display text-lg sm:text-xl lg:text-2xl font-extrabold text-slate-900 tracking-tight leading-snug break-words">
            Dashboard Komando &amp; Peta Evakuasi
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed break-words">
            Ringkasan kehadiran unik bebas duplikasi dan pemetaan titik kumpul sesuai data terdata.
          </p>
        </div>
        <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenUniqueLog}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] text-[11px] sm:text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ClipboardList className="w-4 h-4 text-slate-600 shrink-0" />
            <span>Log Unik</span>
          </button>
          <button
            type="button"
            onClick={onExportPdf}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] text-[11px] sm:text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-4 h-4 text-red-600 shrink-0" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            onClick={onExportExcel}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[40px] text-[11px] sm:text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Excel</span>
          </button>
        </div>
      </div>

      {/* Priority Unaccounted Employees Alert Banner */}
      {snapshot.absentCount > 0 ? (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-red-900">
                Peringatan: {snapshot.absentCount} Karyawan Belum Terdata Hadir
              </h2>
              <p className="text-xs text-red-800 mt-0.5 truncate">
                Antara lain:{' '}
                {snapshot.absentEmployees
                  .slice(0, 5)
                  .map((a) => a.employee.name)
                  .join(', ')}
                {snapshot.absentCount > 5 ? ` dan ${snapshot.absentCount - 5} lainnya.` : '.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onJumpToAbsentEmployees}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Lihat Belum Hadir
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : snapshot.totalMaster > 0 ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-sm font-semibold text-emerald-900">
          Seluruh {snapshot.totalMaster} karyawan dalam daftar master telah terdata hadir pada sesi
          evakuasi ini.
        </div>
      ) : null}

      {/* Full-Width 4-Column KPI Strip */}
      <section
        aria-label="Indikator Utama Evakuasi"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600">Sudah Hadir</div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono text-3xl font-bold text-emerald-700 tabular-nums">
              {snapshot.presentCount}
            </span>
            <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
              {snapshot.attendanceRate}%
            </span>
          </div>
          <div className="text-xs text-slate-500">
            Dari {snapshot.totalMaster} master karyawan
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600">Belum Hadir</div>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={`font-mono text-3xl font-bold tabular-nums ${
                snapshot.absentCount > 0 ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {snapshot.absentCount}
            </span>
            <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
              {snapshot.totalMaster > 0 ? 100 - snapshot.attendanceRate : 0}%
            </span>
          </div>
          <div className="text-xs text-slate-500">Perlu verifikasi segera</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600">Total Evakuasi Unik</div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono text-3xl font-bold text-blue-700 tabular-nums">
              {snapshot.uniqueEvacuationCount}
            </span>
            {snapshot.extraCheckins.length > 0 && (
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                +{snapshot.extraCheckins.length} non-master
              </span>
            )}
          </div>
          <div className="text-xs text-slate-500">Anti-duplikasi (catatan terbaru)</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-1.5">
          <div className="text-xs font-semibold text-slate-600">Titik Kumpul Aktif</div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
              {snapshot.activeAssemblyPointsCount}
            </span>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              / {snapshot.assemblyPoints.length} lokasi
            </span>
          </div>
          <div className="text-xs text-slate-500">Lokasi dengan personel hadir</div>
        </div>
      </section>

      {/* Interactive Map + Assembly Points Breakdown (Empty when no recorded data) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-8">
          <EvacuationMap
            assemblyPoints={snapshot.assemblyPoints}
            uniqueCheckins={snapshot.uniqueCheckins}
            focusedPointName={focusedPointName}
            onSelectPoint={(pt) => setSelectedPoint(pt)}
            onDeviceLocationChange={setDeviceLocation}
          />
        </div>

        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Daftar Titik Kumpul
            </h3>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {snapshot.assemblyPoints.length} titik
            </span>
          </div>
          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto max-h-[440px]">
            {snapshot.assemblyPoints.length === 0 ? (
              <div className="p-8 text-center space-y-2 flex flex-col items-center justify-center h-full min-h-[220px]">
                <MapPin className="w-6 h-6 text-slate-300" />
                <p className="text-xs font-semibold text-slate-700">
                  Belum ada data titik kumpul terdata.
                </p>
                <p className="text-[11px] text-slate-500 max-w-xs leading-relaxed">
                  Posisi dan koordinat akan tampil otomatis setelah ada data masuk dari Google
                  Sheets atau check-in lapangan.
                </p>
              </div>
            ) : (
              snapshot.assemblyPoints.map((ap) => {
                const hasCoords = ap.lat !== null && ap.lng !== null;
                const distMeters =
                  deviceLocation && hasCoords
                    ? computeDistanceMeters(
                        deviceLocation.lat,
                        deviceLocation.lng,
                        ap.lat as number,
                        ap.lng as number,
                      )
                    : null;
                const bearing =
                  deviceLocation && hasCoords
                    ? Math.round(
                        computeBearingDegrees(
                          deviceLocation.lat,
                          deviceLocation.lng,
                          ap.lat as number,
                          ap.lng as number,
                        ),
                      )
                    : null;
                return (
                  <div
                    key={ap.name}
                    className="p-3.5 hover:bg-slate-50 transition-colors flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (hasCoords) setFocusedPointName(ap.name);
                      }}
                      className={`text-left min-w-0 flex-1 ${
                        hasCoords ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <MapPin
                          className={`w-4 h-4 shrink-0 ${
                            ap.presentCount > 0 ? 'text-emerald-700' : 'text-blue-700'
                          }`}
                        />
                        <span className="text-sm font-bold text-slate-900 truncate">{ap.name}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-slate-500 tabular-nums">
                        {hasCoords
                          ? `${(ap.lat as number).toFixed(6)}, ${(ap.lng as number).toFixed(6)}`
                          : 'Koordinat belum terdata'}
                      </div>
                      {distMeters !== null && bearing !== null && (
                        <div className="mt-0.5 text-[11px] font-mono font-semibold text-blue-700 tabular-nums">
                          {formatDistanceID(distMeters)} · {bearing}° {degreesToCardinalID(bearing)}
                        </div>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPoint(ap)}
                      className="px-3 py-1.5 min-h-[36px] text-xs font-mono font-bold rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-900 cursor-pointer whitespace-nowrap tabular-nums"
                    >
                      {ap.presentCount} org
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Summary Charts: Pie Chart + Bar Chart */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                Proporsi Kehadiran Master
              </h3>
              <p className="text-xs text-slate-500">
                Perbandingan karyawan sudah hadir dan belum terdata
              </p>
            </div>
            <span className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
              {snapshot.attendanceRate}%
            </span>
          </div>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={56}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {pieData.map((entry, idx) => (
                    <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => [`${value ?? 0} orang`, 'Jumlah']}
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="flex items-center justify-center gap-6 text-xs font-medium text-slate-700 border-t border-slate-100 pt-3">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-xs bg-emerald-700 inline-block" />
              <span>
                Sudah Hadir:{' '}
                <strong className="font-mono tabular-nums">{snapshot.presentCount}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-xs bg-red-600 inline-block" />
              <span>
                Belum Hadir:{' '}
                <strong className="font-mono tabular-nums">{snapshot.absentCount}</strong>
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                Distribusi per Titik Kumpul
              </h3>
              <p className="text-xs text-slate-500">
                Jumlah personel evakuasi unik di setiap lokasi terdata
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              Total {snapshot.uniqueEvacuationCount}
            </span>
          </div>

          <div className="h-60 w-full">
            {barData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg bg-slate-50">
                Belum ada distribusi titik kumpul yang terdata.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{top: 8, right: 12, left: -16, bottom: 4}}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{fontSize: 11, fill: '#475569'}}
                    axisLine={{stroke: '#CBD5E1'}}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{fontSize: 11, fill: '#475569'}}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value) => [`${value ?? 0} orang`, 'Hadir']}
                    labelFormatter={(_, payload) =>
                      payload?.[0]?.payload?.fullName ? String(payload[0].payload.fullName) : ''
                    }
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="hadir" fill="#1D4ED8" radius={[6, 6, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </section>

      <AssemblyPointModal point={selectedPoint} onClose={() => setSelectedPoint(null)} />
    </div>
  );
};
