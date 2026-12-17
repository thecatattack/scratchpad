const PBKDF2_PREFIX = 'pbkdf2_sha256';
const LEGACY_SHA256_PREFIX = 'sha256_legacy';
const PBKDF2_ITERATIONS = 100_000;

function getWebCrypto(): Crypto {
  if (typeof globalThis === 'undefined' || !globalThis.crypto?.subtle) {
    throw new Error('Secure Web Crypto API is unavailable in this browser context.');
  }
  return globalThis.crypto;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(value: string): Promise<string> {
  const cryptoObj = getWebCrypto();
  const encoded = new TextEncoder().encode(value);
  const digest = await cryptoObj.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

async function pbkdf2Hex(
  plain: string,
  salt: Uint8Array,
  iterations: number
): Promise<string> {
  const cryptoObj = getWebCrypto();
  const encoded = new TextEncoder().encode(plain);
  const keyMaterial = await cryptoObj.subtle.importKey(
    'raw',
    encoded,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltCopy = new Uint8Array(salt);
  const bits = await cryptoObj.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy.buffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export function isHashedSecret(value: string): boolean {
  return (
    value.startsWith(`${PBKDF2_PREFIX}$`) ||
    value.startsWith(`${LEGACY_SHA256_PREFIX}$`)
  );
}

export async function hashPassword(plain: string): Promise<string> {
  const cryptoObj = getWebCrypto();
  const salt = new Uint8Array(16);
  cryptoObj.getRandomValues(salt);
  const derivedHex = await pbkdf2Hex(plain, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${derivedHex}`;
}

export async function normalizeSecretToHash(value: string): Promise<string> {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (isHashedSecret(trimmed)) return trimmed;
  const digest = await sha256Hex(trimmed);
  return `${LEGACY_SHA256_PREFIX}$${digest}`;
}

export async function verifySecret(
  candidate: string,
  storedHash: string
): Promise<boolean> {
  const trimmedStored = storedHash.trim();
  if (!trimmedStored) return false;

  if (trimmedStored.startsWith(`${PBKDF2_PREFIX}$`)) {
    const parts = trimmedStored.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const salt = hexToBytes(parts[2]);
    const expectedHex = parts[3].toLowerCase();
    if (
      !Number.isFinite(iterations) ||
      iterations < 1000 ||
      !salt ||
      salt.length === 0 ||
      !expectedHex
    ) {
      return false;
    }
    const actualHex = await pbkdf2Hex(candidate, salt, iterations);
    return timingSafeEqualHex(actualHex, expectedHex);
  }

  if (trimmedStored.startsWith(`${LEGACY_SHA256_PREFIX}$`)) {
    const expectedHex = trimmedStored
      .slice(`${LEGACY_SHA256_PREFIX}$`.length)
      .toLowerCase();
    if (!expectedHex) return false;
    const actualHex = await sha256Hex(candidate);
    return timingSafeEqualHex(actualHex, expectedHex);
  }

  const [candidateHex, storedHex] = await Promise.all([
    sha256Hex(candidate),
    sha256Hex(trimmedStored),
  ]);
  return timingSafeEqualHex(candidateHex, storedHex);
}
