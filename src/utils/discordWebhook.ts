import {
  downloadTeamJsonManifest,
  resolveTeamFileUrl,
  supabase,
  uploadTeamJsonManifest,
} from '../supabase';
import { backendFetch } from './backendApi';
import {
  DEFAULT_WEBHOOK_SETTINGS,
  NO_PING_ROLE_VALUE,
  PartPriority,
  PartSource,
  StockDimensions,
  StoredFileRef,
  WebhookPingRole,
  WebhookSettings,
} from '../types';

export interface ClassifiedPartFiles {
  stlFiles: StoredFileRef[];
  dxfFiles: StoredFileRef[];
  otherFiles: StoredFileRef[];
}

export interface PartFileAttachmentSelection {
  enabled: boolean;
  attachStl: boolean;
  attachDxf: boolean;
  otherFileKeys: string[];
  renameFiles: boolean;
}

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
  materialSummary?: string;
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

export interface RequestBundleFileEntry {
  downloadName: string;
  originalName: string;
  size: number;
  url: string;
  storagePath: string;
  contentType?: string;
}

export interface RequestBundlePartEntry {
  partIds: string[];
  partName: string;
  partNumber: string;
  revision?: string;
  partType: 'Custom' | 'COTS';
  status: string;
  source: PartSource;
  costsMoney: boolean;
  vendorOrManufacturer: string;
  subassemblyLabel: string;
  quantity: number;
  sparesRequested: number;
  totalOrderQty: number;
  unitPrice: number | null;
  priority: PartPriority;
  vendorLink: string;
  pictureUrl: string;
  notes: string;
  materialCategory?: string;
  materialName?: string;
  stockShape?: string;
  dimensions?: StockDimensions;
  machines?: string[];
  drawingPdfs?: StoredFileRef[];
  allAttachedFiles?: StoredFileRef[];
  files: RequestBundleFileEntry[];
}

export interface RequestFilesBundle {
  version: 1;
  id: string;
  createdAt: string;
  createdByName: string;
  projectId: string;
  projectName: string;
  requestKind: DiscordPurchaseRequestKind;
  totalFilesCount: number;
  items: RequestBundlePartEntry[];
}

export function getStoredFileKey(file: StoredFileRef): string {
  return (file.storagePath || file.url || file.name || '').trim();
}

export function formatWebhookMaterialSummary(part: {
  materialCategory?: string;
  materialName?: string;
  stockShape?: string;
  dimensions?: StockDimensions;
}): string {
  const category = (part.materialCategory || '').trim();
  const name = (part.materialName || '').trim();
  const shape = (part.stockShape || '').trim();

  if (category === 'Stock Material') {
    const tokens: string[] = [];
    if (name) tokens.push(name);
    if (shape) tokens.push(shape);
    const dims = part.dimensions || {};
    const dimEntries = [
      dims.length?.trim() ? `L:${dims.length.trim()}` : '',
      dims.width?.trim() ? `W:${dims.width.trim()}` : '',
      dims.height?.trim() ? `H:${dims.height.trim()}` : '',
      dims.thickness?.trim() ? `T:${dims.thickness.trim()}` : '',
      dims.innerDiameter?.trim() ? `ID:${dims.innerDiameter.trim()}` : '',
      dims.outerDiameter?.trim() ? `OD:${dims.outerDiameter.trim()}` : '',
    ].filter(Boolean);
    if (dimEntries.length > 0) {
      tokens.push(`(${dimEntries.join(' × ')})`);
    }
    return (tokens.join(' ') || 'Stock Material').slice(0, 160);
  }

  if (name && category) {
    return `${name} (${category})`.slice(0, 160);
  }
  return (name || category).slice(0, 160);
}

export function classifyPartAttachedFiles(
  files: StoredFileRef[] = []
): ClassifiedPartFiles {
  const stlFiles: StoredFileRef[] = [];
  const dxfFiles: StoredFileRef[] = [];
  const otherFiles: StoredFileRef[] = [];

  for (const file of files) {
    const lowerName = (file.name || '').trim().toLowerCase();
    if (lowerName.endsWith('.stl')) {
      stlFiles.push(file);
    } else if (lowerName.endsWith('.dxf')) {
      dxfFiles.push(file);
    } else {
      otherFiles.push(file);
    }
  }

  return { stlFiles, dxfFiles, otherFiles };
}

export function createDefaultPartFileSelection(
  files: StoredFileRef[] = [],
  isFree: boolean
): PartFileAttachmentSelection {
  const classified = classifyPartAttachedFiles(files);
  const attachStl = isFree;
  const attachDxf = !isFree;
  const hasMatchingDefault = isFree
    ? classified.stlFiles.length > 0
    : classified.dxfFiles.length > 0;

  return {
    enabled: files.length > 0 && hasMatchingDefault,
    attachStl,
    attachDxf,
    otherFileKeys: [],
    renameFiles: true,
  };
}

