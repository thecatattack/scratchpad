import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI } from '@google/genai';

dotenv.config({ path: '.env.local' });
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SUPABASE_URL =
  process.env.SUPABASE_URL?.trim() ||
  process.env.VITE_SUPABASE_URL?.trim() ||
  'https://owltmomxktqfnnbvodqr.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  'sb_publishable_uWX2nOMbEQLMgcx8ZGMrWw_gQjMZ4Rd';
const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY?.trim().replace(/^["']|["']$/g, '') || '';

function isNewFormatSupabaseKey(key: string): boolean {
  return key.startsWith('sb_secret_') || key.startsWith('sb_publishable_');
}

function buildSupabaseRestHeaders(
  apiKey: string,
  bearerJwt?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: apiKey,
    Accept: 'application/json',
  };
  if (bearerJwt) {
    headers.Authorization = `Bearer ${bearerJwt}`;
  } else if (!isNewFormatSupabaseKey(apiKey)) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

const supabaseAuthClient =
  SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      })
    : null;

const GEMINI_API_KEY =
  process.env.GEMINI_API_KEY?.trim().replace(/^["']|["']$/g, '') || '';
const geminiClient = GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

interface PurchaseRequestItemInput {
  partName: string;
  partNumber: string;
  revision: string;
  partType: 'Custom' | 'COTS';
  status: string;
  subassemblyLabel: string;
  source: 'Purchased' | 'Outsourced' | 'Inventory';
  costsMoney: boolean;
  vendorOrManufacturer: string;
  quantity: number;
  sparesRequested: number;
  unitPrice: number | null;
  priority: 'Low Priority' | 'Regular Priority' | 'High Priority' | 'Critical Priority';
  vendorLink: string;
  pictureUrl: string;
  notes: string;
  materialSummary: string;
}

type RequestKind = 'purchase' | 'outsourced' | 'spares' | 'split' | 'bulk';

interface AuthenticatedRequest extends Request {
  verifiedUser?: {
    uid: string;
    email: string;
    name: string;
  };
  callerAccessToken?: string;
}

type PasskeyScope = 'team' | 'spending' | 'admin';

const PASSKEY_SESSION_COOKIE = 'sp_gate_session';
const PASSKEY_SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const PASSKEY_SESSION_SECRET =
  process.env.PASSKEY_SESSION_SECRET?.trim().replace(/^["']|["']$/g, '') ||
  crypto.randomBytes(32).toString('hex');

// In-memory scrypt hashes used ONLY when the matching process.env.*_PASSKEY var is unset
// and claimed once via POST /api/passkeys/bootstrap.
const claimedPasskeyHashes = new Map<PasskeyScope, string>();
let bootstrapClaimed = false;

interface RateLimitRecord {
  failures: number;
  windowStart: number;
}
const passkeyAttemptMap = new Map<string, RateLimitRecord>();
const PASSKEY_RATE_WINDOW_MS = 5 * 60 * 1000;
const PASSKEY_RATE_MAX_FAILURES = 10;

interface GateSessionClaims {
  team: boolean;
  spending: boolean;
  admin: boolean;
  uid?: string;
  iat: number;
  exp: number;
}

function hashSecretScrypt(secret: string): string {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, Buffer.from(saltHex, 'hex'), 64);
  return `scrypt$${saltHex}$${derived.toString('hex')}`;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const aDigest = crypto.createHash('sha256').update(a, 'utf8').digest();
  const bDigest = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(aDigest, bDigest);
}

function verifyStoredOrEnvSecret(candidate: string, storedSecret: string): boolean {
  if (!candidate || !storedSecret) return false;
  if (storedSecret.startsWith('scrypt$')) {
    const parts = storedSecret.split('$');
    if (parts.length !== 3) return false;
    const [, saltHex, hashHex] = parts;
    if (!saltHex || !hashHex) return false;
    try {
      const salt = Buffer.from(saltHex, 'hex');
      const expected = Buffer.from(hashHex, 'hex');
      const derived = crypto.scryptSync(candidate, salt, expected.length);
      return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
    } catch {
      return false;
    }
  }
  if (storedSecret.startsWith('pbkdf2_sha256$')) {
    const parts = storedSecret.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const hashHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 1000 || !saltHex || !hashHex) {
      return false;
    }
    try {
      const salt = Buffer.from(saltHex, 'hex');
      const expected = Buffer.from(hashHex, 'hex');
      const derived = crypto.pbkdf2Sync(
        candidate,
        salt,
        Math.floor(iterations),
        expected.length,
        'sha256'
      );
      return expected.length === derived.length && crypto.timingSafeEqual(expected, derived);
    } catch {
      return false;
    }
  }
  if (storedSecret.startsWith('sha256_legacy$')) {
    const expectedHex = storedSecret.slice('sha256_legacy$'.length);
    const candidateHex = crypto
      .createHash('sha256')
      .update(candidate, 'utf8')
      .digest('hex');
    return constantTimeStringEqual(candidateHex, expectedHex);
  }
  return constantTimeStringEqual(candidate, storedSecret);
}

function getEnvPasskey(scope: PasskeyScope): string {
  if (scope === 'team') return (process.env.TEAM_PASSKEY || '').trim();
  if (scope === 'spending') return (process.env.SPENDING_PASSKEY || '').trim();
  return (process.env.ADMIN_PASSKEY || '').trim();
}

function isScopeConfigured(scope: PasskeyScope): boolean {
  return Boolean(getEnvPasskey(scope) || claimedPasskeyHashes.get(scope));
}

function needsPasskeyBootstrap(): boolean {
  return (
    !bootstrapClaimed &&
    !getEnvPasskey('team') &&
    !getEnvPasskey('spending') &&
    !getEnvPasskey('admin')
  );
}

function verifyScopePasskey(scope: PasskeyScope, candidate: string): boolean {
  const envVal = getEnvPasskey(scope);
  if (envVal) {
    return verifyStoredOrEnvSecret(candidate, envVal);
  }
  const claimedHash = claimedPasskeyHashes.get(scope);
  if (claimedHash) {
    return verifyStoredOrEnvSecret(candidate, claimedHash);
  }
  return false;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function isRateLimited(ip: string, key: string): boolean {
  const mapKey = `${ip}:${key}`;
  const now = Date.now();
  const rec = passkeyAttemptMap.get(mapKey);
  if (!rec) return false;
  if (now - rec.windowStart > PASSKEY_RATE_WINDOW_MS) {
    passkeyAttemptMap.delete(mapKey);
    return false;
  }
  return rec.failures >= PASSKEY_RATE_MAX_FAILURES;
}

function recordFailedAttempt(ip: string, key: string): void {
  const mapKey = `${ip}:${key}`;
  const now = Date.now();
  const rec = passkeyAttemptMap.get(mapKey);
  if (!rec || now - rec.windowStart > PASSKEY_RATE_WINDOW_MS) {
    passkeyAttemptMap.set(mapKey, { failures: 1, windowStart: now });
  } else {
    rec.failures += 1;
  }
}

function clearFailedAttempts(ip: string, key: string): void {
  passkeyAttemptMap.delete(`${ip}:${key}`);
}

function signGateSession(claims: GateSessionClaims): string {
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', PASSKEY_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyGateSessionToken(token: string | undefined): GateSessionClaims | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx >= token.length - 1) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', PASSKEY_SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  if (!constantTimeStringEqual(sigB64, expectedSig)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as Partial<GateSessionClaims>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) {
      return null;
    }
    return {
      team: Boolean(parsed.team),
      spending: Boolean(parsed.spending),
      admin: Boolean(parsed.admin),
      ...(typeof parsed.uid === 'string' && parsed.uid ? { uid: parsed.uid } : {}),
      iat: typeof parsed.iat === 'number' ? parsed.iat : nowSec,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function readGateSessionFromRequest(req: Request): GateSessionClaims | null {
  const cookies = parseCookies(req.headers.cookie);
  const cookieClaims = verifyGateSessionToken(cookies[PASSKEY_SESSION_COOKIE]);
  const headerToken =
    typeof req.headers['x-passkey-session'] === 'string'
      ? req.headers['x-passkey-session'].trim()
      : '';
  const headerClaims = verifyGateSessionToken(headerToken);
  if (cookieClaims && headerClaims) {
    return {
      team: cookieClaims.team || headerClaims.team,
      spending: cookieClaims.spending || headerClaims.spending,
      admin: cookieClaims.admin || headerClaims.admin,
      uid: headerClaims.uid || cookieClaims.uid,
      iat: Math.max(cookieClaims.iat, headerClaims.iat),
      exp: Math.max(cookieClaims.exp, headerClaims.exp),
    };
  }
  return headerClaims || cookieClaims;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return false;
}

function writeGateSessionCookie(
  req: Request,
  res: Response,
  token: string,
  maxAgeSeconds = PASSKEY_SESSION_TTL_SECONDS
): void {
  const https = isHttpsRequest(req);
  const parts = [
    `${PASSKEY_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (https) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function sanitizeClaimsForCaller(
  claims: GateSessionClaims | null,
  callerUid?: string
): { team: boolean; spending: boolean; admin: boolean } {
  if (!claims) {
    return { team: false, spending: false, admin: false };
  }
  const team = Boolean(claims.team) && isScopeConfigured('team');
  const uidMatches = Boolean(callerUid && (!claims.uid || claims.uid === callerUid));
  return {
    team,
    spending: Boolean(claims.spending) && uidMatches && isScopeConfigured('spending'),
    admin: Boolean(claims.admin) && uidMatches && isScopeConfigured('admin'),
  };
}

function escapeDiscordText(value: string, maxLen: number): string {
  const cleaned = value
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLen)
    .replace(/<@/g, '<@\u200B')
    .replace(/@/g, '@\u200B');
  return cleaned;
}

function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 1500);
  if (!trimmed) return '';
  const candidate =
    trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed
      : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.toString().slice(0, 1500);
  } catch {
    return '';
  }
}

function isPublicHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return false;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 192 && b === 168) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  return host.includes('.');
}

function isRejectedSearchEngineUrl(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  if (host === 'vertexaisearch.cloud.google.com') return true;
  if (
    (host === 'google.com' || host.endsWith('.google.com')) &&
    (parsed.pathname.startsWith('/search') || parsed.pathname === '/url')
  ) {
    return true;
  }
  if (host === 'bing.com' || host.endsWith('.bing.com')) return true;
  return false;
}

async function resolveSafePublicVendorUrl(rawUrl: string): Promise<string> {
  const clean = sanitizeHttpUrl(rawUrl);
  if (!clean) return '';
  try {
    let parsed = new URL(clean);
    if (!isPublicHostname(parsed.hostname)) return '';
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'vertexaisearch.cloud.google.com' &&
      parsed.pathname.startsWith('/grounding-api-redirect/')
    ) {
      let location = '';
      try {
        const headRes = await fetch(parsed.toString(), {
          method: 'HEAD',
          redirect: 'manual',
          signal: AbortSignal.timeout(3500),
        });
        location = headRes.headers.get('location') || '';
        if (!location && (headRes.status === 405 || headRes.status === 400)) {
          const getRes = await fetch(parsed.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: AbortSignal.timeout(3500),
          });
          location = getRes.headers.get('location') || '';
          try {
            await getRes.body?.cancel();
          } catch {
            // ignore
          }
        }
      } catch {
        return '';
      }
      const resolvedClean = sanitizeHttpUrl(location);
      if (!resolvedClean) return '';
      parsed = new URL(resolvedClean);
      if (!isPublicHostname(parsed.hostname)) return '';
    }
    if (isRejectedSearchEngineUrl(parsed)) return '';
    return parsed.toString().slice(0, 1000);
  } catch {
    return '';
  }
}

const vendorSearchRateMap = new Map<string, { count: number; windowStart: number }>();
const VENDOR_SEARCH_WINDOW_MS = 5 * 60 * 1000;
const VENDOR_SEARCH_MAX_PER_WINDOW = 25;

function consumeVendorSearchQuota(uid: string): boolean {
  const now = Date.now();
  const rec = vendorSearchRateMap.get(uid);
  if (!rec || now - rec.windowStart > VENDOR_SEARCH_WINDOW_MS) {
    vendorSearchRateMap.set(uid, { count: 1, windowStart: now });
    return true;
  }
  if (rec.count >= VENDOR_SEARCH_MAX_PER_WINDOW) {
    return false;
  }
  rec.count += 1;
  return true;
}

function getKnownVendorDomains(vendor: string): string[] {
  const v = vendor.trim().toLowerCase();
  if (!v) return [];
  if (v.includes('rev')) return ['revrobotics.com'];
  if (v.includes('andymark')) return ['andymark.com'];
  if (v.includes('wcp') || v.includes('westcoast') || v.includes('west coast')) {
    return ['wcproducts.com'];
  }
  if (v.includes('vex')) return ['vexrobotics.com'];
  if (v.includes('mcmaster')) return ['mcmaster.com'];
  if (v.includes('thrifty')) return ['thethriftybot.com'];
  if (v.includes('sds') || v.includes('swerve drive specialties')) {
    return ['swervedrivespecialties.com'];
  }
  if (v.includes('ctre') || v.includes('cross the road')) {
    return ['ctr-electronics.com', 'store.ctr-electronics.com'];
  }
  if (v.includes('redux')) return ['reduxrobotics.com'];
  if (v.includes('studica')) return ['studica.com'];
  if (v.includes('amazon')) return ['amazon.com'];
  if (v.includes('sendcutsend')) return ['sendcutsend.com'];
  if (v.includes('osh cut') || v.includes('oshcut')) return ['oshcut.com'];
  if (v.includes('fabworks')) return ['fabworks.com'];
  if (v.includes('last anvil')) return ['lastanvil.com'];
  return [];
}

function validateDiscordRoleId(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  const unwrapped = trimmed.replace(/^<@&(\d{15,25})>$/, '$1');
  if (!/^\d{15,25}$/.test(unwrapped)) return null;
  return unwrapped;
}

function validateDiscordWebhookUrl(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const allowedHost =
      parsed.hostname === 'discord.com' || parsed.hostname === 'discordapp.com';
    if (
      parsed.protocol !== 'https:' ||
      !allowedHost ||
      !parsed.pathname.startsWith('/api/webhooks/')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function clampNonNegativeInt(val: unknown, max: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.min(max, Math.max(0, Math.floor(num)));
}

function clampOptionalPrice(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(Math.min(1000000, num) * 100) / 100;
}

const VALID_SOURCES = new Set(['Purchased', 'Outsourced', 'Inventory']);
const VALID_PART_TYPES = new Set(['Custom', 'COTS']);
const VALID_STATUSES = new Set([
  'Not Started',
  'Requested',
  'Needs Drawing',
  'Needs CAM',
  'Ready for Machine',
  'In-Progress',
  'Shipping',
  'Denied',
  'Obtained',
]);
const VALID_PRIORITIES = new Set([
  'Low Priority',
  'Regular Priority',
  'High Priority',
  'Critical Priority',
]);
const VALID_KINDS = new Set(['purchase', 'outsourced', 'spares', 'split', 'bulk']);

function sanitizeItem(raw: unknown): PurchaseRequestItemInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const partName =
    typeof obj.partName === 'string' ? escapeDiscordText(obj.partName, 120) : '';
  if (!partName) return null;

  const partNumber =
    typeof obj.partNumber === 'string'
      ? escapeDiscordText(obj.partNumber, 60)
      : '';
  const revision =
    typeof obj.revision === 'string' ? escapeDiscordText(obj.revision, 20) : '';
  const source =
    typeof obj.source === 'string' && VALID_SOURCES.has(obj.source)
      ? (obj.source as PurchaseRequestItemInput['source'])
      : 'Purchased';
  const partType: 'Custom' | 'COTS' =
    typeof obj.partType === 'string' && VALID_PART_TYPES.has(obj.partType)
      ? (obj.partType as 'Custom' | 'COTS')
      : source === 'Outsourced'
      ? 'Custom'
      : 'COTS';
  const status =
    typeof obj.status === 'string' && VALID_STATUSES.has(obj.status)
      ? obj.status
      : 'Requested';
  const subassemblyLabel =
    typeof obj.subassemblyLabel === 'string'
      ? escapeDiscordText(obj.subassemblyLabel, 160)
      : '';
  const vendorOrManufacturer =
    typeof obj.vendorOrManufacturer === 'string'
      ? escapeDiscordText(obj.vendorOrManufacturer, 100)
      : '';
  const quantity = clampNonNegativeInt(obj.quantity, 100000);
  const sparesRequested = clampNonNegativeInt(obj.sparesRequested, 10000);
  const unitPrice = clampOptionalPrice(obj.unitPrice);
  const priority =
    typeof obj.priority === 'string' && VALID_PRIORITIES.has(obj.priority)
      ? (obj.priority as PurchaseRequestItemInput['priority'])
      : 'Regular Priority';
  const vendorLink = sanitizeHttpUrl(obj.vendorLink);
  const pictureUrl = sanitizeHttpUrl(obj.pictureUrl);
  const costsMoney = obj.costsMoney === false ? false : true;
  const notes =
    typeof obj.notes === 'string' ? escapeDiscordText(obj.notes, 800) : '';
  const materialSummary =
    typeof obj.materialSummary === 'string'
      ? escapeDiscordText(obj.materialSummary, 160)
      : '';

  return {
    partName,
    partNumber,
    revision,
    partType,
    status,
    subassemblyLabel,
    source,
    costsMoney,
    vendorOrManufacturer,
    quantity,
    sparesRequested,
    unitPrice: costsMoney ? unitPrice : null,
    priority,
    vendorLink: costsMoney ? vendorLink : '',
    pictureUrl,
    notes,
    materialSummary,
  };
}

function getEmbedColor(priority: PurchaseRequestItemInput['priority']): number {
  if (priority === 'Critical Priority') return 0xdc2626;
  if (priority === 'High Priority') return 0xf59e0b;
  if (priority === 'Low Priority') return 0x71717a;
  return 0xef4444;
}

function getOrderQty(item: PurchaseRequestItemInput): number {
  return item.source === 'Inventory'
    ? item.sparesRequested
    : item.quantity + item.sparesRequested;
}

function getSharedNonEmptyAttr(
  values: string[],
  caseInsensitive = false
): string | null {
  if (values.length === 0) return null;
  const firstRaw = values[0].trim();
  if (!firstRaw) return null;
  const firstNorm = caseInsensitive ? firstRaw.toLowerCase() : firstRaw;
  for (let i = 1; i < values.length; i++) {
    const val = values[i].trim();
    const norm = caseInsensitive ? val.toLowerCase() : val;
    if (norm !== firstNorm) return null;
  }
  return firstRaw;
}

function buildDiscordPayload(params: {
  projectName: string;
  requestKind: RequestKind;
  items: PurchaseRequestItemInput[];
  requesterDisplay: string;
  pingRoleId: string | null;
  includePing: boolean;
  spendingUrl: string;
  filesUrl: string;
  filesCount: number;
  includeFilesButton?: boolean;
}): { payload: Record<string, unknown>; hasComponents: boolean } {
  const {
    projectName,
    requestKind,
    items,
    requesterDisplay,
    pingRoleId,
    includePing,
    spendingUrl,
    filesUrl,
    filesCount,
    includeFilesButton = true,
  } = params;
  const timestamp = new Date().toISOString();
  const mentionContent = includePing
    ? pingRoleId
      ? `<@&${pingRoleId}>`
      : '@Budget'
    : undefined;
  const allowedMentions =
    includePing && pingRoleId
      ? { parse: [] as string[], roles: [pingRoleId] }
      : { parse: [] as string[] };
  const hasAnyPaidItem = items.some(
    (item) => !(item.source === 'Outsourced' && !item.costsMoney)
  );
  const canUseFilesButton =
    Boolean(filesUrl) && includeFilesButton && filesUrl.length <= 512;
  const filesButtonLabel = (
    filesCount > 0
      ? `Download Files (${filesCount} file${filesCount === 1 ? '' : 's'})`
      : 'Download Request Files'
  ).slice(0, 80);
  const filesComponents = canUseFilesButton
    ? [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: filesButtonLabel,
              url: filesUrl,
            },
          ],
        },
      ]
    : undefined;
  const filesLinkLabel =
    filesCount > 0
      ? `Download Request Files (${filesCount} file${filesCount === 1 ? '' : 's'})`
      : 'Download Request Files';
  const spendingLinkBit =
    spendingUrl && hasAnyPaidItem
      ? ` • **[Open in Scratchpad (Spending Manager)](${spendingUrl})**`
      : '';
  const filesLinkBit =
    filesUrl && !canUseFilesButton
      ? ` • **[${filesLinkLabel}](${filesUrl})**`
      : '';

  if (items.length === 1) {
    const item = items[0];
    const isFreeOutsourced =
      item.source === 'Outsourced' && !item.costsMoney;
    const partLabel =
      item.partNumber && item.partType === 'Custom' && item.revision
        ? `${item.partNumber} · Rev ${item.revision}`
        : item.partNumber || '—';

    const titlePrefix =
      requestKind === 'spares'
        ? 'Spares Request'
        : requestKind === 'outsourced' ||
          (requestKind === 'bulk' && item.source === 'Outsourced')
        ? isFreeOutsourced
          ? 'Outsourced Request (No Cost)'
          : 'Outsourced Request'
        : requestKind === 'split'
        ? 'Split Purchase Request'
        : 'Purchase Request';

    const supplierTitle = item.partType === 'COTS' ? 'Vendor' : 'Manufacturer';
    const supplierDisplay =
      !isFreeOutsourced && item.vendorLink
        ? `[${item.vendorOrManufacturer || 'Open Link'}](${item.vendorLink})`
        : item.vendorOrManufacturer || '—';

    const qtyFieldName =
      item.source === 'Inventory' ? 'Spares to Buy' : 'Qty / Spares Req';
    const qtyFieldValue =
      item.source === 'Inventory'
        ? `${item.sparesRequested} (${item.quantity} in stock)`
        : `${item.quantity} / ${item.sparesRequested}`;

    const orderQty = getOrderQty(item);
    const unitPriceValue =
      item.unitPrice !== null ? `$${item.unitPrice.toFixed(2)}` : '—';
    const estTotalValue =
      item.unitPrice !== null
        ? `$${(orderQty * item.unitPrice).toFixed(2)}`
        : '—';

    const actionLinks: string[] = [];
    if (spendingUrl && !isFreeOutsourced) {
      actionLinks.push(`**[Open in Scratchpad (Spending Manager)](${spendingUrl})**`);
    }
    if (filesUrl && !canUseFilesButton) {
      actionLinks.push(`**[${filesLinkLabel}](${filesUrl})**`);
    }

    const lines = [
      `**Project:** ${projectName} • **Sub:** ${item.subassemblyLabel || '—'} • **Status:** ${item.status}`,
      `**Part #:** \`${partLabel}\` • **${supplierTitle}:** ${supplierDisplay}`,
      ...(item.source === 'Outsourced'
        ? [`**Material:** ${item.materialSummary || '—'}`]
        : []),
      `**${qtyFieldName}:** ${qtyFieldValue} • **Priority:** ${item.priority}`,
      isFreeOutsourced
        ? `**Cost:** No Cost (Sponsor / Free)${
            item.pictureUrl ? ` • [Picture](${item.pictureUrl})` : ''
          }`
        : `**Unit Price:** ${unitPriceValue} • **Est. Total (${orderQty} ea):** ${estTotalValue}${
            item.pictureUrl ? ` • [Picture](${item.pictureUrl})` : ''
          }`,
      `**Notes:** ${item.notes || 'None'}`,
      ...(actionLinks.length > 0 ? [actionLinks.join(' • ')] : []),
    ];

    const primaryEmbedUrl =
      spendingUrl && !isFreeOutsourced
        ? spendingUrl
        : !canUseFilesButton
        ? filesUrl || ''
        : '';

    const embed: Record<string, unknown> = {
      title: `${titlePrefix}: ${item.partName}`,
      ...(primaryEmbedUrl ? { url: primaryEmbedUrl } : {}),
      description: lines.join('\n').slice(0, 4000),
      color: getEmbedColor(item.priority),
      footer: {
        text: `Requested by ${requesterDisplay}`,
      },
      timestamp,
    };

    if (item.pictureUrl) {
      embed.thumbnail = { url: item.pictureUrl };
    }

    return {
      hasComponents: Boolean(filesComponents),
      payload: {
        username: 'Scratchpad',
        ...(mentionContent !== undefined ? { content: mentionContent } : {}),
        allowed_mentions: allowedMentions,
        embeds: [embed],
        ...(filesComponents ? { components: filesComponents } : {}),
      },
    };
  }

  const paidItems = items.filter(
    (item) => !(item.source === 'Outsourced' && !item.costsMoney)
  );
  const knownPrices = paidItems.filter((item) => item.unitPrice !== null);
  const combinedEstimate = knownPrices.reduce((sum, item) => {
    return sum + getOrderQty(item) * (item.unitPrice || 0);
  }, 0);
  const combinedEstimateStr = !hasAnyPaidItem
    ? 'No Cost'
    : knownPrices.length > 0
    ? `$${combinedEstimate.toFixed(2)}`
    : '—';

  const allOutsourced = items.every((item) => item.source === 'Outsourced');
  const allFreeOutsourced = items.every(
    (item) => item.source === 'Outsourced' && !item.costsMoney
  );
  const bulkTitle = allOutsourced
    ? `Bulk Outsourced Request (${items.length} parts)`
    : `Bulk Purchase Request (${items.length} parts)`;

  const sharedSupplier = getSharedNonEmptyAttr(
    items.map((item) => item.vendorOrManufacturer),
    true
  );
  const allSameLink = items.every(
    (item) => (item.vendorLink || '') === (items[0].vendorLink || '')
  );
  const sharedSubassembly = getSharedNonEmptyAttr(
    items.map((item) => item.subassemblyLabel)
  );
  const allEmptySubassembly = items.every(
    (item) => !item.subassemblyLabel.trim()
  );
  const sharedStatus = getSharedNonEmptyAttr(
    items.map((item) => item.status)
  );
  const sharedPriority = getSharedNonEmptyAttr(
    items.map((item) => item.priority)
  );
  const sharedMaterial = getSharedNonEmptyAttr(
    items.map((item) => item.materialSummary),
    true
  );
  const allEmptyMaterial = items.every(
    (item) => !item.materialSummary.trim()
  );
  const allSamePartType = items.every(
    (item) => item.partType === items[0].partType
  );
  const sharedSupplierTitle = allSamePartType
    ? items[0].partType === 'COTS'
      ? 'Vendor'
      : 'Manufacturer'
    : 'Vendor / Mfr';

  const headerLine = `**Project:** ${projectName} • **Parts:** ${items.length} • **Est. Total:** ${combinedEstimateStr}${spendingLinkBit}${filesLinkBit}`;
  const sharedGroupOne: string[] = [];
  if (sharedSupplier) {
    const sharedSupplierDisplay =
      !allFreeOutsourced && allSameLink && items[0].vendorLink
        ? `[${sharedSupplier}](${items[0].vendorLink})`
        : sharedSupplier;
    sharedGroupOne.push(`**${sharedSupplierTitle}:** ${sharedSupplierDisplay}`);
  }
  if (sharedSubassembly) {
    sharedGroupOne.push(`**Sub:** ${sharedSubassembly}`);
  }
  if (sharedMaterial) {
    sharedGroupOne.push(`**Material:** ${sharedMaterial}`);
  } else if (allOutsourced && allEmptyMaterial) {
    sharedGroupOne.push('**Material:** —');
  }

  const sharedGroupTwo: string[] = [];
  if (sharedStatus) {
    sharedGroupTwo.push(`**Status:** ${sharedStatus}`);
  }
  if (sharedPriority) {
    sharedGroupTwo.push(`**Priority:** ${sharedPriority}`);
  }

  const itemBlocks: string[] = [headerLine];
  if (sharedGroupOne.length > 0) {
    itemBlocks.push(sharedGroupOne.join(' • '));
  }
  if (sharedGroupTwo.length > 0) {
    itemBlocks.push(sharedGroupTwo.join(' • '));
  }

  let charCount = itemBlocks.join('\n').length + 2;
  let includedCount = 0;

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const isFreeOutsourced =
      item.source === 'Outsourced' && !item.costsMoney;
    const partLabel =
      item.partNumber && item.partType === 'Custom' && item.revision
        ? `${item.partNumber} · Rev ${item.revision}`
        : item.partNumber || '—';
    const supplierTitle = item.partType === 'COTS' ? 'Vendor' : 'Mfr';
    const supplierDisplay =
      !isFreeOutsourced && item.vendorLink
        ? `[${item.vendorOrManufacturer || 'Link'}](${item.vendorLink})`
        : item.vendorOrManufacturer || '—';
    const qtyLabel =
      item.source === 'Inventory'
        ? `Spares: ${item.sparesRequested} (${item.quantity} in stock)`
        : `Qty/Spares: ${item.quantity}/${item.sparesRequested}`;
    const orderQty = getOrderQty(item);
    const unitPriceLabel =
      item.unitPrice !== null ? `$${item.unitPrice.toFixed(2)}` : '—';
    const estTotalLabel =
      item.unitPrice !== null
        ? `$${(orderQty * item.unitPrice).toFixed(2)}`
        : '—';
    const costSummary = allFreeOutsourced
      ? `${orderQty} ea`
      : isFreeOutsourced
      ? `No Cost (${orderQty} ea)`
      : `${unitPriceLabel} / **${estTotalLabel}** (${orderQty} ea)`;

    const titleTags: string[] = [];
    if (!sharedStatus) titleTags.push(`**${item.status}**`);
    if (!sharedPriority) titleTags.push(item.priority);
    const titleSuffix =
      titleTags.length > 0 ? ` — ${titleTags.join(' • ')}` : '';

    const detailBits: string[] = [];
    if (!sharedSubassembly && !allEmptySubassembly) {
      detailBits.push(item.subassemblyLabel || '—');
    }
    if (!sharedSupplier) {
      detailBits.push(`${supplierTitle}: ${supplierDisplay}`);
    } else if (!isFreeOutsourced && !allSameLink && item.vendorLink) {
      detailBits.push(`[Link](${item.vendorLink})`);
    }
    if (
      item.source === 'Outsourced' &&
      !sharedMaterial &&
      !(allOutsourced && allEmptyMaterial)
    ) {
      detailBits.push(`Mat: ${item.materialSummary || '—'}`);
    }
    detailBits.push(qtyLabel, costSummary);
    if (item.pictureUrl) {
      detailBits.push(`[Pic](${item.pictureUrl})`);
    }
    if (item.notes) {
      detailBits.push(
        `Notes: ${item.notes.slice(0, 90)}${item.notes.length > 90 ? '…' : ''}`
      );
    }

    const block =
      `**${idx + 1}. ${item.partName}** (\`${partLabel}\`)${titleSuffix}\n` +
      `  ${detailBits.join(' • ')}`;

    if (charCount + block.length + 60 > 3950) {
      break;
    }
    itemBlocks.push(block);
    charCount += block.length + 2;
    includedCount++;
  }

  if (includedCount < items.length) {
    itemBlocks.push(`…and ${items.length - includedCount} more part(s).`);
  }

  return {
    hasComponents: Boolean(filesComponents),
    payload: {
      username: 'Scratchpad',
      ...(mentionContent !== undefined ? { content: mentionContent } : {}),
      allowed_mentions: allowedMentions,
      embeds: [
        {
          title: bulkTitle,
          ...(spendingUrl && hasAnyPaidItem ? { url: spendingUrl } : {}),
          description: itemBlocks.join('\n').slice(0, 4000),
          color: 0xdc2626,
          footer: {
            text: `Requested by ${requesterDisplay}`,
          },
          timestamp,
        },
      ],
      ...(filesComponents ? { components: filesComponents } : {}),
    },
  };
}

function getAllowedOriginsSet(): Set<string> {
  const allowed = new Set<string>();
  const addOrigin = (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  };

  if (process.env.APP_URL) {
    addOrigin(process.env.APP_URL);
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const part of process.env.ALLOWED_ORIGINS.split(',')) {
      addOrigin(part);
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    allowed.add('http://localhost:3000');
    allowed.add('http://127.0.0.1:3000');
  }
  return allowed;
}

function isOriginAllowed(origin: string | undefined, req: Request): boolean {
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (req.headers.host && parsedOrigin.host === req.headers.host) {
      return true;
    }
    return getAllowedOriginsSet().has(parsedOrigin.origin);
  } catch {
    return false;
  }
}

function isAllowedAppUrl(parsed: URL, req: Request): boolean {
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : '';
  const allowedByOriginHeader =
    typeof req.headers.origin === 'string' &&
    req.headers.origin === parsed.origin;
  const allowedByHost =
    (Boolean(req.headers.host) && parsed.host === req.headers.host) ||
    (Boolean(forwardedHost) && parsed.host === forwardedHost);
  const allowedByList = getAllowedOriginsSet().has(parsed.origin);
  return allowedByOriginHeader || allowedByHost || allowedByList;
}

function sanitizeSpendingUrl(raw: unknown, req: Request): string {
  const candidate = sanitizeHttpUrl(raw);
  if (candidate) {
    try {
      const parsed = new URL(candidate);
      if (isAllowedAppUrl(parsed, req) && parsed.hash.startsWith('#/spending')) {
        return parsed.toString();
      }
    } catch {
      // Fall through to APP_URL fallback
    }
  }
  const appUrl = sanitizeHttpUrl(process.env.APP_URL);
  if (appUrl) {
    try {
      const parsedApp = new URL(appUrl);
      return `${parsedApp.origin}/#/spending`;
    } catch {
      return '';
    }
  }
  return '';
}

function sanitizeRequestFilesUrl(raw: unknown, req: Request): string {
  const candidate = sanitizeHttpUrl(raw);
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (
      isAllowedAppUrl(parsed, req) &&
      parsed.hash.startsWith('#/request-files/')
    ) {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

async function resolveSupabaseCaller(
  req: Request
): Promise<{
  uid: string;
  email: string;
  name: string;
  accessToken: string;
} | null> {
  if (!supabaseAuthClient) return null;
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) return null;
  const accessToken = match[1].trim();
  try {
    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);
    if (error || !data?.user) return null;
    const sbUser = data.user;
    const meta = (sbUser.user_metadata || {}) as Record<string, unknown>;
    const emailVerified = Boolean(
      sbUser.email_confirmed_at ||
        sbUser.confirmed_at ||
        meta.email_verified === true ||
        String(meta.email_verified || '').toLowerCase() === 'true'
    );
    if (!sbUser.id || !emailVerified) return null;
    const displayName =
      typeof meta.full_name === 'string' && meta.full_name.trim()
        ? meta.full_name.trim()
        : typeof meta.name === 'string' && meta.name.trim()
        ? meta.name.trim()
        : '';
    return {
      uid: sbUser.id,
      email: typeof sbUser.email === 'string' ? sbUser.email : '',
      name: displayName,
      accessToken,
    };
  } catch {
    return null;
  }
}

async function verifySupabaseCaller(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (!supabaseAuthClient) {
    res.status(503).json({
      ok: false,
      error: 'Supabase authentication verification is not configured on this server.',
    });
    return;
  }

  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    res.status(401).json({ ok: false, error: 'Missing Authorization Bearer token.' });
    return;
  }

  try {
    const accessToken = match[1].trim();
    const { data, error } = await supabaseAuthClient.auth.getUser(accessToken);
    if (error || !data?.user) {
      res.status(401).json({ ok: false, error: 'Invalid or expired authentication token.' });
      return;
    }

    const sbUser = data.user;
    const meta = (sbUser.user_metadata || {}) as Record<string, unknown>;
    const emailVerified = Boolean(
      sbUser.email_confirmed_at ||
        sbUser.confirmed_at ||
        meta.email_verified === true ||
        String(meta.email_verified || '').toLowerCase() === 'true'
    );

    if (!sbUser.id || !emailVerified) {
      res.status(403).json({
        ok: false,
        error: 'Verified team account is required.',
      });
      return;
    }

    const displayName =
      typeof meta.full_name === 'string' && meta.full_name.trim()
        ? meta.full_name.trim()
        : typeof meta.name === 'string' && meta.name.trim()
        ? meta.name.trim()
        : '';

    req.verifiedUser = {
      uid: sbUser.id,
      email: typeof sbUser.email === 'string' ? sbUser.email : '',
      name: displayName,
    };
    req.callerAccessToken = accessToken;
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'Invalid or expired authentication token.' });
  }
}

