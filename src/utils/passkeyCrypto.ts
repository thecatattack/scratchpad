import { AdminPasswordVault } from '../types';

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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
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

async function deriveVaultWrappingKey(
  adminPasskey: string,
  salt: Uint8Array,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const cryptoObj = getWebCrypto();
  const keyMaterial = await cryptoObj.subtle.importKey(
    'raw',
    new TextEncoder().encode(adminPasskey),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const saltCopy = new Uint8Array(salt);
  return cryptoObj.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltCopy.buffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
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

export async function encryptWithVaultPublicKey(
  publicKeyJwk: JsonWebKey,
  plaintext: string
): Promise<string> {
  const cryptoObj = getWebCrypto();
  const publicKey = await cryptoObj.subtle.importKey(
    'jwk',
    publicKeyJwk,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );
  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await cryptoObj.subtle.encrypt(
    { name: 'RSA-OAEP' },
    publicKey,
    encoded
  );
  return bytesToBase64(new Uint8Array(encrypted));
}

export async function decryptWithVaultPrivateKey(
  privateKey: CryptoKey,
  ciphertextB64: string
): Promise<string> {
  if (!ciphertextB64) return '';
  const bytes = base64ToBytes(ciphertextB64);
  if (!bytes) return '';
  try {
    const cryptoObj = getWebCrypto();
    const decrypted = await cryptoObj.subtle.decrypt(
      { name: 'RSA-OAEP' },
      privateKey,
      new Uint8Array(bytes).buffer
    );
    return new TextDecoder().decode(decrypted);
  } catch {
    return '';
  }
}

async function wrapPrivateKeyJwk(
  privateKeyJwk: JsonWebKey,
  adminPasskey: string
): Promise<{
  encryptedPrivateKey: string;
  privateKeySalt: string;
  privateKeyIv: string;
}> {
  const cryptoObj = getWebCrypto();
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  cryptoObj.getRandomValues(salt);
  cryptoObj.getRandomValues(iv);
  const wrappingKey = await deriveVaultWrappingKey(adminPasskey, salt, ['encrypt']);
  const encodedJwk = new TextEncoder().encode(JSON.stringify(privateKeyJwk));
  const encrypted = await cryptoObj.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    encodedJwk
  );
  return {
    encryptedPrivateKey: bytesToBase64(new Uint8Array(encrypted)),
    privateKeySalt: bytesToHex(salt),
    privateKeyIv: bytesToHex(iv),
  };
}

export async function createAdminVault(
  adminPasskey: string
): Promise<{ vault: AdminPasswordVault; privateKey: CryptoKey }> {
  const cryptoObj = getWebCrypto();
  const keyPair = await cryptoObj.subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['encrypt', 'decrypt']
  );
  const [publicKeyJwk, privateKeyJwk] = await Promise.all([
    cryptoObj.subtle.exportKey('jwk', keyPair.publicKey),
    cryptoObj.subtle.exportKey('jwk', keyPair.privateKey),
  ]);
  const wrapped = await wrapPrivateKeyJwk(privateKeyJwk, adminPasskey);
  const adminCiphertext = await encryptWithVaultPublicKey(
    publicKeyJwk,
    adminPasskey
  );
  return {
    vault: {
      version: 1,
      publicKeyJwk,
      ...wrapped,
      modeSecrets: {
        adminPasskey: adminCiphertext,
      },
      projectSecrets: {},
    },
    privateKey: keyPair.privateKey,
  };
}

export async function unwrapAdminVaultPrivateKey(
  vault: AdminPasswordVault,
  adminPasskey: string
): Promise<CryptoKey | null> {
  const salt = hexToBytes(vault.privateKeySalt);
  const iv = hexToBytes(vault.privateKeyIv);
  const cipherBytes = base64ToBytes(vault.encryptedPrivateKey);
  if (!salt || !iv || !cipherBytes) return null;
  try {
    const cryptoObj = getWebCrypto();
    const wrappingKey = await deriveVaultWrappingKey(adminPasskey, salt, ['decrypt']);
    const decrypted = await cryptoObj.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv) },
      wrappingKey,
      new Uint8Array(cipherBytes).buffer
    );
    const jwk = JSON.parse(new TextDecoder().decode(decrypted)) as JsonWebKey;
    return await cryptoObj.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      true,
      ['decrypt']
    );
  } catch {
    return null;
  }
}

export async function rewrapAdminVaultPrivateKey(
  vault: AdminPasswordVault,
  privateKey: CryptoKey,
  newAdminPasskey: string
): Promise<AdminPasswordVault> {
  const cryptoObj = getWebCrypto();
  const privateKeyJwk = await cryptoObj.subtle.exportKey('jwk', privateKey);
  const wrapped = await wrapPrivateKeyJwk(privateKeyJwk, newAdminPasskey);
  const adminCiphertext = await encryptWithVaultPublicKey(
    vault.publicKeyJwk,
    newAdminPasskey
  );
  return {
    ...vault,
    ...wrapped,
    modeSecrets: {
      ...vault.modeSecrets,
      adminPasskey: adminCiphertext,
    },
  };
}

export function isValidAdminVault(raw: unknown): raw is AdminPasswordVault {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.version === 1 &&
    Boolean(obj.publicKeyJwk && typeof obj.publicKeyJwk === 'object') &&
    typeof obj.encryptedPrivateKey === 'string' &&
    typeof obj.privateKeySalt === 'string' &&
    typeof obj.privateKeyIv === 'string'
  );
}
