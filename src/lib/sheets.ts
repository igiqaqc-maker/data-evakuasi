import * as XLSX from 'xlsx';
import {
  CheckinRecord,
  DetectedFormat,
  EmployeeRecord,
  ParsedSpreadsheetFile,
} from '../types/evacuation';

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toUpperCase();
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) return match[1];
  if (/^[a-zA-Z0-9_-]{15,128}$/.test(trimmed)) return trimmed;
  return null;
}

export function extractSheetGid(input: string): string | null {
  const match = input.match(/[?&#]gid=(\d+)/);
  return match ? match[1] : null;
}

export function buildGoogleSheetOpenUrl(sheetUrlOrId: string): string | null {
  const trimmed = sheetUrlOrId.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const id = extractSpreadsheetId(trimmed);
  if (!id) return null;
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;
}

export function parseCsvTextToRawRows(csvText: string): string[][] {
  const wb = XLSX.read(csvText, {type: 'string', raw: false});
  const firstName = wb.SheetNames[0];
  if (!firstName) return [];
  const sheet = wb.Sheets[firstName];
  const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });
  return raw
    .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []))
    .filter((row) => row.some((c) => c.length > 0));
}

/**
 * Parses Master Karyawan rows starting strictly from Row 1 (index 0) so Row 1 data
 * is ALWAYS included and no rows are skipped as headers or group dividers.
 */
export function parseRowsToEmployees(rows: string[][]): EmployeeRecord[] {
  if (rows.length === 0) return [];

  const employees: EmployeeRecord[] = [];
  const seenNames = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;

    const col0 = (row[0] ?? '').trim();
    const col1 = (row[1] ?? '').trim();
    const col2 = (row[2] ?? '').trim();
    const col3 = (row[3] ?? '').trim();

    let rawName = col0;
    let nik = col1;
    let dept = col2;
    let defaultAssemblyPoint = col3;

    if (/^\d+$/.test(col0) && col1.length > 0 && !/^\d+$/.test(col1)) {
      rawName = col1;
      nik = col2;
      dept = col3;
      defaultAssemblyPoint = (row[4] ?? '').trim();
    }

    if (!rawName) {
      const firstNonEmpty = row.find((cell) => cell.trim().length > 0);
      if (!firstNonEmpty) continue;
      rawName = firstNonEmpty.trim();
    }

    const norm = normalizeName(rawName);
    if (seenNames.has(norm)) continue;
    seenNames.add(norm);

    employees.push({
      id: `emp_${i}_${norm.replace(/[^A-Z0-9]/g, '_').slice(0, 40)}`,
      name: rawName,
      normalizedName: norm,
      nik: nik || `EMP-${String(employees.length + 1).padStart(3, '0')}`,
      department: dept || 'Umum',
      defaultAssemblyPoint,
      rawRow: row,
    });
  }

  return employees;
}

export function parseCsvTextToEmployees(csvText: string): EmployeeRecord[] {
  const rows = parseCsvTextToRawRows(csvText);
  return parseRowsToEmployees(rows);
}

export function parseTimestampToMs(raw: string): number {
  if (!raw) return Date.now();
  const direct = Date.parse(raw);
  if (!Number.isNaN(direct)) return direct;

  const m = raw.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    const hour = Number(m[4] ?? 0);
    const minute = Number(m[5] ?? 0);
    const second = Number(m[6] ?? 0);
    const day = a > 12 ? a : b > 12 ? b : a;
    const month = a > 12 ? b : b > 12 ? a : b;
    const dt = new Date(year, month - 1, day, hour, minute, second);
    if (!Number.isNaN(dt.getTime())) return dt.getTime();
  }
  return Date.now();
}

