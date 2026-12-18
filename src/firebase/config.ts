import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User as FirebaseUser
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  updateDoc
} from 'firebase/firestore';
import { UserProfile } from '../types';
import { googleAccountPhoto, resolveProfilePhoto } from '../utils/profilePhoto';

import firebaseConfig from '../../firebase-applet-config.json';

// The Firebase-hosted handler is registered with this project's Google OAuth client.
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account'
});

const pendingGoogleRedirect = 'uu_google_redirect';
let redirectResult: Promise<AuthErrorInfo | null> | undefined;

// Desktop Firebase loads its helper iframe lazily before window.open(). On a
// slow connection that can consume the browser's entire click activation.
// Warm the same resolver that Firebase already starts early on mobile. The
// optional hook is an SDK implementation detail, never required for sign-in.
export function prepareGoogleSignIn() {
  if (isInAppBrowser() || auth.currentUser) return;
  const resolver = (auth as typeof auth & {
    _popupRedirectResolver?: { _initialize?: (instance: typeof auth) => Promise<unknown> };
  })._popupRedirectResolver;
  void resolver?._initialize?.(auth).catch(() => {});
}

export function finishGoogleRedirect() {
  return redirectResult ??= (async (): Promise<AuthErrorInfo | null> => {
    let pending = false;
    try { pending = sessionStorage.getItem(pendingGoogleRedirect) === '1'; } catch {}
    try {
      const result = await getRedirectResult(auth);
      if (pending && !result && !auth.currentUser) {
        return {
          category: 'blocked', code: 'auth/redirect-incomplete',
          title: 'Google sign-in did not finish',
          message: 'Try signing in again using the Google window. Allow popups for this site if your browser asks.'
        };
      }
      return null;
    } catch (error) {
      return mapFirebaseAuthError(error);
    } finally {
      try { sessionStorage.removeItem(pendingGoogleRedirect); } catch {}
    }
  })();
}

export type AuthErrorCategory =
  | 'blocked'
  | 'network'
  | 'unauthorized-domain'
  | 'in-app-browser'
  | 'cookies-disabled'
  | 'generic';

export interface AuthErrorInfo {
  code: string;
  category: AuthErrorCategory;
  title: string;
  message: string;
  hostname?: string;
}

/**
 * Detects embedded / in-app WebView browsers (Facebook, Instagram, Line,
 * Telegram, Messenger, Android `; wv)`, iOS WebView) where Google blocks OAuth.
 */
export function isInAppBrowser(userAgent?: string): boolean {
  if (typeof window === 'undefined' && !userAgent) return false;
  const ua = userAgent || navigator.userAgent || navigator.vendor || (window as any).opera || '';

  const knownInApp = /FBAN|FBAV|FB_IAB|FB4A|FBSS|FBIOS|Instagram|Line\/|Line\b|Telegram|Messenger|Twitter|MicroMessenger|Snapchat|TikTok|Bytedance|musical_ly|WhatsApp|;\s*wv\)|\bwv\b/i;
  if (knownInApp.test(ua)) return true;

  // iOS WebView has AppleWebKit without standard Safari / CriOS / FxiOS / EdgiOS
  const isIOS = /(iPhone|iPod|iPad)/i.test(ua);
  const standalone = typeof navigator !== 'undefined' && (navigator as Navigator & { standalone?: boolean }).standalone;
  if (isIOS && !standalone && /AppleWebKit/i.test(ua) && !/Safari|CriOS|FxiOS|EdgiOS/i.test(ua)) {
    return true;
  }

  return false;
}

/**
 * Maps Firebase Auth error codes to user-friendly messages and logs the real code.
 */
export function mapFirebaseAuthError(err: any): AuthErrorInfo | null {
  const code: string = err?.code || 'auth/unknown';
  console.error('[Firebase Auth Error]', code);

  // User intentionally dismissed popup — do nothing
  if (code === 'auth/popup-closed-by-user' || code === 'auth/user-cancelled') {
    return null;
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      category: 'blocked',
      title: 'Sign-In Popup Was Blocked',
      message:
        'Your browser blocked the Google sign-in window. Allow popups for this site, then tap Retry.'
    };
  }

  if (code === 'auth/network-request-failed' || code === 'auth/timeout') {
    return {
      code,
      category: 'network',
      title: 'Network Connection Issue',
      message:
        'Could not reach Google servers to complete sign-in. Please check your internet connection and tap Retry.'
    };
  }

  if (code === 'auth/unauthorized-domain') {
    const hostname = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      code,
      category: 'unauthorized-domain',
      title: 'Domain Not Authorized',
      message: `Firebase Authentication does not yet authorize "${hostname}". Add this domain in Firebase Console -> Authentication -> Authorized domains, then tap Retry.`,
      hostname
    };
  }

  if (
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/missing-initial-state' ||
    code === 'auth/cookie-not-found' ||
    code === 'auth/operation-not-supported-in-this-environment'
  ) {
    return {
      code,
      category: 'cookies-disabled',
      title: 'Browser Cookies or Storage Disabled',
      message:
        'Google sign-in requires browser cookies and storage to be enabled (not blocked by strict tracking prevention or private mode). Enable cookies/site data and tap Retry.'
    };
  }

  return {
    code,
    category: 'generic',
    title: 'Google Sign-In Failed',
    message: `Could not complete sign-in (${code}). Please tap Retry.`
  };
}

