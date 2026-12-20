import { createClient, type User as SupabaseAuthUser } from '@supabase/supabase-js';
import {
  MAX_FILE_SIZE_BYTES,
  MAX_TOTAL_STORAGE_BYTES,
  StoredFileRef,
} from './types';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL?.trim() ||
  'https://owltmomxktqfnnbvodqr.supabase.co';

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  'sb_publishable_uWX2nOMbEQLMgcx8ZGMrWw_gQjMZ4Rd';

export const TEAM_STORAGE_BUCKET = 'team-files';

const OAUTH_POPUP_NAME_PREFIX = 'scratchpad_supabase_';
const OAUTH_BROADCAST_CHANNEL = 'scratchpad_supabase_oauth';
const PENDING_HASH_STORAGE_KEY = 'scratchpad_pending_hash_v1';

export function consumePendingOAuthHash(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.sessionStorage.getItem(PENDING_HASH_STORAGE_KEY);
    if (saved) {
      window.sessionStorage.removeItem(PENDING_HASH_STORAGE_KEY);
      return saved;
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

const hasOAuthParamsInLocation =
  typeof window !== 'undefined' &&
  (window.location.search.includes('code=') ||
    window.location.search.includes('error=') ||
    window.location.hash.includes('access_token=') ||
    window.location.hash.includes('error='));

export const isOAuthPopupCallback =
  typeof window !== 'undefined' &&
  hasOAuthParamsInLocation &&
  (Boolean(window.opener) ||
    (typeof window.name === 'string' &&
      window.name.startsWith(OAUTH_POPUP_NAME_PREFIX)));

export const initialHadAuthCode: boolean =
  typeof window !== 'undefined' &&
  !isOAuthPopupCallback &&
  new URLSearchParams(window.location.search).has('code');

export const initialOAuthUrlError: string | null = (() => {
  if (typeof window === 'undefined' || isOAuthPopupCallback) return null;
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return (
    searchParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error_description') ||
    hashParams.get('error') ||
    null
  );
})();

export function getAuthRedirectUrl(): string {
  if (typeof window === 'undefined') return '';
  const path = window.location.pathname || '/';
  return `${window.location.origin}${path.startsWith('/') ? path : `/${path}`}`;
}

export function cleanOAuthUrlParams(): void {
  if (typeof window === 'undefined' || isOAuthPopupCallback) return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const param of ['code', 'state', 'error', 'error_code', 'error_description']) {
      if (url.searchParams.has(param)) {
        url.searchParams.delete(param);
        changed = true;
      }
    }
    if (
      url.hash.includes('error=') ||
      url.hash.includes('error_description=') ||
      url.hash.includes('access_token=')
    ) {
      url.hash = '';
      changed = true;
    }
    if (changed) {
      window.history.replaceState({}, document.title, url.toString());
    }
  } catch {
    // Ignore history replaceState restrictions
  }
}

// If this window was opened as an OAuth popup callback, relay the callback URL
// directly to the opener iframe so PKCE code exchange uses the opener's storage.
if (isOAuthPopupCallback && typeof window !== 'undefined') {
  const payload = {
    type: 'SCRATCHPAD_SUPABASE_OAUTH',
    href: window.location.href,
  };
  if (window.opener) {
    try {
      window.opener.postMessage(payload, window.location.origin);
    } catch {
      // Fallback if opener is unavailable
    }
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
      bc.postMessage(payload);
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors
    }
  }
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    flowType: 'pkce',
    detectSessionInUrl: !isOAuthPopupCallback,
    persistSession: true,
    autoRefreshToken: true,
  },
});

export interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}

export function mapSupabaseUser(sbUser: SupabaseAuthUser | null): AppUser | null {
  if (!sbUser) return null;
  const meta = (sbUser.user_metadata || {}) as Record<string, unknown>;
  const fullName =
    typeof meta.full_name === 'string' && meta.full_name.trim()
      ? meta.full_name.trim()
      : typeof meta.name === 'string' && meta.name.trim()
      ? meta.name.trim()
      : null;
  const avatarUrl =
    typeof meta.avatar_url === 'string' && meta.avatar_url.trim()
      ? meta.avatar_url.trim()
      : typeof meta.picture === 'string' && meta.picture.trim()
      ? meta.picture.trim()
      : null;
  const emailVerified = Boolean(
    sbUser.email_confirmed_at ||
      sbUser.confirmed_at ||
      meta.email_verified === true ||
      String(meta.email_verified || '').toLowerCase() === 'true'
  );
  return {
    uid: sbUser.id,
    email: sbUser.email ?? null,
    displayName: fullName || (sbUser.email ? sbUser.email.split('@')[0] : null),
    photoURL: avatarUrl,
    emailVerified,
  };
}