export function parseRowsToFormResponses(rows: string[][]): CheckinRecord[] {
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());

  const tsIdx = headers.findIndex((h) => h.includes('timestamp') || h.includes('waktu'));
  const nameIdx = headers.findIndex(
    (h) => h.includes('nama') || h.includes('name') || h.includes('karyawan'),
  );
  const locIdx = headers.findIndex(
    (h) => h.includes('lokasi') || h.includes('titik') || h.includes('tikum') || h.includes('kumpul'),
  );
  const geoStampIdx = headers.findIndex((h) => h.includes('geostamp'));
  const geoCodeIdx = headers.findIndex(
    (h) => h.includes('geocode') || h.includes('koordinat') || h.includes('kordinat'),
  );
  const geoAddrIdx = headers.findIndex((h) => h.includes('geoaddress') || h.includes('alamat'));

  const resolvedNameIdx = nameIdx !== -1 ? nameIdx : 1;
  const resolvedLocIdx = locIdx !== -1 ? locIdx : 2;
  const resolvedTsIdx = tsIdx !== -1 ? tsIdx : 0;

  const records: CheckinRecord[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const name = (row[resolvedNameIdx] ?? '').trim();
    if (!name) continue;

    const timestampStr = (row[resolvedTsIdx] ?? '').trim() || new Date().toISOString();
    const assemblyPoint = (row[resolvedLocIdx] ?? '').trim();
    if (!assemblyPoint) continue;

    const geoStamp = geoStampIdx !== -1 ? (row[geoStampIdx] ?? '').trim() : '';
    const geoCode = geoCodeIdx !== -1 ? (row[geoCodeIdx] ?? '').trim() : '';
    const geoAddress = geoAddrIdx !== -1 ? (row[geoAddrIdx] ?? '').trim() : '';

    records.push({
      id: `form_${i}_${normalizeName(name).replace(/[^A-Z0-9]/g, '_').slice(0, 32)}_${i}`,
      employeeName: name,
      normalizedName: normalizeName(name),
      assemblyPoint,
      timestamp: timestampStr,
      timestampMs: parseTimestampToMs(timestampStr),
      geoStamp: geoStamp || undefined,
      geoCode: geoCode || undefined,
      geoAddress: geoAddress || undefined,
      source: 'GOOGLE FORM',
    });
  }
  return records;
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedSpreadsheetFile> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? 'csv';
  const detectedFormat: DetectedFormat =
    ext === 'xlsx' ? 'xlsx' : ext === 'xls' ? 'xls' : 'csv';

  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, {type: 'array'});
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File tidak memiliki worksheet yang dapat dibaca.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });
  const rows: string[][] = rawMatrix
    .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
    .filter((r) => r.some((cell) => cell.length > 0));

  if (rows.length === 0) {
    throw new Error('File kosong atau tidak berisi baris data.');
  }

  const columnCount = Math.max(1, ...rows.map((r) => r.length));
  const normalizedRows = rows.map((r) => {
    const copy = [...r];
    while (copy.length < columnCount) copy.push('');
    return copy;
  });

  const employees = parseRowsToEmployees(normalizedRows);

  return {
    fileName: file.name,
    detectedFormat,
    rows: normalizedRows,
    rowCount: normalizedRows.length,
    columnCount,
    employees,
  };
}

function looksLikeHtmlError(text: string): boolean {
  const head = text.trim().slice(0, 120).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

export interface SheetMetadata {
  spreadsheetTitle: string;
  firstSheetTitle: string;
  firstSheetId: number;
  firstSheetRowCount: number;
  sheetTitles: string[];
}

export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string,
  preferredGid?: string | null,
): Promise<SheetMetadata> {
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId,
    )}?fields=properties.title,sheets.properties(sheetId,title,gridProperties.rowCount)`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Gagal membaca metadata Google Sheets (${res.status}): ${body.slice(0, 180)}`);
  }
  const data = (await res.json()) as {
    properties?: {title?: string};
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: {rowCount?: number};
      };
    }>;
  };
  const sheets = data.sheets ?? [];
  const sheetTitles = sheets
    .map((s) => s.properties?.title)
    .filter((t): t is string => Boolean(t));

  let selected = sheets[0];
  if (preferredGid) {
    const matchByGid = sheets.find((s) => String(s.properties?.sheetId) === preferredGid);
    if (matchByGid) {
      selected = matchByGid;
    }
  }

  return {
    spreadsheetTitle: data.properties?.title ?? spreadsheetId,
    firstSheetTitle: selected?.properties?.title ?? 'Sheet1',
    firstSheetId: selected?.properties?.sheetId ?? 0,
    firstSheetRowCount: selected?.properties?.gridProperties?.rowCount ?? 1000,
    sheetTitles,
  };
}

