import {initializeApp} from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  User,
} from 'firebase/auth';
import {doc, getDocFromServer, getFirestore} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: Use the provisioned named Firestore database ID from firebase-applet-config.json
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

// Strict in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let isSigningIn = false;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export function initAuth(
  onUserChange: (user: User | null, token: string | null) => void,
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedAccessToken = null;
      onUserChange(null, null);
      return;
    }
    if (!isSigningIn) {
      onUserChange(user, cachedAccessToken);
    }
  });
}

export async function googleSignIn(options?: {
  forceConsent?: boolean;
  loginHintEmail?: string;
  requestSheetsScope?: boolean;
}): Promise<{user: User; accessToken: string | null}> {
  const forceConsent = Boolean(options?.forceConsent);
  const requestSheetsScope = options?.requestSheetsScope !== false;
  const provider = new GoogleAuthProvider();
  if (requestSheetsScope) {
    provider.addScope(GOOGLE_SHEETS_SCOPE);
  }

  const customParams: Record<string, string> = {};
  if (forceConsent) {
    customParams.prompt = 'consent select_account';
  } else {
    customParams.prompt = 'select_account';
  }
  if (options?.loginHintEmail?.trim()) {
    customParams.login_hint = options.loginHintEmail.trim();
  }
  provider.setCustomParameters(customParams);

  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
    }
    return {
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err: unknown) {
    const code = (err as {code?: string})?.code ?? '';
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'domain-ini';
      throw new Error(
        `Domain "${host}" belum didaftarkan di Firebase Authorized domains. Tambahkan "${host}" di Firebase Console → Authentication → Settings → Authorized domains.`,
      );
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export async function emailPasswordSignUp(options: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{user: User; isExistingAccount: boolean}> {
  const email = options.email.trim();
  const password = options.password;
  const displayName = options.displayName?.trim();

  if (!email || !email.includes('@')) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  if (password.length < 6) {
    throw new Error('Kata sandi minimal 6 karakter.');
  }

  try {
    isSigningIn = true;
    const result = await createUserWithEmailAndPassword(auth, email, password);
    if (displayName) {
      try {
        await updateProfile(result.user, {displayName: displayName.slice(0, 120)});
      } catch {
        // Non-fatal profile display name update
      }
    }
    return {user: result.user, isExistingAccount: false};
  } catch (err: unknown) {
    const code = (err as {code?: string})?.code ?? '';
    if (code === 'auth/email-already-in-use') {
      // Automatically sign in if the user already registered with this email & password
      try {
        const loginRes = await signInWithEmailAndPassword(auth, email, password);
        return {user: loginRes.user, isExistingAccount: true};
      } catch {
        throw new Error(
          'Email ini sudah terdaftar. Gunakan tombol Masuk Email Non-Gmail dengan kata sandi Anda yang benar.',
        );
      }
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Metode pendaftaran Email/Password belum diaktifkan di Firebase Console (Authentication → Sign-in method → aktifkan Email/Password).',
      );
    }
    if (code === 'auth/invalid-email') {
      throw new Error('Format alamat email tidak valid.');
    }
    if (code === 'auth/weak-password') {
      throw new Error('Kata sandi terlalu lemah. Gunakan minimal 6 karakter.');
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export async function emailPasswordSignIn(options: {
  email: string;
  password: string;
}): Promise<{user: User}> {
  const email = options.email.trim();
  const password = options.password;

  if (!email || !email.includes('@')) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  if (!password) {
    throw new Error('Masukkan kata sandi akun Anda.');
  }

  try {
    isSigningIn = true;
    const result = await signInWithEmailAndPassword(auth, email, password);
    return {user: result.user};
  } catch (err: unknown) {
    const code = (err as {code?: string})?.code ?? '';
    if (code === 'auth/operation-not-allowed') {
      throw new Error(
        'Metode masuk Email/Password belum diaktifkan di Firebase Console (Authentication → Sign-in method → aktifkan Email/Password).',
      );
    }
    if (
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/user-not-found'
    ) {
      throw new Error('Email atau kata sandi salah, atau akun belum terdaftar. Gunakan Sign-up terlebih dahulu.');
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export async function logoutUser(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}