export type OAuthProviderId = 'discord' | 'github';

const OAUTH_PROVIDER_LABEL: Record<OAuthProviderId, string> = {
  discord: 'Discord',
  github: 'GitHub',
};

export async function signInWithOAuthProvider(
  provider: OAuthProviderId
): Promise<void> {
  const label = OAUTH_PROVIDER_LABEL[provider];
  const redirectTo = getAuthRedirectUrl();
  const insideIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  if (!insideIframe) {
    if (typeof window !== 'undefined' && window.location.hash) {
      try {
        window.sessionStorage.setItem(
          PENDING_HASH_STORAGE_KEY,
          window.location.hash
        );
      } catch {
        // Ignore storage restriction
      }
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo },
    });
    if (error) throw error;
    return;
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
    },
  });
  if (error) throw error;
  if (!data?.url) {
    throw new Error(`Could not obtain ${label} sign-in URL from Supabase.`);
  }

  const popup = window.open(
    data.url,
    `${OAUTH_POPUP_NAME_PREFIX}${provider}_oauth`,
    'width=520,height=660,menubar=no,toolbar=no,status=no'
  );
  if (!popup) {
    throw new Error(
      'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.'
    );
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let exchangingCallback = false;
    let pollTimer: number | null = null;
    let timeoutTimer: number | null = null;
    let bc: BroadcastChannel | null = null;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      if (bc) {
        try {
          bc.close();
        } catch {
          // Ignore close errors
        }
        bc = null;
      }
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (timeoutTimer !== null) window.clearTimeout(timeoutTimer);
    };

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // Ignore cross-origin close errors
      }
      resolve();
    };

    const finishError = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // Ignore cross-origin close errors
      }
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const handleCallbackPayload = async (
      payload: { type?: string; href?: string } | null
    ) => {
      if (
        settled ||
        exchangingCallback ||
        !payload ||
        payload.type !== 'SCRATCHPAD_SUPABASE_OAUTH' ||
        !payload.href
      ) {
        return;
      }
      exchangingCallback = true;

      try {
        const callbackUrl = new URL(payload.href);
        const hashParams = new URLSearchParams(
          callbackUrl.hash.replace(/^#/, '')
        );
        const oauthError =
          callbackUrl.searchParams.get('error_description') ||
          callbackUrl.searchParams.get('error') ||
          hashParams.get('error_description') ||
          hashParams.get('error');
        if (oauthError) {
          finishError(new Error(oauthError));
          return;
        }

        const code = callbackUrl.searchParams.get('code');
        if (code) {
          const { error: exchangeErr } =
            await supabase.auth.exchangeCodeForSession(code);
          if (exchangeErr) {
            finishError(exchangeErr);
            return;
          }
          finishSuccess();
          return;
        }

        const accessToken = hashParams.get('access_token');
        const refreshToken = hashParams.get('refresh_token');
        if (accessToken && refreshToken) {
          const { error: sessionErr } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (sessionErr) {
            finishError(sessionErr);
            return;
          }
          finishSuccess();
          return;
        }

        finishError(
          new Error(`${label} sign-in did not return an authorization code.`)
        );
      } catch (err) {
        finishError(err);
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      void handleCallbackPayload(
        event.data as { type?: string; href?: string } | null
      );
    };

    window.addEventListener('message', onMessage);

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(OAUTH_BROADCAST_CHANNEL);
        bc.onmessage = (event: MessageEvent) => {
          void handleCallbackPayload(
            event.data as { type?: string; href?: string } | null
          );
        };
      } catch {
        bc = null;
      }
    }

    pollTimer = window.setInterval(async () => {
      if (popup.closed && !settled && !exchangingCallback) {
        const { data: sessionData } = await supabase.auth.getSession();
        if (settled || exchangingCallback) return;
        if (sessionData.session) {
          finishSuccess();
        } else {
          finishError(
            new Error(`${label} sign-in window was closed before completing.`)
          );
        }
      }
    }, 500);

    timeoutTimer = window.setTimeout(() => {
      finishError(new Error(`${label} sign-in timed out. Please try again.`));
    }, 180000);
  });
}

