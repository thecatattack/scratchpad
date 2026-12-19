let memoryPasskeySessionToken = '';

export function getBackendBaseUrl(): string {
  let configuredBase = (import.meta.env.VITE_BACKEND_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (
    configuredBase &&
    !configuredBase.startsWith('http://') &&
    !configuredBase.startsWith('https://') &&
    !configuredBase.startsWith('/')
  ) {
    configuredBase = `https://${configuredBase}`;
  }
  return configuredBase;
}

export function getBackendUrl(apiPath: string): string {
  const base = getBackendBaseUrl();
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function setInMemoryPasskeyToken(token: string): void {
  memoryPasskeySessionToken = token.trim();
}

export function clearInMemoryPasskeyToken(): void {
  memoryPasskeySessionToken = '';
}

export function backendFetch(
  apiPath: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (memoryPasskeySessionToken && !headers.has('X-Passkey-Session')) {
    headers.set('X-Passkey-Session', memoryPasskeySessionToken);
  }
  return fetch(getBackendUrl(apiPath), {
    ...init,
    credentials: 'include',
    headers,
  });
}