function verifyTeamGateSession(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (isScopeConfigured('team')) {
    const claims = readGateSessionFromRequest(req);
    if (!claims?.team) {
      res.status(403).json({
        ok: false,
        code: 'TEAM_GATE_REQUIRED',
        error: 'Team passkey session expired or missing. Re-enter the team passkey and try again.',
      });
      return;
    }
  }
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '48kb' }));

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    if (origin) {
      if (!isOriginAllowed(origin, req)) {
        res.status(403).json({ ok: false, error: 'Origin not allowed.' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Passkey-Session'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/passkeys/status', async (req: Request, res: Response) => {
    const caller = await resolveSupabaseCaller(req);
    const claims = readGateSessionFromRequest(req);
    res.status(200).json({
      ok: true,
      needsBootstrap: needsPasskeyBootstrap(),
      teamConfigured: isScopeConfigured('team'),
      spendingConfigured: isScopeConfigured('spending'),
      adminConfigured: isScopeConfigured('admin'),
      unlocked: sanitizeClaimsForCaller(claims, caller?.uid),
    });
  });

  app.post('/api/passkeys/bootstrap', (req: Request, res: Response) => {
    if (!needsPasskeyBootstrap()) {
      res.status(409).json({
        ok: false,
        error: 'Workspace passkeys are already configured on the server.',
      });
      return;
    }
    const body = req.body as Record<string, unknown> | undefined;
    const teamPasskey =
      typeof body?.teamPasskey === 'string' ? body.teamPasskey.trim().slice(0, 64) : '';
    const spendingPasskey =
      typeof body?.spendingPasskey === 'string'
        ? body.spendingPasskey.trim().slice(0, 64)
        : '';
    const adminPasskey =
      typeof body?.adminPasskey === 'string' ? body.adminPasskey.trim().slice(0, 64) : '';

    if (
      teamPasskey.length < 6 ||
      spendingPasskey.length < 6 ||
      adminPasskey.length < 6
    ) {
      res.status(400).json({
        ok: false,
        error: 'Each workspace passkey must be at least 6 characters.',
      });
      return;
    }

    claimedPasskeyHashes.set('team', hashSecretScrypt(teamPasskey));
    claimedPasskeyHashes.set('spending', hashSecretScrypt(spendingPasskey));
    claimedPasskeyHashes.set('admin', hashSecretScrypt(adminPasskey));
    bootstrapClaimed = true;

    const nowSec = Math.floor(Date.now() / 1000);
    const nextClaims: GateSessionClaims = {
      team: true,
      spending: false,
      admin: false,
      iat: nowSec,
      exp: nowSec + PASSKEY_SESSION_TTL_SECONDS,
    };
    const token = signGateSession(nextClaims);
    writeGateSessionCookie(req, res, token);

    res.status(200).json({
      ok: true,
      token,
      unlocked: { team: true, spending: false, admin: false },
    });
  });

  app.post('/api/passkeys/verify', async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const scope = body?.scope;
    const passkey =
      typeof body?.passkey === 'string' ? body.passkey.trim().slice(0, 64) : '';

    if (scope !== 'team' && scope !== 'spending' && scope !== 'admin') {
      res.status(400).json({ ok: false, error: 'Invalid passkey scope.' });
      return;
    }

    let callerUid: string | undefined;
    if (scope !== 'team') {
      const caller = await resolveSupabaseCaller(req);
      if (!caller) {
        res.status(401).json({
          ok: false,
          error: 'Verified team account required.',
        });
        return;
      }
      callerUid = caller.uid;
    } else {
      const optionalCaller = await resolveSupabaseCaller(req);
      callerUid = optionalCaller?.uid;
    }

    if (!isScopeConfigured(scope)) {
      const envName =
        scope === 'team'
          ? 'TEAM_PASSKEY'
          : scope === 'spending'
          ? 'SPENDING_PASSKEY'
          : 'ADMIN_PASSKEY';
      res.status(503).json({
        ok: false,
        error: `Passkey is not configured in server secrets (${envName}).`,
      });
      return;
    }

    const clientIp = getClientIp(req);
    if (isRateLimited(clientIp, scope)) {
      res.status(429).json({
        ok: false,
        error: 'Too many failed passkey attempts. Wait a few minutes and try again.',
      });
      return;
    }

    if (!passkey || !verifyScopePasskey(scope, passkey)) {
      recordFailedAttempt(clientIp, scope);
      res.status(403).json({ ok: false, error: 'Incorrect passkey.' });
      return;
    }

    clearFailedAttempts(clientIp, scope);

    const existing = readGateSessionFromRequest(req);
    const sameUid = Boolean(
      callerUid && existing?.uid && existing.uid === callerUid
    );
    const nowSec = Math.floor(Date.now() / 1000);
    const nextClaims: GateSessionClaims = {
      team: (existing?.team ?? false) || scope === 'team',
      spending:
        ((sameUid || !existing?.uid) ? Boolean(existing?.spending) : false) ||
        scope === 'spending',
      admin:
        ((sameUid || !existing?.uid) ? Boolean(existing?.admin) : false) ||
        scope === 'admin',
      ...(callerUid ? { uid: callerUid } : existing?.uid ? { uid: existing.uid } : {}),
      iat: nowSec,
      exp: nowSec + PASSKEY_SESSION_TTL_SECONDS,
    };

    const token = signGateSession(nextClaims);
    writeGateSessionCookie(req, res, token);

    res.status(200).json({
      ok: true,
      token,
      unlocked: sanitizeClaimsForCaller(nextClaims, callerUid),
    });
  });

  app.post('/api/passkeys/logout', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const keepTeamUnlocked = body?.keepTeamUnlocked === true;
    const existing = readGateSessionFromRequest(req);

    if (keepTeamUnlocked && existing?.team && isScopeConfigured('team')) {
      const nowSec = Math.floor(Date.now() / 1000);
      const nextClaims: GateSessionClaims = {
        team: true,
        spending: false,
        admin: false,
        iat: nowSec,
        exp: nowSec + PASSKEY_SESSION_TTL_SECONDS,
      };
      const token = signGateSession(nextClaims);
      writeGateSessionCookie(req, res, token);
      res.status(200).json({
        ok: true,
        token,
        unlocked: { team: true, spending: false, admin: false },
      });
      return;
    }

    writeGateSessionCookie(req, res, '', 0);
    res.status(200).json({
      ok: true,
      token: '',
      unlocked: { team: false, spending: false, admin: false },
    });
  });

  app.post(
    '/api/projects/hash-password',
    verifySupabaseCaller,
    verifyTeamGateSession,
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown> | undefined;
      const password =
        typeof body?.password === 'string' ? body.password.trim().slice(0, 64) : '';
      if (!password) {
        res.status(400).json({
          ok: false,
          error: 'Project editor password cannot be empty.',
        });
        return;
      }
      const hash = hashSecretScrypt(password);
      res.status(200).json({ ok: true, hash });
    }
  );

  app.post(
    '/api/projects/verify-password',
    verifySupabaseCaller,
    verifyTeamGateSession,
    async (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown> | undefined;
      const projectId =
        typeof body?.projectId === 'string' ? body.projectId.trim().slice(0, 128) : '';
      const password =
        typeof body?.password === 'string' ? body.password.trim().slice(0, 64) : '';

      if (!projectId || !password) {
        res.status(400).json({ ok: false, error: 'projectId and password are required.' });
        return;
      }

      const clientIp = getClientIp(req);
      const limitKey = `proj:${projectId}`;
      if (isRateLimited(clientIp, limitKey)) {
        res.status(429).json({
          ok: false,
          error: 'Too many failed password attempts. Please try again later.',
        });
        return;
      }

      if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !req.callerAccessToken) {
        res.status(503).json({
          ok: false,
          error: 'Supabase REST configuration is missing on the server.',
        });
        return;
      }

      try {
        const restUrl = `${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/projects?id=eq.${encodeURIComponent(
          projectId
        )}&team_code=eq.FRC451&select=editor_password&limit=1`;
        let dbRes = await fetch(restUrl, {
          method: 'GET',
          headers: SUPABASE_SERVICE_ROLE_KEY
            ? buildSupabaseRestHeaders(SUPABASE_SERVICE_ROLE_KEY)
            : buildSupabaseRestHeaders(SUPABASE_PUBLISHABLE_KEY, req.callerAccessToken),
          signal: AbortSignal.timeout(8000),
        });
        if (
          SUPABASE_SERVICE_ROLE_KEY &&
          (dbRes.status === 401 || dbRes.status === 403)
        ) {
          console.warn(
            `[verify-password] Service key lookup returned ${dbRes.status}; retrying with verified caller session.`
          );
          dbRes = await fetch(restUrl, {
            method: 'GET',
            headers: buildSupabaseRestHeaders(
              SUPABASE_PUBLISHABLE_KEY,
              req.callerAccessToken
            ),
            signal: AbortSignal.timeout(8000),
          });
        }
        if (!dbRes.ok) {
          console.error(
            `[verify-password] Supabase REST lookup failed with status ${dbRes.status}.`
          );
          res.status(502).json({
            ok: false,
            error: 'Could not verify project password against database.',
          });
          return;
        }
        const rows = (await dbRes.json()) as Array<{ editor_password?: string }>;
        const storedSecret =
          Array.isArray(rows) && rows[0] && typeof rows[0].editor_password === 'string'
            ? rows[0].editor_password.trim()
            : '';

        if (!storedSecret || !verifyStoredOrEnvSecret(password, storedSecret)) {
          recordFailedAttempt(clientIp, limitKey);
          res.status(200).json({ ok: false });
          return;
        }

        clearFailedAttempts(clientIp, limitKey);
        res.status(200).json({ ok: true });
      } catch {
        res.status(502).json({
          ok: false,
          error: 'Failed to reach database for password verification.',
        });
      }
    }
  );

  app.post(
    '/api/parts/find-vendor-link',
    verifySupabaseCaller,
    verifyTeamGateSession,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!geminiClient) {
        res.status(503).json({
          ok: false,
          configured: false,
          error:
            'Web link search requires GEMINI_API_KEY in server environment variables.',
        });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      const partName =
        typeof body?.partName === 'string'
          ? body.partName.trim().slice(0, 120)
          : '';
      const partNumber =
        typeof body?.partNumber === 'string'
          ? body.partNumber.trim().slice(0, 60)
          : '';
      const vendor =
        typeof body?.vendor === 'string' ? body.vendor.trim().slice(0, 80) : '';

      if (!partName && !partNumber) {
        res.status(400).json({
          ok: false,
          error: 'Enter a Part Name or Part Number before searching for a link.',
        });
        return;
      }

      const uid = req.verifiedUser?.uid || getClientIp(req);
      if (!consumeVendorSearchQuota(uid)) {
        res.status(429).json({
          ok: false,
          error: 'Too many link searches in a short period. Wait a few minutes and try again.',
        });
        return;
      }

      const knownDomains = getKnownVendorDomains(vendor);
      const queryLines = [
        partName ? `Part Name: ${partName}` : '',
        partNumber ? `Part Number / SKU: ${partNumber}` : '',
        vendor && vendor.toLowerCase() !== 'other' ? `Preferred Vendor: ${vendor}` : '',
        knownDomains.length > 0
          ? `Preferred Vendor Domains: ${knownDomains.join(', ')}`
          : '',
      ].filter(Boolean);

      try {
        const interaction = await geminiClient.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            'You are an FRC robotics parts purchasing assistant. Use Google Search to find the exact direct product store page URL for the requested part. Strongly prioritize the preferred vendor official product store page when specified, or reputable FRC/industrial suppliers (REV Robotics, AndyMark, WestCoast Products, VEX Robotics, McMaster-Carr, The Thrifty Bot, Swerve Drive Specialties, CTRE, Redux Robotics, Studica, Amazon). Avoid Chief Delphi forum threads, social media, search result URLs, or raw PDFs unless no store page exists. Return ONLY up to 3 candidate product URLs (most exact match first), one URL per line, with no markdown or extra commentary, or respond NOT_FOUND if no reliable match is found.',
          input: `Find the direct store product page URL for this part:\n${queryLines.join('\n')}`,
          tools: [{ type: 'google_search' }],
          store: false,
        });

        const rawCandidates: Array<{ url: string; title?: string; priority: number }> = [];
        const outputText = (interaction.output_text || '').trim();
        const urlMatches = outputText.match(/https?:\/\/[^\s<>"'`)\]]+/gi) || [];
        for (const raw of urlMatches) {
          const cleaned = raw.replace(/[.,;:!?]+$/, '');
          rawCandidates.push({ url: cleaned, priority: 0 });
        }

        for (const step of interaction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    rawCandidates.push({
                      url: ann.url,
                      title: typeof ann.title === 'string' ? ann.title.trim().slice(0, 140) : undefined,
                      priority: 1,
                    });
                  }
                }
              }
            }
          }
        }

        const resolvedList: Array<{ url: string; title?: string; score: number }> = [];
        const seen = new Set<string>();
        const limitedRaw = rawCandidates.slice(0, 8);
        const resolvedUrls = await Promise.all(
          limitedRaw.map((entry) => resolveSafePublicVendorUrl(entry.url))
        );

        for (let i = 0; i < limitedRaw.length; i++) {
          const resolved = resolvedUrls[i];
          if (!resolved) continue;
          const dedupeKey = resolved.replace(/\/+$/, '').toLowerCase();
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);

          let score = limitedRaw[i].priority === 0 ? 10 : 5;
          try {
            const host = new URL(resolved).hostname.toLowerCase();
            if (
              knownDomains.some(
                (dom) => host === dom || host.endsWith(`.${dom}`)
              )
            ) {
              score += 20;
            }
            const cleanPn = partNumber.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (
              cleanPn.length >= 3 &&
              resolved.toLowerCase().replace(/[^a-z0-9]/g, '').includes(cleanPn)
            ) {
              score += 15;
            }
          } catch {
            // ignore
          }
          resolvedList.push({
            url: resolved,
            ...(limitedRaw[i].title ? { title: limitedRaw[i].title } : {}),
            score,
          });
        }

        resolvedList.sort((a, b) => b.score - a.score);
        const candidates = resolvedList.slice(0, 4).map(({ url, title }) => ({
          url,
          ...(title ? { title } : {}),
        }));

        res.status(200).json({
          ok: true,
          url: candidates[0]?.url || '',
          candidates,
        });
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Web link lookup failed.';
        const status =
          message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
            ? 429
            : 502;
        console.error('[find-vendor-link] Gemini search failed:', message);
        res.status(status).json({
          ok: false,
          error:
            status === 429
              ? 'Web link search quota was temporarily exceeded. Try again shortly.'
              : 'Could not complete web search for vendor link right now.',
        });
      }
    }
  );

  app.post(
    '/api/discord/purchase-request',
    verifySupabaseCaller,
    verifyTeamGateSession,
    async (req: AuthenticatedRequest, res: Response) => {
      const webhookUrl = validateDiscordWebhookUrl(
        process.env.DISCORD_WEBHOOK_URL
      );
      if (!webhookUrl) {
        res.status(503).json({
          ok: false,
          configured: false,
          error:
            'Discord webhook URL is not configured in server environment variables.',
        });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ ok: false, error: 'Invalid JSON body.' });
        return;
      }

      const projectName =
        typeof body.projectName === 'string'
          ? escapeDiscordText(body.projectName, 120)
          : '';
      if (!projectName) {
        res.status(400).json({ ok: false, error: 'projectName is required.' });
        return;
      }

      const requestKind: RequestKind =
        typeof body.requestKind === 'string' && VALID_KINDS.has(body.requestKind)
          ? (body.requestKind as RequestKind)
          : 'purchase';

      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0 || rawItems.length > 25) {
        res.status(400).json({
          ok: false,
          error: 'items must contain between 1 and 25 entries.',
        });
        return;
      }

      const items: PurchaseRequestItemInput[] = [];
      for (const rawItem of rawItems) {
        const clean = sanitizeItem(rawItem);
        if (!clean) {
          res.status(400).json({ ok: false, error: 'Invalid purchase request item.' });
          return;
        }
        items.push(clean);
      }

      const requester = req.verifiedUser!;
      const requesterDisplay = escapeDiscordText(
        requester.name || requester.email || requester.uid,
        100
      );

      const rawPingMode =
        typeof body.pingMode === 'string' ? body.pingMode.trim() : '';
      let includePing = false;
      let resolvedPingRoleId: string | null = null;

      if (rawPingMode === 'none') {
        includePing = false;
        resolvedPingRoleId = null;
      } else if (rawPingMode === 'role') {
        const validSelectedRole = validateDiscordRoleId(
          typeof body.pingRoleId === 'string' ? body.pingRoleId : ''
        );
        if (!validSelectedRole) {
          res.status(400).json({
            ok: false,
            error: 'Invalid Discord role ID.',
          });
          return;
        }
        includePing = true;
        resolvedPingRoleId = validSelectedRole;
      } else if (rawPingMode !== '') {
        res.status(400).json({
          ok: false,
          error: 'Invalid pingMode value.',
        });
        return;
      } else {
        resolvedPingRoleId = validateDiscordRoleId(
          process.env.DISCORD_BUDGET_ROLE_ID
        );
        includePing = true;
      }

      const spendingUrl = sanitizeSpendingUrl(body.spendingUrl, req);
      const filesUrl = sanitizeRequestFilesUrl(body.filesUrl, req);
      const filesCount = filesUrl
        ? clampNonNegativeInt(body.filesCount, 500)
        : 0;

      const primaryResult = buildDiscordPayload({
        projectName,
        requestKind,
        items,
        requesterDisplay,
        pingRoleId: resolvedPingRoleId,
        includePing,
        spendingUrl,
        filesUrl,
        filesCount,
        includeFilesButton: true,
      });

      const targetWebhookUrl = (() => {
        if (!primaryResult.hasComponents) return webhookUrl;
        const parsed = new URL(webhookUrl);
        parsed.searchParams.set('with_components', 'true');
        return parsed.toString();
      })();

      try {
        let discordRes = await fetch(targetWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(primaryResult.payload),
          signal: AbortSignal.timeout(10000),
        });

        if (!discordRes.ok && primaryResult.hasComponents && discordRes.status === 400) {
          const fallbackResult = buildDiscordPayload({
            projectName,
            requestKind,
            items,
            requesterDisplay,
            pingRoleId: resolvedPingRoleId,
            includePing,
            spendingUrl,
            filesUrl,
            filesCount,
            includeFilesButton: false,
          });
          discordRes = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(fallbackResult.payload),
            signal: AbortSignal.timeout(10000),
          });
        }

        if (!discordRes.ok) {
          res.status(502).json({
            ok: false,
            error: `Discord webhook responded with status ${discordRes.status}.`,
          });
          return;
        }

        res.status(200).json({ ok: true });
      } catch {
        res.status(502).json({
          ok: false,
          error: 'Failed to deliver purchase request notification to Discord.',
        });
      }
    }
  );

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrEnvDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(hmrEnvDisabled
          ? { hmr: false, ws: false }
          : { hmr: { server: httpServer } }),
      },
      appType: 'spa',
    });

    const hmrDisabled =
      hmrEnvDisabled ||
      vite.config.server.hmr === false ||
      vite.config.server.ws === false;

    if (hmrDisabled) {
      app.get(
        '/@vite/client',
        async (_req: Request, res: Response, next: NextFunction) => {
          try {
            const result = await vite.transformRequest('/@vite/client');
            if (!result?.code) {
              next();
              return;
            }
            const patchedCode = result.code.replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled: WebSocket connection skipped */'
            );
            res.status(200);
            res.setHeader(
              'Content-Type',
              'application/javascript; charset=utf-8'
            );
            res.setHeader('Cache-Control', 'no-cache');
            res.send(patchedCode);
          } catch {
            next();
          }
        }
      );
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
