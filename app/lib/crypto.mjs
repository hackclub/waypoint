import crypto from 'node:crypto';

export function hmac(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

export function secureEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function verifySlackSignature({ signingSecret, timestamp, signature, rawBody, now = Date.now() }) {
  if (!signingSecret || !timestamp || !signature || !rawBody) return false;
  const age = Math.abs(now / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 60 * 5) return false;
  return secureEqual(signature, `v0=${hmac(signingSecret, `v0:${timestamp}:${rawBody}`)}`);
}

export function signedToken(secret, payload, ttlSeconds = 600) {
  if (!secret) throw new Error('WAYPOINT_APP_SECRET must be configured');
  const encoded = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url');
  return `${encoded}.${hmac(secret, encoded)}`;
}

export function readSignedToken(secret, token) {
  if (!secret || !token || !token.includes('.')) return null;
  const [encoded, signature] = token.split('.');
  if (!secureEqual(signature, hmac(secret, encoded))) return null;
  try {
    const value = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return value.exp >= Math.floor(Date.now() / 1000) ? value : null;
  } catch {
    return null;
  }
}

export function encryptSecret(secret, value) {
  if (!secret) throw new Error('WAYPOINT_APP_SECRET must be configured before storing OAuth tokens');
  const iv = crypto.randomBytes(12);
  const key = crypto.createHash('sha256').update(secret).digest();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(secret, value) {
  if (!secret || !value || typeof value !== 'string') return null;
  const [version, iv, tag, encrypted] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !encrypted) return null;
  try {
    const key = crypto.createHash('sha256').update(secret).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