function formatEmailAuthError(err: unknown): Error {
  const msg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message)
      : err instanceof Error
      ? err.message
      : String(err);
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const lower = msg.toLowerCase();

  if (
    code === 'over_email_send_rate_limit' ||
    lower.includes('rate limit') ||
    lower.includes('for security purposes, you can only request this after')
  ) {
    return new Error(
      'Supabase email limit reached (the built-in mailer allows only 2 emails/hour and a 60s cooldown). Wait or configure custom SMTP in Supabase, or sign in with Discord/GitHub.'
    );
  }
  return err instanceof Error ? err : new Error(msg);
}

export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  displayName: string
): Promise<{ needsEmailConfirmation: boolean }> {
  const cleanName = displayName.trim().slice(0, 80);
  const redirectTo = getAuthRedirectUrl();
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: {
      emailRedirectTo: redirectTo,
      data: cleanName ? { full_name: cleanName } : undefined,
    },
  });
  if (error) throw formatEmailAuthError(error);

  if (
    data.user &&
    Array.isArray(data.user.identities) &&
    data.user.identities.length === 0
  ) {
    throw new Error(
      'An account with this email already exists (including via Discord or GitHub), so no new confirmation email was sent. Sign in directly or use "Forgot password?".'
    );
  }

  return {
    needsEmailConfirmation: !data.session,
  };
}

export async function resendSignupConfirmation(email: string): Promise<void> {
  const redirectTo = getAuthRedirectUrl();
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: email.trim(),
    options: { emailRedirectTo: redirectTo },
  });
  if (error) throw formatEmailAuthError(error);
}

export async function sendPasswordResetEmail(email: string): Promise<void> {
  const redirectTo = getAuthRedirectUrl();
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo,
  });
  if (error) throw formatEmailAuthError(error);
}

export async function updateAccountPassword(newPassword: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface SupabaseErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

export function handleSupabaseError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const rawMessage =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message)
      : error instanceof Error
      ? error.message
      : String(error);

  const errInfo: SupabaseErrorInfo = {
    error: rawMessage,
    operationType,
    path,
  };
  console.error('Supabase Error:', JSON.stringify(errInfo));
  throw new Error(rawMessage);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function getCurrentMonthKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function validateFileSize(file: File): void {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error(
      `File "${file.name}" (${formatFileSize(file.size)}) exceeds the 50 MB Supabase Free plan upload limit.`
    );
  }
}

async function compressImageIfNeeded(file: File): Promise<File> {
  const compressibleTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!compressibleTypes.includes(file.type) || file.size <= 250 * 1024) {
    return file;
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const extName = file.name.replace(/\.[^.]+$/, '.jpg');
          resolve(new File([blob], extName, { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

function sanitizeStoragePath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) =>
      segment
        .replace(/\.\./g, '_')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 120)
    )
    .filter(Boolean)
    .join('/');
  return cleaned.slice(0, 500) || `uploads/${Date.now()}_file`;
}

async function checkStorageQuotaBeforeUpload(fileSizeBytes: number): Promise<void> {
  const { data, error } = await supabase
    .from('storage_meta')
    .select('total_bytes_used')
    .eq('id', 'usage')
    .maybeSingle();

  if (error || !data) return;

  const totalBytesUsed = Number(data.total_bytes_used) || 0;

  if (totalBytesUsed + fileSizeBytes > MAX_TOTAL_STORAGE_BYTES) {
    throw new Error(
      `Upload blocked: team storage (${formatFileSize(
        totalBytesUsed
      )}) would exceed the 1 GB Supabase Free plan storage cap.`
    );
  }
}

async function recordStorageUpload(fileSizeBytes: number): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const uid = sessionData.session?.user?.id;
  if (!uid) return;

  const currentMonth = getCurrentMonthKey();
  const { error: rpcError } = await supabase.rpc('record_team_storage_upload', {
    p_bytes: fileSizeBytes,
    p_month_key: currentMonth,
    p_max_bytes: MAX_TOTAL_STORAGE_BYTES,
  });

  if (!rpcError) return;

  // Fallback direct upsert if RPC function is missing
  const { data: existing } = await supabase
    .from('storage_meta')
    .select('*')
    .eq('id', 'usage')
    .maybeSingle();

  const prevBytes = Number(existing?.total_bytes_used) || 0;
  const prevCount = Number(existing?.file_count) || 0;
  const prevMonthCount =
    existing?.month_key === currentMonth
      ? Number(existing?.monthly_uploads_count) || 0
      : 0;

  const { error: upsertError } = await supabase.from('storage_meta').upsert({
    id: 'usage',
    team_code: 'FRC451',
    total_bytes_used: Math.min(prevBytes + fileSizeBytes, MAX_TOTAL_STORAGE_BYTES),
    file_count: prevCount + 1,
    monthly_uploads_count: prevMonthCount + 1,
    month_key: currentMonth,
    updated_by: uid,
    updated_at: new Date().toISOString(),
  });
  if (upsertError) throw upsertError;
}

