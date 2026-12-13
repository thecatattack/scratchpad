import { supabase } from '../supabase';
import { PartPriority } from '../types';

export interface DiscordPurchaseRequestItem {
  partName: string;
  partNumber: string;
  revision?: string;
  partType?: 'Custom' | 'COTS';
  status?: string;
  subassemblyLabel?: string;
  source: 'Purchased' | 'Outsourced' | 'Inventory';
  vendorOrManufacturer?: string;
  quantity: number;
  sparesRequested: number;
  unitPrice?: number | null;
  priority: PartPriority;
  vendorLink?: string;
  pictureUrl?: string;
  notes?: string;
}

export type DiscordPurchaseRequestKind =
  | 'purchase'
  | 'outsourced'
  | 'spares'
  | 'split'
  | 'bulk';

export interface DiscordNotifyResult {
  ok: boolean;
  error?: string;
}

function getBackendEndpoint(): string {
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
  return configuredBase
    ? `${configuredBase}/api/discord/purchase-request`
    : '/api/discord/purchase-request';
}

function buildSpendingUrl(projectId?: string): string {
  if (typeof window === 'undefined') return '';
  const basePath = `${window.location.origin}${window.location.pathname}`;
  const cleanId = (projectId || '').trim();
  return cleanId
    ? `${basePath}#/spending/${encodeURIComponent(cleanId)}`
    : `${basePath}#/spending`;
}

export async function notifyDiscordPurchaseRequests(params: {
  projectId?: string;
  projectName: string;
  requestKind: DiscordPurchaseRequestKind;
  items: DiscordPurchaseRequestItem[];
}): Promise<DiscordNotifyResult> {
  if (params.items.length === 0) {
    return { ok: true };
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    return { ok: false, error: 'Not signed in.' };
  }

  try {
    const endpoint = getBackendEndpoint();
    const spendingUrl = buildSpendingUrl(params.projectId);
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        projectName: params.projectName,
        requestKind: params.requestKind,
        spendingUrl,
        items: params.items.slice(0, 25),
      }),
    });

    const data = (await response.json().catch(() => null)) as
      | { ok?: boolean; error?: string }
      | null;

    if (!response.ok || !data?.ok) {
      if (response.status === 405) {
        return {
          ok: false,
          error:
            'Static host rejected POST (405). Open your Render app URL directly, or set VITE_BACKEND_URL to your Render URL in GitHub Actions and redeploy GitHub Pages.',
        };
      }
      return {
        ok: false,
        error:
          data?.error ||
          `Notification server returned status ${response.status}.`,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Could not reach Discord notification backend.',
    };
  }
}
