import { collection, doc, getDoc, getDocs, setDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase/config';
import { Vocabulary, UserProgress } from '../types/vocab';
import { generateRomanizationFromThai } from '../utils/thaiTones';
import { getEmailDocId, hashPasswordSecure } from '../utils/passwordCrypto';

export interface AdminInviteCode {
  id: string;
  code: string;
  label: string;
  active: boolean;
  createdAt: string;
  usesCount: number;
}

export interface AdminLearner {
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
  learnedCount: number;
  role?: string;
}

export interface AdminAnnouncement {
  active: boolean;
  message: string;
  type: 'info' | 'warning' | 'success';
  updatedAt: string;
}

const LOCAL_ADMIN_CODES_KEY = 'thai_hasis_admin_codes_v1';
const LOCAL_ANNOUNCEMENT_KEY = 'thai_hasis_announcement_v1';
const LOCAL_ACCOUNTS_KEY = 'thai_hasis_accounts_v1';

// --- 1. REGISTRATION & INVITE CODES ---

export async function fetchAdminCodes(): Promise<AdminInviteCode[]> {
  const codes: AdminInviteCode[] = [];
  const seenIds = new Set<string>();

  // 1. Try fetching from Firestore
  try {
    const snap = await getDocs(collection(db, 'admin_codes'));
    snap.forEach((d) => {
      const data = d.data();
      const codeItem: AdminInviteCode = {
        id: d.id,
        code: data.code || d.id,
        label: data.label || 'Standard Einladung',
        active: data.active !== false,
        createdAt: data.createdAt || new Date().toISOString(),
        usesCount: data.usesCount || 0,
      };
      codes.push(codeItem);
      seenIds.add(codeItem.id.toUpperCase());
    });
  } catch (err) {
    console.warn('Could not fetch admin codes from Firestore:', err);
  }

  // 2. Combine with local storage cache
  try {
    const localRaw = localStorage.getItem(LOCAL_ADMIN_CODES_KEY);
    if (localRaw) {
      const localList = JSON.parse(localRaw);
      if (Array.isArray(localList)) {
        localList.forEach((c) => {
          if (!seenIds.has(c.id.toUpperCase())) {
            codes.push(c);
            seenIds.add(c.id.toUpperCase());
          }
        });
      }
    }
  } catch {}

  // 3. Ensure default VIP code exists
  if (!seenIds.has('PHASE6')) {
    codes.unshift({
      id: 'PHASE6',
      code: 'PHASE6',
      label: 'Standard Master-Registrierungscode',
      active: true,
      createdAt: '2026-01-01T00:00:00Z',
      usesCount: 1,
    });
  }

  return codes;
}

export async function createAdminCode(code: string, label: string): Promise<AdminInviteCode> {
  const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanCode) throw new Error('Ungültiger Code. Bitte nur Buchstaben, Zahlen und Bindestriche verwenden.');

  const newCode: AdminInviteCode = {
    id: cleanCode,
    code: cleanCode,
    label: label.trim() || 'Persönliche Einladung',
    active: true,
    createdAt: new Date().toISOString(),
    usesCount: 0,
  };

  // Save to Firestore
  try {
    await setDoc(doc(db, 'admin_codes', cleanCode), newCode);
  } catch (err) {
    console.warn('Failed saving code to Firestore, saving locally:', err);
  }

  // Save to localStorage
  try {
    const existing = await fetchAdminCodes();
    const updated = [newCode, ...existing.filter((c) => c.id !== cleanCode)];
    localStorage.setItem(LOCAL_ADMIN_CODES_KEY, JSON.stringify(updated));
  } catch {}

  return newCode;
}

export async function toggleAdminCodeStatus(id: string, active: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'admin_codes', id), { active });
  } catch (err) {
    console.warn('Firestore code update failed:', err);
  }

  try {
    const existing = await fetchAdminCodes();
    const updated = existing.map((c) => (c.id === id ? { ...c, active } : c));
    localStorage.setItem(LOCAL_ADMIN_CODES_KEY, JSON.stringify(updated));
  } catch {}
}

export async function deleteAdminCode(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'admin_codes', id));
  } catch (err) {
    console.warn('Firestore code delete failed:', err);
  }

  try {
    const existing = await fetchAdminCodes();
    const updated = existing.filter((c) => c.id !== id);
    localStorage.setItem(LOCAL_ADMIN_CODES_KEY, JSON.stringify(updated));
  } catch {}
}

// --- 2. USERS & LEARNERS ---

