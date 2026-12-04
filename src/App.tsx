import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {User} from 'firebase/auth';
import {
  ActiveTab,
  AppSettings,
  CheckinRecord,
  DEFAULT_GOOGLE_FORM_RESPONSE_URL,
  EmployeeRecord,
  OWNER_EMAIL,
  ParsedSpreadsheetFile,
  PollingIntervalSec,
  SheetWriteRequestDoc,
  SyncStatus,
  UserAccessRequestDoc,
} from './types/evacuation';
import {
  DEFAULT_SETTINGS,
  clearAllDataCachesForResync,
  deleteOfflineCheckin,
  loadLocalCache,
  resetEvacuationSessionCache,
  restoreSeedEmployeesFromCsv,
  saveEmployeesCache,
  saveFormResponsesCache,
  saveSettingsCache,
  upsertOfflineCheckin,
} from './lib/db';
import {
  clearAndRewriteGoogleSheet,
  clearGoogleSheetResponseRows,
  extractSpreadsheetId,
  parseRowsToEmployees,
  parseRowsToFormResponses,
  readGoogleSheetRows,
} from './lib/sheets';
import {
  emailPasswordSignIn,
  emailPasswordSignUp,
  getAccessToken,
  googleSignIn,
  initAuth,
  logoutUser,
  testFirestoreConnection,
} from './lib/firebase';
import {
  createSheetWriteRequest,
  decodeRequestRowsToMatrix,
  resubmitUserAccessRequest,
  subscribeAllUserAccessRequests,
  subscribeMyAccessRequest,
  subscribeSheetWriteRequests,
  submitUserAccessRequest,
  updateSheetWriteRequestStatus,
  updateUserAccessStatus,
} from './lib/firestoreRequests';
import {computeEvacuationSnapshot} from './lib/evacuationEngine';
import {exportManagementReportExcel, exportManagementReportPdf} from './lib/reports';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {ErrorBoundary} from './components/ErrorBoundary';
import {AuthGate} from './components/AuthGate';
import {AdaptiveNav} from './components/AdaptiveNav';
import {CommandHeader} from './components/CommandHeader';
import {DashboardView} from './components/DashboardView';
import {EmployeeStatusFilter, EmployeesView} from './components/EmployeesView';
import {ApprovalNotificationBanner, ApprovalView} from './components/ApprovalView';
import {FieldCheckinModal} from './components/FieldCheckinModal';
import {UniqueLogModal} from './components/UniqueLogModal';
import {SettingsView} from './components/SettingsView';
import {ConfirmModal} from './components/ConfirmModal';

const APPROVED_UIDS_STORAGE_KEY = 'data-evakuasi-approved-uids';

