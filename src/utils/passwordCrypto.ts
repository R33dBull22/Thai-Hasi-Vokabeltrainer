function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function getEmailDocId(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  try {
    const encoder = new TextEncoder();
    const data = encoder.encode(normalized);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return 'u_' + toHex(new Uint8Array(hashBuffer)).slice(0, 32);
  } catch {
    return 'u_' + btoa(normalized).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  }
}

async function hashLegacySha256(password: string): Promise<string> {
  try {
    const encoder = new TextEncoder();
    const data = encoder.encode(`thai_hasis_salt_2026:${password}`);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return toHex(new Uint8Array(hashBuffer));
  } catch {
    return btoa(`thai_hasis_${password}`);
  }
}

async function hashWithPbkdf2(password: string, saltBytes?: Uint8Array, iterations = 100000): Promise<string> {
  const salt = saltBytes || crypto.getRandomValues(new Uint8Array(16));
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2:${iterations}:${toHex(salt)}:${toHex(new Uint8Array(derivedBits))}`;
}

export async function hashPasswordSecure(password: string): Promise<string> {
  try {
    const res = await fetch('/api/admin-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'hash', password }),
    });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.hash === 'string' && data.hash.startsWith('scrypt:')) {
        return data.hash;
      }
    }
  } catch {}

  try {
    return await hashWithPbkdf2(password);
  } catch {
    return hashLegacySha256(password);
  }
}

export async function verifyPasswordSecure(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) return false;

  if (storedHash.startsWith('scrypt:')) {
    try {
      const res = await fetch('/api/admin-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify', password, storedHash }),
      });
      if (res.ok) {
        const data = await res.json();
        return data?.valid === true;
      }
    } catch {}
    return false;
  }

  if (storedHash.startsWith('pbkdf2:')) {
    try {
      const parts = storedHash.split(':');
      if (parts.length !== 4) return false;
      const iterations = Number(parts[1]);
      const saltHex = parts[2];
      const expectedHex = parts[3];
      if (!Number.isFinite(iterations) || iterations < 1000 || !saltHex || !expectedHex) return false;
      const computed = await hashWithPbkdf2(password, fromHex(saltHex), iterations);
      const computedParts = computed.split(':');
      return constantTimeEqualHex(computedParts[3] || '', expectedHex);
    } catch {
      return false;
    }
  }

  // Legacy SHA-256 verification for existing accounts
  const legacyHash = await hashLegacySha256(password);
  return constantTimeEqualHex(legacyHash, storedHash);
}

export async function checkEnvAdminStatus(): Promise<boolean> {
  try {
    const res = await fetch('/api/admin-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.envAdminConfigured === true;
  } catch {
    return false;
  }
}

export async function verifyEnvAdminPasscode(password: string): Promise<boolean> {
  if (!password) return false;
  try {
    const res = await fetch('/api/admin-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify-env-admin', password }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.valid === true;
  } catch {
    return false;
  }
}