export async function fetchAdminLearners(progressMap: Record<string, UserProgress> = {}): Promise<AdminLearner[]> {
  const learners: AdminLearner[] = [];
  const seenEmails = new Set<string>();

  // Count progress items belonging to each user
  const userProgressCounts: Record<string, number> = {};
  Object.values(progressMap).forEach((p) => {
    if (p.userId) {
      userProgressCounts[p.userId] = (userProgressCounts[p.userId] || 0) + 1;
    }
  });

  // 1. Fetch from Firestore app_users
  try {
    const snap = await getDocs(collection(db, 'app_users'));
    snap.forEach((d) => {
      const data = d.data();
      const email = data.email || '';
      if (email && !seenEmails.has(email.toLowerCase())) {
        learners.push({
          uid: data.uid || d.id,
          email: email,
          displayName: data.displayName || email.split('@')[0],
          createdAt: data.createdAt || 'Unbekannt',
          learnedCount: userProgressCounts[data.uid] || 0,
          role: data.role || (email.toLowerCase() === 'r33dbull33@gmail.com' ? 'admin' : 'learner'),
        });
        seenEmails.add(email.toLowerCase());
      }
    });
  } catch (err) {
    console.warn('Could not fetch users from Firestore:', err);
  }

  // 2. Fetch from local accounts
  try {
    const localRaw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    if (localRaw) {
      const localAccounts = JSON.parse(localRaw);
      Object.values(localAccounts).forEach((acc: any) => {
        if (acc.email && !seenEmails.has(acc.email.toLowerCase())) {
          learners.push({
            uid: acc.uid,
            email: acc.email,
            displayName: acc.displayName || acc.email.split('@')[0],
            createdAt: acc.createdAt || 'Lokal registriert',
            learnedCount: userProgressCounts[acc.uid] || 0,
            role: acc.role || (acc.email.toLowerCase() === 'r33dbull33@gmail.com' ? 'admin' : 'learner'),
          });
          seenEmails.add(acc.email.toLowerCase());
        }
      });
    }
  } catch {}

  // Ensure Admin account is always present
  if (!seenEmails.has('r33dbull33@gmail.com')) {
    learners.unshift({
      uid: 'admin_r33dbull33',
      email: 'R33dBull33@gmail.com',
      displayName: 'Super Admin',
      createdAt: '2026-01-01T00:00:00Z',
      learnedCount: Object.keys(progressMap).length,
      role: 'admin',
    });
  }

  return learners;
}