export type SignInActionResult =
  | { status: 'in-app-browser' }
  | { status: 'redirecting' }
  | { status: 'signed-in'; user: FirebaseUser }
  | { status: 'cancelled' }
  | { status: 'error'; error: AuthErrorInfo };

/**
 * MUST be invoked directly and synchronously inside a user click handler
 * with NO preceding `await` so desktop popups are never blocked as unprompted.
 */
export function startGoogleSignIn(): Promise<SignInActionResult> {
  if (isInAppBrowser()) {
    return Promise.resolve({ status: 'in-app-browser' });
  }

  // Open directly from the click so mobile and desktop browsers retain user activation.
  return signInWithPopup(auth, googleProvider)
    .then((cred) => ({ status: 'signed-in' as const, user: cred.user }))
    .catch(async (err) => {
      if (err?.code === 'auth/popup-blocked') {
        try {
          try { sessionStorage.setItem(pendingGoogleRedirect, '1'); } catch {}
          await signInWithRedirect(auth, googleProvider);
          return { status: 'redirecting' as const };
        } catch (redirectError) {
          try { sessionStorage.removeItem(pendingGoogleRedirect); } catch {}
          err = redirectError;
        }
      }
      const mapped = mapFirebaseAuthError(err);
      if (!mapped) return { status: 'cancelled' as const };
      return { status: 'error' as const, error: mapped };
    });
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

// Safe username generator based on email with non-blocking fallback
export async function generateUniqueUsername(email: string): Promise<string> {
  const base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  const username = base || 'scholar';

  try {
    const q = query(collection(db, 'users'), where('username', '==', username));
    const querySnapshot = await getDocs(q);
    if (querySnapshot.empty) {
      return username;
    }
    return `${username}_${Math.floor(100 + Math.random() * 900)}`;
  } catch (err) {
    console.warn('Could not query username uniqueness, using random suffix:', err);
    return `${username}_${Math.floor(100 + Math.random() * 900)}`;
  }
}

// Resilient user profile synchronizer that retrieves the true profile from Firestore
export async function syncUserProfile(user: FirebaseUser): Promise<UserProfile> {
  const email = user.email || '';
  const isSuperAdmin = email.toLowerCase() === 'mr074770@gmail.com';
  const defaultUsername = isSuperAdmin
    ? 'mahfujur'
    : email.split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'scholar';

  const googleURL = googleAccountPhoto(user);
  const baselineProfile: UserProfile = {
    uid: user.uid,
    email: email,
    username: defaultUsername,
    ...resolveProfilePhoto(googleURL),
    createdAt: new Date().toISOString(),
    role: isSuperAdmin ? 'super_admin' : 'user',
    uploadCount: 0,
    likesReceived: 0
  };

  const userDocRef = doc(db, 'users', user.uid);

  try {
    const userDoc = await getDoc(userDocRef);
    if (userDoc.exists()) {
      const data = userDoc.data() as UserProfile;
      const trueUsername = data.username || defaultUsername;
      const photo = resolveProfilePhoto(googleURL, data);
      if (photo.photoSource === 'google' && googleURL && googleURL !== data.photoURL) {
        // Keep the public profile in sync for other readers of the users collection.
        void updateDoc(userDocRef, photo).catch(() => console.warn('Could not sync Google profile photo.'));
      }

      const merged: UserProfile = {
        ...data,
        uid: user.uid,
        email: email || data.email,
        username: trueUsername,
        ...photo,
        role: isSuperAdmin ? 'super_admin' : data.role || 'user'
      };

      if (isSuperAdmin && (data.role !== 'super_admin' || data.username !== 'mahfujur')) {
        updateDoc(userDocRef, { role: 'super_admin', username: 'mahfujur' }).catch(() => {});
        merged.username = 'mahfujur';
        merged.role = 'super_admin';
      }
      return merged;
    }

    const username = isSuperAdmin ? 'mahfujur' : await generateUniqueUsername(email);
    const newProfile: UserProfile = {
      ...baselineProfile,
      username
    };

    await setDoc(userDocRef, newProfile).catch((writeErr) => {
      console.warn('Could not write user profile to Firestore:', writeErr);
    });

    addDoc(collection(db, 'notifications'), {
      userId: user.uid,
      title: 'Welcome to UU Qn Bank!',
      message: `Thank you for joining. Your username is @${username}.`,
      createdAt: new Date().toISOString(),
      read: false
    }).catch(() => {});

    return newProfile;
  } catch (err) {
    console.warn('Firestore profile lookup failed, continuing with baseline:', err);
    return baselineProfile;
  }
}