async function recordStorageDeletion(fileSizeBytes: number): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const uid = sessionData.session?.user?.id;
  if (!uid) return;

  const currentMonth = getCurrentMonthKey();
  try {
    const { error: rpcError } = await supabase.rpc(
      'record_team_storage_deletion',
      {
        p_bytes: fileSizeBytes,
        p_month_key: currentMonth,
      }
    );
    if (!rpcError) return;

    const { data: existing } = await supabase
      .from('storage_meta')
      .select('*')
      .eq('id', 'usage')
      .maybeSingle();
    if (!existing) return;

    await supabase
      .from('storage_meta')
      .update({
        total_bytes_used: Math.max(
          0,
          (Number(existing.total_bytes_used) || 0) - fileSizeBytes
        ),
        file_count: Math.max(0, (Number(existing.file_count) || 0) - 1),
        monthly_uploads_count:
          existing.month_key === currentMonth
            ? Number(existing.monthly_uploads_count) || 0
            : 0,
        month_key: currentMonth,
        updated_by: uid,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 'usage');
  } catch {
    // Non-fatal if ledger update races during batch delete
  }
}

export async function uploadTeamFile(
  file: File,
  storagePath: string
): Promise<StoredFileRef> {
  validateFileSize(file);
  const processedFile = await compressImageIfNeeded(file);
  validateFileSize(processedFile);
  await checkStorageQuotaBeforeUpload(processedFile.size);

  const safeStoragePath = sanitizeStoragePath(storagePath);

  const { error: uploadError } = await supabase.storage
    .from(TEAM_STORAGE_BUCKET)
    .upload(safeStoragePath, processedFile, {
      contentType: processedFile.type || 'application/octet-stream',
      upsert: true,
    });

  if (uploadError) {
    throw new Error(
      `Storage upload failed for "${file.name}" (${uploadError.message}). Verify the "${TEAM_STORAGE_BUCKET}" bucket and Storage policies exist in Supabase.`
    );
  }

  const { data: urlData } = supabase.storage
    .from(TEAM_STORAGE_BUCKET)
    .getPublicUrl(safeStoragePath);
  const url = urlData?.publicUrl || '';

  const cleanSize = Math.max(0, Math.round(processedFile.size));
  try {
    await recordStorageUpload(cleanSize);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `File uploaded to Storage, but updating storage_meta/usage ledger failed (${msg}).`
    );
  }

  return {
    name: (processedFile.name || 'file').slice(0, 200),
    size: cleanSize,
    url: url.slice(0, 2000),
    storagePath: safeStoragePath,
    contentType: (processedFile.type || 'application/octet-stream').slice(0, 120),
  };
}

export async function deleteTeamFile(
  storagePath: string,
  sizeBytes = 0
): Promise<void> {
  if (!storagePath) return;
  try {
    const { error } = await supabase.storage
      .from(TEAM_STORAGE_BUCKET)
      .remove([storagePath]);
    if (error) {
      console.warn('Storage delete warning:', error.message);
    }
  } catch (err) {
    console.warn('Storage delete warning:', err);
  }
  if (sizeBytes > 0) {
    await recordStorageDeletion(sizeBytes);
  }
}

export function extractTeamStoragePath(urlOrPath: string): string | null {
  const raw = (urlOrPath || '').trim();
  if (!raw || raw.startsWith('blob:') || raw.startsWith('data:')) {
    return null;
  }

  let candidate = '';
  if (!raw.startsWith('http://') && !raw.startsWith('https://')) {
    candidate = raw.replace(/^\/+/, '').split('?')[0];
  } else {
    const markers = [
      `/storage/v1/object/public/${TEAM_STORAGE_BUCKET}/`,
      `/storage/v1/object/sign/${TEAM_STORAGE_BUCKET}/`,
      `/storage/v1/object/authenticated/${TEAM_STORAGE_BUCKET}/`,
      `/storage/v1/object/${TEAM_STORAGE_BUCKET}/`,
    ];
    for (const marker of markers) {
      const idx = raw.indexOf(marker);
      if (idx !== -1) {
        try {
          candidate = decodeURIComponent(
            raw.slice(idx + marker.length).split('?')[0]
          );
        } catch {
          candidate = raw.slice(idx + marker.length).split('?')[0];
        }
        break;
      }
    }
  }

  const cleaned = candidate.replace(/^\/+/, '').trim();
  if (!cleaned || cleaned.includes('..')) {
    return null;
  }
  return cleaned;
}

