import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  signInAnonymously,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  sendPasswordResetEmail as fbSendPasswordResetEmail,
  type User,
} from 'firebase/auth';
import { auth, db, testConnection } from '../firebase/config';
import firebaseConfig from '../../firebase-applet-config.json';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  checkEnvAdminStatus,
  getEmailDocId,
  hashPasswordSecure,
  verifyEnvAdminPasscode,
  verifyPasswordSecure,
} from '../utils/passwordCrypto';

export const ADMIN_EMAILS = ['r33dbull33@gmail.com'];

export function checkIsAdmin(
  email?: string | null,
  role?: string | null,
  claimedAdminEmail?: string | null
): boolean {
  if (role === 'admin') return true;
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (ADMIN_EMAILS.includes(normalized)) return true;
  if (claimedAdminEmail && normalized === claimedAdminEmail.trim().toLowerCase()) return true;
  return false;
}

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  isAnonymous: boolean;
  photoURL?: string | null;
  isAdmin?: boolean;
  role?: string;
}

export interface AdminClaimStatus {
  loaded: boolean;
  claimed: boolean;
  adminEmail: string | null;
  envAdminConfigured: boolean;
}

interface StoredAccount {
  uid: string;
  email: string;
  displayName: string;
  passwordHash: string;
  createdAt: string;
  role?: string;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  isGuest: boolean;
  isAdmin: boolean;
  adminClaimStatus: AdminClaimStatus;
  loginWithGoogle: () => Promise<'popup' | 'redirect'>;
  loginWithGoogleRedirect: () => Promise<void>;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  registerWithEmail: (email: string, pass: string, registrationCode: string, displayName?: string) => Promise<void>;
  claimAdminAccount: (email: string, pass: string, displayName?: string) => Promise<void>;
  resetPasswordDirect: (email: string, registrationCode: string, newPassword: string) => Promise<{ message: string }>;
  requestPasswordResetEmail: (email: string) => Promise<{ message: string }>;
  resetPasswordWithEmail: (email: string, registrationCode?: string, newPassword?: string) => Promise<{ method: 'firebase_email' | 'direct_reset'; message: string }>;
  logout: () => Promise<void>;
  authError: string | null;
  clearAuthError: () => void;
  verifyRegistrationCode: (code: string) => Promise<boolean>;
}

const LOCAL_ACCOUNTS_KEY = 'thai_hasis_accounts_v1';
const LEGACY_ACCOUNTS_KEY = 'phase6_accounts_v1';
const ACTIVE_SESSION_KEY = 'thai_hasis_active_user_v1';
const LEGACY_SESSION_KEY = 'phase6_active_user_v1';
const ADMIN_CLAIM_LOCAL_KEY = 'thai_hasis_admin_claim_v1';
const GOOGLE_REDIRECT_PENDING_KEY = 'thai_hasis_google_redirect_pending';
const GOOGLE_REDIRECT_FAILED_KEY = 'thai_hasis_google_redirect_failed';

