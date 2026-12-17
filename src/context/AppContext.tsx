import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AdminPasswordVault,
  CatalogLists,
  DEFAULT_CATALOG_LISTS,
  DEFAULT_MACHINES,
  DEFAULT_MODE_PASSKEYS,
  DEFAULT_USER_PREFERENCES,
  DEFAULT_WEBHOOK_SETTINGS,
  MAIN_BOM_SUBASSEMBLY_ID,
  MAX_FILE_SIZE_BYTES,
  MAX_TOTAL_STORAGE_BYTES,
  ModePasskeys,
  Part,
  Project,
  StorageUsage,
  StoredFileRef,
  Subassembly,
  UserActivityAction,
  UserActivityEntry,
  UserActivityTargetType,
  UserPreferences,
  WebhookSettings,
} from '../types';
import {
  AppUser,
  OAuthProviderId,
  OperationType,
  cleanOAuthUrlParams,
  deleteTeamFile,
  deleteTeamFileByUrl,
  getCurrentMonthKey,
  handleSupabaseError,
  initialHadAuthCode,
  initialOAuthUrlError,
  mapSupabaseUser,
  resendSignupConfirmation,
  sendPasswordResetEmail,
  signInWithEmailPassword,
  signInWithOAuthProvider,
  signUpWithEmailPassword,
  supabase,
  updateAccountPassword,
  uploadTeamFile,
} from '../supabase';
import { getPartDrawingPdfs } from '../utils/bomAggregator';
import {
  createAdminVault,
  decryptWithVaultPrivateKey,
  encryptWithVaultPublicKey,
  hashPassword,
  isHashedSecret,
  isValidAdminVault,
  normalizeSecretToHash,
  rewrapAdminVaultPrivateKey,
  unwrapAdminVaultPrivateKey,
  verifySecret,
} from '../utils/passkeyCrypto';
import { sanitizeWebhookSettings } from '../utils/discordWebhook';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export type UndoScope = 'parts-manager' | 'machining' | 'spending' | 'admin';

export interface UndoEntry {
  id: string;
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

export interface ProjectTreeSnapshot {
  project: Project;
  subassemblies: Subassembly[];
  partsBySub: Record<string, Part[]>;
}

export interface SubassemblyTreeSnapshot {
  rootId: string;
  subassemblies: Subassembly[];
  partsBySub: Record<string, Part[]>;
}

export interface UndoStateSnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

export type NewPartPayload = Omit<
  Part,
  | 'id'
  | 'projectId'
  | 'subassemblyId'
  | 'teamCode'
  | 'createdBy'
  | 'createdByName'
  | 'updatedBy'
  | 'updatedByName'
  | 'requestedBy'
  | 'requestedByName'
  | 'requestedAt'
  | 'createdAt'
  | 'updatedAt'
>;

interface AppContextValue {
  user: AppUser | null;
  authReady: boolean;
  teamUnlocked: boolean;
  adminUnlocked: boolean;
  spendingUnlocked: boolean;
  unlockedProjectIds: Record<string, boolean>;
  darkMode: boolean;
  projects: Project[];
  projectsLoading: boolean;
  machines: string[];
  catalogLists: CatalogLists;
  webhookSettings: WebhookSettings;
  modePasskeys: ModePasskeys;
  adminVault: AdminPasswordVault | null;
  adminVaultUnlocked: boolean;
  revealedModePasswords: {
    teamPasskey?: string;
    spendingPasskey?: string;
    adminPasskey?: string;
  };
  revealedProjectPasswords: Record<string, string>;
  storageUsage: StorageUsage | null;
  userPreferences: UserPreferences;
  preferencesLoading: boolean;
  toasts: ToastMessage[];
  undoBusy: boolean;
  passwordRecoveryMode: boolean;
  emailCallbackNotice: string;
  clearPasswordRecovery: () => void;
  signInWithProvider: (provider: OAuthProviderId) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (
    email: string,
    password: string,
    displayName: string
  ) => Promise<{ needsEmailConfirmation: boolean }>;
  resendEmailConfirmation: (email: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  signOutUser: (options?: { keepTeamUnlocked?: boolean }) => Promise<void>;
  unlockTeam: (passkey: string) => Promise<boolean>;
  unlockAdmin: (passkey: string) => Promise<boolean>;
  unlockAdminVault: (passkey: string) => Promise<boolean>;
  unlockSpending: (passkey: string) => Promise<boolean>;
  unlockProjectEditor: (projectId: string, password: string) => Promise<boolean>;
  toggleDarkMode: () => void;
  saveUserPreferences: (
    nextPrefs: Partial<UserPreferences>,
    options?: { silent?: boolean; logChange?: boolean }
  ) => Promise<void>;
  fetchUserActivity: (maxEntries?: number) => Promise<UserActivityEntry[]>;
  fetchAllActivity: (maxEntries?: number) => Promise<UserActivityEntry[]>;
  clearUserActivity: () => Promise<void>;
  registerProjectMetadata: (
    subs: Subassembly[],
    partsMap: Record<string, Part[]>
  ) => void;
  subscribeProjectRefresh: (
    projectId: string,
    listener: () => void
  ) => () => void;
  subscribeOptimisticPartMoves: (
    projectId: string,
    listener: (
      updates: Array<{
        partId: string;
        subassemblyId?: string;
        sortOrder?: number;
      }>
    ) => void
  ) => () => void;
  pushToast: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;
  recordUndo: (scope: UndoScope, entry: Omit<UndoEntry, 'id'>) => void;
  performUndo: (scope: UndoScope) => Promise<void>;
  performRedo: (scope: UndoScope) => Promise<void>;
  getUndoState: (scope: UndoScope) => UndoStateSnapshot;
  createProject: (input: {
    name: string;
    description?: string;
    mainBomName?: string;
    mainBomNumber?: string;
    mainBomDescription?: string;
    editorPassword: string;
    coverImageFile?: File | null;
  }) => Promise<string>;
  updateProject: (
    projectId: string,
    input: {
      name: string;
      description?: string;
      mainBomName?: string;
      mainBomNumber?: string;
      mainBomDescription?: string;
      editorPassword?: string;
      editorPasswordHash?: string;
      coverImageFile?: File | null;
      removeCoverImage?: boolean;
      coverImageUrlOverride?: string;
      preserveStorage?: boolean;
      silent?: boolean;
    }
  ) => Promise<{ coverImageUrl: string; editorPasswordHash: string }>;
  updateMainBomMeta: (
    projectId: string,
    input: {
      mainBomName?: string;
      mainBomNumber?: string;
      mainBomDescription?: string;
      mainBomDrawingPdfs?: StoredFileRef[];
      silent?: boolean;
    }
  ) => Promise<void>;
  deleteProject: (
    projectId: string,
    options?: { preserveStorage?: boolean; silent?: boolean }
  ) => Promise<void>;
  snapshotProjectTree: (projectId: string) => Promise<ProjectTreeSnapshot | null>;
  restoreProjectTree: (snapshot: ProjectTreeSnapshot) => Promise<void>;
  createSubassembly: (
    projectId: string,
    input: {
      name: string;
      assemblyNumber: string;
      parentSubassemblyId?: string;
      description?: string;
      drawingPdfs?: StoredFileRef[];
    }
  ) => Promise<string>;
  updateSubassembly: (
    projectId: string,
    subassemblyId: string,
    input: {
      name?: string;
      assemblyNumber?: string;
      parentSubassemblyId?: string;
      description?: string;
      drawingPdfs?: StoredFileRef[];
      silent?: boolean;
    }
  ) => Promise<void>;
  deleteSubassembly: (
    projectId: string,
    subassemblyId: string,
    options?: { preserveStorage?: boolean; silent?: boolean }
  ) => Promise<void>;
  snapshotSubassemblyTree: (
    projectId: string,
    subassemblyId: string
  ) => Promise<SubassemblyTreeSnapshot | null>;
  restoreSubassemblyTree: (
    projectId: string,
    snapshot: SubassemblyTreeSnapshot
  ) => Promise<void>;
  createPart: (
    projectId: string,
    subassemblyId: string,
    partData: NewPartPayload,
    options?: { customPartId?: string; silent?: boolean }
  ) => Promise<string>;
  updatePart: (
    projectId: string,
    subassemblyId: string,
    partId: string,
    updates: Partial<Part>
  ) => Promise<void>;
  moveAndReorderParts: (
    projectId: string,
    updates: Array<{
      partId: string;
      subassemblyId?: string;
      sortOrder?: number;
    }>,
    options?: {
      silent?: boolean;
      activitySummary?: string;
      targetName?: string;
    }
  ) => Promise<void>;
  deletePart: (
    projectId: string,
    subassemblyId: string,
    partId: string,
    options?: { preserveStorage?: boolean; silent?: boolean }
  ) => Promise<void>;
  restorePartSnapshot: (
    projectId: string,
    subassemblyId: string,
    partId: string,
    target: Part,
    mode: 'create' | 'update',
    options?: { currentHasRequest?: boolean }
  ) => Promise<void>;
  saveMachinesRoster: (
    nextMachines: string[],
    options?: { silent?: boolean }
  ) => Promise<void>;
  saveCatalogLists: (
    nextCatalog: CatalogLists,
    options?: { silent?: boolean }
  ) => Promise<void>;
  saveWebhookSettings: (
    nextWebhook: WebhookSettings,
    options?: { silent?: boolean }
  ) => Promise<void>;
  saveModePasskeys: (
    nextPasskeys: {
      teamPasskey?: string;
      spendingPasskey?: string;
      adminPasskey?: string;
      hashesOverride?: ModePasskeys;
      vaultOverride?: AdminPasswordVault | null;
    },
    options?: { silent?: boolean }
  ) => Promise<{
    prevHashes: ModePasskeys;
    nextHashes: ModePasskeys;
    prevVault: AdminPasswordVault | null;
    nextVault: AdminPasswordVault | null;
  }>;
  updateProjectPassword: (
    projectId: string,
    nextPasswordOrHash: string,
    options?: {
      silent?: boolean;
      isPreHashed?: boolean;
      vaultCipherOverride?: string;
    }
  ) => Promise<string>;
  recalculateStorageUsage: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function clampUtf8(value: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(value).length <= maxBytes) return value;
  let out = '';
  for (const ch of value) {
    if (encoder.encode(out + ch).length > maxBytes) break;
    out += ch;
  }
  return out;
}

function isMissingSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const msg = String((err as { message?: unknown }).message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('Could not find the table') ||
    msg.includes('does not exist')
  );
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '');
  const msg = String((err as { message?: unknown }).message || '').toLowerCase();
  return code === '42501' || msg.includes('permission denied for table');
}

function collectDescendantIds(
  rootId: string,
  allSubs: Subassembly[]
): string[] {
  const result: string[] = [];
  const visited = new Set<string>();
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    result.push(current);
    for (const sub of allSubs) {
      if ((sub.parentSubassemblyId || '') === current && !visited.has(sub.id)) {
        queue.push(sub.id);
      }
    }
  }
  return result;
}

function getUserActorLabel(u: AppUser | null): string {
  if (!u) return 'Team Member';
  const displayName = u.displayName?.trim();
  const email = u.email?.trim();
  if (displayName && email) return clampUtf8(`${displayName} (${email})`, 120);
  if (displayName) return clampUtf8(displayName, 120);
  if (email) return clampUtf8(email, 120);
  return clampUtf8(u.uid, 120);
}

const PART_STRING_BYTE_LIMITS: Record<string, number> = {
  name: 120,
  partNumber: 60,
  revision: 20,
  vendor: 80,
  manufacturer: 80,
  materialName: 80,
  pictureUrl: 2000,
  identicalGroupId: 128,
  notes: 2000,
  assignedMachinist: 80,
  vendorLink: 1000,
  machiningNotes: 1000,
  createdByName: 120,
  updatedByName: 120,
  requestedBy: 128,
  requestedByName: 120,
};

function sanitizeStoredFileRefInternal(
  raw: unknown,
  allowLegacyPathFallback: boolean
): StoredFileRef | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  const name = clampUtf8(
    typeof f.name === 'string' && f.name.trim() ? f.name.trim() : 'file',
    200
  );
  const url = clampUtf8(typeof f.url === 'string' ? f.url.trim() : '', 2000);
  let storagePath = clampUtf8(
    typeof f.storagePath === 'string' ? f.storagePath.trim() : '',
    500
  );
  if (!url) return null;
  if (!storagePath) {
    if (allowLegacyPathFallback) {
      storagePath = clampUtf8(`legacy/${name}`, 500);
    } else {
      return null;
    }
  }
  const sizeNum =
    typeof f.size === 'number' && Number.isFinite(f.size) ? Math.round(f.size) : 0;
  const size = Math.max(0, Math.min(MAX_FILE_SIZE_BYTES, sizeNum));
  const out: StoredFileRef = { name, size, url, storagePath };
  if (typeof f.contentType === 'string' && f.contentType.length > 0) {
    out.contentType = clampUtf8(f.contentType, 120);
  }
  return out;
}

function sanitizeStoredFileRef(raw: unknown): StoredFileRef | null {
  return sanitizeStoredFileRefInternal(raw, false);
}

function sanitizePartFields(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input };
  for (const [key, maxBytes] of Object.entries(PART_STRING_BYTE_LIMITS)) {
    if (typeof out[key] === 'string') {
      out[key] = clampUtf8(out[key] as string, maxBytes);
    }
  }
  if (Array.isArray(out.machines)) {
    out.machines = out.machines
      .slice(0, 25)
      .filter((m): m is string => typeof m === 'string')
      .map((m) => clampUtf8(m, 60));
  }
  if (Array.isArray(out.machinesUsed)) {
    out.machinesUsed = out.machinesUsed
      .slice(0, 25)
      .filter((m): m is string => typeof m === 'string')
      .map((m) => clampUtf8(m, 60));
  }
  if (out.dimensions && typeof out.dimensions === 'object' && !Array.isArray(out.dimensions)) {
    const allowedDimKeys = new Set([
      'length',
      'width',
      'height',
      'thickness',
      'innerDiameter',
      'outerDiameter',
    ]);
    const cleanDims: Record<string, string> = {};
    for (const [k, v] of Object.entries(out.dimensions as Record<string, unknown>)) {
      if (allowedDimKeys.has(k) && typeof v === 'string') {
        cleanDims[k] = clampUtf8(v, 30);
      }
    }
    out.dimensions = cleanDims;
  }
  if ('drawingPdf' in out) {
    out.drawingPdf = out.drawingPdf === null ? null : sanitizeStoredFileRef(out.drawingPdf);
  }
  if ('drawingPdfs' in out) {
    out.drawingPdfs = Array.isArray(out.drawingPdfs)
      ? out.drawingPdfs
          .slice(0, 15)
          .map((f) => sanitizeStoredFileRef(f))
          .filter((f): f is StoredFileRef => f !== null)
      : [];
  }
  if (Array.isArray(out.attachedFiles)) {
    out.attachedFiles = out.attachedFiles
      .slice(0, 15)
      .map((f) => sanitizeStoredFileRef(f))
      .filter((f): f is StoredFileRef => f !== null);
  }
  if ('price' in out) {
    if (out.price === null || out.price === undefined || out.price === '') {
      out.price = null;
    } else if (typeof out.price === 'number' && Number.isFinite(out.price)) {
      out.price =
        Math.round(Math.max(0, Math.min(1000000, out.price)) * 100) / 100;
    } else {
      out.price = null;
    }
  }
  if ('sortOrder' in out) {
    if (typeof out.sortOrder === 'number' && Number.isFinite(out.sortOrder)) {
      out.sortOrder = Math.trunc(out.sortOrder);
    } else {
      out.sortOrder = 0;
    }
  }
  return out;
}

const LEGACY_PART_DEFAULT_FIELDS: Record<string, unknown> = {
  vendor: '',
  manufacturer: '',
  costsMoney: false,
  machines: [],
  materialCategory: '',
  materialName: '',
  stockShape: '',
  dimensions: {},
  pictureUrl: '',
  drawingPdf: null,
  drawingPdfs: [],
  attachedFiles: [],
  identicalGroupId: '',
  notes: '',
  assignedMachinist: '',
  vendorLink: '',
  sparesRequested: 0,
  sparesCount: 0,
  totalMachined: 0,
  totalOrdered: 0,
  machinesUsed: [],
};

