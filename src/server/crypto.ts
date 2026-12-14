import crypto from 'node:crypto';

let cachedKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = process.env.ENCRYPTION_KEY?.trim();
  if (raw) {
    // Support 64-char hex or arbitrary passphrase hashed to 32 bytes
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      cachedKey = Buffer.from(raw, 'hex');
    } else {
      cachedKey = crypto.createHash('sha256').update(raw).digest();
    }
    return cachedKey;
  }
  // Ephemeral fallback key when ENCRYPTION_KEY is not configured in local dev
  const seed = process.env.SQL_PASSWORD || process.env.GEMINI_API_KEY || 'dev-ephemeral-crm-key';
  cachedKey = crypto.createHash('sha256').update(`student-crm:${seed}`).digest();
  return cachedKey;
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptSecret(ciphertext: string): string {
  if (!ciphertext) return '';
  const parts = ciphertext.split('.');
  if (parts.length !== 3) return '';
  try {
    const key = getMasterKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export interface ExtensionTokenPayload {
  uid: string;
  email: string;
  role: 'admin' | 'staff';
  scope: 'autofill';
  exp: number;
}

export function signExtensionToken(
  payload: Omit<ExtensionTokenPayload, 'exp' | 'scope'>,
  ttlSeconds = 900
): string {
  const fullPayload: ExtensionTokenPayload = {
    ...payload,
    scope: 'autofill',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getMasterKey())
    .update(encoded)
    .digest('base64url');
  return `ext_${encoded}.${sig}`;
}

export function verifyExtensionToken(token: string): ExtensionTokenPayload | null {
  if (!token.startsWith('ext_')) return null;
  const raw = token.slice(4);
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', getMasterKey())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as ExtensionTokenPayload;
    if (parsed.scope !== 'autofill') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface PortfolioSyncKeyPayload {
  studentId: number;
  uid: string;
  email: string;
  scope: 'portfolio_sync';
  exp: number;
}

export function signPortfolioSyncKey(
  payload: Omit<PortfolioSyncKeyPayload, 'exp' | 'scope'>,
  ttlSeconds = 90 * 24 * 3600
): string {
  const fullPayload: PortfolioSyncKeyPayload = {
    ...payload,
    scope: 'portfolio_sync',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getMasterKey())
    .update(`portfolio:${encoded}`)
    .digest('base64url');
  return `pk_${encoded}.${sig}`;
}

export function verifyPortfolioSyncKey(token: string): PortfolioSyncKeyPayload | null {
  if (!token || !token.startsWith('pk_')) return null;
  const raw = token.slice(3).trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', getMasterKey())
    .update(`portfolio:${encoded}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as PortfolioSyncKeyPayload;
    if (parsed.scope !== 'portfolio_sync') return null;
    if (typeof parsed.studentId !== 'number' || !Number.isInteger(parsed.studentId) || parsed.studentId <= 0) {
      return null;
    }
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