/**
 * Directly reads a Google Sheet (uses public CSV/GViz endpoints with Row 1 preserved,
 * and falls back to authenticated Google Sheets API v4 if accessToken is provided and sheet is private).
 */
export async function readGoogleSheetRows(
  sheetUrlOrId: string,
  accessToken?: string | null,
): Promise<{rows: string[][]; sheetTitle: string; spreadsheetId: string}> {
  const spreadsheetId = extractSpreadsheetId(sheetUrlOrId);
  if (!spreadsheetId) {
    throw new Error('URL atau ID Google Sheets tidak valid.');
  }
  const gid = extractSheetGid(sheetUrlOrId);
  const gidParam = gid ? `&gid=${encodeURIComponent(gid)}` : '';
  const cacheBust = `&_t=${Date.now()}`;

  const endpoints = [
    `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
      spreadsheetId,
    )}/gviz/tq?tqx=out:csv&headers=0${gidParam}${cacheBust}`,
    `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
      spreadsheetId,
    )}/export?format=csv${gidParam}${cacheBust}`,
  ];

  let lastError: string | null = null;

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
      });
      if (!res.ok) {
        lastError = `Status HTTP ${res.status}`;
        continue;
      }
      const csvText = await res.text();
      if (looksLikeHtmlError(csvText)) {
        lastError = 'Spreadsheet belum dibagikan publik.';
        continue;
      }
      const rows = parseCsvTextToRawRows(csvText);
      return {rows, sheetTitle: 'Sheet Aktif', spreadsheetId};
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Gagal terhubung ke Google Sheets.';
    }
  }

  // Fallback to Google Sheets API v4 when an active OAuth access token is available
  if (accessToken) {
    const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken, gid);
    const encodedRange = encodeURIComponent(`'${meta.firstSheetTitle.replace(/'/g, "''")}'!A1:ZZ5000`);
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${encodedRange}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    );
    if (res.ok) {
      const payload = (await res.json()) as {values?: unknown[][]};
      const rows = (payload.values ?? []).map((r) => r.map((c) => String(c ?? '').trim()));
      return {rows, sheetTitle: meta.firstSheetTitle, spreadsheetId};
    }
  }

  throw new Error(
    `Gagal membaca Google Sheets (${lastError ?? 'akses ditolak'}). Pastikan link spreadsheet dapat diakses.`,
  );
}

/**
 * Clears target worksheet and rewrites exact rows & columns via Google Sheets API v4.
 * Always called ONLY after explicit user confirmation dialog.
 */
