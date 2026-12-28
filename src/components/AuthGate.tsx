import React, {useState} from 'react';
import {User} from 'firebase/auth';
import {
  Clock,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  WifiOff,
} from 'lucide-react';
import {OWNER_EMAIL, UserAccessRequestDoc} from '../types/evacuation';

interface AuthGateProps {
  user: User | null;
  authReady: boolean;
  accessLoading: boolean;
  accessRequest: UserAccessRequestDoc | null;
  isOnline: boolean;
  authBusy: boolean;
  authError: string | null;
  cachedEmployeeCount: number;
  onSignInGoogle: (emailHint: string, requestNote: string) => Promise<void>;
  onSignUpNonGmail: (params: {
    email: string;
    password: string;
    requestNote: string;
  }) => Promise<void>;
  onSignInNonGmail: (params: {email: string; password: string}) => Promise<void>;
  onResubmit: (requestNote: string) => Promise<void>;
  onRetryRequest?: () => Promise<void>;
  onLogout: () => Promise<void>;
}

function formatDateTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const AuthGate: React.FC<AuthGateProps> = ({
  user,
  authReady,
  accessLoading,
  accessRequest,
  isOnline,
  authBusy,
  authError,
  cachedEmployeeCount,
  onSignInGoogle,
  onSignUpNonGmail,
  onSignInNonGmail,
  onResubmit,
  onRetryRequest,
  onLogout,
}) => {
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [noteInput, setNoteInput] = useState('');
  const [nonGmailMode, setNonGmailMode] = useState<'signup' | 'signin'>('signup');
  const [localError, setLocalError] = useState<string | null>(null);
  const [resubmitNote, setResubmitNote] = useState('');
  const [resubmitBusy, setResubmitBusy] = useState(false);
  const [retryBusy, setRetryBusy] = useState(false);

  const handleNonGmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setLocalError('Masukkan alamat email terlebih dahulu.');
      return;
    }
    if (trimmedEmail.toLowerCase() === OWNER_EMAIL) {
      setLocalError(
        'Akun pemilik wajib masuk melalui tombol "Masuk dengan Email Google" di bawah agar hak Owner aktif.',
      );
      return;
    }
    if (nonGmailMode === 'signup' && passwordInput.length < 6) {
      setLocalError('Untuk Sign-up email non-Gmail, masukkan kata sandi minimal 6 karakter.');
      return;
    }
    if (nonGmailMode === 'signin' && !passwordInput) {
      setLocalError('Masukkan kata sandi akun Anda.');
      return;
    }

    if (nonGmailMode === 'signup') {
      await onSignUpNonGmail({
        email: trimmedEmail,
        password: passwordInput,
        requestNote: noteInput.trim(),
      });
    } else {
      await onSignInNonGmail({
        email: trimmedEmail,
        password: passwordInput,
      });
    }
  };

  const handleGoogleClick = async () => {
    setLocalError(null);
    await onSignInGoogle(emailInput.trim(), noteInput.trim());
  };

  const handleResubmitClick = async (e: React.FormEvent) => {
    e.preventDefault();
    setResubmitBusy(true);
    try {
      await onResubmit(resubmitNote.trim());
      setResubmitNote('');
    } finally {
      setResubmitBusy(false);
    }
  };

  if (!authReady || (user && accessLoading)) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-3 shadow-xs">
          <img
            src="/icon.svg"
            alt="Data Evakuasi"
            className="w-12 h-12 rounded-xl border border-slate-200 mx-auto"
          />
          <div className="font-display font-extrabold text-lg text-slate-900">
            Data Evakuasi
          </div>
          <p className="text-xs text-slate-600">
            {user
              ? `Memeriksa status persetujuan akses untuk ${user.email}...`
              : 'Memuat sesi autentikasi...'}
          </p>
          <div className="flex justify-center pt-1">
            <RefreshCw className="w-5 h-5 text-slate-500 animate-spin" />
          </div>
        </div>
      </div>
    );
  }

  // Case 1: User is NOT signed in yet -> First-Time / Email Login & Non-Gmail Sign-up Screen
  if (!user) {
    const displayedError = localError || authError;

    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="p-6 border-b border-blue-900/30 bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#7DD3FC] flex items-center gap-3.5">
            <img
              src="/icon.svg"
              alt="Data Evakuasi"
              className="w-11 h-11 rounded-xl border border-white/40 bg-white shrink-0 shadow-xs"
            />
            <div className="min-w-0">
              <h1 className="font-display font-extrabold text-xl text-white leading-tight">
                Data Evakuasi
              </h1>
              <p className="text-xs text-blue-100 mt-0.5">
                Masuk atau daftar dengan alamat email untuk akses aplikasi
              </p>
            </div>
          </div>

          <form onSubmit={handleNonGmailSubmit} className="p-6 space-y-4">
            {!isOnline && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  Koneksi internet diperlukan untuk verifikasi login pertama kali. Data cache lokal
                  tersimpan: <span className="font-mono font-bold">{cachedEmployeeCount}</span>{' '}
                  karyawan.
                </div>
              </div>
            )}

            {displayedError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
                {displayedError}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="login-email-input"
                className="block text-xs font-bold text-slate-800"
              >
                Alamat Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-email-input"
                  type="email"
                  autoComplete="email"
                  value={emailInput}
                  onChange={(e) => {
                    setEmailInput(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  placeholder="nama@perusahaan.com atau nama@gmail.com"
                  className="w-full pl-9 pr-3.5 py-2.5 min-h-[44px] bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password-input"
                className="block text-xs font-bold text-slate-800"
              >
                Kata Sandi <span className="font-normal text-slate-500">(untuk email bukan Gmail)</span>
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password-input"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={nonGmailMode === 'signup' ? 'new-password' : 'current-password'}
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  placeholder="Minimal 6 karakter"
                  className="w-full pl-9 pr-10 py-2.5 min-h-[44px] bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {nonGmailMode === 'signup' && (
              <div className="space-y-1.5">
                <label
                  htmlFor="login-note-input"
                  className="block text-xs font-bold text-slate-800"
                >
                  Nama / Bagian (opsional untuk pengajuan akses)
                </label>
                <input
                  id="login-note-input"
                  type="text"
                  maxLength={200}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Contoh: Petugas Lapangan / Tim HSE"
                  className="w-full px-3.5 py-2.5 min-h-[42px] bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-700"
                />
              </div>
            )}

            {/* Sign-up button for non-Gmail email users positioned directly ABOVE Google Login */}
            <div className="space-y-2.5 pt-1">
              <button
                type="submit"
                disabled={authBusy || !isOnline}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[46px] bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#2563EB] hover:opacity-95 text-white rounded-xl text-sm font-bold shadow-xs transition-opacity cursor-pointer disabled:opacity-50"
              >
                {nonGmailMode === 'signup' ? (
                  <>
                    <UserPlus className="w-4 h-4 shrink-0" />
                    <span>{authBusy ? 'Memproses Pendaftaran...' : 'Sign-up (Email Bukan Gmail)'}</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4 shrink-0" />
                    <span>{authBusy ? 'Memverifikasi...' : 'Masuk Email Bukan Gmail'}</span>
                  </>
                )}
              </button>

              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setNonGmailMode((m) => (m === 'signup' ? 'signin' : 'signup'));
                    setLocalError(null);
                  }}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                >
                  {nonGmailMode === 'signup'
                    ? 'Sudah pernah Sign-up email non-Gmail? Masuk di sini'
                    : 'Pengguna baru email non-Gmail? Kembali ke Sign-up'}
                </button>
              </div>

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-white px-2.5 text-[11px] font-medium text-slate-500">
                    atau gunakan akun Google
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={authBusy || !isOnline}
                onClick={() => void handleGoogleClick()}
                className="w-full inline-flex items-center justify-center gap-3 px-4 py-3 min-h-[46px] bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  className="w-5 h-5 shrink-0"
                  aria-hidden="true"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>{authBusy ? 'Memverifikasi Email...' : 'Masuk dengan Email Google'}</span>
              </button>
            </div>
          </form>

          <div className="px-6 py-3 bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#7DD3FC] border-t border-blue-900/30 flex items-center justify-between text-[11px] text-white/95">
            <span className="font-semibold">Pusat Komando Evakuasi Lapangan</span>
            <span className="font-mono text-slate-950 font-semibold bg-white/80 px-2 py-0.5 rounded">
              Approval Otomatis
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Case 2: Signed in as non-owner, status === 'REJECTED'
  if (accessRequest?.status === 'REJECTED') {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-6 border-b border-red-200 bg-red-50 flex items-start gap-3">
            <ShieldAlert className="w-6 h-6 text-red-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h1 className="font-display font-extrabold text-lg text-red-900">
                Permintaan Akses Ditolak
              </h1>
              <p className="text-xs text-red-800 mt-0.5 break-all">{user.email}</p>
            </div>
          </div>

          <div className="p-6 space-y-4">
            <p className="text-xs text-slate-700 leading-relaxed">
              Permintaan akses Anda belum disetujui oleh pemilik aplikasi.
            </p>

            {accessRequest.reviewNote && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800">
                <span className="font-bold block text-slate-600 mb-0.5">Catatan Pemilik:</span>
                {accessRequest.reviewNote}
              </div>
            )}

            {authError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed">
                {authError}
              </div>
            )}

            <form onSubmit={handleResubmitClick} className="space-y-3">
              <div className="space-y-1">
                <label
                  htmlFor="resubmit-note"
                  className="block text-xs font-bold text-slate-800"
                >
                  Ajukan Ulang dengan Catatan Tambahan
                </label>
                <input
                  id="resubmit-note"
                  type="text"
                  maxLength={250}
                  value={resubmitNote}
                  onChange={(e) => setResubmitNote(e.target.value)}
                  placeholder="Tuliskan identitas / divisi Anda..."
                  className="w-full px-3.5 py-2.5 min-h-[42px] bg-white border border-slate-300 rounded-lg text-xs text-slate-900"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="submit"
                  disabled={resubmitBusy || !isOnline}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${resubmitBusy ? 'animate-spin' : ''}`} />
                  {resubmitBusy ? 'Mengirim Ulang...' : 'Ajukan Ulang Akses'}
                </button>
                <button
                  type="button"
                  onClick={() => void onLogout()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  Ganti Email
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // Case 3: Signed in as non-owner, PENDING approval from app owner
  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-6 border-b border-blue-900/30 bg-gradient-to-r from-[#0B1F4D] via-[#1E40AF] to-[#7DD3FC] flex items-start gap-3">
          <Clock className="w-6 h-6 text-white shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h1 className="font-display font-extrabold text-lg text-white">
              Menunggu Persetujuan Pemilik
            </h1>
            <p className="text-xs text-blue-100 mt-0.5 break-all">{user.email}</p>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <p className="text-xs text-slate-700 leading-relaxed">
            Permintaan akses pertama kali Anda telah dikirim beserta notifikasi ke pemilik aplikasi.
          </p>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Status</span>
              <span className="inline-flex items-center gap-1.5 font-bold text-amber-800">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                Menunggu Approval
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Nama Akun</span>
              <span className="font-semibold text-slate-800 truncate">
                {accessRequest?.displayName || user.displayName || user.email}
              </span>
            </div>
            {accessRequest?.createdAtMs && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Waktu Permintaan</span>
                <span className="font-mono tabular-nums text-slate-700">
                  {formatDateTime(accessRequest.createdAtMs)}
                </span>
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 leading-relaxed">
            Biarkan halaman ini terbuka. Begitu pemilik aplikasi menyetujui akses Anda, aplikasi
            akan terbuka secara otomatis dan tidak perlu persetujuan lagi pada kunjungan berikutnya.
          </div>

          {authError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 leading-relaxed space-y-2.5">
              <div>{authError}</div>
              {!accessRequest && onRetryRequest && (
                <button
                  type="button"
                  disabled={retryBusy || !isOnline}
                  onClick={() => {
                    setRetryBusy(true);
                    void onRetryRequest().finally(() => setRetryBusy(false));
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[36px] bg-red-700 hover:bg-red-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${retryBusy ? 'animate-spin' : ''}`} />
                  {retryBusy ? 'Mengirim Ulang...' : 'Kirim Ulang Permintaan Akses'}
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => void onLogout()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Keluar / Ganti Alamat Email
          </button>
        </div>
      </div>
    </div>
  );
};