async function mapProjectRow(row: Record<string, unknown>): Promise<Project> {
  const rawPdfs = Array.isArray(row.main_bom_drawing_pdfs)
    ? row.main_bom_drawing_pdfs
        .map((f) => sanitizeStoredFileRefInternal(f, true))
        .filter((f): f is StoredFileRef => f !== null)
    : [];
  const editorPasswordHash = await normalizeSecretToHash(
    String(row.editor_password || '')
  );
  return {
    id: String(row.id || ''),
    teamCode: 'FRC451',
    name: String(row.name || ''),
    description: String(row.description || ''),
    mainBomName: String(row.main_bom_name || 'Main BOM'),
    mainBomNumber: String(row.main_bom_number || ''),
    mainBomDescription: String(row.main_bom_description || ''),
    mainBomDrawingPdfs: rawPdfs,
    coverImageUrl: String(row.cover_image_url || ''),
    editorPasswordHash,
    createdBy: String(row.created_by || ''),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function mapSubassemblyRow(row: Record<string, unknown>): Subassembly {
  const rawPdfs = Array.isArray(row.drawing_pdfs)
    ? row.drawing_pdfs
        .map((f) => sanitizeStoredFileRefInternal(f, true))
        .filter((f): f is StoredFileRef => f !== null)
    : [];
  return {
    id: String(row.id || ''),
    projectId: String(row.project_id || ''),
    teamCode: 'FRC451',
    name: String(row.name || ''),
    assemblyNumber: String(row.assembly_number || ''),
    parentSubassemblyId: String(row.parent_subassembly_id || ''),
    description: String(row.description || ''),
    drawingPdfs: rawPdfs,
    createdBy: String(row.created_by || ''),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function mapPartRow(row: Record<string, unknown>): Part {
  const drawingPdfs = Array.isArray(row.drawing_pdfs)
    ? row.drawing_pdfs
        .map((f) => sanitizeStoredFileRefInternal(f, true))
        .filter((f): f is StoredFileRef => f !== null)
    : [];
  const drawingPdf = row.drawing_pdf
    ? sanitizeStoredFileRefInternal(row.drawing_pdf, true)
    : drawingPdfs[0] ?? null;
  const attachedFiles = Array.isArray(row.attached_files)
    ? row.attached_files
        .map((f) => sanitizeStoredFileRefInternal(f, true))
        .filter((f): f is StoredFileRef => f !== null)
    : [];

  return {
    id: String(row.id || ''),
    projectId: String(row.project_id || ''),
    subassemblyId: String(row.subassembly_id || ''),
    teamCode: 'FRC451',
    name: String(row.name || ''),
    partNumber: String(row.part_number || ''),
    revision: String(row.revision || ''),
    quantity: Number(row.quantity ?? 1),
    type: (row.type as Part['type']) || 'Custom',
    source: (row.source as Part['source']) || 'In-House',
    vendor: String(row.vendor || ''),
    manufacturer: String(row.manufacturer || ''),
    costsMoney: Boolean(row.costs_money),
    machines: Array.isArray(row.machines)
      ? row.machines.filter((m): m is string => typeof m === 'string')
      : [],
    materialCategory:
      (row.material_category as Part['materialCategory']) || '',
    materialName: String(row.material_name || ''),
    stockShape: (row.stock_shape as Part['stockShape']) || '',
    dimensions:
      row.dimensions && typeof row.dimensions === 'object' && !Array.isArray(row.dimensions)
        ? (row.dimensions as Part['dimensions'])
        : {},
    pictureUrl: String(row.picture_url || ''),
    drawingPdf,
    drawingPdfs,
    attachedFiles,
    identicalGroupId: String(row.identical_group_id || ''),
    notes: String(row.notes || ''),
    status: (row.status as Part['status']) || 'Not Started',
    priority: (row.priority as Part['priority']) || 'Regular Priority',
    assignedMachinist: String(row.assigned_machinist || ''),
    vendorLink: String(row.vendor_link || ''),
    price:
      row.price === null || row.price === undefined || row.price === ''
        ? null
        : Number(row.price),
    sparesRequested: Number(row.spares_requested ?? 0),
    sparesCount: Number(row.spares_count ?? 0),
    totalMachined: Number(row.total_machined ?? 0),
    totalOrdered: Number(row.total_ordered ?? 0),
    machinesUsed: Array.isArray(row.machines_used)
      ? row.machines_used.filter((m): m is string => typeof m === 'string')
      : [],
    machiningNotes: String(row.machining_notes || ''),
    sortOrder: Number(row.sort_order ?? 0),
    createdBy: String(row.created_by || ''),
    createdByName: String(row.created_by_name || ''),
    updatedBy: String(row.updated_by || ''),
    updatedByName: String(row.updated_by_name || ''),
    requestedBy: String(row.requested_by || ''),
    requestedByName: String(row.requested_by_name || ''),
    requestedAt: row.requested_at ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

const PART_CAMEL_TO_SNAKE: Record<string, string> = {
  id: 'id',
  projectId: 'project_id',
  subassemblyId: 'subassembly_id',
  teamCode: 'team_code',
  name: 'name',
  partNumber: 'part_number',
  revision: 'revision',
  quantity: 'quantity',
  type: 'type',
  source: 'source',
  vendor: 'vendor',
  manufacturer: 'manufacturer',
  costsMoney: 'costs_money',
  machines: 'machines',
  materialCategory: 'material_category',
  materialName: 'material_name',
  stockShape: 'stock_shape',
  dimensions: 'dimensions',
  pictureUrl: 'picture_url',
  drawingPdf: 'drawing_pdf',
  drawingPdfs: 'drawing_pdfs',
  attachedFiles: 'attached_files',
  identicalGroupId: 'identical_group_id',
  notes: 'notes',
  status: 'status',
  priority: 'priority',
  assignedMachinist: 'assigned_machinist',
  vendorLink: 'vendor_link',
  price: 'price',
  sparesRequested: 'spares_requested',
  sparesCount: 'spares_count',
  totalMachined: 'total_machined',
  totalOrdered: 'total_ordered',
  machinesUsed: 'machines_used',
  machiningNotes: 'machining_notes',
  sortOrder: 'sort_order',
  createdBy: 'created_by',
  createdByName: 'created_by_name',
  updatedBy: 'updated_by',
  updatedByName: 'updated_by_name',
  requestedBy: 'requested_by',
  requestedByName: 'requested_by_name',
  requestedAt: 'requested_at',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
};

function toPartDbRow(camelObj: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(camelObj)) {
    const col = PART_CAMEL_TO_SNAKE[k];
    if (col && v !== undefined) {
      row[col] = v;
    }
  }
  return row;
}

function mapUserActivityRow(row: Record<string, unknown>): UserActivityEntry {
  return {
    id: String(row.id || ''),
    uid: String(row.uid || ''),
    actorName: String(row.actor_name || ''),
    action: (row.action as UserActivityAction) || 'updated',
    targetType: (row.target_type as UserActivityTargetType) || 'part',
    targetId: String(row.target_id || ''),
    targetName: String(row.target_name || ''),
    projectId: String(row.project_id || ''),
    projectName: String(row.project_name || ''),
    summary: String(row.summary || ''),
    createdAt: row.created_at ?? null,
  };
}

function safeSessionGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage restriction errors
  }
}

function safeSessionRemove(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage restriction errors
  }
}

function safeLocalGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage restriction errors
  }
}

function prefsLocalKey(uid: string): string {
  return `ca451_user_prefs_${uid}`;
}

function sortOrderLocalKey(projectId: string): string {
  return `ca451_part_sort_${projectId}`;
}

