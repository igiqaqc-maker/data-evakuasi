export const OWNER_EMAIL = 'igiqaqc@gmail.com';

export const DEFAULT_GOOGLE_FORM_RESPONSE_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSc2ggWSDzDxgyiZWceXxkPDiyHV1YlSckTpo7Qm9ycjUGL0fg/viewform?usp=dialog';

export const DEFAULT_ASSEMBLY_POINT_NAMES = [
  'Tikum Depan',
  'Tikum Belakang',
  'Tikum MTC',
] as const;

export type ActiveTab = 'peta' | 'karyawan' | 'approval' | 'pengaturan';

export type SyncStatus = 'LIVE' | 'OFFLINE' | 'DIHENTIKAN';

export type PollingIntervalSec = 3 | 5 | 10 | 15;

export type CheckinSource = 'GOOGLE FORM' | 'OFFLINE LAPANGAN';

export type DetectedFormat = 'csv' | 'xls' | 'xlsx';

export type ApprovalStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED';

export type UserAccessStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface EmployeeRecord {
  id: string;
  name: string;
  normalizedName: string;
  nik: string;
  department: string;
  defaultAssemblyPoint: string;
  rawRow?: string[];
}

export interface CheckinRecord {
  id: string;
  employeeName: string;
  normalizedName: string;
  assemblyPoint: string;
  customLocation?: string;
  timestamp: string;
  timestampMs: number;
  geoStamp?: string;
  geoCode?: string;
  geoAddress?: string;
  notes?: string;
  source: CheckinSource;
  recordedBy?: string;
}

export interface MergedEmployeeStatus {
  employee: EmployeeRecord;
  isPresent: boolean;
  latestCheckin: CheckinRecord | null;
  activeAssemblyPoint: string;
}

export interface AssemblyPointCoordinate {
  name: string;
  lat: number | null;
  lng: number | null;
  isAutoCalibrated?: boolean;
}

export interface AssemblyPointSummary {
  name: string;
  lat: number | null;
  lng: number | null;
  isAutoCalibrated: boolean;
  presentCount: number;
  attendees: CheckinRecord[];
}

export interface AppSettings {
  responsesSheetUrl: string;
  masterSheetUrl: string;
  pollingIntervalSec: PollingIntervalSec;
  assemblyPoints: AssemblyPointCoordinate[];
}

export interface FirestoreRowItem {
  cells: string[];
}

export interface UserAccessRequestDoc {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  requestNote?: string;
  status: UserAccessStatus;
  reviewNote?: string;
  reviewedBy?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SheetWriteRequestDoc {
  id: string;
  rows: FirestoreRowItem[];
  fileName: string;
  detectedFormat: DetectedFormat;
  rowCount: number;
  columnCount: number;
  spreadsheetId: string;
  uploaderEmail: string;
  uploaderUid: string;
  uploaderName: string;
  status: ApprovalStatus;
  reviewNote?: string;
  reviewedBy?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ParsedSpreadsheetFile {
  fileName: string;
  detectedFormat: DetectedFormat;
  rows: string[][];
  rowCount: number;
  columnCount: number;
  employees: EmployeeRecord[];
}

export interface EvacuationSnapshot {
  totalMaster: number;
  presentCount: number;
  absentCount: number;
  uniqueEvacuationCount: number;
  activeAssemblyPointsCount: number;
  attendanceRate: number;
  mergedEmployees: MergedEmployeeStatus[];
  absentEmployees: MergedEmployeeStatus[];
  presentEmployees: MergedEmployeeStatus[];
  uniqueCheckins: CheckinRecord[];
  extraCheckins: CheckinRecord[];
  assemblyPoints: AssemblyPointSummary[];
  availableLocationNames: string[];
}