function splitFilenameExtension(rawName: string): {
  stem: string;
  ext: string;
} {
  const trimmed = (rawName || '').trim().replace(/^.*[/\\]/, '');
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    const ext = trimmed.slice(dotIdx);
    if (/^\.[a-zA-Z0-9_-]{1,16}$/.test(ext)) {
      return { stem: trimmed.slice(0, dotIdx), ext };
    }
  }
  return { stem: trimmed || 'file', ext: '' };
}

export function indexToLetters(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

export function sanitizeWebhookFilename(raw: string): string {
  const base = raw
    .replace(/^.*[/\\]/, '')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return base.slice(0, 120) || 'file';
}

export function buildRenamedWebhookFilename(
  partName: string,
  totalQty: number,
  originalFilename: string,
  letterSuffix = ''
): string {
  const safePartName = sanitizeWebhookFilename(partName || 'part').slice(0, 90);
  const cleanQty = Number.isFinite(totalQty)
    ? Math.max(0, Math.floor(totalQty))
    : 0;
  const { ext } = splitFilenameExtension(originalFilename);
  return sanitizeWebhookFilename(`${safePartName}(${cleanQty})${letterSuffix}${ext}`);
}

export function dedupeAttachmentFilename(
  filename: string,
  usedNames: Set<string>
): string {
  const clean = sanitizeWebhookFilename(filename);
  if (!usedNames.has(clean.toLowerCase())) {
    usedNames.add(clean.toLowerCase());
    return clean;
  }

  const { stem, ext } = splitFilenameExtension(clean);
  for (let i = 0; i < 702; i++) {
    const suffix = indexToLetters(i);
    const candidate = `${stem}_${suffix}${ext}`;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
  }
  usedNames.add(clean.toLowerCase());
  return clean;
}

export function resolvePartSelectedFiles(
  files: StoredFileRef[] = [],
  selection: PartFileAttachmentSelection
): StoredFileRef[] {
  if (!selection.enabled || files.length === 0) return [];
  const otherKeySet = new Set(selection.otherFileKeys);
  const chosen: StoredFileRef[] = [];

  for (const file of files) {
    const lowerName = (file.name || '').trim().toLowerCase();
    if (lowerName.endsWith('.stl')) {
      if (selection.attachStl) chosen.push(file);
    } else if (lowerName.endsWith('.dxf')) {
      if (selection.attachDxf) chosen.push(file);
    } else if (otherKeySet.has(getStoredFileKey(file))) {
      chosen.push(file);
    }
  }
  return chosen;
}

export function resolveEntryDownloadFiles(params: {
  partName: string;
  totalQty: number;
  files: StoredFileRef[];
  selection: PartFileAttachmentSelection;
  usedNames?: Set<string>;
}): RequestBundleFileEntry[] {
  const selectedFiles = resolvePartSelectedFiles(params.files, params.selection);
  if (selectedFiles.length === 0) return [];

  const usedNames = params.usedNames ?? new Set<string>();
  const extCounts = new Map<string, number>();
  for (const file of selectedFiles) {
    const extKey = splitFilenameExtension(file.name).ext.toLowerCase();
    extCounts.set(extKey, (extCounts.get(extKey) || 0) + 1);
  }

  const extSeen = new Map<string, number>();
  const results: RequestBundleFileEntry[] = [];

  for (const file of selectedFiles) {
    const extKey = splitFilenameExtension(file.name).ext.toLowerCase();
    const seenCount = extSeen.get(extKey) || 0;
    extSeen.set(extKey, seenCount + 1);

    const hasMultipleOfType = (extCounts.get(extKey) || 0) > 1;
    const letterSuffix =
      params.selection.renameFiles && hasMultipleOfType
        ? indexToLetters(seenCount)
        : '';

    const candidateName = params.selection.renameFiles
      ? buildRenamedWebhookFilename(
          params.partName,
          params.totalQty,
          file.name,
          letterSuffix
        )
      : sanitizeWebhookFilename(file.name);
    const downloadName = dedupeAttachmentFilename(candidateName, usedNames);

    results.push({
      downloadName,
      originalName: file.name,
      size: Math.max(0, Number(file.size) || 0),
      url: (file.url || '').trim(),
      storagePath: (file.storagePath || '').trim(),
      ...(file.contentType ? { contentType: file.contentType } : {}),
    });
  }

  return results;
}

export function collectWebhookAttachmentsForEntries(
  entries: Array<{
    partName: string;
    totalQty: number;
    files: StoredFileRef[];
    selection: PartFileAttachmentSelection;
  }>
): {
  files: RequestBundleFileEntry[];
  totalSelectedCount: number;
  totalBytes: number;
} {
  const usedNames = new Set<string>();
  const allFiles: RequestBundleFileEntry[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    const resolved = resolveEntryDownloadFiles({
      partName: entry.partName,
      totalQty: entry.totalQty,
      files: entry.files,
      selection: entry.selection,
      usedNames,
    });
    for (const f of resolved) {
      totalBytes += f.size;
      allFiles.push(f);
    }
  }

  return {
    files: allFiles,
    totalSelectedCount: allFiles.length,
    totalBytes,
  };
}

export function buildRequestFilesUrl(projectId: string, bundleId: string): string {
  if (typeof window === 'undefined') return '';
  const basePath = `${window.location.origin}${window.location.pathname}`;
  return `${basePath}#/request-files/${encodeURIComponent(projectId)}/${encodeURIComponent(bundleId)}`;
}

export function getRequestBundleStoragePath(
  projectId: string,
  bundleId: string
): string {
  return `projects/${projectId}/request-bundles/${bundleId}.json`;
}

export async function createAndUploadRequestFilesBundle(params: {
  projectId: string;
  projectName: string;
  requestKind: DiscordPurchaseRequestKind;
  createdByName: string;
  entries: Array<
    Omit<RequestBundlePartEntry, 'files'> & {
      sourceFiles: StoredFileRef[];
      fileSelection: PartFileAttachmentSelection;
    }
  >;
}): Promise<{ filesUrl: string; filesCount: number; bundleId: string | null }> {
  const usedNames = new Set<string>();
  const items: RequestBundlePartEntry[] = [];
  let totalFilesCount = 0;

  for (const entry of params.entries) {
    const resolvedFiles = resolveEntryDownloadFiles({
      partName: entry.partName,
      totalQty: entry.totalOrderQty,
      files: entry.sourceFiles,
      selection: entry.fileSelection,
      usedNames,
    });
    if (resolvedFiles.length === 0) continue;

    totalFilesCount += resolvedFiles.length;
    items.push({
      partIds: entry.partIds,
      partName: entry.partName,
      partNumber: entry.partNumber,
      revision: entry.revision,
      partType: entry.partType,
      status: entry.status,
      source: entry.source,
      costsMoney: entry.costsMoney,
      vendorOrManufacturer: entry.vendorOrManufacturer,
      subassemblyLabel: entry.subassemblyLabel,
      quantity: entry.quantity,
      sparesRequested: entry.sparesRequested,
      totalOrderQty: entry.totalOrderQty,
      unitPrice: entry.unitPrice,
      priority: entry.priority,
      vendorLink: entry.vendorLink,
      pictureUrl: entry.pictureUrl,
      notes: entry.notes,
      materialCategory: entry.materialCategory,
      materialName: entry.materialName,
      stockShape: entry.stockShape,
      dimensions: entry.dimensions,
      machines: entry.machines,
      drawingPdfs: entry.drawingPdfs,
      allAttachedFiles: entry.allAttachedFiles,
      files: resolvedFiles,
    });
  }

  if (totalFilesCount === 0) {
    return { filesUrl: '', filesCount: 0, bundleId: null };
  }

  const randPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  const bundleId = `req_${Date.now().toString(36)}_${randPart}`;

  const bundle: RequestFilesBundle = {
    version: 1,
    id: bundleId,
    createdAt: new Date().toISOString(),
    createdByName: params.createdByName,
    projectId: params.projectId,
    projectName: params.projectName,
    requestKind: params.requestKind,
    totalFilesCount,
    items,
  };

  const storagePath = getRequestBundleStoragePath(params.projectId, bundleId);
  await uploadTeamJsonManifest(storagePath, bundle);

  return {
    filesUrl: buildRequestFilesUrl(params.projectId, bundleId),
    filesCount: totalFilesCount,
    bundleId,
  };
}

export async function loadRequestFilesBundle(
  projectId: string,
  bundleId: string
): Promise<RequestFilesBundle | null> {
  if (!projectId.trim() || !bundleId.trim()) return null;
  const storagePath = getRequestBundleStoragePath(projectId, bundleId);
  const data = await downloadTeamJsonManifest<RequestFilesBundle>(storagePath);
  if (!data || !Array.isArray(data.items)) return null;
  return data;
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
  filesUrl?: string;
  filesCount?: number;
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
    const spendingUrl = buildSpendingUrl(params.projectId);
    const cleanFilesUrl = (params.filesUrl || '').trim();
    const cleanFilesCount =
      typeof params.filesCount === 'number' && params.filesCount > 0
        ? Math.floor(params.filesCount)
        : 0;
    const resolvedItems = await Promise.all(
      params.items.slice(0, 25).map(async (item) => {
        const rawPic = (item.pictureUrl || '').trim();
        if (!rawPic) return item;
        const signedPic = await resolveTeamFileUrl(rawPic, {
          expiresInSeconds: 60 * 60 * 24 * 7,
        });
        return {
          ...item,
          pictureUrl: signedPic || '',
        };
      })
    );

    const response = await backendFetch('/api/discord/purchase-request', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        projectName: params.projectName,
        requestKind: params.requestKind,
        spendingUrl,
        ...(cleanFilesUrl
          ? { filesUrl: cleanFilesUrl, filesCount: cleanFilesCount }
          : {}),
        pingMode: params.pingMode ?? 'none',
        ...(params.pingMode === 'role' && params.pingRoleId
          ? { pingRoleId: params.pingRoleId }
          : {}),
        items: resolvedItems,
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
