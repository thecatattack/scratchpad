import { supabase } from '../supabase';
import { backendFetch } from './backendApi';

export interface VendorLinkCandidate {
  url: string;
  title?: string;
}

export interface VendorLinkSearchResult {
  url: string;
  candidates: VendorLinkCandidate[];
}

export async function findVendorLinkOnWeb(params: {
  partName: string;
  partNumber: string;
  vendor?: string;
}): Promise<VendorLinkSearchResult> {
  const partName = params.partName.trim().slice(0, 120);
  const partNumber = params.partNumber.trim().slice(0, 60);
  const vendor = (params.vendor || '').trim().slice(0, 80);

  if (!partName && !partNumber) {
    throw new Error('Enter a Part Name or Part Number before searching.');
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    throw new Error('Please sign in again before searching for vendor links.');
  }

  const res = await backendFetch('/api/parts/find-vendor-link', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ partName, partNumber, vendor }),
  });

  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    url?: string;
    candidates?: Array<{ url?: string; title?: string }>;
    error?: string;
  } | null;

  if (!res.ok || !body?.ok) {
    throw new Error(body?.error || 'Could not search for vendor link.');
  }

  const candidates: VendorLinkCandidate[] = Array.isArray(body.candidates)
    ? body.candidates
        .filter((c): c is { url: string; title?: string } => typeof c?.url === 'string' && Boolean(c.url.trim()))
        .map((c) => ({
          url: c.url.trim(),
          ...(typeof c.title === 'string' && c.title.trim() ? { title: c.title.trim() } : {}),
        }))
    : [];

  return {
    url: typeof body.url === 'string' ? body.url.trim() : candidates[0]?.url || '',
    candidates,
  };
}