function readLocalSortOrders(projectId: string): Record<string, number> {
  const raw = safeLocalGet(sortOrderLocalKey(projectId));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        out[k] = Math.trunc(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeLocalSortOrders(
  projectId: string,
  updates: Array<{ partId: string; sortOrder?: number }>
): void {
  const existing = readLocalSortOrders(projectId);
  let changed = false;
  for (const item of updates) {
    if (
      typeof item.sortOrder === 'number' &&
      Number.isFinite(item.sortOrder)
    ) {
      const nextVal = Math.trunc(item.sortOrder);
      if (existing[item.partId] !== nextVal) {
        existing[item.partId] = nextVal;
        changed = true;
      }
    }
  }
  if (changed) {
    safeLocalSet(sortOrderLocalKey(projectId), JSON.stringify(existing));
  }
}

function normalizeUserPreferences(
  raw: Partial<UserPreferences> | null | undefined,
  fallbackDarkMode = true
): UserPreferences {
  const workspaceViews = new Set(['table', 'kanban']);
  const queueViews = new Set(['cards', 'kanban']);
  const projectTabs = new Set([
    'bom',
    'in-house',
    'purchased',
    'outsourced',
    'spares',
  ]);
  const landingModes = new Set([
    'modes',
    'bom',
    'parts-manager',
    'machining',
    'spending',
  ]);
  const pathways = new Set(['In-House', 'Outsourced', 'COTS']);
  const priorities = new Set([
    'Low Priority',
    'Regular Priority',
    'High Priority',
    'Critical Priority',
  ]);

  return {
    darkMode:
      typeof raw?.darkMode === 'boolean' ? raw.darkMode : fallbackDarkMode,
    defaultWorkspaceView:
      raw?.defaultWorkspaceView && workspaceViews.has(raw.defaultWorkspaceView)
        ? raw.defaultWorkspaceView
        : DEFAULT_USER_PREFERENCES.defaultWorkspaceView,
    defaultQueueView:
      raw?.defaultQueueView && queueViews.has(raw.defaultQueueView)
        ? raw.defaultQueueView
        : DEFAULT_USER_PREFERENCES.defaultQueueView,
    defaultProjectTab:
      raw?.defaultProjectTab && projectTabs.has(raw.defaultProjectTab)
        ? raw.defaultProjectTab
        : DEFAULT_USER_PREFERENCES.defaultProjectTab,
    defaultLandingMode:
      raw?.defaultLandingMode && landingModes.has(raw.defaultLandingMode)
        ? raw.defaultLandingMode
        : DEFAULT_USER_PREFERENCES.defaultLandingMode,
    defaultPartPathway:
      raw?.defaultPartPathway && pathways.has(raw.defaultPartPathway)
        ? raw.defaultPartPathway
        : DEFAULT_USER_PREFERENCES.defaultPartPathway,
    defaultPartPriority:
      raw?.defaultPartPriority && priorities.has(raw.defaultPartPriority)
        ? raw.defaultPartPriority
        : DEFAULT_USER_PREFERENCES.defaultPartPriority,
  };
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [user, setUser] = useState<AppUser | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [teamUnlocked, setTeamUnlocked] = useState<boolean>(
    () => safeSessionGet('ca451_team_unlocked') === 'true'
  );
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(
    () => safeSessionGet('ca451_admin_unlocked') === 'true'
  );
  const [spendingUnlocked, setSpendingUnlocked] = useState<boolean>(
    () => safeSessionGet('ca451_spending_unlocked') === 'true'
  );
  const [unlockedProjectIds, setUnlockedProjectIds] = useState<
    Record<string, boolean>
  >(() => {
    try {
      const raw = safeSessionGet('ca451_unlocked_projects');
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = safeLocalGet('ca451_theme');
    return saved ? saved === 'dark' : true;
  });

  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoading, setProjectsLoading] = useState<boolean>(true);
  const [machines, setMachines] = useState<string[]>(DEFAULT_MACHINES);
  const [catalogLists, setCatalogLists] = useState<CatalogLists>(
    DEFAULT_CATALOG_LISTS
  );
  const [webhookSettings, setWebhookSettings] = useState<WebhookSettings>(
    DEFAULT_WEBHOOK_SETTINGS
  );
  const [modePasskeys, setModePasskeys] = useState<ModePasskeys>(
    DEFAULT_MODE_PASSKEYS
  );
  const [adminVault, setAdminVault] = useState<AdminPasswordVault | null>(null);
  const adminVaultRef = useRef<AdminPasswordVault | null>(null);
  adminVaultRef.current = adminVault;
  const adminVaultPrivateKeyRef = useRef<CryptoKey | null>(null);
  const lastTeamPasskeyRef = useRef<string>('');
  const verifiedTeamHashRef = useRef<string>('');
  const [adminVaultUnlocked, setAdminVaultUnlocked] = useState(false);
  const [revealedModePasswords, setRevealedModePasswords] = useState<{
    teamPasskey?: string;
    spendingPasskey?: string;
    adminPasskey?: string;
  }>({});
  const [revealedProjectPasswords, setRevealedProjectPasswords] = useState<
    Record<string, string>
  >({});
  const [storageUsage, setStorageUsage] = useState<StorageUsage | null>(null);
  const [userPreferences, setUserPreferences] = useState<UserPreferences>(() => {
    const saved = safeLocalGet('ca451_theme');
    return {
      ...DEFAULT_USER_PREFERENCES,
      darkMode: saved ? saved === 'dark' : true,
    };
  });
  const [preferencesLoading, setPreferencesLoading] = useState(false);
  const userPreferencesRef = useRef<UserPreferences>(userPreferences);
  userPreferencesRef.current = userPreferences;
  const projectsRef = useRef<Project[]>(projects);
  projectsRef.current = projects;
  const knownSubNamesRef = useRef<
    Map<string, { name: string; assemblyNumber: string }>
  >(new Map());
  const knownPartNamesRef = useRef<
    Map<string, { name: string; partNumber: string }>
  >(new Map());
  const projectRefreshListenersRef = useRef<Map<string, Set<() => void>>>(
    new Map()
  );
  const optimisticPartMoveListenersRef = useRef<
    Map<
      string,
      Set<
        (
          updates: Array<{
            partId: string;
            subassemblyId?: string;
            sortOrder?: number;
          }>
        ) => void
      >
    >
  >(new Map());
  const schemaWarnedRef = useRef(false);
  const permWarnedRef = useRef(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  type UndoStackMap = Record<UndoScope, { past: UndoEntry[]; future: UndoEntry[] }>;
  const emptyStacks = (): UndoStackMap => ({
    'parts-manager': { past: [], future: [] },
    machining: { past: [], future: [] },
    spending: { past: [], future: [] },
    admin: { past: [], future: [] },
  });
  const [undoStacks, setUndoStacks] = useState<UndoStackMap>(emptyStacks);
  const undoStacksRef = useRef<UndoStackMap>(undoStacks);
  undoStacksRef.current = undoStacks;
  const [undoBusy, setUndoBusy] = useState(false);
  const undoBusyRef = useRef(false);

  const pushToast = useCallback(
    (type: ToastMessage['type'], text: string) => {
      const id = makeId('toast');
      setToasts((prev) => [...prev, { id, type, text }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notifyProjectRefresh = useCallback((projectId: string) => {
    const listeners = projectRefreshListenersRef.current.get(projectId);
    if (!listeners) return;
    listeners.forEach((fn) => fn());
  }, []);

  const subscribeProjectRefresh = useCallback(
    (projectId: string, listener: () => void) => {
      let set = projectRefreshListenersRef.current.get(projectId);
      if (!set) {
        set = new Set();
        projectRefreshListenersRef.current.set(projectId, set);
      }
      set.add(listener);
      return () => {
        const cur = projectRefreshListenersRef.current.get(projectId);
        if (!cur) return;
        cur.delete(listener);
        if (cur.size === 0) {
          projectRefreshListenersRef.current.delete(projectId);
        }
      };
    },
    []
  );

  const notifyOptimisticPartMoves = useCallback(
    (
      projectId: string,
      updates: Array<{
        partId: string;
        subassemblyId?: string;
        sortOrder?: number;
      }>
    ) => {
      const listeners = optimisticPartMoveListenersRef.current.get(projectId);
      if (!listeners) return;
      listeners.forEach((fn) => fn(updates));
    },
    []
  );

  const subscribeOptimisticPartMoves = useCallback(
    (
      projectId: string,
      listener: (
        updates: Array<{
          partId: string;
          subassemblyId?: string;
          sortOrder?: number;
        }>
      ) => void
    ) => {
      let set = optimisticPartMoveListenersRef.current.get(projectId);
      if (!set) {
        set = new Set();
        optimisticPartMoveListenersRef.current.set(projectId, set);
      }
      set.add(listener);
      return () => {
        const cur = optimisticPartMoveListenersRef.current.get(projectId);
        if (!cur) return;
        cur.delete(listener);
        if (cur.size === 0) {
          optimisticPartMoveListenersRef.current.delete(projectId);
        }
      };
    },
    []
  );

  const recordUndo = useCallback(
    (scope: UndoScope, entry: Omit<UndoEntry, 'id'>) => {
      const fullEntry: UndoEntry = { ...entry, id: makeId('undo') };
      setUndoStacks((prev) => {
        const cur = prev[scope];
        const nextPast = [...cur.past, fullEntry].slice(-30);
        const updated: UndoStackMap = {
          ...prev,
          [scope]: { past: nextPast, future: [] },
        };
        undoStacksRef.current = updated;
        return updated;
      });
    },
    []
  );

  const performUndo = useCallback(
    async (scope: UndoScope) => {
      if (undoBusyRef.current) return;
      const cur = undoStacksRef.current[scope];
      if (!cur || cur.past.length === 0) return;
      const entry = cur.past[cur.past.length - 1];
      undoBusyRef.current = true;
      setUndoBusy(true);
      try {
        await entry.undo();
        setUndoStacks((prev) => {
          const latest = prev[scope];
          const idx = latest.past.findIndex((e) => e.id === entry.id);
          if (idx === -1) return prev;
          const nextPast = latest.past.filter((e) => e.id !== entry.id);
          const nextFuture = [...latest.future, entry].slice(-30);
          const updated: UndoStackMap = {
            ...prev,
            [scope]: { past: nextPast, future: nextFuture },
          };
          undoStacksRef.current = updated;
          return updated;
        });
        pushToast('info', `Undid: ${entry.label}`);
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error ? err.message : `Failed to undo: ${entry.label}`
        );
      } finally {
        undoBusyRef.current = false;
        setUndoBusy(false);
      }
    },
    [pushToast]
  );

  const performRedo = useCallback(
    async (scope: UndoScope) => {
      if (undoBusyRef.current) return;
      const cur = undoStacksRef.current[scope];
      if (!cur || cur.future.length === 0) return;
      const entry = cur.future[cur.future.length - 1];
      undoBusyRef.current = true;
      setUndoBusy(true);
      try {
        await entry.redo();
        setUndoStacks((prev) => {
          const latest = prev[scope];
          const idx = latest.future.findIndex((e) => e.id === entry.id);
          if (idx === -1) return prev;
          const nextFuture = latest.future.filter((e) => e.id !== entry.id);
          const nextPast = [...latest.past, entry].slice(-30);
          const updated: UndoStackMap = {
            ...prev,
            [scope]: { past: nextPast, future: nextFuture },
          };
          undoStacksRef.current = updated;
          return updated;
        });
        pushToast('info', `Redid: ${entry.label}`);
      } catch (err) {
        pushToast(
          'error',
          err instanceof Error ? err.message : `Failed to redo: ${entry.label}`
        );
      } finally {
        undoBusyRef.current = false;
        setUndoBusy(false);
      }
    },
    [pushToast]
  );

  const getUndoState = useCallback(
    (scope: UndoScope): UndoStateSnapshot => {
      const stack = undoStacks[scope];
      const lastPast = stack.past[stack.past.length - 1];
      const lastFuture = stack.future[stack.future.length - 1];
      return {
        canUndo: stack.past.length > 0,
        canRedo: stack.future.length > 0,
        undoLabel: lastPast ? lastPast.label : null,
        redoLabel: lastFuture ? lastFuture.label : null,
      };
    },
    [undoStacks]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    safeLocalSet('ca451_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const registerProjectMetadata = useCallback(
    (subs: Subassembly[], partsMap: Record<string, Part[]>) => {
      for (const s of subs) {
        knownSubNamesRef.current.set(s.id, {
          name: s.name,
          assemblyNumber: s.assemblyNumber,
        });
      }
      for (const partList of Object.values(partsMap)) {
        for (const p of partList) {
          knownPartNamesRef.current.set(p.id, {
            name: p.name,
            partNumber: p.partNumber,
          });
        }
      }
    },
    []
  );

  const logUserActivity = useCallback(
    async (entry: {
      action: UserActivityAction;
      targetType: UserActivityTargetType;
      targetId?: string;
      targetName: string;
      projectId?: string;
      projectName?: string;
      summary: string;
    }) => {
      if (!user || !user.emailVerified) return;
      const activityId = makeId('act');
      const actorName = getUserActorLabel(user);
      const resolvedProjectId = clampUtf8((entry.projectId || '').trim(), 128);
      const resolvedProjectName = clampUtf8(
        (
          entry.projectName ||
          (resolvedProjectId
            ? projectsRef.current.find((p) => p.id === resolvedProjectId)?.name
            : '') ||
          ''
        ).trim(),
        120
      );
      const baseRow = {
        id: activityId,
        uid: user.uid,
        action: entry.action,
        target_type: entry.targetType,
        target_id: clampUtf8((entry.targetId || '').trim(), 128),
        target_name: clampUtf8(entry.targetName.trim() || 'Item', 160),
        project_id: resolvedProjectId,
        project_name: resolvedProjectName,
        summary: clampUtf8(entry.summary.trim() || 'Updated item', 240),
        created_at: nowIso(),
      };
      try {
        const { error } = await supabase
          .from('user_activity')
          .insert({ ...baseRow, actor_name: actorName });
        if (error) {
          const missingActorCol =
            error.code === 'PGRST204' ||
            error.code === '42703' ||
            error.message.toLowerCase().includes('actor_name');
          if (missingActorCol) {
            const { error: retryErr } = await supabase
              .from('user_activity')
              .insert(baseRow);
            if (retryErr) {
              console.warn('Activity log write skipped:', retryErr.message);
            }
          } else {
            console.warn('Activity log write skipped:', error.message);
          }
        }
      } catch (err) {
        console.warn('Activity log write skipped:', err);
      }
    },
    [user]
  );

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      const updatedPrefs = { ...userPreferencesRef.current, darkMode: next };
      userPreferencesRef.current = updatedPrefs;
      setUserPreferences(updatedPrefs);
      if (user && user.emailVerified) {
        safeLocalSet(prefsLocalKey(user.uid), JSON.stringify(updatedPrefs));
        void supabase
          .from('user_preferences')
          .upsert({
            uid: user.uid,
            dark_mode: updatedPrefs.darkMode,
            default_workspace_view: updatedPrefs.defaultWorkspaceView,
            default_queue_view: updatedPrefs.defaultQueueView,
            default_project_tab: updatedPrefs.defaultProjectTab,
            default_landing_mode: updatedPrefs.defaultLandingMode,
            default_part_pathway: updatedPrefs.defaultPartPathway,
            default_part_priority: updatedPrefs.defaultPartPriority,
            updated_at: nowIso(),
          })
          .then(({ error }) => {
            if (error) {
              console.warn('Theme preference sync skipped:', error.message);
            }
          });
      }
      return next;
    });
  }, [user]);

  const saveUserPreferences = useCallback(
    async (
      nextPrefs: Partial<UserPreferences>,
      options?: { silent?: boolean; logChange?: boolean }
    ) => {
      const merged = normalizeUserPreferences(
        { ...userPreferencesRef.current, ...nextPrefs },
        darkMode
      );
      userPreferencesRef.current = merged;
      setUserPreferences(merged);
      setDarkMode(merged.darkMode);

      if (!user || !user.emailVerified) {
        if (!options?.silent) {
          pushToast('success', 'Default preferences saved locally.');
        }
        return;
      }

      safeLocalSet(prefsLocalKey(user.uid), JSON.stringify(merged));
      const { error } = await supabase.from('user_preferences').upsert({
        uid: user.uid,
        dark_mode: merged.darkMode,
        default_workspace_view: merged.defaultWorkspaceView,
        default_queue_view: merged.defaultQueueView,
        default_project_tab: merged.defaultProjectTab,
        default_landing_mode: merged.defaultLandingMode,
        default_part_pathway: merged.defaultPartPathway,
        default_part_priority: merged.defaultPartPriority,
        updated_at: nowIso(),
      });
      if (error) {
        handleSupabaseError(
          error,
          OperationType.WRITE,
          `user_preferences/${user.uid}`
        );
      }

      if (options?.logChange !== false) {
        void logUserActivity({
          action: 'settings',
          targetType: 'preferences',
          targetId: 'defaults',
          targetName: 'Profile Defaults',
          summary: `${merged.darkMode ? 'Dark' : 'Light'} theme · ${merged.defaultWorkspaceView} BOM · ${merged.defaultQueueView} queues`,
        });
      }
      if (!options?.silent) {
        pushToast('success', 'Default preferences saved.');
      }
    },
    [user, darkMode, pushToast, logUserActivity]
  );

  const fetchUserActivity = useCallback(
    async (maxEntries = 100): Promise<UserActivityEntry[]> => {
      if (!user || !user.emailVerified) return [];
      const boundedLimit = Math.min(100, Math.max(1, Math.floor(maxEntries)));
      const { data, error } = await supabase
        .from('user_activity')
        .select('*')
        .eq('uid', user.uid)
        .order('created_at', { ascending: false })
        .limit(boundedLimit);

      if (error) {
        handleSupabaseError(
          error,
          OperationType.LIST,
          `user_activity/${user.uid}`
        );
      }
      return (data || []).map((row) =>
        mapUserActivityRow(row as Record<string, unknown>)
      );
    },
    [user]
  );

  const fetchAllActivity = useCallback(
    async (maxEntries = 250): Promise<UserActivityEntry[]> => {
      if (!user || !user.emailVerified) return [];
      const boundedLimit = Math.min(500, Math.max(1, Math.floor(maxEntries)));
      const { data, error } = await supabase
        .from('user_activity')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(boundedLimit);

      if (error) {
        handleSupabaseError(error, OperationType.LIST, 'user_activity/all');
      }
      return (data || []).map((row) =>
        mapUserActivityRow(row as Record<string, unknown>)
      );
    },
    [user]
  );

  const clearUserActivity = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    const { error } = await supabase
      .from('user_activity')
      .delete()
      .eq('uid', user.uid);
    if (error) {
      handleSupabaseError(
        error,
        OperationType.DELETE,
        `user_activity/${user.uid}`
      );
    }
    pushToast('success', 'Activity log cleared.');
  }, [user, pushToast]);

  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [emailCallbackNotice, setEmailCallbackNotice] = useState('');

  const clearPasswordRecovery = useCallback(() => {
    setPasswordRecoveryMode(false);
  }, []);

  // Supabase Auth listener
  useEffect(() => {
    let mounted = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      const mapped = mapSupabaseUser(data.session?.user ?? null);
      setUser(mapped);
      setAuthReady(true);
      if (!mapped && initialHadAuthCode && !initialOAuthUrlError) {
        setEmailCallbackNotice(
          'Email link opened! If you just confirmed your email, sign in below with your email and password.'
        );
      }
      cleanOAuthUrlParams();
    });

    const { data: authSub } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!mounted) return;
        if (event === 'PASSWORD_RECOVERY') {
          setPasswordRecoveryMode(true);
        }
        if (event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY') {
          setEmailCallbackNotice('');
          cleanOAuthUrlParams();
        }
        setUser(mapSupabaseUser(session?.user ?? null));
        setAuthReady(true);
      }
    );

    return () => {
      mounted = false;
      authSub.subscription.unsubscribe();
    };
  }, []);

  // Load user preferences once per authenticated user session
  useEffect(() => {
    if (!authReady) return;
    if (!user || !user.emailVerified) {
      const savedTheme = safeLocalGet('ca451_theme');
      const fallback = {
        ...DEFAULT_USER_PREFERENCES,
        darkMode: savedTheme ? savedTheme === 'dark' : true,
      };
      setUserPreferences(fallback);
      setPreferencesLoading(false);
      return;
    }

    let cancelled = false;
    const savedTheme = safeLocalGet('ca451_theme');
    const themeFallback = savedTheme ? savedTheme === 'dark' : true;
    const cachedRaw = safeLocalGet(prefsLocalKey(user.uid));
    if (cachedRaw) {
      try {
        const cached = normalizeUserPreferences(
          JSON.parse(cachedRaw) as Partial<UserPreferences>,
          themeFallback
        );
        setUserPreferences(cached);
        setDarkMode(cached.darkMode);
      } catch {
        // Ignore invalid cached JSON
      }
    }

    setPreferencesLoading(true);
    void supabase
      .from('user_preferences')
      .select('*')
      .eq('uid', user.uid)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        setPreferencesLoading(false);
        if (error) {
          if (!isMissingSchemaError(error)) {
            console.warn('Could not load user preferences:', error.message);
          }
          return;
        }
        if (data) {
          const loaded = normalizeUserPreferences(
            {
              darkMode: Boolean(data.dark_mode),
              defaultWorkspaceView:
                data.default_workspace_view as UserPreferences['defaultWorkspaceView'],
              defaultQueueView:
                data.default_queue_view as UserPreferences['defaultQueueView'],
              defaultProjectTab:
                data.default_project_tab as UserPreferences['defaultProjectTab'],
              defaultLandingMode:
                data.default_landing_mode as UserPreferences['defaultLandingMode'],
              defaultPartPathway:
                data.default_part_pathway as UserPreferences['defaultPartPathway'],
              defaultPartPriority:
                data.default_part_priority as UserPreferences['defaultPartPriority'],
            },
            themeFallback
          );
          setUserPreferences(loaded);
          setDarkMode(loaded.darkMode);
          safeLocalSet(prefsLocalKey(user.uid), JSON.stringify(loaded));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  const loadProjects = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .eq('team_code', 'FRC451')
      .order('name', { ascending: true });

    if (error) {
      if (isMissingSchemaError(error) && !schemaWarnedRef.current) {
        schemaWarnedRef.current = true;
        pushToast(
          'error',
          'Supabase tables not found. Run supabase/schema.sql in your Supabase SQL Editor first.'
        );
      } else if (isPermissionDeniedError(error)) {
        console.error('Permission denied loading projects:', error.message);
        if (!permWarnedRef.current) {
          permWarnedRef.current = true;
          pushToast(
            'error',
            'Database permissions missing for signed-in users. Re-run the latest supabase/schema.sql (with GRANT statements) in Supabase SQL Editor.'
          );
        }
      } else if (!isMissingSchemaError(error)) {
        console.error('Error loading projects:', error.message);
      }
      setProjectsLoading(false);
      return;
    }

    const list = await Promise.all(
      (data || []).map((row) => mapProjectRow(row as Record<string, unknown>))
    );
    list.sort((a, b) => a.name.localeCompare(b.name));
    setProjects(list);
    setProjectsLoading(false);
  }, [user, pushToast]);

  const decryptVaultEntries = useCallback(
    async (vault: AdminPasswordVault | null, privKey: CryptoKey | null) => {
      if (!vault || !privKey) {
        setRevealedModePasswords({});
        setRevealedProjectPasswords({});
        return;
      }
      const [teamPasskey, spendingPasskey, adminPasskey] = await Promise.all([
        vault.modeSecrets?.teamPasskey
          ? decryptWithVaultPrivateKey(privKey, vault.modeSecrets.teamPasskey)
          : Promise.resolve(''),
        vault.modeSecrets?.spendingPasskey
          ? decryptWithVaultPrivateKey(privKey, vault.modeSecrets.spendingPasskey)
          : Promise.resolve(''),
        vault.modeSecrets?.adminPasskey
          ? decryptWithVaultPrivateKey(privKey, vault.modeSecrets.adminPasskey)
          : Promise.resolve(''),
      ]);
      const nextModes: {
        teamPasskey?: string;
        spendingPasskey?: string;
        adminPasskey?: string;
      } = {};
      if (teamPasskey) nextModes.teamPasskey = teamPasskey;
      if (spendingPasskey) nextModes.spendingPasskey = spendingPasskey;
      if (adminPasskey) nextModes.adminPasskey = adminPasskey;
      setRevealedModePasswords(nextModes);

      const projEntries = Object.entries(vault.projectSecrets || {});
      const decryptedProjEntries = await Promise.all(
        projEntries.map(async ([pid, cipher]) => {
          const plain = cipher
            ? await decryptWithVaultPrivateKey(privKey, cipher)
            : '';
          return [pid, plain] as const;
        })
      );
      const nextProjects: Record<string, string> = {};
      for (const [pid, plain] of decryptedProjEntries) {
        if (plain) nextProjects[pid] = plain;
      }
      setRevealedProjectPasswords(nextProjects);
    },
    []
  );

  const persistAdminVault = useCallback(
    async (nextVault: AdminPasswordVault) => {
      if (!user) return;
      adminVaultRef.current = nextVault;
      setAdminVault(nextVault);
      const { error } = await supabase.from('settings').upsert({
        id: 'admin_vault',
        team_code: 'FRC451',
        data: nextVault,
        updated_by: user.uid,
        updated_at: nowIso(),
      });
      if (error && !isMissingSchemaError(error)) {
        console.warn('Could not persist admin vault:', error.message);
      }
      if (adminVaultPrivateKeyRef.current) {
        await decryptVaultEntries(nextVault, adminVaultPrivateKeyRef.current);
      }
    },
    [user, decryptVaultEntries]
  );

  const loadSettings = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    const { data, error } = await supabase
      .from('settings')
      .select('*')
      .in('id', ['machines', 'catalog', 'passkeys', 'admin_vault', 'webhook']);

    if (error) {
      if (!isMissingSchemaError(error)) {
        console.error('Error loading settings:', error.message);
      }
      return;
    }

    const byId = new Map<string, Record<string, unknown>>();
    for (const row of data || []) {
      const r = row as Record<string, unknown>;
      byId.set(String(r.id), (r.data as Record<string, unknown>) || {});
    }

    const machinesData = byId.get('machines');
    if (machinesData && Array.isArray(machinesData.machines)) {
      setMachines(
        machinesData.machines.filter((m): m is string => typeof m === 'string')
      );
    } else {
      void supabase
        .from('settings')
        .upsert(
          {
            id: 'machines',
            team_code: 'FRC451',
            data: { machines: DEFAULT_MACHINES },
            updated_by: user.uid,
            updated_at: nowIso(),
          },
          { onConflict: 'id', ignoreDuplicates: true }
        )
        .then(({ error: seedErr }) => {
          if (seedErr && !isMissingSchemaError(seedErr)) {
            console.warn('Could not seed default machines:', seedErr.message);
          }
        });
    }

    const catalogData = byId.get('catalog') as Partial<CatalogLists> | undefined;
    if (catalogData) {
      setCatalogLists({
        vendors: Array.isArray(catalogData.vendors)
          ? catalogData.vendors
          : DEFAULT_CATALOG_LISTS.vendors,
        outsourcers: Array.isArray(catalogData.outsourcers)
          ? catalogData.outsourcers
          : DEFAULT_CATALOG_LISTS.outsourcers,
        filamentMaterials: Array.isArray(catalogData.filamentMaterials)
          ? catalogData.filamentMaterials
          : DEFAULT_CATALOG_LISTS.filamentMaterials,
        resinMaterials: Array.isArray(catalogData.resinMaterials)
          ? catalogData.resinMaterials
          : DEFAULT_CATALOG_LISTS.resinMaterials,
        stockMaterials: Array.isArray(catalogData.stockMaterials)
          ? catalogData.stockMaterials
          : DEFAULT_CATALOG_LISTS.stockMaterials,
      });
    } else {
      void supabase
        .from('settings')
        .upsert(
          {
            id: 'catalog',
            team_code: 'FRC451',
            data: DEFAULT_CATALOG_LISTS,
            updated_by: user.uid,
            updated_at: nowIso(),
          },
          { onConflict: 'id', ignoreDuplicates: true }
        )
        .then(({ error: seedErr }) => {
          if (seedErr && !isMissingSchemaError(seedErr)) {
            console.warn('Could not seed default catalog:', seedErr.message);
          }
        });
    }

    const passkeysData = byId.get('passkeys') as
      | (Partial<ModePasskeys> & {
          teamPasskey?: string;
          spendingPasskey?: string;
          adminPasskey?: string;
        })
      | undefined;
    if (passkeysData) {
      const rawTeam =
        typeof passkeysData.teamPasskeyHash === 'string' &&
        passkeysData.teamPasskeyHash.trim()
          ? passkeysData.teamPasskeyHash
          : typeof passkeysData.teamPasskey === 'string' &&
            passkeysData.teamPasskey.trim()
          ? passkeysData.teamPasskey
          : DEFAULT_MODE_PASSKEYS.teamPasskeyHash;
      const rawSpending =
        typeof passkeysData.spendingPasskeyHash === 'string' &&
        passkeysData.spendingPasskeyHash.trim()
          ? passkeysData.spendingPasskeyHash
          : typeof passkeysData.spendingPasskey === 'string' &&
            passkeysData.spendingPasskey.trim()
          ? passkeysData.spendingPasskey
          : DEFAULT_MODE_PASSKEYS.spendingPasskeyHash;
      const rawAdmin =
        typeof passkeysData.adminPasskeyHash === 'string' &&
        passkeysData.adminPasskeyHash.trim()
          ? passkeysData.adminPasskeyHash
          : typeof passkeysData.adminPasskey === 'string' &&
            passkeysData.adminPasskey.trim()
          ? passkeysData.adminPasskey
          : DEFAULT_MODE_PASSKEYS.adminPasskeyHash;

      const [teamPasskeyHash, spendingPasskeyHash, adminPasskeyHash] =
        await Promise.all([
          normalizeSecretToHash(rawTeam),
          normalizeSecretToHash(rawSpending),
          normalizeSecretToHash(rawAdmin),
        ]);

      setModePasskeys({
        teamPasskeyHash,
        spendingPasskeyHash,
        adminPasskeyHash,
      });

      if (
        safeSessionGet('ca451_team_unlocked') === 'true' &&
        verifiedTeamHashRef.current &&
        verifiedTeamHashRef.current !== teamPasskeyHash
      ) {
        const stillMatches = lastTeamPasskeyRef.current
          ? await verifySecret(lastTeamPasskeyRef.current, teamPasskeyHash)
          : false;
        if (!stillMatches) {
          safeSessionRemove('ca451_team_unlocked');
          setTeamUnlocked(false);
          lastTeamPasskeyRef.current = '';
          verifiedTeamHashRef.current = '';
          pushToast(
            'info',
            'The team passkey has been updated. Please enter the current team passkey.'
          );
        } else {
          verifiedTeamHashRef.current = teamPasskeyHash;
        }
      }
    } else {
      void supabase
        .from('settings')
        .upsert(
          {
            id: 'passkeys',
            team_code: 'FRC451',
            data: DEFAULT_MODE_PASSKEYS,
            updated_by: user.uid,
            updated_at: nowIso(),
          },
          { onConflict: 'id', ignoreDuplicates: true }
        )
        .then(({ error: seedErr }) => {
          if (seedErr && !isMissingSchemaError(seedErr)) {
            console.warn('Could not seed default passkeys:', seedErr.message);
          }
        });
    }

    const rawVault = byId.get('admin_vault');
    if (isValidAdminVault(rawVault)) {
      const normalizedVault: AdminPasswordVault = {
        ...rawVault,
        modeSecrets: rawVault.modeSecrets || {},
        projectSecrets: rawVault.projectSecrets || {},
      };
      adminVaultRef.current = normalizedVault;
      setAdminVault(normalizedVault);
      if (adminVaultPrivateKeyRef.current) {
        await decryptVaultEntries(normalizedVault, adminVaultPrivateKeyRef.current);
      }
    }

    const webhookData = byId.get('webhook');
    if (webhookData) {
      setWebhookSettings(sanitizeWebhookSettings(webhookData));
    } else {
      void supabase
        .from('settings')
        .upsert(
          {
            id: 'webhook',
            team_code: 'FRC451',
            data: DEFAULT_WEBHOOK_SETTINGS,
            updated_by: user.uid,
            updated_at: nowIso(),
          },
          { onConflict: 'id', ignoreDuplicates: true }
        )
        .then(({ error: seedErr }) => {
          if (seedErr && !isMissingSchemaError(seedErr)) {
            console.warn('Could not seed default webhook settings:', seedErr.message);
          }
        });
    }
  }, [user, decryptVaultEntries, pushToast]);

  const loadStorageUsage = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    const { data, error } = await supabase
      .from('storage_meta')
      .select('*')
      .eq('id', 'usage')
      .maybeSingle();

    if (error) {
      if (!isMissingSchemaError(error)) {
        console.error('Error loading storage usage:', error.message);
      }
      return;
    }

    if (data) {
      setStorageUsage({
        teamCode: 'FRC451',
        totalBytesUsed: Number(data.total_bytes_used) || 0,
        fileCount: Number(data.file_count) || 0,
        monthlyUploadsCount: Number(data.monthly_uploads_count) || 0,
        monthKey: String(data.month_key || getCurrentMonthKey()),
      });
    } else {
      setStorageUsage({
        teamCode: 'FRC451',
        totalBytesUsed: 0,
        fileCount: 0,
        monthlyUploadsCount: 0,
        monthKey: getCurrentMonthKey(),
      });
    }
  }, [user]);

  // Live Supabase subscriptions when signed in & verified
  useEffect(() => {
    if (!authReady) return;
    if (!user || !user.emailVerified) {
      setProjects([]);
      setProjectsLoading(false);
      return;
    }

    setProjectsLoading(true);
    void loadProjects();
    void loadSettings();
    void loadStorageUsage();

    const channel = supabase
      .channel('scratchpad-global')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'projects' },
        () => {
          void loadProjects();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'settings' },
        () => {
          void loadSettings();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'storage_meta' },
        () => {
          void loadStorageUsage();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [authReady, user, loadProjects, loadSettings, loadStorageUsage]);

  const signInWithProvider = useCallback(
    async (provider: OAuthProviderId) => {
      if (!teamUnlocked) {
        throw new Error('Verify the team passkey before signing in.');
      }
      const label = provider === 'discord' ? 'Discord' : 'GitHub';
      try {
        await signInWithOAuthProvider(provider);
        pushToast('success', `Signed in with ${label}.`);
      } catch (err) {
        const rawMsg =
          err instanceof Error ? err.message : `${label} sign-in failed.`;
        const friendlyMsg = rawMsg.toLowerCase().includes('provider is not enabled')
          ? `Enable ${label} in Supabase Dashboard -> Authentication -> Providers -> ${label}.`
          : rawMsg;
        pushToast('error', friendlyMsg);
        throw new Error(friendlyMsg);
      }
    },
    [teamUnlocked, pushToast]
  );

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      if (!teamUnlocked) {
        throw new Error('Verify the team passkey before signing in.');
      }
      await signInWithEmailPassword(email, password);
      pushToast('success', 'Signed in with email.');
    },
    [teamUnlocked, pushToast]
  );

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName: string) => {
      if (!teamUnlocked) {
        throw new Error('Verify the team passkey before creating an account.');
      }
      const res = await signUpWithEmailPassword(email, password, displayName);
      if (res.needsEmailConfirmation) {
        pushToast(
          'info',
          'Account created. Check your email to confirm your address before signing in.'
        );
      } else {
        pushToast('success', 'Account created and signed in.');
      }
      return res;
    },
    [teamUnlocked, pushToast]
  );

  const resendEmailConfirmation = useCallback(
    async (email: string) => {
      if (!teamUnlocked) {
        throw new Error('Verify the team passkey first.');
      }
      await resendSignupConfirmation(email);
      pushToast('success', 'Confirmation email sent.');
    },
    [teamUnlocked, pushToast]
  );

  const sendPasswordReset = useCallback(
    async (email: string) => {
      if (!teamUnlocked) {
        throw new Error('Verify the team passkey first.');
      }
      await sendPasswordResetEmail(email);
      pushToast('success', 'Password reset email sent.');
    },
    [teamUnlocked, pushToast]
  );

  const updatePassword = useCallback(
    async (newPassword: string) => {
      if (!teamUnlocked) {
        throw new Error('Verify the team passkey first.');
      }
      await updateAccountPassword(newPassword);
      setPasswordRecoveryMode(false);
      pushToast('success', 'Password updated.');
    },
    [teamUnlocked, pushToast]
  );

  const signOutUser = useCallback(
    async (options?: { keepTeamUnlocked?: boolean }) => {
      await supabase.auth.signOut();
      if (!options?.keepTeamUnlocked) {
        safeSessionRemove('ca451_team_unlocked');
        setTeamUnlocked(false);
        lastTeamPasskeyRef.current = '';
        verifiedTeamHashRef.current = '';
      }
      safeSessionRemove('ca451_admin_unlocked');
      safeSessionRemove('ca451_spending_unlocked');
      safeSessionRemove('ca451_unlocked_projects');
      setAdminUnlocked(false);
      setSpendingUnlocked(false);
      setUnlockedProjectIds({});
      adminVaultPrivateKeyRef.current = null;
      adminVaultRef.current = null;
      setAdminVault(null);
      setAdminVaultUnlocked(false);
      setRevealedModePasswords({});
      setRevealedProjectPasswords({});
      const cleared = emptyStacks();
      undoStacksRef.current = cleared;
      setUndoStacks(cleared);
    },
    []
  );

  const unlockAdminVault = useCallback(
    async (passkey: string): Promise<boolean> => {
      const clean = clampUtf8(passkey.trim(), 64);
      if (!clean) return false;
      if (!(await verifySecret(clean, modePasskeys.adminPasskeyHash))) {
        return false;
      }

      const existingVault = adminVaultRef.current;
      let activeVault: AdminPasswordVault;
      let privKey: CryptoKey | null = null;

      if (existingVault) {
        privKey = await unwrapAdminVaultPrivateKey(existingVault, clean);
        if (privKey) {
          activeVault = existingVault;
          if (!existingVault.modeSecrets?.adminPasskey) {
            const adminCipher = await encryptWithVaultPublicKey(
              existingVault.publicKeyJwk,
              clean
            );
            activeVault = {
              ...existingVault,
              modeSecrets: {
                ...existingVault.modeSecrets,
                adminPasskey: adminCipher,
              },
            };
            await persistAdminVault(activeVault);
          }
        } else {
          // Vault was wrapped under an older admin password (e.g. after reset); recreate under current valid admin password.
          const created = await createAdminVault(clean);
          activeVault = created.vault;
          privKey = created.privateKey;
          await persistAdminVault(activeVault);
        }
      } else {
        const created = await createAdminVault(clean);
        activeVault = created.vault;
        privKey = created.privateKey;
        await persistAdminVault(activeVault);
      }

      adminVaultPrivateKeyRef.current = privKey;
      setAdminVaultUnlocked(true);
      await decryptVaultEntries(activeVault, privKey);
      return true;
    },
    [modePasskeys.adminPasskeyHash, persistAdminVault, decryptVaultEntries]
  );

  const unlockTeam = useCallback(
    async (passkey: string) => {
      const clean = clampUtf8(passkey.trim(), 64);
      if (!clean) return false;
      let targetHash = modePasskeys.teamPasskeyHash;
      try {
        const { data: rpcHash, error: rpcErr } = await supabase.rpc(
          'get_team_passkey_hash'
        );
        if (
          !rpcErr &&
          typeof rpcHash === 'string' &&
          isHashedSecret(rpcHash.trim())
        ) {
          targetHash = rpcHash.trim();
        }
      } catch {
        // Fallback to local/loaded modePasskeys hash if RPC is not deployed
      }
      if (await verifySecret(clean, targetHash)) {
        lastTeamPasskeyRef.current = clean;
        verifiedTeamHashRef.current = targetHash;
        safeSessionSet('ca451_team_unlocked', 'true');
        setTeamUnlocked(true);
        const vault = adminVaultRef.current;
        if (vault?.publicKeyJwk && !vault.modeSecrets?.teamPasskey) {
          void encryptWithVaultPublicKey(vault.publicKeyJwk, clean).then((cipher) =>
            persistAdminVault({
              ...vault,
              modeSecrets: { ...vault.modeSecrets, teamPasskey: cipher },
            })
          );
        }
        return true;
      }
      return false;
    },
    [modePasskeys.teamPasskeyHash, persistAdminVault]
  );

  const unlockAdmin = useCallback(
    async (passkey: string) => {
      const clean = clampUtf8(passkey.trim(), 64);
      if (await verifySecret(clean, modePasskeys.adminPasskeyHash)) {
        safeSessionSet('ca451_admin_unlocked', 'true');
        setAdminUnlocked(true);
        await unlockAdminVault(clean);
        return true;
      }
      return false;
    },
    [modePasskeys.adminPasskeyHash, unlockAdminVault]
  );

  const unlockSpending = useCallback(
    async (passkey: string) => {
      const clean = clampUtf8(passkey.trim(), 64);
      if (await verifySecret(clean, modePasskeys.spendingPasskeyHash)) {
        safeSessionSet('ca451_spending_unlocked', 'true');
        setSpendingUnlocked(true);
        const vault = adminVaultRef.current;
        if (vault?.publicKeyJwk && !vault.modeSecrets?.spendingPasskey) {
          void encryptWithVaultPublicKey(vault.publicKeyJwk, clean).then((cipher) =>
            persistAdminVault({
              ...vault,
              modeSecrets: { ...vault.modeSecrets, spendingPasskey: cipher },
            })
          );
        }
        return true;
      }
      return false;
    },
    [modePasskeys.spendingPasskeyHash, persistAdminVault]
  );

  const unlockProjectEditor = useCallback(
    async (projectId: string, password: string) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return false;
      const clean = clampUtf8(password.trim(), 64);
      if (await verifySecret(clean, target.editorPasswordHash)) {
        setUnlockedProjectIds((prev) => {
          const next = { ...prev, [projectId]: true };
          safeSessionSet('ca451_unlocked_projects', JSON.stringify(next));
          return next;
        });
        const vault = adminVaultRef.current;
        if (vault?.publicKeyJwk && !vault.projectSecrets?.[projectId]) {
          void encryptWithVaultPublicKey(vault.publicKeyJwk, clean).then((cipher) =>
            persistAdminVault({
              ...vault,
              projectSecrets: { ...vault.projectSecrets, [projectId]: cipher },
            })
          );
        }
        return true;
      }
      return false;
    },
    [projects, persistAdminVault]
  );

  const createProject = useCallback(
    async ({
      name,
      description,
      mainBomName,
      mainBomNumber,
      mainBomDescription,
      editorPassword,
      coverImageFile,
    }: {
      name: string;
      description?: string;
      mainBomName?: string;
      mainBomNumber?: string;
      mainBomDescription?: string;
      editorPassword: string;
      coverImageFile?: File | null;
    }) => {
      if (!user) throw new Error('Must be signed in.');
      const cleanPlainPassword = clampUtf8(editorPassword.trim(), 64);
      if (!cleanPlainPassword) {
        throw new Error('Project editor password cannot be empty.');
      }
      const editorPasswordHash = await hashPassword(cleanPlainPassword);
      const projectId = makeId('proj');
      let coverImageUrl = '';
      if (coverImageFile) {
        const uploaded = await uploadTeamFile(
          coverImageFile,
          `projects/${projectId}/cover_${Date.now()}_${coverImageFile.name}`
        );
        coverImageUrl = uploaded.url;
      }
      const ts = nowIso();
      const { data, error } = await supabase
        .from('projects')
        .insert({
          id: projectId,
          team_code: 'FRC451',
          name: name.trim().slice(0, 100),
          description: (description || '').trim().slice(0, 500),
          main_bom_name:
            (mainBomName || 'Main BOM').trim().slice(0, 100) || 'Main BOM',
          main_bom_number: (mainBomNumber || '').trim().slice(0, 40),
          main_bom_description: (mainBomDescription || '').trim().slice(0, 500),
          main_bom_drawing_pdfs: [],
          cover_image_url: coverImageUrl,
          editor_password: editorPasswordHash,
          created_by: user.uid,
          created_at: ts,
          updated_at: ts,
        })
        .select('*')
        .single();

      if (error) {
        handleSupabaseError(
          error,
          OperationType.CREATE,
          `projects/${projectId}`
        );
      }

      if (data) {
        const created = await mapProjectRow(data as Record<string, unknown>);
        setProjects((prev) => {
          const next = [...prev.filter((p) => p.id !== created.id), created];
          next.sort((a, b) => a.name.localeCompare(b.name));
          return next;
        });
      }

      const vault = adminVaultRef.current;
      if (vault?.publicKeyJwk) {
        const cipher = await encryptWithVaultPublicKey(
          vault.publicKeyJwk,
          cleanPlainPassword
        );
        await persistAdminVault({
          ...vault,
          projectSecrets: { ...vault.projectSecrets, [projectId]: cipher },
        });
      }

      setUnlockedProjectIds((prev) => {
        const next = { ...prev, [projectId]: true };
        safeSessionSet('ca451_unlocked_projects', JSON.stringify(next));
        return next;
      });
      pushToast('success', `Project "${name.trim()}" created.`);
      void logUserActivity({
        action: 'created',
        targetType: 'project',
        targetId: projectId,
        targetName: name.trim(),
        projectId,
        projectName: name.trim(),
        summary: 'Created new project',
      });
      return projectId;
    },
    [user, pushToast, logUserActivity, persistAdminVault]
  );

  const updateProject = useCallback(
    async (
      projectId: string,
      {
        name,
        description,
        mainBomName,
        mainBomNumber,
        mainBomDescription,
        editorPassword,
        editorPasswordHash: editorPasswordHashOverride,
        coverImageFile,
        removeCoverImage,
        coverImageUrlOverride,
        preserveStorage = false,
        silent = false,
      }: {
        name: string;
        description?: string;
        mainBomName?: string;
        mainBomNumber?: string;
        mainBomDescription?: string;
        editorPassword?: string;
        editorPasswordHash?: string;
        coverImageFile?: File | null;
        removeCoverImage?: boolean;
        coverImageUrlOverride?: string;
        preserveStorage?: boolean;
        silent?: boolean;
      }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const existingProj = projects.find((p) => p.id === projectId);
      const previousCoverUrl = existingProj?.coverImageUrl || '';
      let nextCoverImageUrl =
        coverImageUrlOverride !== undefined
          ? coverImageUrlOverride.slice(0, 2000)
          : previousCoverUrl;

      if (coverImageFile) {
        const uploaded = await uploadTeamFile(
          coverImageFile,
          `projects/${projectId}/cover_${Date.now()}_${coverImageFile.name}`
        );
        nextCoverImageUrl = uploaded.url.slice(0, 2000);
        if (!preserveStorage && previousCoverUrl) {
          await deleteTeamFileByUrl(previousCoverUrl);
        }
      } else if (removeCoverImage) {
        if (!preserveStorage && previousCoverUrl) {
          await deleteTeamFileByUrl(previousCoverUrl);
        }
        nextCoverImageUrl = '';
      }

      let resolvedPasswordHash = existingProj?.editorPasswordHash || '';
      let updatedPlainPassword = '';
      if (editorPasswordHashOverride && isHashedSecret(editorPasswordHashOverride)) {
        resolvedPasswordHash = editorPasswordHashOverride;
      } else if (editorPassword !== undefined && editorPassword.trim()) {
        updatedPlainPassword = clampUtf8(editorPassword.trim(), 64);
        resolvedPasswordHash = await hashPassword(updatedPlainPassword);
      }

      const updatePayload: Record<string, unknown> = {
        name: name.trim().slice(0, 100),
        description: (description || '').trim().slice(0, 500),
        cover_image_url: nextCoverImageUrl,
        updated_at: nowIso(),
      };
      if (resolvedPasswordHash) {
        updatePayload.editor_password = resolvedPasswordHash;
      }
      if (mainBomName !== undefined) {
        updatePayload.main_bom_name =
          mainBomName.trim().slice(0, 100) || 'Main BOM';
      }
      if (mainBomNumber !== undefined) {
        updatePayload.main_bom_number = mainBomNumber.trim().slice(0, 40);
      }
      if (mainBomDescription !== undefined) {
        updatePayload.main_bom_description = mainBomDescription
          .trim()
          .slice(0, 500);
      }

      const { data, error } = await supabase
        .from('projects')
        .update(updatePayload)
        .eq('id', projectId)
        .select('*')
        .single();

      if (error) {
        handleSupabaseError(
          error,
          OperationType.UPDATE,
          `projects/${projectId}`
        );
      }

      if (data) {
        const updated = await mapProjectRow(data as Record<string, unknown>);
        resolvedPasswordHash = updated.editorPasswordHash;
        setProjects((prev) => {
          const next = prev.map((p) => (p.id === projectId ? updated : p));
          next.sort((a, b) => a.name.localeCompare(b.name));
          return next;
        });
      }

      if (updatedPlainPassword) {
        const vault = adminVaultRef.current;
        if (vault?.publicKeyJwk) {
          const cipher = await encryptWithVaultPublicKey(
            vault.publicKeyJwk,
            updatedPlainPassword
          );
          await persistAdminVault({
            ...vault,
            projectSecrets: { ...vault.projectSecrets, [projectId]: cipher },
          });
        }
      }

      if (!silent) {
        pushToast('success', `Project "${name.trim()}" updated.`);
        void logUserActivity({
          action: 'updated',
          targetType: 'project',
          targetId: projectId,
          targetName: name.trim(),
          projectId,
          projectName: name.trim(),
          summary: 'Updated project details',
        });
      }
      return {
        coverImageUrl: nextCoverImageUrl,
        editorPasswordHash: resolvedPasswordHash,
      };
    },
    [user, projects, pushToast, logUserActivity, persistAdminVault]
  );

  const updateMainBomMeta = useCallback(
    async (
      projectId: string,
      {
        mainBomName,
        mainBomNumber,
        mainBomDescription,
        mainBomDrawingPdfs,
        silent = false,
      }: {
        mainBomName?: string;
        mainBomNumber?: string;
        mainBomDescription?: string;
        mainBomDrawingPdfs?: StoredFileRef[];
        silent?: boolean;
      }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const existingProj = projectsRef.current.find((p) => p.id === projectId);
      const projName = existingProj?.name || projectId;
      const cleanName =
        mainBomName !== undefined
          ? mainBomName.trim().slice(0, 100) || 'Main BOM'
          : existingProj?.mainBomName || 'Main BOM';
      const cleanNumber =
        mainBomNumber !== undefined
          ? mainBomNumber.trim().slice(0, 40)
          : existingProj?.mainBomNumber || '';

      const updatePayload: Record<string, unknown> = {
        updated_at: nowIso(),
      };
      if (mainBomName !== undefined) updatePayload.main_bom_name = cleanName;
      if (mainBomNumber !== undefined)
        updatePayload.main_bom_number = cleanNumber;
      if (mainBomDescription !== undefined) {
        updatePayload.main_bom_description = mainBomDescription
          .trim()
          .slice(0, 500);
      }
      if (mainBomDrawingPdfs !== undefined) {
        updatePayload.main_bom_drawing_pdfs = mainBomDrawingPdfs
          .slice(0, 15)
          .map(sanitizeStoredFileRef)
          .filter((f): f is StoredFileRef => f !== null);
      }

      const { data, error } = await supabase
        .from('projects')
        .update(updatePayload)
        .eq('id', projectId)
        .select('*')
        .single();

      if (error) {
        handleSupabaseError(
          error,
          OperationType.UPDATE,
          `projects/${projectId}`
        );
      }

      if (data) {
        const updated = await mapProjectRow(data as Record<string, unknown>);
        setProjects((prev) =>
          prev.map((p) => (p.id === projectId ? updated : p))
        );
      }

      if (!silent) {
        pushToast(
          'success',
          mainBomDrawingPdfs !== undefined &&
            mainBomName === undefined &&
            mainBomDescription === undefined
            ? 'Main BOM drawing PDFs updated.'
            : cleanNumber
            ? `Main BOM updated (${cleanName} · ${cleanNumber}).`
            : `Main BOM "${cleanName}" updated.`
        );
        void logUserActivity({
          action: 'updated',
          targetType: 'project',
          targetId: projectId,
          targetName: cleanNumber ? `${cleanName} · ${cleanNumber}` : cleanName,
          projectId,
          projectName: projName,
          summary:
            mainBomDrawingPdfs !== undefined &&
            mainBomName === undefined &&
            mainBomDescription === undefined
              ? 'Updated Main BOM drawing PDFs'
              : 'Updated Main BOM details',
        });
      }
    },
    [user, pushToast, logUserActivity]
  );

  const deleteProject = useCallback(
    async (
      projectId: string,
      options?: { preserveStorage?: boolean; silent?: boolean }
    ) => {
      const preserveStorage = Boolean(options?.preserveStorage);
      const silent = Boolean(options?.silent);
      const deletedProjectName =
        projectsRef.current.find((p) => p.id === projectId)?.name || projectId;

      if (!preserveStorage) {
        const { data: projRow } = await supabase
          .from('projects')
          .select('*')
          .eq('id', projectId)
          .maybeSingle();
        if (projRow) {
          const projData = await mapProjectRow(projRow as Record<string, unknown>);
          if (projData.coverImageUrl) {
            await deleteTeamFileByUrl(projData.coverImageUrl);
          }
          for (const pdf of projData.mainBomDrawingPdfs || []) {
            await deleteTeamFile(pdf.storagePath, pdf.size);
          }
        }

        const { data: subRows } = await supabase
          .from('subassemblies')
          .select('*')
          .eq('project_id', projectId);
        for (const subRow of subRows || []) {
          const subData = mapSubassemblyRow(subRow as Record<string, unknown>);
          for (const pdf of subData.drawingPdfs || []) {
            await deleteTeamFile(pdf.storagePath, pdf.size);
          }
        }

        const { data: partRows } = await supabase
          .from('parts')
          .select('*')
          .eq('project_id', projectId);
        for (const partRow of partRows || []) {
          const p = mapPartRow(partRow as Record<string, unknown>);
          if (p.pictureUrl) await deleteTeamFileByUrl(p.pictureUrl);
          for (const pdf of getPartDrawingPdfs(p)) {
            await deleteTeamFile(pdf.storagePath, pdf.size);
          }
          for (const f of p.attachedFiles || []) {
            await deleteTeamFile(f.storagePath, f.size);
          }
        }
      }

      const { error: partsDelErr } = await supabase
        .from('parts')
        .delete()
        .eq('project_id', projectId);
      if (partsDelErr) {
        handleSupabaseError(
          partsDelErr,
          OperationType.DELETE,
          `projects/${projectId}/parts`
        );
      }

      const { error: subsDelErr } = await supabase
        .from('subassemblies')
        .delete()
        .eq('project_id', projectId);
      if (subsDelErr) {
        handleSupabaseError(
          subsDelErr,
          OperationType.DELETE,
          `projects/${projectId}/subassemblies`
        );
      }

      const { error: projDelErr } = await supabase
        .from('projects')
        .delete()
        .eq('id', projectId);
      if (projDelErr) {
        handleSupabaseError(
          projDelErr,
          OperationType.DELETE,
          `projects/${projectId}`
        );
      }

      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      notifyProjectRefresh(projectId);

      if (!silent) {
        pushToast(
          'success',
          preserveStorage
            ? 'Project and BOM deleted.'
            : 'Project, BOM data, and stored files deleted.'
        );
        void logUserActivity({
          action: 'deleted',
          targetType: 'project',
          targetId: projectId,
          targetName: deletedProjectName,
          projectId,
          projectName: deletedProjectName,
          summary: preserveStorage
            ? 'Deleted project and BOM'
            : 'Deleted project, BOM data, and stored files',
        });
      }
    },
    [pushToast, logUserActivity, notifyProjectRefresh]
  );

  const snapshotProjectTree = useCallback(
    async (projectId: string): Promise<ProjectTreeSnapshot | null> => {
      const { data: projRow, error: projErr } = await supabase
        .from('projects')
        .select('*')
        .eq('id', projectId)
        .maybeSingle();
      if (projErr) {
        handleSupabaseError(projErr, OperationType.GET, `projects/${projectId}`);
      }
      if (!projRow) return null;

      const project = await mapProjectRow(projRow as Record<string, unknown>);

      const { data: subRows, error: subsErr } = await supabase
        .from('subassemblies')
        .select('*')
        .eq('project_id', projectId);
      if (subsErr) {
        handleSupabaseError(
          subsErr,
          OperationType.LIST,
          `projects/${projectId}/subassemblies`
        );
      }
      const subassemblies = (subRows || []).map((r) =>
        mapSubassemblyRow(r as Record<string, unknown>)
      );

      const { data: partRows, error: partsErr } = await supabase
        .from('parts')
        .select('*')
        .eq('project_id', projectId);
      if (partsErr) {
        handleSupabaseError(
          partsErr,
          OperationType.LIST,
          `projects/${projectId}/parts`
        );
      }

      const partsBySub: Record<string, Part[]> = {
        [MAIN_BOM_SUBASSEMBLY_ID]: [],
      };
      for (const s of subassemblies) {
        partsBySub[s.id] = [];
      }
      for (const pr of partRows || []) {
        const part = mapPartRow(pr as Record<string, unknown>);
        const key = part.subassemblyId || MAIN_BOM_SUBASSEMBLY_ID;
        if (!partsBySub[key]) partsBySub[key] = [];
        partsBySub[key].push(part);
      }

      return { project, subassemblies, partsBySub };
    },
    []
  );

  const buildCreatePartPayload = useCallback(
    (
      projectId: string,
      subassemblyId: string,
      partData: Partial<Part>,
      hadRequest: boolean
    ): Record<string, unknown> => {
      if (!user) throw new Error('Must be signed in.');
      const actorLabel = getUserActorLabel(user);
      const ts = nowIso();
      const mutable: Record<string, unknown> = {
        ...LEGACY_PART_DEFAULT_FIELDS,
        name: partData.name || 'Part',
        partNumber: partData.partNumber || '451-000',
        revision: partData.revision || '',
        quantity: typeof partData.quantity === 'number' ? partData.quantity : 1,
        type: partData.type || 'Custom',
        source: partData.source || 'In-House',
        vendor: partData.vendor || '',
        manufacturer: partData.manufacturer || '',
        costsMoney: Boolean(partData.costsMoney),
        machines: Array.isArray(partData.machines) ? partData.machines : [],
        materialCategory: partData.materialCategory ?? '',
        materialName: partData.materialName || '',
        stockShape: partData.stockShape ?? '',
        dimensions: partData.dimensions || {},
        pictureUrl: partData.pictureUrl || '',
        ...(() => {
          const pdfs = getPartDrawingPdfs({
            drawingPdf: partData.drawingPdf ?? null,
            drawingPdfs: partData.drawingPdfs,
          }).slice(0, 15);
          return {
            drawingPdf: pdfs[0] ?? null,
            drawingPdfs: pdfs,
          };
        })(),
        attachedFiles: Array.isArray(partData.attachedFiles)
          ? partData.attachedFiles
          : [],
        identicalGroupId: partData.identicalGroupId || '',
        notes: partData.notes || '',
        status: partData.status || 'Not Started',
        priority: partData.priority || 'Regular Priority',
        assignedMachinist: partData.assignedMachinist || '',
        vendorLink: partData.vendorLink || '',
        price:
          typeof partData.price === 'number' && Number.isFinite(partData.price)
            ? partData.price
            : null,
        sparesRequested:
          typeof partData.sparesRequested === 'number'
            ? partData.sparesRequested
            : 0,
        sparesCount:
          typeof partData.sparesCount === 'number' ? partData.sparesCount : 0,
        totalMachined:
          typeof partData.totalMachined === 'number'
            ? partData.totalMachined
            : 0,
        totalOrdered:
          typeof partData.totalOrdered === 'number' ? partData.totalOrdered : 0,
        machinesUsed: Array.isArray(partData.machinesUsed)
          ? partData.machinesUsed
          : [],
        machiningNotes: partData.machiningNotes || '',
        sortOrder:
          typeof partData.sortOrder === 'number' &&
          Number.isFinite(partData.sortOrder)
            ? Math.trunc(partData.sortOrder)
            : 0,
      };

      return {
        ...sanitizePartFields(mutable),
        projectId,
        subassemblyId,
        teamCode: 'FRC451',
        createdBy: user.uid,
        createdByName: actorLabel,
        updatedBy: user.uid,
        updatedByName: actorLabel,
        requestedBy: hadRequest ? user.uid : '',
        requestedByName: hadRequest ? actorLabel : '',
        requestedAt: hadRequest ? ts : null,
        createdAt: ts,
        updatedAt: ts,
      };
    },
    [user]
  );

  const restorePartSnapshot = useCallback(
    async (
      projectId: string,
      subassemblyId: string,
      partId: string,
      target: Part,
      mode: 'create' | 'update',
      options?: { currentHasRequest?: boolean }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const actorLabel = getUserActorLabel(user);
      const ts = nowIso();

      if (mode === 'create') {
        const hadReq = Boolean(target.requestedAt);
        const payload = buildCreatePartPayload(
          projectId,
          subassemblyId,
          target,
          hadReq
        );
        const dbRow: Record<string, unknown> = { ...toPartDbRow(payload), id: partId };
        let { error } = await supabase.from('parts').upsert(dbRow);
        if (
          error &&
          (error.code === 'PGRST204' ||
            error.code === '42703' ||
            /sort_order/i.test(error.message || ''))
        ) {
          const legacyRow = { ...dbRow };
          delete legacyRow.sort_order;
          const retry = await supabase.from('parts').upsert(legacyRow);
          error = retry.error;
        }
        if (error) {
          handleSupabaseError(error, OperationType.CREATE, `parts/${partId}`);
        }
        notifyProjectRefresh(projectId);
        return;
      }

      const targetHasReq = Boolean(target.requestedAt);
      const prevHasReq = options?.currentHasRequest ?? false;
      const cleanUpdates: Record<string, unknown> = {
        subassemblyId: target.subassemblyId,
        name: target.name,
        partNumber: target.partNumber,
        revision: target.revision || '',
        quantity: target.quantity,
        type: target.type,
        source: target.source,
        vendor: target.vendor || '',
        manufacturer: target.manufacturer || '',
        costsMoney: Boolean(target.costsMoney),
        machines: Array.isArray(target.machines) ? target.machines : [],
        materialCategory: target.materialCategory ?? '',
        materialName: target.materialName || '',
        stockShape: target.stockShape ?? '',
        dimensions: target.dimensions || {},
        pictureUrl: target.pictureUrl || '',
        ...(() => {
          const pdfs = getPartDrawingPdfs({
            drawingPdf: target.drawingPdf ?? null,
            drawingPdfs: target.drawingPdfs,
          }).slice(0, 15);
          return {
            drawingPdf: pdfs[0] ?? null,
            drawingPdfs: pdfs,
          };
        })(),
        attachedFiles: Array.isArray(target.attachedFiles)
          ? target.attachedFiles
          : [],
        identicalGroupId: target.identicalGroupId || '',
        notes: target.notes || '',
        status: target.status,
        priority: target.priority,
        assignedMachinist: target.assignedMachinist || '',
        vendorLink: target.vendorLink || '',
        price:
          typeof target.price === 'number' && Number.isFinite(target.price)
            ? target.price
            : null,
        sparesRequested: target.sparesRequested ?? 0,
        sparesCount: target.sparesCount ?? 0,
        totalMachined: target.totalMachined ?? 0,
        totalOrdered: target.totalOrdered ?? 0,
        machinesUsed: Array.isArray(target.machinesUsed)
          ? target.machinesUsed
          : [],
        machiningNotes: target.machiningNotes || '',
        sortOrder:
          typeof target.sortOrder === 'number' &&
          Number.isFinite(target.sortOrder)
            ? Math.trunc(target.sortOrder)
            : 0,
      };

      if (!targetHasReq) {
        cleanUpdates.requestedBy = '';
        cleanUpdates.requestedByName = '';
        cleanUpdates.requestedAt = null;
      } else if (!prevHasReq) {
        cleanUpdates.requestedBy = user.uid;
        cleanUpdates.requestedByName = actorLabel;
        cleanUpdates.requestedAt = ts;
      }

      const payload: Record<string, unknown> = {
        ...sanitizePartFields(cleanUpdates),
        updatedBy: user.uid,
        updatedByName: actorLabel,
        updatedAt: ts,
      };

      const dbUpdates = toPartDbRow(payload);
      let { error } = await supabase
        .from('parts')
        .update(dbUpdates)
        .eq('id', partId)
        .eq('project_id', projectId);

      if (
        error &&
        (error.code === 'PGRST204' ||
          error.code === '42703' ||
          /sort_order/i.test(error.message || ''))
      ) {
        const legacyUpdates = { ...dbUpdates };
        delete legacyUpdates.sort_order;
        const retry = await supabase
          .from('parts')
          .update(legacyUpdates)
          .eq('id', partId)
          .eq('project_id', projectId);
        error = retry.error;
      }

      if (error) {
        handleSupabaseError(error, OperationType.UPDATE, `parts/${partId}`);
      }
      notifyProjectRefresh(projectId);
    },
    [user, buildCreatePartPayload, notifyProjectRefresh]
  );

  const restoreProjectTree = useCallback(
    async (snapshot: ProjectTreeSnapshot) => {
      if (!user) throw new Error('Must be signed in.');
      const { project, subassemblies, partsBySub } = snapshot;
      const ts = nowIso();
      const restoredHash =
        project.editorPasswordHash && isHashedSecret(project.editorPasswordHash)
          ? project.editorPasswordHash
          : await hashPassword('451');
      const { error: projErr } = await supabase.from('projects').upsert({
        id: project.id,
        team_code: 'FRC451',
        name: (project.name || 'Project').trim().slice(0, 100),
        description: (project.description || '').trim().slice(0, 500),
        main_bom_name:
          (project.mainBomName || 'Main BOM').trim().slice(0, 100) ||
          'Main BOM',
        main_bom_number: (project.mainBomNumber || '').trim().slice(0, 40),
        main_bom_description: (project.mainBomDescription || '')
          .trim()
          .slice(0, 500),
        main_bom_drawing_pdfs: (project.mainBomDrawingPdfs || [])
          .slice(0, 15)
          .map(sanitizeStoredFileRef)
          .filter((f): f is StoredFileRef => f !== null),
        cover_image_url: (project.coverImageUrl || '').slice(0, 2000),
        editor_password: restoredHash,
        created_by: user.uid,
        created_at: ts,
        updated_at: ts,
      });
      if (projErr) {
        handleSupabaseError(
          projErr,
          OperationType.CREATE,
          `projects/${project.id}`
        );
      }

      setUnlockedProjectIds((prev) => {
        const next = { ...prev, [project.id]: true };
        safeSessionSet('ca451_unlocked_projects', JSON.stringify(next));
        return next;
      });

      const directMainParts = partsBySub[MAIN_BOM_SUBASSEMBLY_ID] || [];
      if (directMainParts.length > 0) {
        await Promise.all(
          directMainParts.map((part) =>
            restorePartSnapshot(
              project.id,
              MAIN_BOM_SUBASSEMBLY_ID,
              part.id,
              part,
              'create'
            )
          )
        );
      }

      for (const sub of subassemblies) {
        const { error: subErr } = await supabase.from('subassemblies').upsert({
          id: sub.id,
          project_id: project.id,
          team_code: 'FRC451',
          name: (sub.name || 'Subassembly').trim().slice(0, 100),
          assembly_number: (sub.assemblyNumber || '000').trim().slice(0, 40),
          parent_subassembly_id: (sub.parentSubassemblyId || '')
            .trim()
            .slice(0, 128),
          description: (sub.description || '').trim().slice(0, 500),
          drawing_pdfs: (sub.drawingPdfs || [])
            .slice(0, 15)
            .map(sanitizeStoredFileRef)
            .filter((f): f is StoredFileRef => f !== null),
          created_by: user.uid,
          created_at: ts,
          updated_at: ts,
        });
        if (subErr) {
          handleSupabaseError(
            subErr,
            OperationType.CREATE,
            `subassemblies/${sub.id}`
          );
        }
        const parts = partsBySub[sub.id] || [];
        await Promise.all(
          parts.map((part) =>
            restorePartSnapshot(project.id, sub.id, part.id, part, 'create')
          )
        );
      }

      void loadProjects();
      notifyProjectRefresh(project.id);
      void logUserActivity({
        action: 'restored',
        targetType: 'project',
        targetId: project.id,
        targetName: project.name || 'Project',
        projectId: project.id,
        projectName: project.name || 'Project',
        summary: `Restored project (${subassemblies.length} subassemblies)`,
      });
    },
    [user, restorePartSnapshot, logUserActivity, loadProjects, notifyProjectRefresh]
  );

  const createSubassembly = useCallback(
    async (
      projectId: string,
      {
        name,
        assemblyNumber,
        parentSubassemblyId,
        description,
        drawingPdfs,
      }: {
        name: string;
        assemblyNumber: string;
        parentSubassemblyId?: string;
        description?: string;
        drawingPdfs?: StoredFileRef[];
      }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const subId = makeId('sub');
      const cleanParent = (parentSubassemblyId || '').trim().slice(0, 128);
      const cleanDescription = (description || '').trim().slice(0, 500);
      const cleanPdfs = (drawingPdfs || [])
        .slice(0, 15)
        .map(sanitizeStoredFileRef)
        .filter((f): f is StoredFileRef => f !== null);
      const ts = nowIso();

      const { error } = await supabase.from('subassemblies').insert({
        id: subId,
        project_id: projectId,
        team_code: 'FRC451',
        name: name.trim().slice(0, 100),
        assembly_number: assemblyNumber.trim().slice(0, 40),
        parent_subassembly_id: cleanParent,
        description: cleanDescription,
        drawing_pdfs: cleanPdfs,
        created_by: user.uid,
        created_at: ts,
        updated_at: ts,
      });

      if (error) {
        handleSupabaseError(
          error,
          OperationType.CREATE,
          `subassemblies/${subId}`
        );
      }

      knownSubNamesRef.current.set(subId, {
        name: name.trim(),
        assemblyNumber: assemblyNumber.trim(),
      });
      notifyProjectRefresh(projectId);
      pushToast('success', `Subassembly "${name.trim()}" created.`);
      void logUserActivity({
        action: 'created',
        targetType: 'subassembly',
        targetId: subId,
        targetName: assemblyNumber.trim()
          ? `${name.trim()} · ${assemblyNumber.trim()}`
          : name.trim(),
        projectId,
        summary: cleanParent
          ? 'Created nested subassembly'
          : 'Created subassembly',
      });
      return subId;
    },
    [user, pushToast, logUserActivity, notifyProjectRefresh]
  );

  const updateSubassembly = useCallback(
    async (
      projectId: string,
      subassemblyId: string,
      {
        name,
        assemblyNumber,
        parentSubassemblyId,
        description,
        drawingPdfs,
        silent = false,
      }: {
        name?: string;
        assemblyNumber?: string;
        parentSubassemblyId?: string;
        description?: string;
        drawingPdfs?: StoredFileRef[];
        silent?: boolean;
      }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const updates: Record<string, unknown> = {
        updated_at: nowIso(),
      };
      if (name !== undefined) {
        updates.name = name.trim().slice(0, 100);
      }
      if (assemblyNumber !== undefined) {
        updates.assembly_number = assemblyNumber.trim().slice(0, 40);
      }
      if (parentSubassemblyId !== undefined) {
        const cleanParent = parentSubassemblyId.trim().slice(0, 128);
        updates.parent_subassembly_id =
          cleanParent === subassemblyId ? '' : cleanParent;
      }
      if (description !== undefined) {
        updates.description = description.trim().slice(0, 500);
      }
      if (drawingPdfs !== undefined) {
        updates.drawing_pdfs = drawingPdfs
          .slice(0, 15)
          .map(sanitizeStoredFileRef)
          .filter((f): f is StoredFileRef => f !== null);
      }

      const prevKnown = knownSubNamesRef.current.get(subassemblyId);
      const effectiveName = (name ?? prevKnown?.name ?? 'Subassembly').trim();
      const effectiveNumber = (
        assemblyNumber ??
        prevKnown?.assemblyNumber ??
        ''
      ).trim();

      const { error } = await supabase
        .from('subassemblies')
        .update(updates)
        .eq('id', subassemblyId)
        .eq('project_id', projectId);

      if (error) {
        handleSupabaseError(
          error,
          OperationType.UPDATE,
          `subassemblies/${subassemblyId}`
        );
      }

      if (name !== undefined || assemblyNumber !== undefined) {
        knownSubNamesRef.current.set(subassemblyId, {
          name: effectiveName,
          assemblyNumber: effectiveNumber,
        });
      }
      notifyProjectRefresh(projectId);

      if (!silent) {
        pushToast(
          'success',
          drawingPdfs !== undefined &&
            name === undefined &&
            description === undefined
            ? `Updated drawing PDFs for "${effectiveName}".`
            : `Subassembly "${effectiveName}" updated.`
        );
        void logUserActivity({
          action: 'updated',
          targetType: 'subassembly',
          targetId: subassemblyId,
          targetName: effectiveNumber
            ? `${effectiveName} · ${effectiveNumber}`
            : effectiveName,
          projectId,
          summary:
            drawingPdfs !== undefined &&
            name === undefined &&
            description === undefined
              ? 'Updated subassembly drawing PDFs'
              : 'Updated subassembly details',
        });
      }
    },
    [user, pushToast, logUserActivity, notifyProjectRefresh]
  );

  const deleteSubassembly = useCallback(
    async (
      projectId: string,
      subassemblyId: string,
      options?: { preserveStorage?: boolean; silent?: boolean }
    ) => {
      const preserveStorage = Boolean(options?.preserveStorage);
      const silent = Boolean(options?.silent);
      const knownSub = knownSubNamesRef.current.get(subassemblyId);
      const subLabel = knownSub
        ? knownSub.assemblyNumber
          ? `${knownSub.name} · ${knownSub.assemblyNumber}`
          : knownSub.name
        : subassemblyId;

      const { data: subRows, error: subsErr } = await supabase
        .from('subassemblies')
        .select('*')
        .eq('project_id', projectId);
      if (subsErr) {
        handleSupabaseError(
          subsErr,
          OperationType.LIST,
          `projects/${projectId}/subassemblies`
        );
      }
      const allSubs = (subRows || []).map((r) =>
        mapSubassemblyRow(r as Record<string, unknown>)
      );
      const subMap = new Map(allSubs.map((s) => [s.id, s]));
      const targetSubIds = collectDescendantIds(subassemblyId, allSubs);

      if (!preserveStorage) {
        for (const targetSubId of targetSubIds) {
          const subObj = subMap.get(targetSubId);
          for (const pdf of subObj?.drawingPdfs || []) {
            await deleteTeamFile(pdf.storagePath, pdf.size);
          }
        }
      }

      const { data: partRows, error: partsErr } = await supabase
        .from('parts')
        .select('*')
        .eq('project_id', projectId)
        .in('subassembly_id', targetSubIds);
      if (partsErr) {
        handleSupabaseError(
          partsErr,
          OperationType.LIST,
          `projects/${projectId}/parts`
        );
      }
      const targetParts = (partRows || []).map((r) =>
        mapPartRow(r as Record<string, unknown>)
      );
      const totalDeletedParts = targetParts.length;

      if (!preserveStorage) {
        for (const p of targetParts) {
          if (p.pictureUrl) await deleteTeamFileByUrl(p.pictureUrl);
          for (const pdf of getPartDrawingPdfs(p)) {
            await deleteTeamFile(pdf.storagePath, pdf.size);
          }
          for (const f of p.attachedFiles || []) {
            await deleteTeamFile(f.storagePath, f.size);
          }
        }
      }

      const { error: delPartsErr } = await supabase
        .from('parts')
        .delete()
        .eq('project_id', projectId)
        .in('subassembly_id', targetSubIds);
      if (delPartsErr) {
        handleSupabaseError(
          delPartsErr,
          OperationType.DELETE,
          `projects/${projectId}/parts`
        );
      }

      const { error: delSubsErr } = await supabase
        .from('subassemblies')
        .delete()
        .eq('project_id', projectId)
        .in('id', targetSubIds);
      if (delSubsErr) {
        handleSupabaseError(
          delSubsErr,
          OperationType.DELETE,
          `projects/${projectId}/subassemblies`
        );
      }

      notifyProjectRefresh(projectId);

      if (!silent) {
        const nestedCount = targetSubIds.length - 1;
        pushToast(
          'success',
          nestedCount > 0
            ? `Removed subassembly and ${nestedCount} nested subassembl${
                nestedCount === 1 ? 'y' : 'ies'
              }.`
            : preserveStorage
            ? 'Subassembly removed.'
            : 'Subassembly and stored files deleted.'
        );
        void logUserActivity({
          action: 'deleted',
          targetType: 'subassembly',
          targetId: subassemblyId,
          targetName: subLabel,
          projectId,
          summary: `Deleted subassembly (${totalDeletedParts} parts${
            nestedCount > 0 ? `, ${nestedCount} nested` : ''
          })`,
        });
      }
    },
    [pushToast, logUserActivity, notifyProjectRefresh]
  );

  const snapshotSubassemblyTree = useCallback(
    async (
      projectId: string,
      subassemblyId: string
    ): Promise<SubassemblyTreeSnapshot | null> => {
      const { data: subRows, error: subsErr } = await supabase
        .from('subassemblies')
        .select('*')
        .eq('project_id', projectId);
      if (subsErr) {
        handleSupabaseError(
          subsErr,
          OperationType.LIST,
          `projects/${projectId}/subassemblies`
        );
      }
      const allSubs = (subRows || []).map((r) =>
        mapSubassemblyRow(r as Record<string, unknown>)
      );
      const targetIds = collectDescendantIds(subassemblyId, allSubs);
      const targetIdSet = new Set(targetIds);
      const subassemblies = allSubs.filter((s) => targetIdSet.has(s.id));
      if (subassemblies.length === 0) return null;

      const { data: partRows, error: partsErr } = await supabase
        .from('parts')
        .select('*')
        .eq('project_id', projectId)
        .in('subassembly_id', targetIds);
      if (partsErr) {
        handleSupabaseError(
          partsErr,
          OperationType.LIST,
          `projects/${projectId}/parts`
        );
      }

      const partsBySub: Record<string, Part[]> = {};
      for (const s of subassemblies) {
        partsBySub[s.id] = [];
      }
      for (const pr of partRows || []) {
        const p = mapPartRow(pr as Record<string, unknown>);
        if (!partsBySub[p.subassemblyId]) partsBySub[p.subassemblyId] = [];
        partsBySub[p.subassemblyId].push(p);
      }

      return { rootId: subassemblyId, subassemblies, partsBySub };
    },
    []
  );

  const restoreSubassemblyTree = useCallback(
    async (projectId: string, snapshot: SubassemblyTreeSnapshot) => {
      if (!user) throw new Error('Must be signed in.');
      const { rootId, subassemblies, partsBySub } = snapshot;
      const rootSub =
        subassemblies.find((s) => s.id === rootId) || subassemblies[0];
      const ts = nowIso();
      let totalParts = 0;

      for (const subassembly of subassemblies) {
        const { error: subErr } = await supabase.from('subassemblies').upsert({
          id: subassembly.id,
          project_id: projectId,
          team_code: 'FRC451',
          name: (subassembly.name || 'Subassembly').trim().slice(0, 100),
          assembly_number: (subassembly.assemblyNumber || '000')
            .trim()
            .slice(0, 40),
          parent_subassembly_id: (subassembly.parentSubassemblyId || '')
            .trim()
            .slice(0, 128),
          description: (subassembly.description || '').trim().slice(0, 500),
          drawing_pdfs: (subassembly.drawingPdfs || [])
            .slice(0, 15)
            .map(sanitizeStoredFileRef)
            .filter((f): f is StoredFileRef => f !== null),
          created_by: user.uid,
          created_at: ts,
          updated_at: ts,
        });
        if (subErr) {
          handleSupabaseError(
            subErr,
            OperationType.CREATE,
            `subassemblies/${subassembly.id}`
          );
        }
        const parts = partsBySub[subassembly.id] || [];
        totalParts += parts.length;
        await Promise.all(
          parts.map((part) =>
            restorePartSnapshot(
              projectId,
              subassembly.id,
              part.id,
              part,
              'create'
            )
          )
        );
      }

      notifyProjectRefresh(projectId);
      if (rootSub) {
        void logUserActivity({
          action: 'restored',
          targetType: 'subassembly',
          targetId: rootSub.id,
          targetName: rootSub.assemblyNumber
            ? `${rootSub.name} · ${rootSub.assemblyNumber}`
            : rootSub.name,
          projectId,
          summary: `Restored subassembly (${totalParts} parts)`,
        });
      }
    },
    [user, restorePartSnapshot, logUserActivity, notifyProjectRefresh]
  );

  const createPart = useCallback(
    async (
      projectId: string,
      subassemblyId: string,
      partData: NewPartPayload,
      options?: { customPartId?: string; silent?: boolean }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const partId = options?.customPartId || makeId('part');
      const actorLabel = getUserActorLabel(user);
      const isImmediateRequest =
        partData.status === 'Requested' || (partData.sparesRequested || 0) > 0;
      const ts = nowIso();
      const payload: Record<string, unknown> = {
        ...sanitizePartFields(partData as Record<string, unknown>),
        projectId,
        subassemblyId,
        teamCode: 'FRC451',
        createdBy: user.uid,
        createdByName: actorLabel,
        updatedBy: user.uid,
        updatedByName: actorLabel,
        requestedBy: isImmediateRequest ? user.uid : '',
        requestedByName: isImmediateRequest ? actorLabel : '',
        requestedAt: isImmediateRequest ? ts : null,
        createdAt: ts,
        updatedAt: ts,
      };

      const insertRow: Record<string, unknown> = { ...toPartDbRow(payload), id: partId };
      let { error } = await supabase.from('parts').insert(insertRow);
      if (
        error &&
        (error.code === 'PGRST204' ||
          error.code === '42703' ||
          /sort_order/i.test(error.message || ''))
      ) {
        if (typeof partData.sortOrder === 'number') {
          writeLocalSortOrders(projectId, [
            { partId, sortOrder: partData.sortOrder },
          ]);
        }
        const legacyRow = { ...insertRow };
        delete legacyRow.sort_order;
        const retry = await supabase.from('parts').insert(legacyRow);
        error = retry.error;
      }

      if (error) {
        handleSupabaseError(error, OperationType.CREATE, `parts/${partId}`);
      }

      knownPartNamesRef.current.set(partId, {
        name: partData.name,
        partNumber: partData.partNumber,
      });
      notifyProjectRefresh(projectId);

      if (!options?.silent) {
        pushToast('success', `Added "${partData.name}" to BOM.`);
      }
      void logUserActivity({
        action: isImmediateRequest ? 'requested' : 'created',
        targetType: 'part',
        targetId: partId,
        targetName: `${partData.partNumber} · ${partData.name}`,
        projectId,
        summary: isImmediateRequest
          ? `Added & requested part (Qty ${partData.quantity})`
          : `Added ${partData.source} part (Qty ${partData.quantity})`,
      });
      return partId;
    },
    [user, pushToast, logUserActivity, notifyProjectRefresh]
  );

  const updatePart = useCallback(
    async (
      projectId: string,
      _subassemblyId: string,
      partId: string,
      updates: Partial<Part>
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const actorLabel = getUserActorLabel(user);
      const ts = nowIso();

      const cleanUpdates: Record<string, unknown> = { ...updates };
      delete cleanUpdates.id;
      delete cleanUpdates.projectId;
      delete cleanUpdates.subassemblyId;
      delete cleanUpdates.teamCode;
      delete cleanUpdates.createdBy;
      delete cleanUpdates.createdByName;
      delete cleanUpdates.createdAt;
      delete cleanUpdates.updatedBy;
      delete cleanUpdates.updatedByName;
      delete cleanUpdates.updatedAt;
      delete cleanUpdates.requestedBy;
      delete cleanUpdates.requestedByName;
      delete cleanUpdates.requestedAt;

      const isFullPropertyReset =
        'name' in cleanUpdates && 'partNumber' in cleanUpdates;
      const isShopFloorOrSpendingUpdate =
        !isFullPropertyReset &&
        ('totalMachined' in cleanUpdates ||
          'totalOrdered' in cleanUpdates ||
          'machinesUsed' in cleanUpdates ||
          'machiningNotes' in cleanUpdates);

      const isRequesting =
        !isShopFloorOrSpendingUpdate &&
        (cleanUpdates.status === 'Requested' ||
          (typeof cleanUpdates.sparesRequested === 'number' &&
            cleanUpdates.sparesRequested > 0));
      const isClearingRequest =
        !isShopFloorOrSpendingUpdate &&
        (cleanUpdates.status === 'Not Started' ||
          (cleanUpdates.status === 'Obtained' &&
            cleanUpdates.sparesRequested === 0));

      if (isRequesting) {
        cleanUpdates.requestedBy = user.uid;
        cleanUpdates.requestedByName = actorLabel;
        cleanUpdates.requestedAt = ts;
      } else if (isClearingRequest) {
        cleanUpdates.requestedBy = '';
        cleanUpdates.requestedByName = '';
        cleanUpdates.requestedAt = null;
      }

      const payload: Record<string, unknown> = {
        ...sanitizePartFields(cleanUpdates),
        updatedBy: user.uid,
        updatedByName: actorLabel,
        updatedAt: ts,
      };

      const { error } = await supabase
        .from('parts')
        .update(toPartDbRow(payload))
        .eq('id', partId)
        .eq('project_id', projectId);

      if (error) {
        handleSupabaseError(error, OperationType.UPDATE, `parts/${partId}`);
      }

      notifyProjectRefresh(projectId);

      const cached = knownPartNamesRef.current.get(partId);
      const resolvedName =
        typeof updates.name === 'string' && updates.name.trim()
          ? updates.name.trim()
          : cached?.name || 'Part';
      const resolvedNumber =
        typeof updates.partNumber === 'string' && updates.partNumber.trim()
          ? updates.partNumber.trim()
          : cached?.partNumber || '';
      knownPartNamesRef.current.set(partId, {
        name: resolvedName,
        partNumber: resolvedNumber,
      });
      const targetLabel = resolvedNumber
        ? `${resolvedNumber} · ${resolvedName}`
        : resolvedName;

      let summary = 'Updated part';
      if (isRequesting) {
        summary =
          typeof updates.sparesRequested === 'number' &&
          updates.sparesRequested > 0 &&
          updates.status !== 'Requested'
            ? `Requested ${updates.sparesRequested} spares`
            : `Submitted request (${updates.status || 'Requested'})`;
      } else if ('totalMachined' in cleanUpdates) {
        summary = `Logged machining (${cleanUpdates.totalMachined} machined · ${updates.status || 'Updated'})`;
      } else if ('totalOrdered' in cleanUpdates) {
        summary = `Logged order (${cleanUpdates.totalOrdered} ordered · ${updates.status || 'Updated'})`;
      } else if (typeof updates.status === 'string') {
        summary = `Changed status to ${updates.status}`;
      } else if ('drawingPdfs' in cleanUpdates || 'drawingPdf' in cleanUpdates) {
        const pdfCount = Array.isArray(cleanUpdates.drawingPdfs)
          ? cleanUpdates.drawingPdfs.length
          : cleanUpdates.drawingPdf
          ? 1
          : 0;
        summary =
          pdfCount > 0
            ? `Updated drawing PDFs (${pdfCount})`
            : 'Removed drawing PDFs';
      } else if ('attachedFiles' in cleanUpdates) {
        summary = `Updated attached files (${Array.isArray(cleanUpdates.attachedFiles) ? cleanUpdates.attachedFiles.length : 0})`;
      } else if ('notes' in cleanUpdates) {
        summary = 'Updated part notes';
      } else if ('pictureUrl' in cleanUpdates) {
        summary = cleanUpdates.pictureUrl
          ? 'Updated part picture'
          : 'Removed part picture';
      } else if (isFullPropertyReset) {
        summary = 'Edited part properties';
      }

      void logUserActivity({
        action: isRequesting ? 'requested' : 'updated',
        targetType: 'part',
        targetId: partId,
        targetName: targetLabel,
        projectId,
        summary,
      });
    },
    [user, logUserActivity, notifyProjectRefresh]
  );

  const moveAndReorderParts = useCallback(
    async (
      projectId: string,
      updates: Array<{
        partId: string;
        subassemblyId?: string;
        sortOrder?: number;
      }>,
      options?: {
        silent?: boolean;
        activitySummary?: string;
        targetName?: string;
      }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      if (updates.length === 0) return;
      const actorLabel = getUserActorLabel(user);
      const ts = nowIso();
      let missingSortColumn = false;

      // Persist client fallback & update visible state immediately
      writeLocalSortOrders(projectId, updates);
      notifyOptimisticPartMoves(projectId, updates);

      await Promise.all(
        updates.map(async (item) => {
          const rowUpdates: Record<string, unknown> = {
            updated_by: user.uid,
            updated_by_name: actorLabel,
            updated_at: ts,
          };
          if (item.subassemblyId !== undefined) {
            rowUpdates.subassembly_id = item.subassemblyId;
          }
          if (
            item.sortOrder !== undefined &&
            Number.isFinite(item.sortOrder)
          ) {
            rowUpdates.sort_order = Math.trunc(item.sortOrder);
          }

          let { error } = await supabase
            .from('parts')
            .update(rowUpdates)
            .eq('id', item.partId)
            .eq('project_id', projectId);

          if (
            error &&
            (error.code === 'PGRST204' ||
              error.code === '42703' ||
              /sort_order/i.test(error.message || ''))
          ) {
            missingSortColumn = true;
            const legacyUpdates = { ...rowUpdates };
            delete legacyUpdates.sort_order;
            if (Object.keys(legacyUpdates).length > 3 || item.subassemblyId !== undefined) {
              const retry = await supabase
                .from('parts')
                .update(legacyUpdates)
                .eq('id', item.partId)
                .eq('project_id', projectId);
              error = retry.error;
            } else {
              error = null;
            }
          }

          if (error) {
            handleSupabaseError(
              error,
              OperationType.UPDATE,
              `parts/${item.partId}`
            );
          }
        })
      );

      notifyProjectRefresh(projectId);

      if (missingSortColumn && !options?.silent) {
        pushToast(
          'info',
          'Order saved locally. Run supabase/schema.sql in Supabase SQL Editor to sync custom order across devices.'
        );
      }

      if (!options?.silent && options?.activitySummary) {
        void logUserActivity({
          action: 'updated',
          targetType: 'part',
          targetId: updates[0].partId,
          targetName:
            options.targetName ||
            `${updates.length} part${updates.length === 1 ? '' : 's'}`,
          projectId,
          summary: options.activitySummary,
        });
      }
    },
    [
      user,
      logUserActivity,
      notifyOptimisticPartMoves,
      notifyProjectRefresh,
      pushToast,
    ]
  );

  const deletePart = useCallback(
    async (
      projectId: string,
      _subassemblyId: string,
      partId: string,
      options?: { preserveStorage?: boolean; silent?: boolean }
    ) => {
      const preserveStorage = Boolean(options?.preserveStorage);
      const silent = Boolean(options?.silent);
      const cached = knownPartNamesRef.current.get(partId);
      let partLabel = cached
        ? cached.partNumber
          ? `${cached.partNumber} · ${cached.name}`
          : cached.name
        : partId;

      if (!preserveStorage) {
        const { data: partRow } = await supabase
          .from('parts')
          .select('*')
          .eq('id', partId)
          .maybeSingle();
        if (partRow) {
          const p = mapPartRow(partRow as Record<string, unknown>);
          partLabel = p.partNumber ? `${p.partNumber} · ${p.name}` : p.name;
          if (p.pictureUrl) await deleteTeamFileByUrl(p.pictureUrl);
          for (const pdf of getPartDrawingPdfs(p)) {
            await deleteTeamFile(pdf.storagePath, pdf.size);
          }
          for (const f of p.attachedFiles || []) {
            await deleteTeamFile(f.storagePath, f.size);
          }
        }
      }

      const { error } = await supabase
        .from('parts')
        .delete()
        .eq('id', partId)
        .eq('project_id', projectId);

      if (error) {
        handleSupabaseError(error, OperationType.DELETE, `parts/${partId}`);
      }

      notifyProjectRefresh(projectId);

      if (!silent) {
        pushToast(
          'success',
          preserveStorage ? 'Part removed from BOM.' : 'Part and stored files removed.'
        );
        void logUserActivity({
          action: 'deleted',
          targetType: 'part',
          targetId: partId,
          targetName: partLabel,
          projectId,
          summary: preserveStorage
            ? 'Removed part from BOM'
            : 'Deleted part and stored files',
        });
      }
    },
    [pushToast, logUserActivity, notifyProjectRefresh]
  );

  const sanitizeSettingList = useCallback((items: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items) {
      const cleaned = clampUtf8(raw.trim(), 60);
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= 50) break;
    }
    return out;
  }, []);

  const saveMachinesRoster = useCallback(
    async (nextMachines: string[], options?: { silent?: boolean }) => {
      if (!user) throw new Error('Must be signed in.');
      const clean = sanitizeSettingList(nextMachines);
      const { error } = await supabase.from('settings').upsert({
        id: 'machines',
        team_code: 'FRC451',
        data: { machines: clean },
        updated_by: user.uid,
        updated_at: nowIso(),
      });
      if (error) {
        handleSupabaseError(error, OperationType.WRITE, 'settings/machines');
      }
      setMachines(clean);
      if (!options?.silent) {
        pushToast('success', 'Shop machine roster updated.');
        void logUserActivity({
          action: 'settings',
          targetType: 'settings',
          targetId: 'machines',
          targetName: 'Shop Machine Roster',
          summary: `Updated shop machines (${clean.length})`,
        });
      }
    },
    [user, pushToast, sanitizeSettingList, logUserActivity]
  );

  const saveCatalogLists = useCallback(
    async (nextCatalog: CatalogLists, options?: { silent?: boolean }) => {
      if (!user) throw new Error('Must be signed in.');
      const cleanCatalog: CatalogLists = {
        vendors: sanitizeSettingList(nextCatalog.vendors),
        outsourcers: sanitizeSettingList(nextCatalog.outsourcers),
        filamentMaterials: sanitizeSettingList(nextCatalog.filamentMaterials),
        resinMaterials: sanitizeSettingList(nextCatalog.resinMaterials),
        stockMaterials: sanitizeSettingList(nextCatalog.stockMaterials),
      };
      const { error } = await supabase.from('settings').upsert({
        id: 'catalog',
        team_code: 'FRC451',
        data: cleanCatalog,
        updated_by: user.uid,
        updated_at: nowIso(),
      });
      if (error) {
        handleSupabaseError(error, OperationType.WRITE, 'settings/catalog');
      }
      setCatalogLists(cleanCatalog);
      if (!options?.silent) {
        pushToast('success', 'Shop catalog lists updated.');
        void logUserActivity({
          action: 'settings',
          targetType: 'settings',
          targetId: 'catalog',
          targetName: 'Catalog Lists',
          summary: 'Updated vendors and material catalog lists',
        });
      }
    },
    [user, pushToast, sanitizeSettingList, logUserActivity]
  );

  const saveWebhookSettings = useCallback(
    async (nextWebhook: WebhookSettings, options?: { silent?: boolean }) => {
      if (!user) throw new Error('Must be signed in.');
      const cleanWebhook = sanitizeWebhookSettings(nextWebhook);
      const { error } = await supabase.from('settings').upsert({
        id: 'webhook',
        team_code: 'FRC451',
        data: cleanWebhook,
        updated_by: user.uid,
        updated_at: nowIso(),
      });
      if (error) {
        handleSupabaseError(error, OperationType.WRITE, 'settings/webhook');
      }
      setWebhookSettings(cleanWebhook);
      if (!options?.silent) {
        pushToast('success', 'Discord webhook settings updated.');
        void logUserActivity({
          action: 'settings',
          targetType: 'settings',
          targetId: 'webhook',
          targetName: 'Discord Webhook Settings',
          summary: `Updated webhook ping roles (${cleanWebhook.roles.length})`,
        });
      }
    },
    [user, pushToast, logUserActivity]
  );

  const saveModePasskeys = useCallback(
    async (
      nextPasskeys: {
        teamPasskey?: string;
        spendingPasskey?: string;
        adminPasskey?: string;
        hashesOverride?: ModePasskeys;
        vaultOverride?: AdminPasswordVault | null;
      },
      options?: { silent?: boolean }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const prevHashes: ModePasskeys = { ...modePasskeys };
      const prevVault: AdminPasswordVault | null = adminVaultRef.current
        ? {
            ...adminVaultRef.current,
            modeSecrets: { ...adminVaultRef.current.modeSecrets },
            projectSecrets: { ...adminVaultRef.current.projectSecrets },
          }
        : null;

      let cleanPasskeys: ModePasskeys;
      let nextVault: AdminPasswordVault | null = prevVault;

      if (nextPasskeys.hashesOverride) {
        cleanPasskeys = { ...nextPasskeys.hashesOverride };
        if (nextPasskeys.vaultOverride !== undefined) {
          nextVault = nextPasskeys.vaultOverride;
        }
      } else {
        const teamPlain = clampUtf8((nextPasskeys.teamPasskey || '').trim(), 64);
        const spendingPlain = clampUtf8(
          (nextPasskeys.spendingPasskey || '').trim(),
          64
        );
        const adminPlain = clampUtf8(
          (nextPasskeys.adminPasskey || '').trim(),
          64
        );
        if (!teamPlain && !spendingPlain && !adminPlain) {
          throw new Error('Enter at least one passkey to update.');
        }
        const [teamPasskeyHash, spendingPasskeyHash, adminPasskeyHash] =
          await Promise.all([
            teamPlain
              ? hashPassword(teamPlain)
              : Promise.resolve(modePasskeys.teamPasskeyHash),
            spendingPlain
              ? hashPassword(spendingPlain)
              : Promise.resolve(modePasskeys.spendingPasskeyHash),
            adminPlain
              ? hashPassword(adminPlain)
              : Promise.resolve(modePasskeys.adminPasskeyHash),
          ]);
        cleanPasskeys = {
          teamPasskeyHash,
          spendingPasskeyHash,
          adminPasskeyHash,
        };

        // Keep encrypted Admin Vault synchronized with updated passkeys
        if (adminPlain) {
          if (nextVault && adminVaultPrivateKeyRef.current) {
            nextVault = await rewrapAdminVaultPrivateKey(
              nextVault,
              adminVaultPrivateKeyRef.current,
              adminPlain
            );
          } else {
            const created = await createAdminVault(adminPlain);
            adminVaultPrivateKeyRef.current = created.privateKey;
            setAdminVaultUnlocked(true);
            nextVault = created.vault;
          }
        }
        if (nextVault?.publicKeyJwk) {
          const updatedModeSecrets = { ...nextVault.modeSecrets };
          if (teamPlain) {
            updatedModeSecrets.teamPasskey = await encryptWithVaultPublicKey(
              nextVault.publicKeyJwk,
              teamPlain
            );
          }
          if (spendingPlain) {
            updatedModeSecrets.spendingPasskey = await encryptWithVaultPublicKey(
              nextVault.publicKeyJwk,
              spendingPlain
            );
          }
          nextVault = {
            ...nextVault,
            modeSecrets: updatedModeSecrets,
          };
        }
      }

      const { error } = await supabase.from('settings').upsert({
        id: 'passkeys',
        team_code: 'FRC451',
        data: cleanPasskeys,
        updated_by: user.uid,
        updated_at: nowIso(),
      });
      if (error) {
        handleSupabaseError(error, OperationType.WRITE, 'settings/passkeys');
      }
      setModePasskeys(cleanPasskeys);
      verifiedTeamHashRef.current = cleanPasskeys.teamPasskeyHash;
      lastTeamPasskeyRef.current = '';

      if (nextVault) {
        await persistAdminVault(nextVault);
      }

      if (!options?.silent) {
        pushToast('success', 'Workspace mode passkeys updated.');
        void logUserActivity({
          action: 'settings',
          targetType: 'settings',
          targetId: 'passkeys',
          targetName: 'Workspace Passkeys',
          summary: 'Updated team, spending, or admin passkey',
        });
      }

      return {
        prevHashes,
        nextHashes: cleanPasskeys,
        prevVault,
        nextVault,
      };
    },
    [
      user,
      modePasskeys,
      pushToast,
      logUserActivity,
      persistAdminVault,
    ]
  );

  const updateProjectPassword = useCallback(
    async (
      projectId: string,
      nextPasswordOrHash: string,
      options?: {
        silent?: boolean;
        isPreHashed?: boolean;
        vaultCipherOverride?: string;
      }
    ): Promise<string> => {
      if (!user) throw new Error('Must be signed in.');
      let nextHash = '';
      let cleanPlain = '';
      if (options?.isPreHashed && isHashedSecret(nextPasswordOrHash)) {
        nextHash = nextPasswordOrHash;
      } else {
        cleanPlain = clampUtf8(nextPasswordOrHash.trim(), 64);
        if (!cleanPlain) {
          throw new Error('Project editor password cannot be empty.');
        }
        nextHash = await hashPassword(cleanPlain);
      }
      const projName =
        projectsRef.current.find((p) => p.id === projectId)?.name || projectId;
      const { error } = await supabase
        .from('projects')
        .update({
          editor_password: nextHash,
          updated_at: nowIso(),
        })
        .eq('id', projectId);

      if (error) {
        handleSupabaseError(
          error,
          OperationType.UPDATE,
          `projects/${projectId}`
        );
      }

      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId ? { ...p, editorPasswordHash: nextHash } : p
        )
      );

      const vault = adminVaultRef.current;
      if (vault) {
        if (options?.vaultCipherOverride !== undefined) {
          const nextProjSecrets = { ...vault.projectSecrets };
          if (options.vaultCipherOverride) {
            nextProjSecrets[projectId] = options.vaultCipherOverride;
          } else {
            delete nextProjSecrets[projectId];
          }
          await persistAdminVault({
            ...vault,
            projectSecrets: nextProjSecrets,
          });
        } else if (cleanPlain && vault.publicKeyJwk) {
          const cipher = await encryptWithVaultPublicKey(
            vault.publicKeyJwk,
            cleanPlain
          );
          await persistAdminVault({
            ...vault,
            projectSecrets: {
              ...vault.projectSecrets,
              [projectId]: cipher,
            },
          });
        }
      }

      if (!options?.silent) {
        pushToast('success', 'Project editor password updated.');
        void logUserActivity({
          action: 'settings',
          targetType: 'project',
          targetId: projectId,
          targetName: projName,
          projectId,
          projectName: projName,
          summary: 'Updated project editor password',
        });
      }
      return nextHash;
    },
    [user, pushToast, logUserActivity, persistAdminVault]
  );

  const recalculateStorageUsage = useCallback(async () => {
    if (!user) return;
    let totalBytes = 0;
    let fileCount = 0;

    const { data: projRows, error: projErr } = await supabase
      .from('projects')
      .select('id, main_bom_drawing_pdfs')
      .eq('team_code', 'FRC451');
    if (projErr) {
      handleSupabaseError(projErr, OperationType.LIST, 'projects');
    }
    for (const row of projRows || []) {
      const pdfs = Array.isArray(row.main_bom_drawing_pdfs)
        ? (row.main_bom_drawing_pdfs as StoredFileRef[])
        : [];
      for (const pdf of pdfs) {
        totalBytes += Number(pdf?.size) || 0;
        fileCount += 1;
      }
    }

    const { data: subRows, error: subErr } = await supabase
      .from('subassemblies')
      .select('id, drawing_pdfs')
      .eq('team_code', 'FRC451');
    if (subErr) {
      handleSupabaseError(subErr, OperationType.LIST, 'subassemblies');
    }
    for (const row of subRows || []) {
      const pdfs = Array.isArray(row.drawing_pdfs)
        ? (row.drawing_pdfs as StoredFileRef[])
        : [];
      for (const pdf of pdfs) {
        totalBytes += Number(pdf?.size) || 0;
        fileCount += 1;
      }
    }

    const { data: partRows, error: partErr } = await supabase
      .from('parts')
      .select('drawing_pdf, drawing_pdfs, attached_files')
      .eq('team_code', 'FRC451');
    if (partErr) {
      handleSupabaseError(partErr, OperationType.LIST, 'parts');
    }
    for (const row of partRows || []) {
      const pdfs = getPartDrawingPdfs({
        drawingPdf: (row.drawing_pdf as StoredFileRef | null) ?? null,
        drawingPdfs: Array.isArray(row.drawing_pdfs)
          ? (row.drawing_pdfs as StoredFileRef[])
          : [],
      });
      for (const pdf of pdfs) {
        totalBytes += Number(pdf?.size) || 0;
        fileCount += 1;
      }
      const attached = Array.isArray(row.attached_files)
        ? (row.attached_files as StoredFileRef[])
        : [];
      for (const f of attached) {
        totalBytes += Number(f?.size) || 0;
        fileCount += 1;
      }
    }

    const currentMonth = getCurrentMonthKey();
    const { data: prev } = await supabase
      .from('storage_meta')
      .select('month_key, monthly_uploads_count')
      .eq('id', 'usage')
      .maybeSingle();

    const monthlyUploadsCount =
      prev && prev.month_key === currentMonth
        ? Number(prev.monthly_uploads_count) || 0
        : 0;

    const cleanBytes = Math.min(totalBytes, MAX_TOTAL_STORAGE_BYTES);
    const { error: upsertErr } = await supabase.from('storage_meta').upsert({
      id: 'usage',
      team_code: 'FRC451',
      total_bytes_used: cleanBytes,
      file_count: fileCount,
      monthly_uploads_count: monthlyUploadsCount,
      month_key: currentMonth,
      updated_by: user.uid,
      updated_at: nowIso(),
    });
    if (upsertErr) {
      handleSupabaseError(
        upsertErr,
        OperationType.WRITE,
        'storage_meta/usage'
      );
    }

    setStorageUsage({
      teamCode: 'FRC451',
      totalBytesUsed: cleanBytes,
      fileCount,
      monthlyUploadsCount,
      monthKey: currentMonth,
    });

    pushToast('success', 'Storage usage recalculated.');
    void logUserActivity({
      action: 'settings',
      targetType: 'settings',
      targetId: 'usage',
      targetName: 'Storage Usage Ledger',
      summary: `Recalculated storage usage (${fileCount} files)`,
    });
  }, [user, pushToast, logUserActivity]);

  return (
    <AppContext.Provider
      value={{
        user,
        authReady,
        teamUnlocked,
        adminUnlocked,
        spendingUnlocked,
        unlockedProjectIds,
        darkMode,
        projects,
        projectsLoading,
        machines,
        catalogLists,
        webhookSettings,
        modePasskeys,
        adminVault,
        adminVaultUnlocked,
        revealedModePasswords,
        revealedProjectPasswords,
        storageUsage,
        userPreferences,
        preferencesLoading,
        toasts,
        undoBusy,
        passwordRecoveryMode,
        emailCallbackNotice,
        clearPasswordRecovery,
        signInWithProvider,
        signInWithEmail,
        signUpWithEmail,
        resendEmailConfirmation,
        sendPasswordReset,
        updatePassword,
        signOutUser,
        unlockTeam,
        unlockAdmin,
        unlockAdminVault,
        unlockSpending,
        unlockProjectEditor,
        toggleDarkMode,
        saveUserPreferences,
        fetchUserActivity,
        fetchAllActivity,
        clearUserActivity,
        registerProjectMetadata,
        subscribeProjectRefresh,
        subscribeOptimisticPartMoves,
        pushToast,
        dismissToast,
        recordUndo,
        performUndo,
        performRedo,
        getUndoState,
        createProject,
        updateProject,
        updateMainBomMeta,
        deleteProject,
        snapshotProjectTree,
        restoreProjectTree,
        createSubassembly,
        updateSubassembly,
        deleteSubassembly,
        snapshotSubassemblyTree,
        restoreSubassemblyTree,
        createPart,
        updatePart,
        moveAndReorderParts,
        deletePart,
        restorePartSnapshot,
        saveMachinesRoster,
        saveCatalogLists,
        saveWebhookSettings,
        saveModePasskeys,
        updateProjectPassword,
        recalculateStorageUsage,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

export function useProjectDetails(projectId: string | null) {
  const {
    user,
    authReady,
    registerProjectMetadata,
    subscribeProjectRefresh,
    subscribeOptimisticPartMoves,
    pushToast,
  } = useApp();
  const [subassemblies, setSubassemblies] = useState<Subassembly[]>([]);
  const [partsBySub, setPartsBySub] = useState<Record<string, Part[]>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const loadedProjectIdRef = useRef<string | null>(null);
  const fetchSeqRef = useRef(0);

  const refresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!projectId) return;
    return subscribeProjectRefresh(projectId, () => {
      setRefreshNonce((n) => n + 1);
    });
  }, [projectId, subscribeProjectRefresh]);

  useEffect(() => {
    if (!projectId) return;
    return subscribeOptimisticPartMoves(projectId, (updates) => {
      if (updates.length === 0) return;
      const updateMap = new Map(updates.map((u) => [u.partId, u]));
      setPartsBySub((prev) => {
        const next: Record<string, Part[]> = {};
        for (const subKey of Object.keys(prev)) {
          next[subKey] = [];
        }
        for (const list of Object.values(prev)) {
          for (const part of list) {
            const u = updateMap.get(part.id);
            const targetSub = u?.subassemblyId ?? part.subassemblyId;
            const nextSort =
              u?.sortOrder !== undefined && Number.isFinite(u.sortOrder)
                ? Math.trunc(u.sortOrder)
                : part.sortOrder;
            const nextPart: Part = u
              ? {
                  ...part,
                  subassemblyId: targetSub,
                  sortOrder: nextSort,
                }
              : part;
            const key = targetSub || MAIN_BOM_SUBASSEMBLY_ID;
            if (!next[key]) next[key] = [];
            next[key].push(nextPart);
          }
        }
        for (const list of Object.values(next)) {
          list.sort(
            (a, b) =>
              (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
              a.partNumber.localeCompare(b.partNumber)
          );
        }
        return next;
      });
    });
  }, [projectId, subscribeOptimisticPartMoves]);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !projectId) {
      loadedProjectIdRef.current = null;
      setSubassemblies([]);
      setPartsBySub({});
      setLoading(false);
      return;
    }

    let cancelled = false;
    const isInitialProjectLoad = loadedProjectIdRef.current !== projectId;
    if (isInitialProjectLoad) {
      setLoading(true);
    }

    const fetchProjectDetails = async () => {
      const seq = ++fetchSeqRef.current;
      const [subsRes, partsRes] = await Promise.all([
        supabase
          .from('subassemblies')
          .select('*')
          .eq('project_id', projectId)
          .eq('team_code', 'FRC451'),
        supabase
          .from('parts')
          .select('*')
          .eq('project_id', projectId)
          .eq('team_code', 'FRC451'),
      ]);

      if (cancelled || seq !== fetchSeqRef.current) return;

      if (subsRes.error) {
        if (isPermissionDeniedError(subsRes.error)) {
          pushToast(
            'error',
            'Database permissions missing for subassemblies. Re-run supabase/schema.sql (with GRANT statements) in Supabase SQL Editor.'
          );
        } else if (!isMissingSchemaError(subsRes.error)) {
          console.error('Error loading subassemblies:', subsRes.error.message);
        }
        setLoading(false);
        return;
      }
      if (partsRes.error) {
        if (isPermissionDeniedError(partsRes.error)) {
          pushToast(
            'error',
            'Database permissions missing for parts. Re-run supabase/schema.sql (with GRANT statements) in Supabase SQL Editor.'
          );
        } else if (!isMissingSchemaError(partsRes.error)) {
          console.error('Error loading parts:', partsRes.error.message);
        }
        setLoading(false);
        return;
      }

      const subs = (subsRes.data || []).map((r) =>
        mapSubassemblyRow(r as Record<string, unknown>)
      );
      subs.sort((a, b) => a.assemblyNumber.localeCompare(b.assemblyNumber));

      const localSortOrders = readLocalSortOrders(projectId);
      const nextPartsMap: Record<string, Part[]> = {
        [MAIN_BOM_SUBASSEMBLY_ID]: [],
      };
      for (const s of subs) {
        nextPartsMap[s.id] = [];
      }
      for (const r of partsRes.data || []) {
        const rawRow = r as Record<string, unknown>;
        const part = mapPartRow(rawRow);
        if (!('sort_order' in rawRow) && localSortOrders[part.id] !== undefined) {
          part.sortOrder = localSortOrders[part.id];
        }
        const key = part.subassemblyId || MAIN_BOM_SUBASSEMBLY_ID;
        if (!nextPartsMap[key]) nextPartsMap[key] = [];
        nextPartsMap[key].push(part);
      }
      for (const list of Object.values(nextPartsMap)) {
        list.sort(
          (a, b) =>
            (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
            a.partNumber.localeCompare(b.partNumber)
        );
      }

      loadedProjectIdRef.current = projectId;
      setSubassemblies(subs);
      setPartsBySub(nextPartsMap);
      registerProjectMetadata(subs, nextPartsMap);
      setLoading(false);
    };

    void fetchProjectDetails();

    const channel = supabase
      .channel(`scratchpad-project-${projectId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'subassemblies',
          filter: `project_id=eq.${projectId}`,
        },
        () => {
          void fetchProjectDetails();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'parts',
          filter: `project_id=eq.${projectId}`,
        },
        () => {
          void fetchProjectDetails();
        }
      )
      .subscribe();

    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [authReady, user, projectId, refreshNonce, registerProjectMetadata, pushToast]);

  const allParts = Object.values(partsBySub).flat();

  return { subassemblies, partsBySub, allParts, loading, refresh };
}
