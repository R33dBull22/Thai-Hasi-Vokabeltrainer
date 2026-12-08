import { createHash, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(scrypt);

function getConfiguredAdminPasscode(): string {
  const raw = (process.env.ADMIN_PASSCODE || '').trim();
  if (!raw || raw.startsWith('MY_')) return '';
  return raw;
}

function sha256Buffer(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

async function hashWithScrypt(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

async function verifyScryptHash(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash || !/^[0-9a-f]+$/i.test(hexHash)) return false;

  const expected = Buffer.from(hexHash, 'hex');
  const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export async function handleAdminAuthPayload(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  if (!body || typeof body !== 'object') {
    return { status: 400, json: { error: 'Invalid request body' } };
  }

  const payload = body as Record<string, unknown>;
  const action = typeof payload.action === 'string' ? payload.action : '';

  if (action === 'status') {
    return {
      status: 200,
      json: { envAdminConfigured: Boolean(getConfiguredAdminPasscode()) },
    };
  }

  if (action === 'hash') {
    const password = typeof payload.password === 'string' ? payload.password : '';
    if (password.length < 6 || password.length > 128) {
      return { status: 400, json: { error: 'Password must be 6 to 128 characters' } };
    }
    const hash = await hashWithScrypt(password);
    return { status: 200, json: { hash } };
  }

  if (action === 'verify') {
    const password = typeof payload.password === 'string' ? payload.password : '';
    const storedHash = typeof payload.storedHash === 'string' ? payload.storedHash : '';
    if (!password || password.length > 128 || !storedHash || storedHash.length > 256) {
      return { status: 400, json: { error: 'Invalid credentials payload' } };
    }
    const valid = await verifyScryptHash(password, storedHash);
    return { status: 200, json: { valid } };
  }

  if (action === 'verify-env-admin') {
    const password = typeof payload.password === 'string' ? payload.password : '';
    const configured = getConfiguredAdminPasscode();
    if (!configured || !password || password.length > 128) {
      return { status: 200, json: { valid: false } };
    }
    const valid = timingSafeEqual(sha256Buffer(password), sha256Buffer(configured));
    return { status: 200, json: { valid } };
  }

  return { status: 400, json: { error: 'Unsupported action' } };
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        res.status(400).json({ error: 'Invalid JSON body' });
        return;
      }
    }

    const result = await handleAdminAuthPayload(body);
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).json(result.json);
  } catch {
    res.status(500).json({ error: 'Authentication service unavailable' });
  }
}