interface SignedUrlCacheEntry {
  signedUrl: string;
  expiresAtMs: number;
}

const signedUrlCache = new Map<string, SignedUrlCacheEntry>();
const inflightSignedUrlRequests = new Map<string, Promise<string>>();

export async function resolveTeamFileUrl(
  urlOrPath: string,
  options?: { storagePath?: string; expiresInSeconds?: number }
): Promise<string> {
  const rawUrl = (urlOrPath || '').trim();
  if (rawUrl.startsWith('blob:') || rawUrl.startsWith('data:')) {
    return rawUrl;
  }

  const storagePath =
    extractTeamStoragePath(options?.storagePath || '') ||
    extractTeamStoragePath(rawUrl);

  if (!storagePath) {
    return rawUrl;
  }

  const ttlSeconds = Math.max(
    60,
    Math.min(60 * 60 * 24 * 7, Math.floor(options?.expiresInSeconds ?? 3600))
  );
  const cacheKey = `${storagePath}::${ttlSeconds}`;
  const minRemainingMs = Math.min(120_000, ttlSeconds * 250);
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAtMs - Date.now() > minRemainingMs) {
    return cached.signedUrl;
  }

  const existingInflight = inflightSignedUrlRequests.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const promise = (async () => {
    try {
      const { data, error } = await supabase.storage
        .from(TEAM_STORAGE_BUCKET)
        .createSignedUrl(storagePath, ttlSeconds);

      if (error || !data?.signedUrl) {
        return '';
      }

      signedUrlCache.set(cacheKey, {
        signedUrl: data.signedUrl,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      });
      return data.signedUrl;
    } catch {
      return '';
    } finally {
      inflightSignedUrlRequests.delete(cacheKey);
    }
  })();

  inflightSignedUrlRequests.set(cacheKey, promise);
  return promise;
}

export async function deleteTeamFileByUrl(url: string): Promise<void> {
  if (!url) return;
  const storagePath = extractTeamStoragePath(url);
  if (!storagePath) return;
  try {
    await supabase.storage.from(TEAM_STORAGE_BUCKET).remove([storagePath]);
  } catch {
    // Ignore if already deleted or external URL
  }
}

export async function uploadTeamJsonManifest(
  storagePath: string,
  payload: unknown
): Promise<string> {
  const safePath = sanitizeStoragePath(storagePath);
  const jsonText = JSON.stringify(payload);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const { error } = await supabase.storage
    .from(TEAM_STORAGE_BUCKET)
    .upload(safePath, blob, {
      contentType: 'application/json',
      upsert: true,
    });
  if (error) {
    throw new Error(`Could not save request files link (${error.message}).`);
  }
  return safePath;
}

export async function downloadTeamJsonManifest<T>(
  storagePath: string
): Promise<T | null> {
  const safePath = sanitizeStoragePath(storagePath);
  const { data, error } = await supabase.storage
    .from(TEAM_STORAGE_BUCKET)
    .download(safePath);
  if (error || !data) {
    return null;
  }
  const text = await data.text();
  return JSON.parse(text) as T;
}

export async function downloadStoredFileWithFilename(params: {
  url: string;
  storagePath?: string;
  downloadName: string;
}): Promise<void> {
  let blob: Blob | null = null;
  const cleanPath =
    extractTeamStoragePath(params.storagePath || '') ||
    extractTeamStoragePath(params.url || '');
  if (cleanPath) {
    const { data, error } = await supabase.storage
      .from(TEAM_STORAGE_BUCKET)
      .download(cleanPath);
    if (!error && data) {
      blob = data;
    }
  }

  if (!blob && params.url) {
    const resolved = await resolveTeamFileUrl(params.url, {
      storagePath: params.storagePath,
    });
    if (resolved) {
      const response = await fetch(resolved);
      if (!response.ok) {
        throw new Error(`Download failed (${response.status}).`);
      }
      blob = await response.blob();
    }
  }

  if (!blob) {
    throw new Error('Could not download file from storage.');
  }

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = params.downloadName || 'file';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 60_000);
}