export function formatGoogleAuthError(err: any): string {
  const code = err?.code || '';
  const msg = err?.message || '';
  const host = typeof window !== 'undefined' ? window.location.hostname : 'diese Domain';
  const projectId = firebaseConfig.projectId || 'Firebase';

  if (code === 'auth/popup-closed-by-user') {
    return 'Das Google-Anmeldefenster wurde geschlossen. Bitte tippe erneut auf „Mit Google anmelden“.';
  }
  if (code === 'auth/cancelled-popup-request') {
    return 'Es war bereits ein Google-Anmeldefenster geöffnet. Bitte versuche es noch einmal.';
  }
  if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
    return `Domain nicht autorisiert: „${host}“ muss in deinem Firebase-Projekt (${projectId}) unter „Authentication ➔ Einstellungen ➔ Autorisierte Domains“ eingetragen werden. Tipp: Du kannst dich alternativ direkt mit E-Mail & Passwort anmelden!`;
  }
  if (code === 'auth/popup-blocked') {
    return 'Das Google-Fenster wurde vom Browser/Popup-Blocker blockiert. Bitte erlaube Popups für diese Seite, nutze „Per Weiterleitung versuchen“ oder melde dich per E-Mail an.';
  }
  if (code === 'auth/operation-not-supported-in-this-environment') {
    return 'Google-Popup wird in diesem Browser-Modus nicht direkt unterstützt. Bitte öffne die Seite direkt in Safari/Chrome oder nutze die Weiterleitung / E-Mail-Anmeldung.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google-Anmeldung ist in der Firebase-Konsole noch nicht aktiviert. Bitte aktiviere den Anbieter „Google“ in Firebase Authentication.';
  }
  if (code === 'auth/invalid-api-key' || msg.includes('api-key-not-valid')) {
    return 'Ungültiger Firebase API-Schlüssel. Bitte prüfe die Firebase-Konfiguration oder setze einen gespeicherten Browser-Schlüssel zurück.';
  }
  if (code === 'auth/missing-initial-state' || msg.toLowerCase().includes('missing initial state')) {
    return 'Dein Browser blockiert Cookies/Speicher für die Google-Weiterleitung (häufig bei iOS Safari oder privatem Tab). Bitte erlaube Popups und versuche es direkt oder melde dich per E-Mail an.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Netzwerkfehler: Bitte überprüfe deine Internetverbindung und versuche es erneut.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Für diese E-Mail existiert bereits ein Konto mit einer anderen Anmeldemethode. Bitte melde dich mit E-Mail & Passwort an.';
  }
  if (code === 'auth/user-disabled') {
    return 'Dieses Benutzerkonto wurde deaktiviert.';
  }
  if (code === 'auth/internal-error') {
    return 'Interner Google-Anmeldefehler (z. B. blockierte Drittanbieter-Cookies oder nicht autorisierte Domain). Bitte erlaube Popups oder melde dich per E-Mail an.';
  }
  return msg || 'Google-Anmeldung fehlgeschlagen. Bitte versuche es erneut oder nutze E-Mail & Passwort.';
}

// SHA-256 hash of the required registration code (stored only as hash):
const REGISTRATION_CODE_HASH = '37c9951b34c6841108e527f77a53325ec68e8ec98a07bb6a68e73c1a1436f68d';

export async function checkRegistrationCode(code: string): Promise<boolean> {
  const clean = code.trim();
  if (!clean) return false;

  try {
    // 1. Default system code check (SHA-256)
    const encoder = new TextEncoder();
    const data = encoder.encode(clean);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    if (hashHex.toLowerCase() === REGISTRATION_CODE_HASH) {
      return true;
    }
  } catch {}

  // 2. Check local custom codes
  try {
    const raw = localStorage.getItem('thai_hasis_admin_codes_v1');
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        const found = list.find((c: any) => c.code?.trim().toUpperCase() === clean.toUpperCase() && c.active);
        if (found) return true;
      }
    }
  } catch {}

  // 3. Check Firestore custom codes
  try {
    const { getDoc, doc } = await import('firebase/firestore');
    const snap = await getDoc(doc(db, 'admin_codes', clean.toUpperCase()));
    if (snap.exists() && snap.data()?.active) {
      return true;
    }
  } catch {}

  return false;
}

function getStoredAccounts(): Record<string, StoredAccount> {
  try {
    const data = localStorage.getItem(LOCAL_ACCOUNTS_KEY) || localStorage.getItem(LEGACY_ACCOUNTS_KEY);
    return data ? JSON.parse(data) : {};
  } catch {
    return {};
  }
}