export async function adminResetUserPassword(email: string, newPass: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanPass = newPass.trim();
  if (cleanPass.length < 6) throw new Error('Das Passwort muss mindestens 6 Zeichen lang sein.');

  const hashHex = await hashPasswordSecure(cleanPass);

  // 1. Update in local storage
  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    if (raw) {
      const accounts = JSON.parse(raw);
      if (accounts[cleanEmail]) {
        accounts[cleanEmail].passwordHash = hashHex;
        localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
      }
    }
  } catch {}

  // 2. Update in Firestore app_users (create if missing)
  try {
    const docId = await getEmailDocId(cleanEmail);
    const snap = await getDoc(doc(db, 'app_users', docId));
    if (snap.exists()) {
      await updateDoc(doc(db, 'app_users', docId), {
        passwordHash: hashHex,
        updatedAt: new Date().toISOString(),
      });
    } else {
      const allSnap = await getDocs(collection(db, 'app_users'));
      let matched = false;
      for (const d of allSnap.docs) {
        if (d.data()?.email?.toLowerCase() === cleanEmail) {
          await updateDoc(doc(db, 'app_users', d.id), {
            passwordHash: hashHex,
            updatedAt: new Date().toISOString(),
          });
          matched = true;
          break;
        }
      }
      if (!matched) {
        const now = new Date().toISOString();
        await setDoc(doc(db, 'app_users', docId), {
          uid: `usr_${docId}`,
          email: cleanEmail,
          displayName: cleanEmail.split('@')[0],
          passwordHash: hashHex,
          role: cleanEmail === 'r33dbull33@gmail.com' ? 'admin' : 'learner',
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  } catch (err) {
    console.warn('Firestore password reset warning:', err);
  }
}

export async function adminCreateAccount(
  email: string,
  password: string,
  displayName: string,
  role: 'admin' | 'learner' = 'admin'
): Promise<AdminLearner> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanPass = password.trim();
  const finalName = displayName.trim() || (role === 'admin' ? 'Admin' : cleanEmail.split('@')[0]);

  if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
    throw new Error('Bitte eine gültige E-Mail-Adresse eingeben.');
  }
  if (cleanPass.length < 6) {
    throw new Error('Das Passwort muss mindestens 6 Zeichen lang sein.');
  }

  const passwordHash = await hashPasswordSecure(cleanPass);
  const docId = await getEmailDocId(cleanEmail);
  const now = new Date().toISOString();
  let uid = `${role === 'admin' ? 'admin' : 'usr'}_${Math.random().toString(36).substring(2, 9)}_${Date.now().toString(36)}`;
  let createdAt = now;

  try {
    const existing = await getDoc(doc(db, 'app_users', docId));
    if (existing.exists()) {
      const data = existing.data();
      if (data?.uid) uid = data.uid;
      if (data?.createdAt) createdAt = data.createdAt;
    }
  } catch {}

  await setDoc(
    doc(db, 'app_users', docId),
    {
      uid,
      email: cleanEmail,
      displayName: finalName,
      passwordHash,
      role,
      createdAt,
      updatedAt: now,
    },
    { merge: true }
  );

  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    const accounts = raw ? JSON.parse(raw) : {};
    accounts[cleanEmail] = {
      uid,
      email: cleanEmail,
      displayName: finalName,
      passwordHash,
      createdAt,
      role,
    };
    localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {}

  return {
    uid,
    email: cleanEmail,
    displayName: finalName,
    createdAt,
    learnedCount: 0,
    role,
  };
}

export async function adminSetUserRole(email: string, role: 'admin' | 'learner'): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (cleanEmail === 'r33dbull33@gmail.com' && role !== 'admin') {
    throw new Error('Der Haupt-Admin kann nicht herabgestuft werden.');
  }

  const docId = await getEmailDocId(cleanEmail);
  try {
    await updateDoc(doc(db, 'app_users', docId), {
      role,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('Firestore role update warning:', err);
  }

  try {
    const raw = localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    if (raw) {
      const accounts = JSON.parse(raw);
      if (accounts[cleanEmail]) {
        accounts[cleanEmail].role = role;
        localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(accounts));
      }
    }
  } catch {}
}

// --- 3. GLOBAL ANNOUNCEMENTS ---

export async function fetchAnnouncement(): Promise<AdminAnnouncement | null> {
  try {
    const snap = await getDoc(doc(db, 'admin_settings', 'announcement'));
    if (snap.exists()) {
      const data = snap.data() as AdminAnnouncement;
      try {
        localStorage.setItem(LOCAL_ANNOUNCEMENT_KEY, JSON.stringify(data));
      } catch {}
      return data;
    }
  } catch (err) {
    console.warn('Could not fetch announcement from Firestore:', err);
  }

  try {
    const local = localStorage.getItem(LOCAL_ANNOUNCEMENT_KEY);
    return local ? JSON.parse(local) : null;
  } catch {
    return null;
  }
}

export async function saveAnnouncement(announcement: AdminAnnouncement): Promise<void> {
  try {
    await setDoc(doc(db, 'admin_settings', 'announcement'), announcement);
  } catch (err) {
    console.warn('Failed saving announcement to Firestore:', err);
  }

  try {
    localStorage.setItem(LOCAL_ANNOUNCEMENT_KEY, JSON.stringify(announcement));
  } catch {}
}

// --- 4. 1-KLICK BACKUP & SNAPSHOT ---

export function createDatabaseSnapshot(
  vocabularies: Vocabulary[],
  progressMap: Record<string, UserProgress>,
  inviteCodes: AdminInviteCode[] = []
): Blob {
  const snapshot = {
    exportDate: new Date().toISOString(),
    appName: 'Thai Hasis Vokabeltrainer',
    version: '2.0.0',
    stats: {
      totalVocabularies: vocabularies.length,
      totalProgressEntries: Object.keys(progressMap).length,
      totalInviteCodes: inviteCodes.length,
    },
    vocabularies,
    userProgress: progressMap,
    inviteCodes,
  };

  const jsonStr = JSON.stringify(snapshot, null, 2);
  return new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
}

// --- 5. POOL QUALITY CHECKER ---

export function analyzePoolQuality(vocabularies: Vocabulary[]): {
  total: number;
  missingRomanization: Vocabulary[];
  missingExamples: Vocabulary[];
  shortWordsCount: number;
  lessons: Record<string, number>;
} {
  const missingRomanization: Vocabulary[] = [];
  const missingExamples: Vocabulary[] = [];
  const lessons: Record<string, number> = {};
  let shortWordsCount = 0;

  vocabularies.forEach((v) => {
    lessons[v.lesson] = (lessons[v.lesson] || 0) + 1;

    if (!v.romanization || !v.romanization.trim()) {
      missingRomanization.push(v);
    }
    if (!v.exampleThai || !v.exampleThai.trim()) {
      missingExamples.push(v);
    }
    if (v.thai.length <= 4) {
      shortWordsCount++;
    }
  });

  return {
    total: vocabularies.length,
    missingRomanization,
    missingExamples,
    shortWordsCount,
    lessons,
  };
}

export function autoFixAllMissingRomanization(
  vocabularies: Vocabulary[]
): { id: string; romanization: string }[] {
  const updates: { id: string; romanization: string }[] = [];

  vocabularies.forEach((v) => {
    if (!v.romanization || !v.romanization.trim()) {
      try {
        const { romanization } = generateRomanizationFromThai(v.thai);
        if (romanization && romanization.trim()) {
          updates.push({ id: v.id, romanization: romanization.trim() });
        }
      } catch {}
    }
  });

  return updates;
}