function readApprovedUidsCache(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(APPROVED_UIDS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function setUidCachedApproved(uid: string, approved: boolean): void {
  try {
    const map = readApprovedUidsCache();
    if (approved) {
      map[uid] = true;
    } else {
      delete map[uid];
    }
    window.localStorage.setItem(APPROVED_UIDS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function isUidCachedApproved(uid: string): boolean {
  return Boolean(readApprovedUidsCache()[uid]);
}

function getBrowserNotifPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

interface ToastState {
  tone: 'info' | 'success' | 'error';
  message: string;
}

interface PendingConfirmAction {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  tone: 'danger' | 'primary' | 'safe';
  run: () => Promise<void>;
}

function EvacuationAppContent() {
  const isOnline = useOnlineStatus();

  // Authentication & Approval State
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [hasSheetsWriteAuth, setHasSheetsWriteAuth] = useState(false);

  const [myAccessRequest, setMyAccessRequest] = useState<UserAccessRequestDoc | null>(null);
  const [accessLoading, setAccessLoading] = useState(false);
  const [allAccessRequests, setAllAccessRequests] = useState<UserAccessRequestDoc[]>([]);
  const [sheetWriteRequests, setSheetWriteRequests] = useState<SheetWriteRequestDoc[]>([]);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [browserNotifPermission, setBrowserNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getBrowserNotifPermission());

  const pendingLoginNoteRef = useRef<string>('');
  const autoSubmittedUidRef = useRef<string | null>(null);
  const prevPendingAccessIdsRef = useRef<Set<string>>(new Set());
  const prevPendingUploadIdsRef = useRef<Set<string>>(new Set());
  const ownerNotifsBootstrappedRef = useRef(false);
  const prevUserAcceptedIdsRef = useRef<Set<string>>(new Set());
  const userUploadNotifsBootstrappedRef = useRef(false);

  // Cache-first local data state
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [formResponses, setFormResponses] = useState<CheckinRecord[]>([]);
  const [offlineCheckins, setOfflineCheckins] = useState<CheckinRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cacheLoaded, setCacheLoaded] = useState(false);

  // Navigation & UI state
  const [activeTab, setActiveTab] = useState<ActiveTab>('peta');
  const [employeeFilter, setEmployeeFilter] = useState<EmployeeStatusFilter>('absent');
  const [pollingEnabled, setPollingEnabled] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [checkinModalOpen, setCheckinModalOpen] = useState(false);
  const [checkinPrefillName, setCheckinPrefillName] = useState('');
  const [uniqueLogOpen, setUniqueLogOpen] = useState(false);

  // Confirmation modal & toast feedback
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const syncInFlightRef = useRef(false);

  const isOwner = Boolean(
    user?.email && user.email.toLowerCase() === OWNER_EMAIL && user.emailVerified,
  );

  const isApprovedMember = Boolean(
    user &&
      (isOwner ||
        myAccessRequest?.status === 'APPROVED' ||
        (!isOnline && isUidCachedApproved(user.uid))),
  );

  const pendingAccessCount = useMemo(
    () => allAccessRequests.filter((r) => r.status === 'PENDING').length,
    [allAccessRequests],
  );
  const pendingUploadCount = useMemo(
    () => sheetWriteRequests.filter((r) => r.status === 'PENDING').length,
    [sheetWriteRequests],
  );
  const totalPendingApprovals = isOwner ? pendingAccessCount + pendingUploadCount : 0;

  const showToast = useCallback((tone: ToastState['tone'], message: string) => {
    setToast({tone, message});
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const pushBrowserNotification = useCallback((title: string, body: string) => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        try {
          new Notification(title, {body, icon: '/icon.svg'});
        } catch {
          // Ignore browser notification restrictions inside sandboxed iframe
        }
      }
    }
  }, []);

  const handleRequestBrowserNotification = useCallback(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    Notification.requestPermission()
      .then((perm) => {
        setBrowserNotifPermission(perm);
        if (perm === 'granted') {
          showToast('success', 'Notifikasi browser untuk approval owner diaktifkan.');
        }
      })
      .catch(() => {
        // Ignore
      });
  }, [showToast]);

  // 1. Cache-First Bootstrap: load IndexedDB immediately before network finishes
  useEffect(() => {
    let active = true;
    loadLocalCache()
      .then((cache) => {
        if (!active) return;
        setEmployees(cache.employees);
        setFormResponses(cache.formResponses);
        setOfflineCheckins(cache.offlineCheckins);
        setSettings(cache.settings);
        setLastSyncedAt(cache.lastSyncedAt);
        setCacheLoaded(true);
      })
      .catch(() => {
        if (active) setCacheLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

  // 2. Firebase Auth & Firestore connectivity bootstrap
  useEffect(() => {
    void testFirestoreConnection();
    const unsub = initAuth((signedUser, token) => {
      setUser(signedUser);
      setHasSheetsWriteAuth(Boolean(token));
      setAuthReady(true);
      if (!signedUser) {
        setMyAccessRequest(null);
        setAllAccessRequests([]);
        setSheetWriteRequests([]);
        autoSubmittedUidRef.current = null;
        ownerNotifsBootstrappedRef.current = false;
        userUploadNotifsBootstrappedRef.current = false;
      }
    });
    return () => unsub();
  }, []);

  // 3. Enforce Role-Based Navigation Guard (non-owner strictly limited to Peta & Karyawan)
  useEffect(() => {
    if (!isOwner && (activeTab === 'pengaturan' || activeTab === 'approval')) {
      setActiveTab('peta');
    }
  }, [isOwner, activeTab]);

  // 4. Non-Owner First-Time Access Approval Subscription & Auto-Request Submission
  useEffect(() => {
    if (!authReady || !user || isOwner) {
      setAccessLoading(false);
      return;
    }

    if (!isOnline && isUidCachedApproved(user.uid)) {
      setAccessLoading(false);
      return;
    }

    setAccessLoading(true);
    const unsub = subscribeMyAccessRequest(
      user,
      (docData) => {
        setMyAccessRequest(docData);
        setAccessLoading(false);

        if (docData?.status === 'APPROVED') {
          setUidCachedApproved(user.uid, true);
        } else if (docData?.status === 'REJECTED') {
          setUidCachedApproved(user.uid, false);
        } else if (docData === null && autoSubmittedUidRef.current !== user.uid) {
          // First-time sign-in: automatically submit approval request to owner igiqaqc@gmail.com
          autoSubmittedUidRef.current = user.uid;
          void submitUserAccessRequest({
            user,
            requestNote: pendingLoginNoteRef.current,
          })
            .then(() => {
              pendingLoginNoteRef.current = '';
            })
            .catch((err) => {
              autoSubmittedUidRef.current = null;
              setAuthError(
                err instanceof Error
                  ? err.message
                  : 'Gagal mengirim permintaan persetujuan akses.',
              );
            });
        }
      },
      (err) => {
        setAccessLoading(false);
        setAuthError(
          `Gagal memverifikasi status persetujuan akses. ${err.message}`,
        );
      },
    );

    return () => unsub();
  }, [authReady, user, isOwner, isOnline]);

  // 5. Owner Real-Time Subscriptions (User Access Requests + CSV/XLS/XLSX Upload Requests)
  useEffect(() => {
    if (!user || !isOwner) return;

    const unsubAccess = subscribeAllUserAccessRequests(
      (list) => {
        setAllAccessRequests(list);
        const currentPending = list.filter((r) => r.status === 'PENDING');
        if (ownerNotifsBootstrappedRef.current) {
          for (const req of currentPending) {
            if (!prevPendingAccessIdsRef.current.has(req.id)) {
              const msg = `Permintaan akses login baru dari ${req.email}`;
              showToast('info', msg);
              pushBrowserNotification('Approval Akses Data Evakuasi', msg);
            }
          }
        }
        prevPendingAccessIdsRef.current = new Set(currentPending.map((r) => r.id));
        ownerNotifsBootstrappedRef.current = true;
      },
      () => {
        // Error already logged by handleFirestoreError
      },
    );

    const unsubUploads = subscribeSheetWriteRequests(
      user,
      true,
      (list) => {
        setSheetWriteRequests(list);
        const currentPending = list.filter((r) => r.status === 'PENDING');
        if (prevPendingUploadIdsRef.current.size > 0 || ownerNotifsBootstrappedRef.current) {
          for (const req of currentPending) {
            if (!prevPendingUploadIdsRef.current.has(req.id)) {
              const msg = `Permintaan unggah ${req.fileName} (${req.rowCount} baris) dari ${req.uploaderEmail}`;
              showToast('info', msg);
              pushBrowserNotification('Approval Unggahan File', msg);
            }
          }
        }
        prevPendingUploadIdsRef.current = new Set(currentPending.map((r) => r.id));
      },
      () => {
        // Error already logged by handleFirestoreError
      },
    );

    return () => {
      unsubAccess();
      unsubUploads();
    };
  }, [user, isOwner, showToast, pushBrowserNotification]);

  // Computed deduplicated evacuation snapshot
  const snapshot = useMemo(
    () => computeEvacuationSnapshot(employees, formResponses, offlineCheckins, settings),
    [employees, formResponses, offlineCheckins, settings],
  );

  const absentNamesSet = useMemo(
    () => new Set(snapshot.absentEmployees.map((a) => a.employee.normalizedName)),
    [snapshot.absentEmployees],
  );

  const syncStatus: SyncStatus = !isOnline
    ? 'OFFLINE'
    : pollingEnabled
      ? 'LIVE'
      : 'DIHENTIKAN';

  // 6. Direct Public Google Sheets Sync Engine (reads Respons Form & Master Karyawan incl. Row 1)
  const syncFromGoogleSheets = useCallback(
    async (
      manual = false,
      overrideUrls?: {responsesSheetUrl: string; masterSheetUrl: string},
    ) => {
      if (!navigator.onLine) {
        if (manual) showToast('info', 'Perangkat sedang offline. Menampilkan data cache lokal.');
        return;
      }
      if (syncInFlightRef.current && !manual) return;

      const responsesUrl = overrideUrls?.responsesSheetUrl ?? settings.responsesSheetUrl;
      const masterUrl = overrideUrls?.masterSheetUrl ?? settings.masterSheetUrl;

      const hasResponsesUrl = Boolean(extractSpreadsheetId(responsesUrl));
      const hasMasterUrl = Boolean(extractSpreadsheetId(masterUrl));

      if (!hasResponsesUrl && !hasMasterUrl) {
        if (manual) {
          showToast(
            'info',
            'URL Google Sheets belum diisi. Gunakan menu Pengaturan untuk menghubungkan spreadsheet.',
          );
        }
        return;
      }

      syncInFlightRef.current = true;
      setIsSyncing(true);

      const token = getAccessToken();
      let syncedResponsesCount: number | null = null;
      let syncedMasterCount: number | null = null;
      const errors: string[] = [];

      try {
        if (hasResponsesUrl) {
          try {
            const res = await readGoogleSheetRows(responsesUrl, token);
            const parsedResponses = parseRowsToFormResponses(res.rows);
            const syncedAt = await saveFormResponsesCache(parsedResponses);
            setFormResponses(parsedResponses);
            setLastSyncedAt(syncedAt);
            syncedResponsesCount = parsedResponses.length;
          } catch (err) {
            errors.push(
              `Respons Form: ${err instanceof Error ? err.message : 'gagal dibaca'}`,
            );
          }
        }

        if (hasMasterUrl) {
          try {
            const res = await readGoogleSheetRows(masterUrl, token);
            const parsedEmployees = parseRowsToEmployees(res.rows);
            const syncedAt = await saveEmployeesCache(parsedEmployees, res.rows);
            setEmployees(parsedEmployees);
            setLastSyncedAt(syncedAt);
            syncedMasterCount = parsedEmployees.length;
          } catch (err) {
            errors.push(
              `Master Karyawan: ${err instanceof Error ? err.message : 'gagal dibaca'}`,
            );
          }
        }

        if (manual) {
          if (errors.length === 0) {
            const parts: string[] = [];
            if (syncedMasterCount !== null) parts.push(`${syncedMasterCount} master karyawan`);
            if (syncedResponsesCount !== null) parts.push(`${syncedResponsesCount} respons form`);
            showToast(
              'success',
              `Sinkronisasi Google Sheets berhasil (${parts.join(' · ')}).`,
            );
          } else if (syncedMasterCount !== null || syncedResponsesCount !== null) {
            showToast('error', `Sinkronisasi sebagian selesai. ${errors.join(' | ')}`);
          } else {
            showToast('error', errors.join(' | '));
          }
        }
      } finally {
        syncInFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [settings.responsesSheetUrl, settings.masterSheetUrl, showToast],
  );

  // 7. Non-Owner Upload Request Subscription (tracks approval & refreshes Master on auto-upload)
  useEffect(() => {
    if (!user || isOwner || !isApprovedMember) return;

    const unsub = subscribeSheetWriteRequests(
      user,
      false,
      (list) => {
        setSheetWriteRequests(list);
        const accepted = list.filter((r) => r.status === 'ACCEPTED');
        if (userUploadNotifsBootstrappedRef.current) {
          let newlyAccepted = false;
          for (const req of accepted) {
            if (!prevUserAcceptedIdsRef.current.has(req.id)) {
              newlyAccepted = true;
              showToast(
                'success',
                `File ${req.fileName} disetujui oleh ${OWNER_EMAIL} dan otomatis diunggah ke Google Sheets.`,
              );
            }
          }
          if (newlyAccepted && navigator.onLine) {
            void syncFromGoogleSheets(false);
          }
        }
        prevUserAcceptedIdsRef.current = new Set(accepted.map((r) => r.id));
        userUploadNotifsBootstrappedRef.current = true;
      },
      () => {
        // Logged by handleFirestoreError
      },
    );

    return () => unsub();
  }, [user, isOwner, isApprovedMember, showToast, syncFromGoogleSheets]);

  // 8. Automatic background polling interval (only after authenticated & approved)
  useEffect(() => {
    if (!isApprovedMember || !isOnline || !pollingEnabled || !cacheLoaded) return;
    const hasAnySheet =
      Boolean(extractSpreadsheetId(settings.responsesSheetUrl)) ||
      Boolean(extractSpreadsheetId(settings.masterSheetUrl));
    if (!hasAnySheet) return;

    void syncFromGoogleSheets(false);
    const intervalId = window.setInterval(() => {
      void syncFromGoogleSheets(false);
    }, settings.pollingIntervalSec * 1000);

    return () => window.clearInterval(intervalId);
  }, [
    isApprovedMember,
    isOnline,
    pollingEnabled,
    cacheLoaded,
    settings.pollingIntervalSec,
    settings.responsesSheetUrl,
    settings.masterSheetUrl,
    syncFromGoogleSheets,
  ]);

  // Auth Handlers
  const handleSignIn = async (emailHint: string, requestNote: string) => {
    setAuthBusy(true);
    setAuthError(null);
    pendingLoginNoteRef.current = requestNote;
    try {
      const hintLower = emailHint.toLowerCase();
      const shouldRequestSheets = !hintLower || hintLower === OWNER_EMAIL;
      const res = await googleSignIn({
        loginHintEmail: emailHint || undefined,
        requestSheetsScope: shouldRequestSheets,
      });
      setUser(res.user);
      setHasSheetsWriteAuth(Boolean(res.accessToken));
      setAuthReady(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.';
      setAuthError(
        msg.includes('popup-closed-by-user')
          ? 'Jendela login ditutup sebelum selesai. Silakan coba lagi.'
          : msg,
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignUpNonGmail = async (params: {
    email: string;
    password: string;
    requestNote: string;
  }) => {
    setAuthBusy(true);
    setAuthError(null);
    pendingLoginNoteRef.current = params.requestNote;
    try {
      const res = await emailPasswordSignUp({
        email: params.email,
        password: params.password,
        displayName: params.requestNote || params.email.split('@')[0],
      });
      setUser(res.user);
      setHasSheetsWriteAuth(false);
      setAuthReady(true);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal mendaftarkan alamat email.',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignInNonGmail = async (params: {email: string; password: string}) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await emailPasswordSignIn({
        email: params.email,
        password: params.password,
      });
      setUser(res.user);
      setHasSheetsWriteAuth(false);
      setAuthReady(true);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal masuk dengan email dan kata sandi.',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResubmitAccess = async (requestNote: string) => {
    if (!user) return;
    setAuthError(null);
    try {
      await resubmitUserAccessRequest({user, requestNote});
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal mengajukan ulang permintaan akses.',
      );
    }
  };

  const handleLogout = async () => {
    await logoutUser();
    setUser(null);
    setHasSheetsWriteAuth(false);
    setMyAccessRequest(null);
    setActiveTab('peta');
    showToast('info', 'Anda telah keluar dari aplikasi.');
  };

  // Obtain / refresh in-memory Google Sheets write token for Owner actions
  const ensureSheetsWriteToken = useCallback(
    async (forceConsent = false): Promise<string> => {
      const existing = getAccessToken();
      if (existing && !forceConsent) {
        return existing;
      }
      const res = await googleSignIn({
        forceConsent,
        loginHintEmail: user?.email ?? OWNER_EMAIL,
        requestSheetsScope: true,
      });
      setUser(res.user);
      setHasSheetsWriteAuth(Boolean(res.accessToken));
      if (!res.accessToken) {
        throw new Error(
          'Izin akses tulis Google Sheets belum diberikan. Silakan setujui izin Google Sheets saat login.',
        );
      }
      return res.accessToken;
    },
    [user?.email],
  );

  const handleReauthorizeSheets = async () => {
    try {
      await ensureSheetsWriteToken(true);
      showToast('success', 'Otorisasi tulis/reset Google Sheets API v4 berhasil diaktifkan.');
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Gagal otorisasi Google Sheets.',
      );
    }
  };

  // Owner Approval Handlers
  const handleApproveUserAccess = async (req: UserAccessRequestDoc, note: string) => {
    if (!user?.email || !isOwner) return;
    setBusyApprovalId(req.id);
    try {
      await updateUserAccessStatus({
        targetUid: req.uid,
        status: 'APPROVED',
        ownerEmail: user.email,
        reviewNote: note,
      });
      showToast('success', `Akses untuk ${req.email} telah disetujui.`);
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Gagal menyetujui akses pengguna.',
      );
    } finally {
      setBusyApprovalId(null);
    }
  };

  const handleRejectUserAccess = async (req: UserAccessRequestDoc, note: string) => {
    if (!user?.email || !isOwner) return;
    setBusyApprovalId(req.id);
    try {
      await updateUserAccessStatus({
        targetUid: req.uid,
        status: 'REJECTED',
        ownerEmail: user.email,
        reviewNote: note || 'Permintaan akses tidak disetujui.',
      });
      showToast('info', `Permintaan akses ${req.email} ditolak.`);
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Gagal menolak akses pengguna.',
      );
    } finally {
      setBusyApprovalId(null);
    }
  };

  const handleRequestApproveSheetUpload = (req: SheetWriteRequestDoc, note: string) => {
    if (!user?.email || !isOwner) return;
    const targetSheet = req.spreadsheetId || settings.masterSheetUrl;
    setConfirmAction({
      title: 'Approve & Unggah Otomatis ke Google Sheets?',
      description:
        'Menyetujui permintaan ini akan menghapus isi lama Google Sheets Master Karyawan lalu menulis ulang seluruh baris dari file yang dikirim pengguna secara otomatis.',
      details: [
        `File: ${req.fileName} (${req.detectedFormat.toUpperCase()})`,
        `Pengirim: ${req.uploaderEmail}`,
        `Dimensi Data: ${req.rowCount} baris × ${req.columnCount} kolom (termasuk Row 1)`,
        `Target Spreadsheet: ${targetSheet}`,
      ],
      confirmLabel: 'Ya, Approve & Unggah',
      tone: 'safe',
      run: async () => {
        setBusyApprovalId(req.id);
        try {
          const token = await ensureSheetsWriteToken(false);
          const matrix = decodeRequestRowsToMatrix(req.rows);
          const writeRes = await clearAndRewriteGoogleSheet(targetSheet, token, matrix);
          await updateSheetWriteRequestStatus({
            requestId: req.id,
            status: 'ACCEPTED',
            approverEmail: user.email!,
            reviewNote:
              note.trim() ||
              `Disetujui & diunggah otomatis (${writeRes.updatedRows} baris ke ${writeRes.sheetTitle}).`,
          });
          const parsedEmployees = parseRowsToEmployees(matrix);
          const syncedAt = await saveEmployeesCache(parsedEmployees, matrix);
          setEmployees(parsedEmployees);
          setLastSyncedAt(syncedAt);
          showToast(
            'success',
            `${req.fileName} berhasil disetujui dan diunggah otomatis (${writeRes.updatedRows} baris ke Google Sheets).`,
          );
        } finally {
          setBusyApprovalId(null);
        }
      },
    });
  };

  const handleRejectSheetUpload = async (req: SheetWriteRequestDoc, note: string) => {
    if (!user?.email || !isOwner) return;
    setBusyApprovalId(req.id);
    try {
      await updateSheetWriteRequestStatus({
        requestId: req.id,
        status: 'REJECTED',
        approverEmail: user.email,
        reviewNote: note.trim() || 'Permintaan unggah ditolak oleh pemilik.',
      });
      showToast('info', `Permintaan unggah ${req.fileName} ditolak.`);
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Gagal menolak permintaan unggah.',
      );
    } finally {
      setBusyApprovalId(null);
    }
  };

  // Operational Handlers
  const handleChangeInterval = async (sec: PollingIntervalSec) => {
    const next = {...settings, pollingIntervalSec: sec};
    setSettings(next);
    await saveSettingsCache(next);
  };

  const handleSaveSettings = async (next: AppSettings) => {
    if (!isOwner) return;
    setSettings(next);
    await saveSettingsCache(next);
    showToast('success', 'Pengaturan disimpan permanen di cache lokal.');
    if (navigator.onLine && pollingEnabled) {
      void syncFromGoogleSheets(false, {
        responsesSheetUrl: next.responsesSheetUrl,
        masterSheetUrl: next.masterSheetUrl,
      });
    }
  };

  const handleSaveOfflineCheckin = async (record: CheckinRecord) => {
    const updatedList = await upsertOfflineCheckin(record);
    setOfflineCheckins(updatedList);
    setLastSyncedAt(new Date().toISOString());
    showToast('success', `Check-in ${record.employeeName} tersimpan (anti-duplikasi aktif).`);
  };

  const handleDeleteOfflineEntry = async (id: string) => {
    const updated = await deleteOfflineCheckin(id);
    setOfflineCheckins(updated);
    showToast('info', 'Catatan offline dihapus dari cache lokal.');
  };

  // Peta page Reset button: clear ALL local caches then immediately pull fresh from both Google Sheets
  const handleRequestResetAndResync = () => {
    setConfirmAction({
      title: 'Reset & Sinkronisasi Ulang Google Sheets?',
      description:
        'Seluruh cache lokal (Master Karyawan, Respons Form, dan Check-in Offline) akan dibersihkan lalu aplikasi langsung menarik ulang data terbaru dari kedua URL Google Sheets sesuai menu Pengaturan.',
      details: [
        `Master Karyawan saat ini: ${employees.length} orang`,
        `Respons Google Sheets saat ini: ${formResponses.length} baris`,
        `Check-in Offline saat ini: ${offlineCheckins.length} baris`,
      ],
      confirmLabel: 'Reset & Sinkron Ulang',
      tone: 'danger',
      run: async () => {
        await clearAllDataCachesForResync();
        setEmployees([]);
        setFormResponses([]);
        setOfflineCheckins([]);
        setLastSyncedAt(null);
        if (navigator.onLine) {
          await syncFromGoogleSheets(true);
        } else {
          showToast(
            'info',
            'Seluruh cache lokal telah dibersihkan. Sinkronisasi Google Sheets akan berjalan saat kembali online.',
          );
        }
      },
    });
  };

  const handleRequestResetSession = () => {
    setConfirmAction({
      title: 'Reset Sesi Evakuasi Lokal?',
      description:
        'Tindakan ini akan menghapus seluruh data kehadiran respons lokal dan check-in offline lapangan di perangkat ini untuk memulai sesi evakuasi baru. Data Google Sheets dan Master Karyawan tidak diubah.',
      details: [
        `Respons Form tersimpan lokal: ${formResponses.length} baris`,
        `Check-in Offline tersimpan lokal: ${offlineCheckins.length} baris`,
        `Master Karyawan (dipertahankan): ${employees.length} orang`,
      ],
      confirmLabel: 'Ya, Reset Sesi Lokal',
      tone: 'danger',
      run: async () => {
        const syncedAt = await resetEvacuationSessionCache();
        setFormResponses([]);
        setOfflineCheckins([]);
        setLastSyncedAt(syncedAt);
        showToast('success', 'Sesi evakuasi lokal berhasil direset.');
      },
    });
  };

  // Owner Settings: Reset Response (deletes Google Sheets Respons Form rows 2..N + local cache)
  const handleRequestResetResponse = () => {
    if (!isOwner) return;
    setConfirmAction({
      title: 'Reset Response Google Sheets & Sesi?',
      description:
        'Tindakan ini akan menghapus SELURUH baris data respons (Row 2 ke bawah, header Row 1 dipertahankan) di Google Sheets Respons Form sekaligus membersihkan cache respons & check-in lokal. Tindakan pada Google Sheets tidak dapat dibatalkan.',
      details: [
        `Google Sheets Respons: ${settings.responsesSheetUrl}`,
        `Google Form terkait: ${DEFAULT_GOOGLE_FORM_RESPONSE_URL}`,
        `Baris respons lokal saat ini: ${formResponses.length} baris`,
        'Catatan: Untuk mengosongkan ringkasan respons internal Google Form, buka link Google Form secara terpisah.',
      ],
      confirmLabel: 'Ya, Hapus Semua Response',
      tone: 'danger',
      run: async () => {
        const token = await ensureSheetsWriteToken(false);
        const result = await clearGoogleSheetResponseRows(settings.responsesSheetUrl, token);
        const syncedAt = await resetEvacuationSessionCache();
        setFormResponses([]);
        setOfflineCheckins([]);
        setLastSyncedAt(syncedAt);
        showToast(
          'success',
          `Reset Response selesai: ${result.clearedRowCount} baris respons di sheet "${result.sheetTitle}" dihapus & cache lokal dibersihkan.`,
        );
      },
    });
  };

  const handleRestoreCsvSeed = async () => {
    const restored = await restoreSeedEmployeesFromCsv();
    setEmployees(restored.employees);
    setLastSyncedAt(restored.syncedAt);
    showToast(
      'success',
      `Data Master Karyawan offline (${restored.employees.length} orang) berhasil dimuat.`,
    );
  };

  // CSV / XLS / XLSX Upload Handler (Owner direct with confirmation vs Non-Owner approval queue)
  const handleSpreadsheetParsed = async (parsed: ParsedSpreadsheetFile) => {
    if (!user) return;
    const masterSpreadsheetId = extractSpreadsheetId(settings.masterSheetUrl);

    if (!isOwner) {
      if (!navigator.onLine) {
        throw new Error(
          'Koneksi internet diperlukan untuk mengirim permintaan approval unggahan file ke pemilik aplikasi.',
        );
      }
      if (!masterSpreadsheetId) {
        throw new Error(
          'URL Google Sheets Master Karyawan belum dikonfigurasi oleh pemilik aplikasi.',
        );
      }
      await createSheetWriteRequest({
        user,
        rows: parsed.rows,
        fileName: parsed.fileName,
        detectedFormat: parsed.detectedFormat,
        spreadsheetId: masterSpreadsheetId,
      });
      showToast(
        'info',
        `Permintaan unggah ${parsed.fileName} (${parsed.rowCount} baris) telah dikirim ke ${OWNER_EMAIL} untuk approval.`,
      );
      return;
    }

    // Owner flow: if online and Master Sheet URL exists, confirm overwrite to Google Sheets Master
    if (masterSpreadsheetId && navigator.onLine) {
      setConfirmAction({
        title: 'Unggah & Timpa Google Sheets Master Karyawan?',
        description:
          'Sebagai Owner, seluruh baris pada Google Sheets Master Karyawan akan diperbarui dengan isi file ini (termasuk Row 1) sekaligus menyegarkan cache lokal.',
        details: [
          `File: ${parsed.fileName} (${parsed.detectedFormat.toUpperCase()})`,
          `Total Baris: ${parsed.rowCount} baris × ${parsed.columnCount} kolom`,
          `Karyawan Unik Terdeteksi: ${parsed.employees.length} orang`,
          `Spreadsheet ID: ${masterSpreadsheetId}`,
        ],
        confirmLabel: 'Ya, Unggah ke Google Sheets',
        tone: 'primary',
        run: async () => {
          const token = await ensureSheetsWriteToken(false);
          const writeRes = await clearAndRewriteGoogleSheet(
            settings.masterSheetUrl,
            token,
            parsed.rows,
          );
          const syncedAt = await saveEmployeesCache(parsed.employees, parsed.rows);
          setEmployees(parsed.employees);
          setLastSyncedAt(syncedAt);
          showToast(
            'success',
            `Master Karyawan berhasil diunggah (${writeRes.updatedRows} baris ke ${writeRes.sheetTitle}).`,
          );
        },
      });
      return;
    }

    // Offline fallback for Owner: save to local IndexedDB cache
    const syncedAt = await saveEmployeesCache(parsed.employees, parsed.rows);
    setEmployees(parsed.employees);
    setLastSyncedAt(syncedAt);
    showToast(
      'success',
      `Cache lokal Master Karyawan diperbarui (${parsed.employees.length} karyawan dari ${parsed.fileName}).`,
    );
  };

  const executeConfirmAction = async () => {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      await confirmAction.run();
      setConfirmAction(null);
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Operasi gagal dijalankan.',
      );
      setConfirmAction(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  // Gate entire workspace until authenticated and approved by owner igiqaqc@gmail.com
  if (!authReady || !user || !isApprovedMember) {
    return (
      <AuthGate
        user={user}
        authReady={authReady}
        accessLoading={accessLoading}
        accessRequest={myAccessRequest}
        isOnline={isOnline}
        authBusy={authBusy}
        authError={authError}
        cachedEmployeeCount={employees.length}
        onSignInGoogle={handleSignIn}
        onSignUpNonGmail={handleSignUpNonGmail}
        onSignInNonGmail={handleSignInNonGmail}
        onResubmit={handleResubmitAccess}
        onLogout={handleLogout}
      />
    );
  }

  const userEmail = user.email ?? 'pengguna';

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <AdaptiveNav
        activeTab={activeTab}
        isOwner={isOwner}
        userEmail={userEmail}
        absentCount={snapshot.absentCount}
        uniqueLogCount={snapshot.uniqueEvacuationCount}
        pendingApprovalCount={totalPendingApprovals}
        onSelectTab={setActiveTab}
        onOpenUniqueLog={() => setUniqueLogOpen(true)}
        onOpenFieldCheckin={() => {
          setCheckinPrefillName('');
          setCheckinModalOpen(true);
        }}
        onLogout={() => void handleLogout()}
      />

      <div className="min-w-0 min-h-screen flex flex-col md:pl-64">
        <CommandHeader
          userEmail={userEmail}
          isOwner={isOwner}
          pendingApprovalCount={totalPendingApprovals}
          syncStatus={syncStatus}
          isSyncing={isSyncing}
          isOnline={isOnline}
          lastSyncedAt={lastSyncedAt}
          pollingIntervalSec={settings.pollingIntervalSec}
          onChangeInterval={(sec) => void handleChangeInterval(sec)}
          onTogglePolling={() => setPollingEnabled((v) => !v)}
          onManualSync={() => void syncFromGoogleSheets(true)}
          onRequestResetAndResync={handleRequestResetAndResync}
          onOpenFieldCheckin={() => {
            setCheckinPrefillName('');
            setCheckinModalOpen(true);
          }}
          onOpenApproval={() => setActiveTab('approval')}
          onLogout={() => void handleLogout()}
        />

        <main className="flex-1 p-4 lg:p-6 pb-24 md:pb-8 max-w-7xl w-full mx-auto space-y-5">
          {isOwner && (
            <ApprovalNotificationBanner
              pendingAccessCount={pendingAccessCount}
              pendingUploadCount={pendingUploadCount}
              isOnApprovalTab={activeTab === 'approval'}
              browserNotifPermission={browserNotifPermission}
              onOpenApprovalTab={() => setActiveTab('approval')}
              onRequestBrowserNotification={handleRequestBrowserNotification}
            />
          )}

          {activeTab === 'peta' && (
            <DashboardView
              snapshot={snapshot}
              onJumpToAbsentEmployees={() => {
                setEmployeeFilter('absent');
                setActiveTab('karyawan');
              }}
              onOpenUniqueLog={() => setUniqueLogOpen(true)}
              onExportPdf={() => {
                exportManagementReportPdf(snapshot);
                showToast('success', 'Laporan PDF berhasil diunduh.');
              }}
              onExportExcel={() => {
                exportManagementReportExcel(snapshot);
                showToast('success', 'Laporan Excel (.xlsx) berhasil diunduh.');
              }}
            />
          )}

          {activeTab === 'karyawan' && (
            <EmployeesView
              isOwner={isOwner}
              hasMasterSheetUrl={Boolean(extractSpreadsheetId(settings.masterSheetUrl))}
              userUploadRequests={sheetWriteRequests}
              snapshot={snapshot}
              statusFilter={employeeFilter}
              onChangeFilter={setEmployeeFilter}
              onQuickCheckinEmployee={(name) => {
                setCheckinPrefillName(name);
                setCheckinModalOpen(true);
              }}
              onFileParsed={handleSpreadsheetParsed}
            />
          )}

          {activeTab === 'approval' && isOwner && (
            <ApprovalView
              accessRequests={allAccessRequests}
              sheetRequests={sheetWriteRequests}
              browserNotifPermission={browserNotifPermission}
              busyActionId={busyApprovalId}
              onRequestBrowserNotification={handleRequestBrowserNotification}
              onApproveUserAccess={handleApproveUserAccess}
              onRejectUserAccess={handleRejectUserAccess}
              onApproveSheetUpload={handleRequestApproveSheetUpload}
              onRejectSheetUpload={handleRejectSheetUpload}
            />
          )}

          {activeTab === 'pengaturan' && isOwner && (
            <SettingsView
              userEmail={userEmail}
              hasSheetsWriteAuth={hasSheetsWriteAuth}
              isOnline={isOnline}
              settings={settings}
              lastSyncedAt={lastSyncedAt}
              snapshot={snapshot}
              offlineCheckinCount={offlineCheckins.length}
              formResponseCount={formResponses.length}
              onSaveSettings={handleSaveSettings}
              onRestoreCsvSeed={handleRestoreCsvSeed}
              onOpenUniqueLog={() => setUniqueLogOpen(true)}
              onExportPdf={() => {
                exportManagementReportPdf(snapshot);
                showToast('success', 'Laporan PDF berhasil diunduh.');
              }}
              onExportExcel={() => {
                exportManagementReportExcel(snapshot);
                showToast('success', 'Laporan Excel (.xlsx) berhasil diunduh.');
              }}
              onRequestResetSession={handleRequestResetSession}
              onRequestResetResponse={handleRequestResetResponse}
              onReauthorizeSheets={handleReauthorizeSheets}
              onLogout={handleLogout}
            />
          )}
        </main>

        <footer className="hidden md:flex items-center justify-between gap-4 px-6 py-3 bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#7DD3FC] border-t border-blue-900/40 text-xs">
          <div className="font-semibold text-white">
            Data Evakuasi · Pusat Komando Lapangan
          </div>
          <div className="font-mono text-[11px] text-slate-950 font-semibold bg-white/80 px-2.5 py-1 rounded-md tabular-nums">
            {userEmail} · {isOwner ? 'Owner Program' : 'Pengguna Disetujui'}
          </div>
        </footer>
      </div>

      {/* Offline Field Check-in Modal */}
      <FieldCheckinModal
        open={checkinModalOpen}
        initialEmployeeName={checkinPrefillName}
        employees={employees}
        absentNames={absentNamesSet}
        availableLocations={snapshot.availableLocationNames}
        recorderEmail={userEmail}
        onSaveCheckin={handleSaveOfflineCheckin}
        onClose={() => setCheckinModalOpen(false)}
      />

      {/* Unique Data Log Modal */}
      <UniqueLogModal
        open={uniqueLogOpen}
        uniqueCheckins={snapshot.uniqueCheckins}
        onDeleteOfflineEntry={handleDeleteOfflineEntry}
        onClose={() => setUniqueLogOpen(false)}
      />

      {/* Explicit Confirmation Modal for Reset, Write & Approval Actions */}
      <ConfirmModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title ?? ''}
        description={confirmAction?.description ?? ''}
        details={confirmAction?.details}
        confirmLabel={confirmAction?.confirmLabel ?? 'Konfirmasi'}
        tone={confirmAction?.tone ?? 'danger'}
        isLoading={confirmBusy}
        onConfirm={() => void executeConfirmAction()}
        onCancel={() => {
          if (!confirmBusy) setConfirmAction(null);
        }}
      />

      {/* Non-intrusive Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 md:bottom-6 right-4 z-50 max-w-md px-4 py-3 rounded-xl shadow-lg border text-xs font-semibold ${
            toast.tone === 'error'
              ? 'bg-red-700 text-white border-red-800'
              : toast.tone === 'success'
                ? 'bg-emerald-800 text-white border-emerald-900'
                : 'bg-slate-900 text-white border-slate-800'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <EvacuationAppContent />
    </ErrorBoundary>
  );
}