function saveStoredAccounts(accounts: Record<string, StoredAccount>) {
  try {
    localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch (e) {
    console.warn('Failed saving accounts to localStorage:', e);
  }
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [adminClaimStatus, setAdminClaimStatus] = useState<AdminClaimStatus>(() => {
    try {
      const localClaim = localStorage.getItem(ADMIN_CLAIM_LOCAL_KEY);
      if (localClaim) {
        const parsed = JSON.parse(localClaim);
        if (parsed?.claimed) {
          return {
            loaded: false,
            claimed: true,
            adminEmail: parsed.adminEmail || null,
            envAdminConfigured: false,
          };
        }
      }
    } catch {}
    return {
      loaded: false,
      claimed: false,
      adminEmail: null,
      envAdminConfigured: false,
    };
  });

  const [user, setUser] = useState<AuthUser | null>(() => {
    try {
      const stored = localStorage.getItem(ACTIVE_SESSION_KEY) || localStorage.getItem(LEGACY_SESSION_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as AuthUser;
        if (parsed && !parsed.isAnonymous) {
          return {
            ...parsed,
            isAdmin: checkIsAdmin(parsed.email, parsed.role),
          };
        }
      }
    } catch {}
    return null; // Guest by default has no access until registered / logged in
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    let redirectSettled = false;
    let latestFirebaseUser: User | null | undefined = undefined;
    let latestClaimedAdminEmail: string | null = adminClaimStatus.adminEmail;

    // Run connection test on boot
    testConnection().catch(() => {});

    // Load one-time admin claim status + optional server env admin status
    Promise.all([
      getDoc(doc(db, 'admin_settings', 'admin_claim')).catch(() => null),
      checkEnvAdminStatus().catch(() => false),
    ]).then(([claimSnap, envAdminConfigured]) => {
      if (!isMounted) return;
      let claimed = false;
      let adminEmail: string | null = null;
      if (claimSnap && claimSnap.exists() && claimSnap.data()?.claimed === true) {
        claimed = true;
        adminEmail = (claimSnap.data()?.adminEmail || '').toLowerCase() || null;
        try {
          localStorage.setItem(
            ADMIN_CLAIM_LOCAL_KEY,
            JSON.stringify({ claimed: true, adminEmail })
          );
        } catch {}
      } else {
        try {
          const localClaim = localStorage.getItem(ADMIN_CLAIM_LOCAL_KEY);
          if (localClaim) {
            const parsed = JSON.parse(localClaim);
            if (parsed?.claimed) {
              claimed = true;
              adminEmail = parsed.adminEmail || null;
            }
          }
        } catch {}
      }

      latestClaimedAdminEmail = adminEmail;
      setAdminClaimStatus({
        loaded: true,
        claimed,
        adminEmail,
        envAdminConfigured: Boolean(envAdminConfigured),
      });

      setUser((prev) => {
        if (!prev) return prev;
        const nextIsAdmin = checkIsAdmin(prev.email, prev.role, adminEmail);
        if (nextIsAdmin === prev.isAdmin) return prev;
        const updated = { ...prev, isAdmin: nextIsAdmin };
        try {
          localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(updated));
        } catch {}
        return updated;
      });
    });

    const syncUserRoleFromFirestore = async (targetUser: AuthUser) => {
      if (!targetUser.email || checkIsAdmin(targetUser.email, targetUser.role, latestClaimedAdminEmail)) {
        return;
      }
      try {
        const docId = await getEmailDocId(targetUser.email);
        const snap = await getDoc(doc(db, 'app_users', docId));
        if (snap.exists() && snap.data()?.role === 'admin' && isMounted) {
          setUser((prev) => {
            if (!prev || prev.email?.toLowerCase() !== targetUser.email?.toLowerCase()) return prev;
            const upgraded: AuthUser = { ...prev, role: 'admin', isAdmin: true };
            try {
              localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(upgraded));
            } catch {}
            return upgraded;
          });
        }
      } catch {}
    };

    const applyAuthState = (currentUser: User | null) => {
      if (!isMounted) return;

      if (currentUser && !currentUser.isAnonymous) {
        const authUser: AuthUser = {
          uid: currentUser.uid,
          email: currentUser.email,
          displayName: currentUser.displayName,
          isAnonymous: false,
          photoURL: currentUser.photoURL,
          isAdmin: checkIsAdmin(currentUser.email, undefined, latestClaimedAdminEmail),
        };
        setUser(authUser);
        try {
          localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
        } catch {}
        syncUserRoleFromFirestore(authUser);
        setLoading(false);
        return;
      }

      // Wait until getRedirectResult settles before finalizing unauthenticated state
      if (!redirectSettled) {
        return;
      }

      // If we don't have a Firebase user, check if a registered local user was signed in
      try {
        const stored = localStorage.getItem(ACTIVE_SESSION_KEY) || localStorage.getItem(LEGACY_SESSION_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as AuthUser;
          if (parsed && !parsed.isAnonymous) {
            const enriched: AuthUser = {
              ...parsed,
              isAdmin: checkIsAdmin(parsed.email, parsed.role, latestClaimedAdminEmail),
            };
            setUser(enriched);
            syncUserRoleFromFirestore(enriched);
            setLoading(false);
            return;
          }
        }
      } catch {}

      // Not authenticated -> no access for guests
      setUser(null);
      setLoading(false);
    };

    // Check for redirect result from Google sign-in
    getRedirectResult(auth)
      .then(async (result) => {
        let wasPending = false;
        try {
          wasPending = sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
          sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
        } catch {}

        if (result?.user && !result.user.isAnonymous) {
          try {
            sessionStorage.removeItem(GOOGLE_REDIRECT_FAILED_KEY);
          } catch {}

          const authUser: AuthUser = {
            uid: result.user.uid,
            email: result.user.email,
            displayName: result.user.displayName,
            isAnonymous: false,
            photoURL: result.user.photoURL,
            isAdmin: checkIsAdmin(result.user.email, undefined, latestClaimedAdminEmail),
          };
          if (isMounted) {
            setAuthError(null);
            setUser(authUser);
          }
          syncUserRoleFromFirestore(authUser);
          try {
            localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
          } catch {}

          if (result.user.email) {
            try {
              const docId = await getEmailDocId(result.user.email);
              await setDoc(
                doc(db, 'app_users', docId),
                {
                  uid: result.user.uid,
                  email: result.user.email.toLowerCase(),
                  displayName: result.user.displayName || result.user.email.split('@')[0],
                  photoURL: result.user.photoURL || null,
                  updatedAt: new Date().toISOString(),
                },
                { merge: true }
              );
            } catch {}
          }
        } else if (wasPending && !auth.currentUser && isMounted) {
          try {
            sessionStorage.setItem(GOOGLE_REDIRECT_FAILED_KEY, '1');
          } catch {}
          setAuthError(
            'Die Google-Weiterleitung wurde von deinem Browser abgebrochen (z. B. blockierte Drittanbieter-Cookies oder fehlende Weiterleitungs-URL). Bitte erlaube Popups für diese Seite oder melde dich per E-Mail an.'
          );
        }
      })
      .catch((err) => {
        console.warn('Google redirect result error:', err);
        try {
          sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
          sessionStorage.setItem(GOOGLE_REDIRECT_FAILED_KEY, '1');
        } catch {}
        if (isMounted) {
          setAuthError(formatGoogleAuthError(err));
        }
      })
      .finally(() => {
        redirectSettled = true;
        if (latestFirebaseUser !== undefined) {
          applyAuthState(latestFirebaseUser);
        }
      });

    // Listen to Firebase auth changes
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      latestFirebaseUser = currentUser;
      applyAuthState(currentUser);
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const registerWithEmail = async (
    email: string,
    pass: string,
    registrationCode: string,
    displayName?: string
  ) => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = pass.trim();
    const finalDisplayName = displayName?.trim() || cleanEmail.split('@')[0];

    // Verify registration passkey against hash
    const isCodeValid = await checkRegistrationCode(registrationCode);
    if (!isCodeValid) {
      const msg = 'Ungültiges Registrierungs-Passwort. Eine Registrierung ist nur mit dem korrekten Zugangs-Passwort möglich.';
      setAuthError(msg);
      throw new Error(msg);
    }

    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      const msg = 'Bitte eine gültige E-Mail-Adresse eingeben.';
      setAuthError(msg);
      throw new Error(msg);
    }

    if (cleanPass.length < 6) {
      const msg = 'Das Passwort muss mindestens 6 Zeichen lang sein.';
      setAuthError(msg);
      throw new Error(msg);
    }

    const passwordHash = await hashPasswordSecure(cleanPass);
    let uid = `usr_${Math.random().toString(36).substring(2, 9)}_${Date.now().toString(36)}`;

    // Try Firebase Auth
    try {
      const res = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPass);
      if (finalDisplayName && res.user) {
        await updateProfile(res.user, { displayName: finalDisplayName });
      }
      uid = res.user.uid;
    } catch (fbErr: any) {
      console.info('Firebase registration falling back to local/cloud registry:', fbErr?.code || fbErr?.message);
    }

    const role = checkIsAdmin(cleanEmail, undefined, adminClaimStatus.adminEmail) ? 'admin' : 'learner';

    // Save to local account registry
    const accounts = getStoredAccounts();
    const newAccount: StoredAccount = {
      uid,
      email: cleanEmail,
      displayName: finalDisplayName,
      passwordHash,
      createdAt: new Date().toISOString(),
      role,
    };
    accounts[cleanEmail] = newAccount;
    saveStoredAccounts(accounts);

    // Sync to Firestore app_users
    try {
      const docId = await getEmailDocId(cleanEmail);
      await setDoc(doc(db, 'app_users', docId), {
        uid,
        email: cleanEmail,
        displayName: finalDisplayName,
        passwordHash,
        role,
        createdAt: newAccount.createdAt,
        updatedAt: new Date().toISOString(),
      });
    } catch (dbErr) {
      console.warn('Could not sync app_user to Firestore:', dbErr);
    }

    const authUser: AuthUser = {
      uid,
      email: cleanEmail,
      displayName: finalDisplayName,
      isAnonymous: false,
      role,
      isAdmin: checkIsAdmin(cleanEmail, role, adminClaimStatus.adminEmail),
    };

    setUser(authUser);
    try {
      localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
    } catch {}
  };

  const claimAdminAccount = async (
    email: string,
    pass: string,
    displayName?: string
  ) => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = pass.trim();
    const finalDisplayName = displayName?.trim() || 'Super Admin';

    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      const msg = 'Bitte eine gültige E-Mail-Adresse eingeben.';
      setAuthError(msg);
      throw new Error(msg);
    }

    if (cleanPass.length < 6) {
      const msg = 'Das Passwort muss mindestens 6 Zeichen lang sein.';
      setAuthError(msg);
      throw new Error(msg);
    }

    // Ensure ADMIN_PASSCODE is not already configured and one-time claim has not been completed
    const envConfigured = adminClaimStatus.envAdminConfigured || (await checkEnvAdminStatus().catch(() => false));
    if (envConfigured) {
      const msg = 'Ein Admin-Passcode ist bereits serverseitig konfiguriert. Bitte melde dich direkt mit deiner Admin-E-Mail und dem Passcode an.';
      setAuthError(msg);
      throw new Error(msg);
    }

    let alreadyClaimed = false;
    try {
      const existingClaim = await getDoc(doc(db, 'admin_settings', 'admin_claim'));
      if (existingClaim.exists() && existingClaim.data()?.claimed === true) {
        alreadyClaimed = true;
      }
    } catch {
      try {
        const localClaim = localStorage.getItem(ADMIN_CLAIM_LOCAL_KEY);
        if (localClaim && JSON.parse(localClaim)?.claimed === true) {
          alreadyClaimed = true;
        }
      } catch {}
    }

    if (alreadyClaimed) {
      const msg = 'Ein Admin-Konto ohne Google wurde bereits eingerichtet. Bitte melde dich normal mit E-Mail & Passwort an.';
      setAuthError(msg);
      throw new Error(msg);
    }

    const passwordHash = await hashPasswordSecure(cleanPass);
    const now = new Date().toISOString();
    const docId = await getEmailDocId(cleanEmail);

    let uid = `admin_${Math.random().toString(36).substring(2, 9)}_${Date.now().toString(36)}`;
    let createdAt = now;

    try {
      const existingUserSnap = await getDoc(doc(db, 'app_users', docId));
      if (existingUserSnap.exists()) {
        const data = existingUserSnap.data();
        if (data?.uid) uid = data.uid;
        if (data?.createdAt) createdAt = data.createdAt;
      }
    } catch {}

    // Best-effort Firebase Auth account creation if Email/Password is enabled
    try {
      const res = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPass);
      if (finalDisplayName && res.user) {
        await updateProfile(res.user, { displayName: finalDisplayName });
      }
      uid = res.user.uid;
    } catch {}

    // Persist one-time admin claim + admin user record in Firestore
    await setDoc(doc(db, 'admin_settings', 'admin_claim'), {
      claimed: true,
      adminEmail: cleanEmail,
      displayName: finalDisplayName,
      uid,
      passwordHash,
      createdAt,
      updatedAt: now,
    });

    await setDoc(
      doc(db, 'app_users', docId),
      {
        uid,
        email: cleanEmail,
        displayName: finalDisplayName,
        passwordHash,
        role: 'admin',
        createdAt,
        updatedAt: now,
      },
      { merge: true }
    );

    const accounts = getStoredAccounts();
    accounts[cleanEmail] = {
      uid,
      email: cleanEmail,
      displayName: finalDisplayName,
      passwordHash,
      createdAt,
      role: 'admin',
    };
    saveStoredAccounts(accounts);

    try {
      localStorage.setItem(
        ADMIN_CLAIM_LOCAL_KEY,
        JSON.stringify({ claimed: true, adminEmail: cleanEmail })
      );
    } catch {}

    setAdminClaimStatus((prev) => ({
      ...prev,
      loaded: true,
      claimed: true,
      adminEmail: cleanEmail,
    }));

    const authUser: AuthUser = {
      uid,
      email: cleanEmail,
      displayName: finalDisplayName,
      isAnonymous: false,
      role: 'admin',
      isAdmin: true,
    };

    setUser(authUser);
    try {
      localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
    } catch {}
  };

  const loginWithEmail = async (email: string, pass: string) => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = pass.trim();

    if (!cleanEmail || !cleanPass) {
      const msg = 'Bitte E-Mail und Passwort eingeben.';
      setAuthError(msg);
      throw new Error(msg);
    }

    // 0. Optional server-side ADMIN_PASSCODE override for admin accounts
    if (
      adminClaimStatus.envAdminConfigured &&
      checkIsAdmin(cleanEmail, undefined, adminClaimStatus.adminEmail)
    ) {
      const envOk = await verifyEnvAdminPasscode(cleanPass);
      if (envOk) {
        const docId = await getEmailDocId(cleanEmail);
        let uid = `admin_${docId}`;
        let displayName = 'Super Admin';
        try {
          const snap = await getDoc(doc(db, 'app_users', docId));
          if (snap.exists()) {
            uid = snap.data()?.uid || uid;
            displayName = snap.data()?.displayName || displayName;
          }
        } catch {}

        const authUser: AuthUser = {
          uid,
          email: cleanEmail,
          displayName,
          isAnonymous: false,
          role: 'admin',
          isAdmin: true,
        };
        setUser(authUser);
        try {
          localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
        } catch {}
        return;
      }
    }

    let firebaseSuccess = false;
    try {
      const res = await signInWithEmailAndPassword(auth, cleanEmail, cleanPass);
      let role: string | undefined;
      try {
        const docId = await getEmailDocId(cleanEmail);
        const snap = await getDoc(doc(db, 'app_users', docId));
        if (snap.exists()) role = snap.data()?.role;
      } catch {}
      const authUser: AuthUser = {
        uid: res.user.uid,
        email: res.user.email,
        displayName: res.user.displayName,
        isAnonymous: false,
        role,
        isAdmin: checkIsAdmin(res.user.email, role, adminClaimStatus.adminEmail),
      };
      setUser(authUser);
      localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
      firebaseSuccess = true;
    } catch (fbErr: any) {
      console.info('Firebase login fallback to local/cloud account store:', fbErr?.code || fbErr?.message);
    }

    if (!firebaseSuccess) {
      const accounts = getStoredAccounts();
      let account = accounts[cleanEmail];

      // Always prefer Firestore app_users if available so password resets & admin role sync across devices
      try {
        const docId = await getEmailDocId(cleanEmail);
        const snap = await getDoc(doc(db, 'app_users', docId));
        if (snap.exists()) {
          const data = snap.data();
          if (data?.passwordHash) {
            account = {
              uid: data.uid,
              email: data.email,
              displayName: data.displayName || cleanEmail.split('@')[0],
              passwordHash: data.passwordHash,
              createdAt: data.createdAt || new Date().toISOString(),
              role: data.role,
            };
            accounts[cleanEmail] = account;
            saveStoredAccounts(accounts);
          }
        }
      } catch (dbErr) {
        console.warn('Could not query Firestore app_users:', dbErr);
      }

      // Also check one-time admin_claim record if matching adminEmail
      if (!account) {
        try {
          const claimSnap = await getDoc(doc(db, 'admin_settings', 'admin_claim'));
          if (claimSnap.exists()) {
            const cData = claimSnap.data();
            if (cData?.claimed && cData?.adminEmail?.toLowerCase() === cleanEmail && cData?.passwordHash) {
              account = {
                uid: cData.uid || 'admin_claimed',
                email: cleanEmail,
                displayName: cData.displayName || 'Super Admin',
                passwordHash: cData.passwordHash,
                createdAt: cData.createdAt || new Date().toISOString(),
                role: 'admin',
              };
            }
          }
        } catch {}
      }

      if (!account || !account.passwordHash) {
        const msg = 'Kein Passwort-Konto mit dieser E-Mail-Adresse gefunden. Du kannst unten ein Konto registrieren oder das Admin-Konto ohne Google einrichten.';
        setAuthError(msg);
        throw new Error(msg);
      }

      const passwordValid = await verifyPasswordSecure(cleanPass, account.passwordHash);
      if (!passwordValid) {
        const msg = 'Falsches Passwort. Bitte überprüfe deine Eingabe oder nutze „Passwort vergessen?“.';
        setAuthError(msg);
        throw new Error(msg);
      }

      const isAdminAccount = checkIsAdmin(account.email, account.role, adminClaimStatus.adminEmail);
      const authUser: AuthUser = {
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        isAnonymous: false,
        role: isAdminAccount ? 'admin' : account.role || 'learner',
        isAdmin: isAdminAccount,
      };

      setUser(authUser);
      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
      } catch {}
    }
  };

  const loginWithGoogleRedirect = async (): Promise<void> => {
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
      sessionStorage.removeItem(GOOGLE_REDIRECT_FAILED_KEY);
    } catch {}
    try {
      await signInWithRedirect(auth, provider);
    } catch (err: any) {
      try {
        sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
        sessionStorage.setItem(GOOGLE_REDIRECT_FAILED_KEY, '1');
      } catch {}
      const msg = formatGoogleAuthError(err);
      setAuthError(msg);
      throw err;
    }
  };

  const loginWithGoogle = async (): Promise<'popup' | 'redirect'> => {
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    const isStandalone =
      typeof window !== 'undefined' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true);

    const isMobile =
      typeof navigator !== 'undefined' &&
      /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

    const isInIframe =
      typeof window !== 'undefined' &&
      (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();

    // Always prefer signInWithPopup first (even on mobile & standalone PWA),
    // called synchronously inside the user tap so popups aren't rejected as async.
    try {
      const res = await signInWithPopup(auth, provider);
      try {
        sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
        sessionStorage.removeItem(GOOGLE_REDIRECT_FAILED_KEY);
      } catch {}

      let role: string | undefined;
      if (res.user.email) {
        try {
          const docId = await getEmailDocId(res.user.email);
          const snap = await getDoc(doc(db, 'app_users', docId));
          if (snap.exists()) role = snap.data()?.role;
        } catch {}
      }

      const authUser: AuthUser = {
        uid: res.user.uid,
        email: res.user.email,
        displayName: res.user.displayName,
        isAnonymous: false,
        photoURL: res.user.photoURL,
        role,
        isAdmin: checkIsAdmin(res.user.email, role, adminClaimStatus.adminEmail),
      };
      setUser(authUser);
      try {
        localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
      } catch {}

      if (res.user.email) {
        try {
          const docId = await getEmailDocId(res.user.email);
          await setDoc(
            doc(db, 'app_users', docId),
            {
              uid: res.user.uid,
              email: res.user.email.toLowerCase(),
              displayName: res.user.displayName || res.user.email.split('@')[0],
              photoURL: res.user.photoURL || null,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        } catch {}
      }
      return 'popup';
    } catch (err: any) {
      console.warn('Google sign-in popup error:', err);

      let redirectAlreadyFailed = false;
      try {
        redirectAlreadyFailed = sessionStorage.getItem(GOOGLE_REDIRECT_FAILED_KEY) === '1';
      } catch {}

      // Only auto-fallback to redirect when running as a top-level standalone mobile PWA
      // where popups are genuinely unsupported/blocked by the OS shell.
      // Never redirect on auth/unauthorized-domain, popup-closed-by-user, iframes, or after a failed redirect.
      if (
        isStandalone &&
        isMobile &&
        !isInIframe &&
        !redirectAlreadyFailed &&
        (err?.code === 'auth/popup-blocked' ||
          err?.code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
          await signInWithRedirect(auth, provider);
          return 'redirect';
        } catch (redirectErr: any) {
          console.warn('Fallback signInWithRedirect failed:', redirectErr);
          try {
            sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
            sessionStorage.setItem(GOOGLE_REDIRECT_FAILED_KEY, '1');
          } catch {}
          const redirectMsg = formatGoogleAuthError(redirectErr);
          setAuthError(redirectMsg);
          throw redirectErr;
        }
      }

      const msg = formatGoogleAuthError(err);
      setAuthError(msg);
      throw err;
    }
  };

  const resetPasswordDirect = async (
    email: string,
    registrationCode: string,
    newPassword: string
  ): Promise<{ message: string }> => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = newPassword.trim();
    const cleanCode = registrationCode.trim();

    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      const msg = 'Bitte eine gültige E-Mail-Adresse eingeben.';
      setAuthError(msg);
      throw new Error(msg);
    }

    const isCodeValid = await checkRegistrationCode(cleanCode);
    if (!isCodeValid) {
      const msg = 'Ungültiges Registrierungs-Passwort. Bitte gib das korrekte Zugangs-Passwort von Thai Hasis ein.';
      setAuthError(msg);
      throw new Error(msg);
    }

    if (cleanPass.length < 6) {
      const msg = 'Das neue Passwort muss mindestens 6 Zeichen lang sein.';
      setAuthError(msg);
      throw new Error(msg);
    }

    const newPasswordHash = await hashPasswordSecure(cleanPass);
    const accounts = getStoredAccounts();
    let account = accounts[cleanEmail];

    // Check Firestore if not found in local cache
    if (!account) {
      try {
        const docId = await getEmailDocId(cleanEmail);
        const snap = await getDoc(doc(db, 'app_users', docId));
        if (snap.exists()) {
          const data = snap.data();
          account = {
            uid: data.uid,
            email: data.email,
            displayName: data.displayName || cleanEmail.split('@')[0],
            passwordHash: data.passwordHash,
            createdAt: data.createdAt || new Date().toISOString(),
            role: data.role,
          };
        }
      } catch {}
    }

    const uid = account?.uid || `usr_${Math.random().toString(36).substring(2, 9)}_${Date.now().toString(36)}`;
    const displayName = account?.displayName || cleanEmail.split('@')[0];
    const isAdminAccount = checkIsAdmin(cleanEmail, account?.role, adminClaimStatus.adminEmail);
    const role = isAdminAccount ? 'admin' : account?.role || 'learner';

    const updatedAccount: StoredAccount = {
      uid,
      email: cleanEmail,
      displayName,
      passwordHash: newPasswordHash,
      createdAt: account?.createdAt || new Date().toISOString(),
      role,
    };

    accounts[cleanEmail] = updatedAccount;
    saveStoredAccounts(accounts);

    // Persist to Firestore app_users
    try {
      const docId = await getEmailDocId(cleanEmail);
      await setDoc(
        doc(db, 'app_users', docId),
        {
          uid,
          email: cleanEmail,
          displayName,
          passwordHash: newPasswordHash,
          role,
          createdAt: updatedAccount.createdAt,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (dbErr) {
      console.warn('Could not persist updated password to Firestore:', dbErr);
    }

    // Auto-login user immediately
    const authUser: AuthUser = {
      uid,
      email: cleanEmail,
      displayName,
      isAnonymous: false,
      role,
      isAdmin: isAdminAccount,
    };
    setUser(authUser);
    try {
      localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(authUser));
    } catch {}

    return {
      message: 'Dein Passwort wurde erfolgreich neu gesetzt! Du bist ab sofort angemeldet.',
    };
  };

  const requestPasswordResetEmail = async (email: string): Promise<{ message: string }> => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      const msg = 'Bitte eine gültige E-Mail-Adresse eingeben.';
      setAuthError(msg);
      throw new Error(msg);
    }

    try {
      await fbSendPasswordResetEmail(auth, cleanEmail);
      return {
        message: 'Eine E-Mail zum Zurücksetzen wurde angefordert. Bitte prüfe deinen Posteingang und deinen Spam-Ordner. Sollte keine E-Mail ankommen, nutze bitte die Option „Sofort mit Zugangs-Passwort“, um dein Passwort ohne Wartezeit direkt zu ändern.',
      };
    } catch (fbErr: any) {
      console.info('Firebase sendPasswordResetEmail error:', fbErr?.code || fbErr?.message);
      let errMsg = 'E-Mail konnte nicht gesendet werden. ';
      if (fbErr?.code === 'auth/user-not-found') {
        errMsg = 'Kein Firebase-Konto mit dieser E-Mail gefunden. ';
      }
      errMsg += 'Bitte nutze die Option „Sofort mit Zugangs-Passwort“, um dein Passwort direkt und ohne E-Mail neu zu setzen!';
      setAuthError(errMsg);
      throw new Error(errMsg);
    }
  };

  const resetPasswordWithEmail = async (
    email: string,
    registrationCode?: string,
    newPassword?: string
  ): Promise<{ method: 'firebase_email' | 'direct_reset'; message: string }> => {
    if (registrationCode && newPassword) {
      const res = await resetPasswordDirect(email, registrationCode, newPassword);
      return {
        method: 'direct_reset',
        message: res.message,
      };
    } else {
      const res = await requestPasswordResetEmail(email);
      return {
        method: 'firebase_email',
        message: res.message,
      };
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
    } catch {}
    try {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      localStorage.removeItem(LEGACY_SESSION_KEY);
    } catch {}
    setUser(null);
  };

  const clearAuthError = () => setAuthError(null);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isGuest: !user,
        isAdmin: checkIsAdmin(user?.email, user?.role, adminClaimStatus.adminEmail),
        adminClaimStatus,
        loginWithGoogle,
        loginWithGoogleRedirect,
        loginWithEmail,
        registerWithEmail,
        claimAdminAccount,
        resetPasswordDirect,
        requestPasswordResetEmail,
        resetPasswordWithEmail,
        logout,
        authError,
        clearAuthError,
        verifyRegistrationCode: checkRegistrationCode,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
