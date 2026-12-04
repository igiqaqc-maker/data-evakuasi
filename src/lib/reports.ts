import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {EvacuationSnapshot} from '../types/evacuation';

function formatReportTimestamp(date = new Date()): string {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'full',
    timeStyle: 'medium',
  }).format(date);
}

function formatShortTime(tsMs: number): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(tsMs));
}

export function exportManagementReportExcel(snapshot: EvacuationSnapshot): void {
  const wb = XLSX.utils.book_new();
  const generatedAt = formatReportTimestamp();

  // Sheet 1: Ringkasan KPI & Distribusi Titik Kumpul
  const summaryRows: (string | number)[][] = [
    ['LAPORAN MANAJEMEN EVAKUASI — DATA EVAKUASI'],
    ['Waktu Ekspor', generatedAt],
    [],
    ['METRIK KPI', 'NILAI'],
    ['Total Master Karyawan', snapshot.totalMaster],
    ['Sudah Hadir (Master)', snapshot.presentCount],
    ['Belum Hadir / Belum Terdata', snapshot.absentCount],
    ['Total Evakuasi Unik (Termasuk Non-Master)', snapshot.uniqueEvacuationCount],
    ['Tingkat Kehadiran Master (%)', `${snapshot.attendanceRate}%`],
    ['Titik Kumpul Aktif', snapshot.activeAssemblyPointsCount],
    [],
    ['DISTRIBUSI PER TITIK KUMPUL', 'JUMLAH HADIR', 'KOORDINAT (LAT, LNG)'],
    ...snapshot.assemblyPoints.map((ap) => [
      ap.name,
      ap.presentCount,
      ap.lat !== null && ap.lng !== null
        ? `${ap.lat.toFixed(6)}, ${ap.lng.toFixed(6)}`
        : 'Belum ada koordinat',
    ]),
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan KPI');

  // Sheet 2: Daftar Sudah Hadir
  const presentRows: (string | number)[][] = [
    ['No', 'Nama Karyawan', 'NIK', 'Departemen', 'Titik Kumpul', 'Sumber', 'Waktu Check-in', 'GeoCode', 'Catatan'],
    ...snapshot.presentEmployees.map((item, idx) => [
      idx + 1,
      item.employee.name,
      item.employee.nik,
      item.employee.department,
      item.activeAssemblyPoint,
      item.latestCheckin?.source ?? '-',
      item.latestCheckin ? formatShortTime(item.latestCheckin.timestampMs) : '-',
      item.latestCheckin?.geoCode ?? '-',
      item.latestCheckin?.notes ?? '-',
    ]),
  ];
  const wsPresent = XLSX.utils.aoa_to_sheet(presentRows);
  XLSX.utils.book_append_sheet(wb, wsPresent, 'Sudah Hadir');

  // Sheet 3: Daftar Belum Terdata
  const absentRows: (string | number)[][] = [
    ['No', 'Nama Karyawan', 'NIK', 'Departemen', 'Titik Kumpul Default', 'Status'],
    ...snapshot.absentEmployees.map((item, idx) => [
      idx + 1,
      item.employee.name,
      item.employee.nik,
      item.employee.department,
      item.employee.defaultAssemblyPoint || '-',
      'BELUM HADIR',
    ]),
  ];
  const wsAbsent = XLSX.utils.aoa_to_sheet(absentRows);
  XLSX.utils.book_append_sheet(wb, wsAbsent, 'Belum Terdata');

  // Sheet 4: Log Data Unik
  const logRows: (string | number)[][] = [
    ['No', 'Nama Karyawan', 'Lokasi Titik Kumpul', 'Sumber Data', 'Waktu Terbaru', 'GeoCode', 'Alamat / Catatan'],
    ...snapshot.uniqueCheckins.map((c, idx) => [
      idx + 1,
      c.employeeName,
      c.assemblyPoint === 'Others' && c.customLocation ? c.customLocation : c.assemblyPoint,
      c.source,
      formatShortTime(c.timestampMs),
      c.geoCode ?? '-',
      [c.geoAddress, c.notes].filter(Boolean).join(' | ') || '-',
    ]),
  ];
  const wsLogs = XLSX.utils.aoa_to_sheet(logRows);
  XLSX.utils.book_append_sheet(wb, wsLogs, 'Log Data Unik');

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  XLSX.writeFile(wb, `Laporan_Evakuasi_${stamp}.xlsx`);
}

export function exportManagementReportPdf(snapshot: EvacuationSnapshot): void {
  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
  const pageWidth = doc.internal.pageSize.getWidth();
  const generatedAt = formatReportTimestamp();

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('DATA EVAKUASI — LAPORAN MANAJEMEN LAPANGAN', 14, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Dicetak pada: ${generatedAt}`, 14, 21);

  // KPI Grid (4 Boxes)
  const kpis = [
    {label: 'SUDAH HADIR', value: String(snapshot.presentCount), color: [21, 128, 61] as [number, number, number]},
    {label: 'BELUM HADIR', value: String(snapshot.absentCount), color: [220, 38, 38] as [number, number, number]},
    {
      label: 'TOTAL EVAKUASI UNIK',
      value: String(snapshot.uniqueEvacuationCount),
      color: [29, 78, 216] as [number, number, number],
    },
    {
      label: 'TITIK KUMPUL AKTIF',
      value: String(snapshot.activeAssemblyPointsCount),
      color: [180, 83, 9] as [number, number, number],
    },
  ];

  const boxWidth = (pageWidth - 28 - 9) / 4;
  kpis.forEach((kpi, idx) => {
    const x = 14 + idx * (boxWidth + 3);
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, 34, boxWidth, 20, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(kpi.label, x + 3, 40);
    doc.setFontSize(15);
    doc.setTextColor(kpi.color[0], kpi.color[1], kpi.color[2]);
    doc.text(kpi.value, x + 3, 50);
  });

  // Visual Bar Chart: Attendance Ratio & Assembly Point Breakdown
  let cursorY = 62;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Ringkasan Grafik Kehadiran (${snapshot.attendanceRate}% Master Terdata)`, 14, cursorY);

  cursorY += 5;
  const barFullWidth = pageWidth - 28;
  const presentWidth =
    snapshot.totalMaster > 0 ? (snapshot.presentCount / snapshot.totalMaster) * barFullWidth : 0;

  doc.setFillColor(226, 232, 240);
  doc.rect(14, cursorY, barFullWidth, 7, 'F');
  if (presentWidth > 0) {
    doc.setFillColor(21, 128, 61);
    doc.rect(14, cursorY, presentWidth, 7, 'F');
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Sudah Hadir: ${snapshot.presentCount}  |  Belum Hadir: ${snapshot.absentCount}  |  Total Master: ${snapshot.totalMaster}`,
    14,
    cursorY + 12,
  );

  // Horizontal Bar Chart per Assembly Point
  cursorY += 19;
  const maxAp = Math.max(1, ...snapshot.assemblyPoints.map((a) => a.presentCount));
  const chartPoints = snapshot.assemblyPoints.slice(0, 6);
  chartPoints.forEach((ap) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(ap.name.slice(0, 22), 14, cursorY + 3.5);
    const maxBarW = barFullWidth - 52;
    const w = (ap.presentCount / maxAp) * maxBarW;
    doc.setFillColor(241, 245, 249);
    doc.rect(54, cursorY, maxBarW, 4.5, 'F');
    if (w > 0) {
      doc.setFillColor(29, 78, 216);
      doc.rect(54, cursorY, w, 4.5, 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.text(`${ap.presentCount} org`, pageWidth - 14, cursorY + 3.5, {align: 'right'});
    cursorY += 7;
  });

  // Table 1: Daftar Belum Terdata (Priority Alert Table)
  cursorY += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(185, 28, 28);
  doc.text(`Daftar Karyawan Belum Terdata (${snapshot.absentCount})`, 14, cursorY);

  autoTable(doc, {
    startY: cursorY + 3,
    head: [['No', 'Nama Karyawan', 'NIK', 'Departemen', 'Status']],
    body:
      snapshot.absentEmployees.length > 0
        ? snapshot.absentEmployees.map((item, idx) => [
            String(idx + 1),
            item.employee.name,
            item.employee.nik,
            item.employee.department,
            'BELUM HADIR',
          ])
        : [['-', 'Seluruh karyawan master telah terdata hadir.', '-', '-', 'LENGKAP']],
    headStyles: {fillColor: [220, 38, 38], textColor: 255, fontSize: 8},
    bodyStyles: {fontSize: 8, textColor: 15},
    alternateRowStyles: {fillColor: [254, 242, 242]},
    margin: {left: 14, right: 14},
  });

  const afterAbsentY =
    (doc as unknown as {lastAutoTable?: {finalY: number}}).lastAutoTable?.finalY ?? cursorY + 25;

  // Table 2: Daftar Sudah Hadir (Unique Check-ins)
  let presentTitleY = afterAbsentY + 10;
  if (presentTitleY > 250) {
    doc.addPage();
    presentTitleY = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(21, 128, 61);
  doc.text(`Daftar Evakuasi Unik Sudah Hadir (${snapshot.uniqueEvacuationCount})`, 14, presentTitleY);

  autoTable(doc, {
    startY: presentTitleY + 3,
    head: [['No', 'Nama Karyawan', 'Titik Kumpul', 'Sumber', 'Waktu', 'GeoCode']],
    body:
      snapshot.uniqueCheckins.length > 0
        ? snapshot.uniqueCheckins.map((c, idx) => [
            String(idx + 1),
            c.employeeName,
            c.assemblyPoint === 'Others' && c.customLocation ? c.customLocation : c.assemblyPoint,
            c.source,
            formatShortTime(c.timestampMs),
            c.geoCode ?? '-',
          ])
        : [['-', 'Belum ada catatan kehadiran evakuasi.', '-', '-', '-', '-']],
    headStyles: {fillColor: [21, 128, 61], textColor: 255, fontSize: 8},
    bodyStyles: {fontSize: 8, textColor: 15},
    alternateRowStyles: {fillColor: [240, 253, 244]},
    margin: {left: 14, right: 14},
  });

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  doc.save(`Laporan_Evakuasi_${stamp}.pdf`);
}