export async function clearAndRewriteGoogleSheet(
  sheetUrlOrId: string,
  accessToken: string,
  rows: string[][],
): Promise<{spreadsheetId: string; sheetTitle: string; updatedRows: number; updatedColumns: number}> {
  const spreadsheetId = extractSpreadsheetId(sheetUrlOrId);
  if (!spreadsheetId) {
    throw new Error('Spreadsheet ID target Master Karyawan belum dikonfigurasi.');
  }
  if (!accessToken) {
    throw new Error('Izin akses Google Sheets belum aktif. Silakan masuk ulang sebagai pemilik.');
  }

  const gid = extractSheetGid(sheetUrlOrId);
  const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken, gid);
  const escapedTitle = meta.firstSheetTitle.replace(/'/g, "''");
  const clearRange = encodeURIComponent(`'${escapedTitle}'`);

  // Step 1: Clear entire target worksheet
  const clearRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId,
    )}/values/${clearRange}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    },
  );
  if (!clearRes.ok) {
    const errText = await clearRes.text();
    throw new Error(`Gagal menghapus isi sheet target (${clearRes.status}): ${errText.slice(0, 180)}`);
  }

  // Step 2: Write exact rows & columns starting at A1
  const updateRange = encodeURIComponent(`'${escapedTitle}'!A1`);
  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId,
    )}/values/${updateRange}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: `'${escapedTitle}'!A1`,
        majorDimension: 'ROWS',
        values: rows,
      }),
    },
  );
  if (!updateRes.ok) {
    const errText = await updateRes.text();
    throw new Error(`Gagal menulis ulang sheet target (${updateRes.status}): ${errText.slice(0, 180)}`);
  }

  const columnCount = Math.max(1, ...rows.map((r) => r.length));
  return {
    spreadsheetId,
    sheetTitle: meta.firstSheetTitle,
    updatedRows: rows.length,
    updatedColumns: columnCount,
  };
}

/**
 * Deletes/clears all response rows (Row 2 onward) in the linked Google Sheets Respons Form
 * while keeping Row 1 headers intact so subsequent Google Form submissions write cleanly to Row 2.
 * Always called ONLY after explicit user confirmation dialog.
 */
export async function clearGoogleSheetResponseRows(
  sheetUrlOrId: string,
  accessToken: string,
): Promise<{spreadsheetId: string; sheetTitle: string; clearedRowCount: number}> {
  const spreadsheetId = extractSpreadsheetId(sheetUrlOrId);
  if (!spreadsheetId) {
    throw new Error('URL / ID Google Sheets Respons Form tidak valid.');
  }
  if (!accessToken) {
    throw new Error('Izin akses Google Sheets belum aktif. Silakan masuk ulang sebagai pemilik.');
  }

  const gid = extractSheetGid(sheetUrlOrId);
  const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken, gid);
  const escapedTitle = meta.firstSheetTitle.replace(/'/g, "''");

  // First read current row count to report how many response rows were cleared
  const readRange = encodeURIComponent(`'${escapedTitle}'!A2:ZZ5000`);
  let existingDataRows = 0;
  try {
    const readRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId,
      )}/values/${readRange}`,
      {
        headers: {Authorization: `Bearer ${accessToken}`},
      },
    );
    if (readRes.ok) {
      const json = (await readRes.json()) as {values?: unknown[][]};
      existingDataRows = Array.isArray(json.values) ? json.values.length : 0;
    }
  } catch {
    // non-fatal count check
  }

  // Step 1: Clear values from Row 2 downward (preserves Row 1 headers)
  const clearRange = encodeURIComponent(`'${escapedTitle}'!A2:ZZ50000`);
  const clearRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId,
    )}/values/${clearRange}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    },
  );

  if (!clearRes.ok) {
    const errText = await clearRes.text();
    throw new Error(`Gagal menghapus baris respons (${clearRes.status}): ${errText.slice(0, 180)}`);
  }

  // Step 2: Best-effort delete rows 2..N via batchUpdate so Google Form appends directly at Row 2
  if (existingDataRows > 0 && meta.firstSheetRowCount > 2) {
    const endIndex = Math.min(meta.firstSheetRowCount - 1, existingDataRows + 1);
    if (endIndex > 1) {
      try {
        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId,
          )}:batchUpdate`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              requests: [
                {
                  deleteDimension: {
                    range: {
                      sheetId: meta.firstSheetId,
                      dimension: 'ROWS',
                      startIndex: 1,
                      endIndex,
                    },
                  },
                },
              ],
            }),
          },
        );
      } catch {
        // Values are already cleared even if dimension trim cannot remove frozen/minimum rows
      }
    }
  }

  return {
    spreadsheetId,
    sheetTitle: meta.firstSheetTitle,
    clearedRowCount: existingDataRows,
  };
}
