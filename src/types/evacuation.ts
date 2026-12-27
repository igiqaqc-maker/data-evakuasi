export const OWNER_EMAIL = 'igiqaqc@gmail.com';

export const DEFAULT_GOOGLE_FORM_RESPONSE_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSc2ggWSDzDxgyiZWceXxkPDiyHV1YlSckTpo7Qm9ycjUGL0fg/viewform?usp=dialog';

export const DEFAULT_ASSEMBLY_POINT_NAMES = [
  'Tikum Depan',
  'Tikum Belakang',
  'Tikum MTC',
] as const;

export type ActiveTab = 'peta' | 'karyawan' | 'interkom' | 'approval' | 'pengaturan';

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

export interface IntercomChannelDoc {
  id: string;
  code: string;
  name: string;
  description: string;
  isDefault: boolean;
  createdByEmail: string;
  activeSpeakerUid: string | null;
  activeSpeakerName: string | null;
  activeSpeakerEmail: string | null;
  speakingStartedAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface IntercomTransmissionDoc {
  id: string;
  channelId: string;
  senderUid: string;
  senderName: string;
  senderEmail: string;
  mimeType: string;
  audioBase64: string;
  durationMs: number;
  createdAtMs: number;
}

export interface IntercomListenerDoc {
  id: string;
  uid: string;
  displayName: string;
  email: string;
  lastSeenMs: number;
}

export interface DefaultIntercomChannelSeed {
  id: string;
  code: string;
  name: string;
  description: string;
}

export const DEFAULT_INTERCOM_CHANNELS: readonly DefaultIntercomChannelSeed[] = [
  {
    id: 'ch-komando',
    code: 'CH 01',
    name: 'CH 01',
    description: '',
  },
  {
    id: 'ch-evakuasi',
    code: 'CH 02',
    name: 'CH 02',
    description: '',
  },
  {
    id: 'ch-medis',
    code: 'CH 03',
    name: 'CH 03',
    description: '',
  },
  {
    id: 'ch-darurat',
    code: 'CH 04',
    name: 'CH 04',
    description: '',
  },
  {
    id: 'ch-05',
    code: 'CH 05',
    name: 'CH 05',
    description: '',
  },
  {
    id: 'ch-06',
    code: 'CH 06',
    name: 'CH 06',
    description: '',
  },
  {
    id: 'ch-07',
    code: 'CH 07',
    name: 'CH 07',
    description: '',
  },
  {
    id: 'ch-08',
    code: 'CH 08',
    name: 'CH 08',
    description: '',
  },
] as const;
