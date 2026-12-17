import { supabase } from '../supabase';
import {
  DEFAULT_WEBHOOK_SETTINGS,
  NO_PING_ROLE_VALUE,
  PartPriority,
  WebhookPingRole,
  WebhookSettings,
} from '../types';

export interface DiscordPurchaseRequestItem {
  partName: string;
  partNumber: string;
  revision?: string;
  partType?: 'Custom' | 'COTS';
  status?: string;
  subassemblyLabel?: string;
  source: 'Purchased' | 'Outsourced' | 'Inventory';
  costsMoney?: boolean;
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

export type DiscordPingMode = 'none' | 'role';

export interface DiscordNotifyResult {
  ok: boolean;
  error?: string;
}

export function normalizeDiscordRoleId(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped = trimmed.replace(/^<@&(\d{15,25})>$/, '$1');
  if (!/^\d{15,25}$/.test(unwrapped)) return '';
  return unwrapped;
}

export function sanitizeWebhookSettings(raw: unknown): WebhookSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      roles: [],
      defaultSelection: NO_PING_ROLE_VALUE,
      freeDefaultSelection: NO_PING_ROLE_VALUE,
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawRoles = Array.isArray(obj.roles) ? obj.roles : [];
  const seenIds = new Set<string>();
  const seenRoleIds = new Set<string>();
  const cleanRoles: WebhookPingRole[] = [];

  for (let i = 0; i < rawRoles.length; i++) {
    const item = rawRoles[i];
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const name =
      typeof entry.name === 'string' ? entry.name.trim().slice(0, 40) : '';
    const roleId =
      typeof entry.roleId === 'string'
        ? normalizeDiscordRoleId(entry.roleId)
        : '';
    if (!name || !roleId || seenRoleIds.has(roleId)) continue;

    const rawId =
      typeof entry.id === 'string' ? entry.id.trim().slice(0, 64) : '';
    const id =
      rawId && rawId !== NO_PING_ROLE_VALUE && !seenIds.has(rawId)
        ? rawId
        : `role_${roleId}`;
    if (seenIds.has(id)) continue;

    seenIds.add(id);
    seenRoleIds.add(roleId);
    cleanRoles.push({ id, name, roleId });
    if (cleanRoles.length >= 25) break;
  }

  const rawDefault =
    typeof obj.defaultSelection === 'string' ? obj.defaultSelection.trim() : '';
  const hasDefaultRole = cleanRoles.some((r) => r.id === rawDefault);

  const rawFreeDefault =
    typeof obj.freeDefaultSelection === 'string'
      ? obj.freeDefaultSelection.trim()
      : '';
  const hasFreeDefaultRole = cleanRoles.some((r) => r.id === rawFreeDefault);

  return {
    roles: cleanRoles,
    defaultSelection: hasDefaultRole ? rawDefault : NO_PING_ROLE_VALUE,
    freeDefaultSelection: hasFreeDefaultRole
      ? rawFreeDefault
      : NO_PING_ROLE_VALUE,
  };
}

export function resolveDefaultWebhookSelection(
  settings: WebhookSettings = DEFAULT_WEBHOOK_SETTINGS,
  variant: 'paid' | 'free' = 'paid'
): string {
  const candidate =
    variant === 'free'
      ? settings.freeDefaultSelection
      : settings.defaultSelection;
  if (
    candidate &&
    candidate !== NO_PING_ROLE_VALUE &&
    settings.roles.some((r) => r.id === candidate)
  ) {
    return candidate;
  }
  return NO_PING_ROLE_VALUE;
}

export function buildWebhookPingOptions(
  roles: WebhookPingRole[]
): Array<{ value: string; label: string; description?: string }> {
  return [
    {
      value: NO_PING_ROLE_VALUE,
      label: 'No ping',
      description: 'Send to Discord without pinging any role',
    },
    ...roles.map((role) => ({
      value: role.id,
      label: role.name,
      description: `Role ID: ${role.roleId}`,
    })),
  ];
}

export function resolveWebhookPingSelection(
  settings: WebhookSettings,
  selectedKey: string
): { pingMode: DiscordPingMode; pingRoleId?: string } {
  if (!selectedKey || selectedKey === NO_PING_ROLE_VALUE) {
    return { pingMode: 'none' };
  }
  const matched = settings.roles.find((r) => r.id === selectedKey);
  if (!matched) {
    return { pingMode: 'none' };
  }
  const validRoleId = normalizeDiscordRoleId(matched.roleId);
  if (!validRoleId) {
    return { pingMode: 'none' };
  }
  return { pingMode: 'role', pingRoleId: validRoleId };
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
  pingMode?: DiscordPingMode;
  pingRoleId?: string;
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
        pingMode: params.pingMode ?? 'none',
        ...(params.pingMode === 'role' && params.pingRoleId
          ? { pingRoleId: params.pingRoleId }
          : {}),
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
