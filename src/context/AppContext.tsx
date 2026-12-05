import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CatalogLists,
  DEFAULT_CATALOG_LISTS,
  DEFAULT_MACHINES,
  DEFAULT_MODE_PASSKEYS,
  DEFAULT_USER_PREFERENCES,
  MAIN_BOM_SUBASSEMBLY_ID,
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
} from '../types';
import {
  OperationType,
  auth,
  db,
  deleteTeamFile,
  deleteTeamFileByUrl,
  getCurrentMonthKey,
  googleProvider,
  handleFirestoreError,
  uploadTeamFile,
} from '../firebase';
import { getPartDrawingPdfs } from '../utils/bomAggregator';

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
  user: User | null;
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
  modePasskeys: ModePasskeys;
  storageUsage: StorageUsage | null;
  userPreferences: UserPreferences;
  preferencesLoading: boolean;
  toasts: ToastMessage[];
  undoBusy: boolean;
  signInGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  unlockTeam: (passkey: string) => boolean;
  unlockAdmin: (passkey: string) => boolean;
  unlockSpending: (passkey: string) => boolean;
  unlockProjectEditor: (projectId: string, password: string) => boolean;
  toggleDarkMode: () => void;
  saveUserPreferences: (
    nextPrefs: Partial<UserPreferences>,
    options?: { silent?: boolean; logChange?: boolean }
  ) => Promise<void>;
  fetchUserActivity: (maxEntries?: number) => Promise<UserActivityEntry[]>;
  clearUserActivity: () => Promise<void>;
  registerProjectMetadata: (
    subs: Subassembly[],
    partsMap: Record<string, Part[]>
  ) => void;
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
      editorPassword: string;
      coverImageFile?: File | null;
      removeCoverImage?: boolean;
      coverImageUrlOverride?: string;
      preserveStorage?: boolean;
      silent?: boolean;
    }
  ) => Promise<string>;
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
  saveModePasskeys: (
    nextPasskeys: ModePasskeys,
    options?: { silent?: boolean }
  ) => Promise<void>;
  updateProjectPassword: (
    projectId: string,
    editorPassword: string,
    options?: { silent?: boolean }
  ) => Promise<void>;
  recalculateStorageUsage: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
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

function getUserActorLabel(u: User | null): string {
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
): Record<string, unknown> | null {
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
  const size = Math.max(0, Math.min(10485760, sizeNum));
  const out: Record<string, unknown> = { name, size, url, storagePath };
  if (typeof f.contentType === 'string' && f.contentType.length > 0) {
    out.contentType = clampUtf8(f.contentType, 120);
  }
  return out;
}

function sanitizeStoredFileRef(raw: unknown): Record<string, unknown> | null {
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
          .filter((f): f is Record<string, unknown> => f !== null)
      : [];
  }
  if (Array.isArray(out.attachedFiles)) {
    out.attachedFiles = out.attachedFiles
      .slice(0, 15)
      .map((f) => sanitizeStoredFileRef(f))
      .filter((f): f is Record<string, unknown> => f !== null);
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

const VALID_PART_TYPES = new Set(['Custom', 'COTS']);
const VALID_PART_SOURCES = new Set(['In-House', 'Outsourced', 'Purchased', 'Inventory']);
const VALID_MATERIAL_CATEGORIES = new Set([
  '',
  '3D Printer Filaments',
  'Resin',
  'Stock Material',
]);
const VALID_STOCK_SHAPES = new Set(['', 'Box Tube', 'Plate', 'Tube']);
const VALID_PART_STATUSES = new Set([
  'Not Started',
  'Requested',
  'Needs Drawing',
  'Needs CAM',
  'Ready for Machine',
  'In-Progress',
  'Denied',
  'Shipping',
  'Obtained',
]);
const VALID_PART_PRIORITIES = new Set([
  'Low Priority',
  'Regular Priority',
  'High Priority',
  'Critical Priority',
]);
const ALLOWED_PART_DOC_KEYS = new Set([
  'projectId',
  'subassemblyId',
  'teamCode',
  'name',
  'partNumber',
  'revision',
  'quantity',
  'type',
  'source',
  'vendor',
  'manufacturer',
  'costsMoney',
  'machines',
  'materialCategory',
  'materialName',
  'stockShape',
  'dimensions',
  'pictureUrl',
  'drawingPdf',
  'drawingPdfs',
  'attachedFiles',
  'identicalGroupId',
  'notes',
  'status',
  'priority',
  'assignedMachinist',
  'vendorLink',
  'price',
  'sparesRequested',
  'sparesCount',
  'totalMachined',
  'totalOrdered',
  'machinesUsed',
  'machiningNotes',
  'createdBy',
  'createdByName',
  'updatedBy',
  'updatedByName',
  'requestedBy',
  'requestedByName',
  'requestedAt',
  'createdAt',
  'updatedAt',
]);

function isRealFirestoreTimestamp(val: unknown): val is Timestamp {
  return val instanceof Timestamp;
}

function isPermDeniedError(err: unknown): boolean {
  const errCode = (err as { code?: string })?.code;
  const rawMsg = err instanceof Error ? err.message : String(err);
  return (
    errCode === 'permission-denied' ||
    rawMsg.includes('Missing or insufficient permissions') ||
    rawMsg.includes('PERMISSION_DENIED')
  );
}

function summarizeDocForDiagnostic(data: Record<string, unknown>): Record<string, unknown> {
  const describeVal = (v: unknown): unknown => {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (v instanceof Timestamp) return 'Timestamp';
    if (Array.isArray(v)) {
      return v.length === 0 ? 'Array(0)' : `Array(${v.length},[0]=${String(describeVal(v[0]))})`;
    }
    if (typeof v === 'object') {
      const obj = v as Record<string, unknown>;
      const entries = Object.entries(obj).map(
        ([ok, ov]) =>
          `${ok}:${
            typeof ov === 'string'
              ? `str(${ov.length})`
              : ov === null
              ? 'null'
              : typeof ov === 'number'
              ? `num(${ov})`
              : typeof ov
          }`
      );
      return `Obj(${entries.join(',')})`;
    }
    if (typeof v === 'string') return `str(${v.length})`;
    if (typeof v === 'number') return `num(${Number.isFinite(v) ? v : 'NaN'})`;
    return `${typeof v}(${String(v)})`;
  };

  const summary: Record<string, unknown> = {};
  const unknownKeys: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (!ALLOWED_PART_DOC_KEYS.has(k)) {
      unknownKeys.push(k);
      continue;
    }
    if (k === 'name' || k === 'partNumber' || k === 'notes' || k === 'machiningNotes' || k === 'vendorLink' || k === 'pictureUrl' || k === 'createdByName' || k === 'updatedByName' || k === 'requestedByName' || k === 'assignedMachinist') {
      summary[k] = typeof v === 'string' ? `str(${v.length})` : describeVal(v);
    } else {
      summary[k] = describeVal(v);
    }
  }
  if (unknownKeys.length > 0) summary._unknownKeys = unknownKeys;
  return summary;
}

function buildSanitizedFullPartDoc(
  existing: Record<string, unknown>,
  intendedPayload: Record<string, unknown>,
  projectId: string,
  subassemblyId: string,
  actorUid: string,
  actorLabel: string
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existing, ...intendedPayload };

  const cleanStr = (key: string, maxBytes: number, fallback = ''): string => {
    const raw = merged[key];
    if (typeof raw !== 'string') return clampUtf8(fallback, maxBytes);
    const clamped = clampUtf8(raw, maxBytes);
    return fallback && clamped.length === 0
      ? clampUtf8(fallback, maxBytes)
      : clamped;
  };

  const cleanInt = (
    key: string,
    min: number,
    max: number,
    fallback: number
  ): number => {
    const raw = merged[key];
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, Math.round(num)));
  };

  const rawSource = String(merged.source ?? '');
  const source = VALID_PART_SOURCES.has(rawSource)
    ? rawSource
    : merged.type === 'COTS'
    ? 'Purchased'
    : 'In-House';

  const rawType = String(merged.type ?? '');
  const type = VALID_PART_TYPES.has(rawType)
    ? rawType
    : source === 'Purchased' || source === 'Inventory'
    ? 'COTS'
    : 'Custom';

  const status = VALID_PART_STATUSES.has(String(merged.status ?? ''))
    ? String(merged.status)
    : 'Not Started';

  const priority = VALID_PART_PRIORITIES.has(String(merged.priority ?? ''))
    ? String(merged.priority)
    : 'Regular Priority';

  const materialCategory = VALID_MATERIAL_CATEGORIES.has(
    String(merged.materialCategory ?? '')
  )
    ? String(merged.materialCategory)
    : '';

  const stockShape = VALID_STOCK_SHAPES.has(String(merged.stockShape ?? ''))
    ? String(merged.stockShape)
    : '';

  const machines = Array.isArray(merged.machines)
    ? merged.machines
        .slice(0, 25)
        .filter((m): m is string => typeof m === 'string')
        .map((m) => clampUtf8(m, 60))
    : [];

  const machinesUsed = Array.isArray(merged.machinesUsed)
    ? merged.machinesUsed
        .slice(0, 25)
        .filter((m): m is string => typeof m === 'string')
        .map((m) => clampUtf8(m, 60))
    : [];

  const allowedDimKeys = new Set([
    'length',
    'width',
    'height',
    'thickness',
    'innerDiameter',
    'outerDiameter',
  ]);
  const dimensions: Record<string, string> = {};
  if (
    merged.dimensions &&
    typeof merged.dimensions === 'object' &&
    !Array.isArray(merged.dimensions)
  ) {
    for (const [k, v] of Object.entries(
      merged.dimensions as Record<string, unknown>
    )) {
      if (allowedDimKeys.has(k) && v !== null && v !== undefined) {
        const str = typeof v === 'string' ? v : String(v);
        dimensions[k] = clampUtf8(str, 30);
      }
    }
  }

  const drawingPdfs = Array.isArray(merged.drawingPdfs)
    ? merged.drawingPdfs
        .slice(0, 15)
        .map((f) => sanitizeStoredFileRefInternal(f, true))
        .filter((f): f is Record<string, unknown> => f !== null)
    : [];

  const drawingPdf =
    merged.drawingPdf === null || merged.drawingPdf === undefined
      ? drawingPdfs[0] ?? null
      : sanitizeStoredFileRefInternal(merged.drawingPdf, true) ??
        drawingPdfs[0] ??
        null;

  const attachedFiles = Array.isArray(merged.attachedFiles)
    ? merged.attachedFiles
        .slice(0, 15)
        .map((f) => sanitizeStoredFileRefInternal(f, true))
        .filter((f): f is Record<string, unknown> => f !== null)
    : [];

  let price: number | null = null;
  if (
    typeof merged.price === 'number' &&
    Number.isFinite(merged.price) &&
    merged.price >= 0 &&
    merged.price <= 1000000
  ) {
    price = Math.round(merged.price * 100) / 100;
  }

  const createdBy =
    typeof existing.createdBy === 'string' &&
    [...existing.createdBy].length <= 128
      ? existing.createdBy
      : actorUid;

  const createdAt = isRealFirestoreTimestamp(existing.createdAt)
    ? existing.createdAt
    : serverTimestamp();

  const hasIntendedRequestedAt = 'requestedAt' in intendedPayload;
  let requestedAt: unknown = null;
  let requestedBy = '';
  let requestedByName = '';

  if (hasIntendedRequestedAt) {
    requestedAt = intendedPayload.requestedAt ?? null;
    if (requestedAt !== null) {
      requestedBy = cleanStr('requestedBy', 128, actorUid);
      requestedByName = cleanStr('requestedByName', 120, actorLabel);
    }
  } else if (isRealFirestoreTimestamp(existing.requestedAt)) {
    requestedAt = existing.requestedAt;
    requestedBy = cleanStr('requestedBy', 128, '');
    requestedByName = cleanStr('requestedByName', 120, '');
  }

  return {
    projectId,
    subassemblyId,
    teamCode: 'FRC451',
    name: cleanStr('name', 120, 'Part'),
    partNumber: cleanStr('partNumber', 60, 'PN-000'),
    revision: cleanStr('revision', 20, ''),
    quantity: cleanInt('quantity', 1, 100000, 1),
    type,
    source,
    vendor: cleanStr('vendor', 80, ''),
    manufacturer: cleanStr('manufacturer', 80, ''),
    costsMoney: Boolean(merged.costsMoney),
    machines,
    materialCategory,
    materialName: cleanStr('materialName', 80, ''),
    stockShape,
    dimensions,
    pictureUrl: cleanStr('pictureUrl', 2000, ''),
    drawingPdf,
    drawingPdfs,
    attachedFiles,
    identicalGroupId: cleanStr('identicalGroupId', 128, ''),
    notes: cleanStr('notes', 2000, ''),
    status,
    priority,
    assignedMachinist: cleanStr('assignedMachinist', 80, ''),
    vendorLink: cleanStr('vendorLink', 1000, ''),
    price,
    sparesRequested: cleanInt('sparesRequested', 0, 10000, 0),
    sparesCount: cleanInt('sparesCount', 0, 10000, 0),
    totalMachined: cleanInt('totalMachined', 0, 100000, 0),
    totalOrdered: cleanInt('totalOrdered', 0, 100000, 0),
    machinesUsed,
    machiningNotes: cleanStr('machiningNotes', 1000, ''),
    createdBy,
    createdByName: cleanStr('createdByName', 120, ''),
    updatedBy: actorUid,
    updatedByName: clampUtf8(actorLabel, 120),
    requestedBy,
    requestedByName,
    requestedAt,
    createdAt,
    updatedAt: serverTimestamp(),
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
  const [user, setUser] = useState<User | null>(null);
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
  const [modePasskeys, setModePasskeys] = useState<ModePasskeys>(
    DEFAULT_MODE_PASSKEYS
  );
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

  // Sync dark mode class on <html>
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
      const payload = {
        uid: user.uid,
        action: entry.action,
        targetType: entry.targetType,
        targetId: clampUtf8((entry.targetId || '').trim(), 128),
        targetName: clampUtf8(entry.targetName.trim() || 'Item', 160),
        projectId: resolvedProjectId,
        projectName: resolvedProjectName,
        summary: clampUtf8(entry.summary.trim() || 'Updated item', 240),
        createdAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'users', user.uid, 'activity', activityId), payload);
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
        void setDoc(doc(db, 'users', user.uid, 'preferences', 'defaults'), {
          ...updatedPrefs,
          updatedAt: serverTimestamp(),
        }).catch(() => {
          // Non-blocking quick theme sync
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
      const path = `users/${user.uid}/preferences/defaults`;
      try {
        await setDoc(doc(db, 'users', user.uid, 'preferences', 'defaults'), {
          ...merged,
          updatedAt: serverTimestamp(),
        });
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
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [user, darkMode, pushToast, logUserActivity]
  );

  const fetchUserActivity = useCallback(
    async (maxEntries = 100): Promise<UserActivityEntry[]> => {
      if (!user || !user.emailVerified) return [];
      const boundedLimit = Math.min(100, Math.max(1, Math.floor(maxEntries)));
      const path = `users/${user.uid}/activity`;
      try {
        const snap = await getDocs(
          query(
            collection(db, 'users', user.uid, 'activity'),
            orderBy('createdAt', 'desc'),
            limit(boundedLimit)
          )
        );
        return snap.docs.map((d) => ({
          ...(d.data() as Omit<UserActivityEntry, 'id'>),
          id: d.id,
        }));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, path);
      }
    },
    [user]
  );

  const clearUserActivity = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    const path = `users/${user.uid}/activity`;
    try {
      while (true) {
        const snap = await getDocs(
          query(collection(db, 'users', user.uid, 'activity'), limit(450))
        );
        if (snap.empty) break;
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        if (snap.docs.length < 450) break;
      }
      pushToast('success', 'Activity log cleared.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }, [user, pushToast]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return () => unsub();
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
    const prefsRef = doc(db, 'users', user.uid, 'preferences', 'defaults');
    void getDoc(prefsRef)
      .then((snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          const loaded = normalizeUserPreferences(
            snap.data() as Partial<UserPreferences>,
            themeFallback
          );
          setUserPreferences(loaded);
          setDarkMode(loaded.darkMode);
          safeLocalSet(prefsLocalKey(user.uid), JSON.stringify(loaded));
        }
        setPreferencesLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setPreferencesLoading(false);
        handleFirestoreError(
          err,
          OperationType.GET,
          `users/${user.uid}/preferences/defaults`
        );
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Live Firestore subscriptions when signed in & verified
  useEffect(() => {
    if (!authReady) return;
    if (!user || !user.emailVerified) {
      setProjects([]);
      setProjectsLoading(false);
      return;
    }

    setProjectsLoading(true);
    const projectsQ = query(
      collection(db, 'projects'),
      where('teamCode', '==', 'FRC451')
    );

    const unsubProjects = onSnapshot(
      projectsQ,
      (snap) => {
        const list: Project[] = snap.docs.map((d) => ({
          ...(d.data() as Omit<Project, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.name.localeCompare(b.name));
        setProjects(list);
        setProjectsLoading(false);
      },
      (err) => {
        setProjectsLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'projects');
      }
    );

    const machinesRef = doc(db, 'settings', 'machines');
    const unsubMachines = onSnapshot(
      machinesRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { machines?: string[] };
          if (Array.isArray(data.machines)) {
            setMachines(data.machines);
          }
        } else {
          void setDoc(machinesRef, {
            teamCode: 'FRC451',
            machines: DEFAULT_MACHINES,
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          }).catch(() => {
            // Non-blocking fallback if concurrent create
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'settings/machines');
      }
    );

    const catalogRef = doc(db, 'settings', 'catalog');
    const unsubCatalog = onSnapshot(
      catalogRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<CatalogLists>;
          setCatalogLists({
            vendors: Array.isArray(data.vendors)
              ? data.vendors
              : DEFAULT_CATALOG_LISTS.vendors,
            outsourcers: Array.isArray(data.outsourcers)
              ? data.outsourcers
              : DEFAULT_CATALOG_LISTS.outsourcers,
            filamentMaterials: Array.isArray(data.filamentMaterials)
              ? data.filamentMaterials
              : DEFAULT_CATALOG_LISTS.filamentMaterials,
            resinMaterials: Array.isArray(data.resinMaterials)
              ? data.resinMaterials
              : DEFAULT_CATALOG_LISTS.resinMaterials,
            stockMaterials: Array.isArray(data.stockMaterials)
              ? data.stockMaterials
              : DEFAULT_CATALOG_LISTS.stockMaterials,
          });
        } else {
          void setDoc(catalogRef, {
            teamCode: 'FRC451',
            ...DEFAULT_CATALOG_LISTS,
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          }).catch(() => {
            // Non-blocking fallback if concurrent create
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'settings/catalog');
      }
    );

    const passkeysRef = doc(db, 'settings', 'passkeys');
    const unsubPasskeys = onSnapshot(
      passkeysRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<ModePasskeys>;
          setModePasskeys({
            teamPasskey:
              typeof data.teamPasskey === 'string' && data.teamPasskey.trim()
                ? data.teamPasskey
                : DEFAULT_MODE_PASSKEYS.teamPasskey,
            spendingPasskey:
              typeof data.spendingPasskey === 'string' &&
              data.spendingPasskey.trim()
                ? data.spendingPasskey
                : DEFAULT_MODE_PASSKEYS.spendingPasskey,
            adminPasskey:
              typeof data.adminPasskey === 'string' && data.adminPasskey.trim()
                ? data.adminPasskey
                : DEFAULT_MODE_PASSKEYS.adminPasskey,
          });
        } else {
          void setDoc(passkeysRef, {
            teamCode: 'FRC451',
            ...DEFAULT_MODE_PASSKEYS,
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          }).catch(() => {
            // Non-blocking fallback if concurrent create
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'settings/passkeys');
      }
    );

    const usageRef = doc(db, 'storageMeta', 'usage');
    const unsubUsage = onSnapshot(
      usageRef,
      (snap) => {
        if (snap.exists()) {
          setStorageUsage(snap.data() as StorageUsage);
        } else {
          setStorageUsage({
            teamCode: 'FRC451',
            totalBytesUsed: 0,
            fileCount: 0,
            monthlyUploadsCount: 0,
            monthKey: getCurrentMonthKey(),
          });
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'storageMeta/usage');
      }
    );

    return () => {
      unsubProjects();
      unsubMachines();
      unsubCatalog();
      unsubPasskeys();
      unsubUsage();
    };
  }, [authReady, user]);

  const signInGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      pushToast('success', 'Signed in with Google.');
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/unauthorized-domain') {
        const host = window.location.hostname || 'this domain';
        pushToast(
          'error',
          `Add "${host}" to Firebase Console -> Authentication -> Settings -> Authorized domains to allow Google Sign-In here.`
        );
        return;
      }
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      pushToast('error', msg);
    }
  }, [pushToast]);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    safeSessionRemove('ca451_team_unlocked');
    safeSessionRemove('ca451_admin_unlocked');
    safeSessionRemove('ca451_spending_unlocked');
    safeSessionRemove('ca451_unlocked_projects');
    setTeamUnlocked(false);
    setAdminUnlocked(false);
    setSpendingUnlocked(false);
    setUnlockedProjectIds({});
    const cleared = emptyStacks();
    undoStacksRef.current = cleared;
    setUndoStacks(cleared);
  }, []);

  const unlockTeam = useCallback(
    (passkey: string) => {
      if (passkey.trim() === modePasskeys.teamPasskey) {
        safeSessionSet('ca451_team_unlocked', 'true');
        setTeamUnlocked(true);
        return true;
      }
      return false;
    },
    [modePasskeys.teamPasskey]
  );

  const unlockAdmin = useCallback(
    (passkey: string) => {
      if (passkey.trim() === modePasskeys.adminPasskey) {
        safeSessionSet('ca451_admin_unlocked', 'true');
        setAdminUnlocked(true);
        return true;
      }
      return false;
    },
    [modePasskeys.adminPasskey]
  );

  const unlockSpending = useCallback(
    (passkey: string) => {
      if (passkey.trim() === modePasskeys.spendingPasskey) {
        safeSessionSet('ca451_spending_unlocked', 'true');
        setSpendingUnlocked(true);
        return true;
      }
      return false;
    },
    [modePasskeys.spendingPasskey]
  );

  const unlockProjectEditor = useCallback(
    (projectId: string, password: string) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return false;
      if (password === target.editorPassword) {
        setUnlockedProjectIds((prev) => {
          const next = { ...prev, [projectId]: true };
          safeSessionSet('ca451_unlocked_projects', JSON.stringify(next));
          return next;
        });
        return true;
      }
      return false;
    },
    [projects]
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
      const projectId = makeId('proj');
      let coverImageUrl = '';
      if (coverImageFile) {
        const uploaded = await uploadTeamFile(
          coverImageFile,
          `projects/${projectId}/cover_${Date.now()}_${coverImageFile.name}`
        );
        coverImageUrl = uploaded.url;
      }
      const path = `projects/${projectId}`;
      try {
        await setDoc(doc(db, 'projects', projectId), {
          teamCode: 'FRC451',
          name: name.trim().slice(0, 100),
          description: (description || '').trim().slice(0, 500),
          mainBomName: (mainBomName || 'Main BOM').trim().slice(0, 100) || 'Main BOM',
          mainBomNumber: (mainBomNumber || '').trim().slice(0, 40),
          mainBomDescription: (mainBomDescription || '').trim().slice(0, 500),
          mainBomDrawingPdfs: [],
          coverImageUrl,
          editorPassword: editorPassword.trim().slice(0, 64),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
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
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [user, pushToast, logUserActivity]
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
        editorPassword: string;
        coverImageFile?: File | null;
        removeCoverImage?: boolean;
        coverImageUrlOverride?: string;
        preserveStorage?: boolean;
        silent?: boolean;
      }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const path = `projects/${projectId}`;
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

      const updatePayload: Record<string, unknown> = {
        name: name.trim().slice(0, 100),
        description: (description || '').trim().slice(0, 500),
        coverImageUrl: nextCoverImageUrl,
        editorPassword: editorPassword.trim().slice(0, 64),
        updatedAt: serverTimestamp(),
      };
      if (mainBomName !== undefined) {
        updatePayload.mainBomName =
          mainBomName.trim().slice(0, 100) || 'Main BOM';
      }
      if (mainBomNumber !== undefined) {
        updatePayload.mainBomNumber = mainBomNumber.trim().slice(0, 40);
      }
      if (mainBomDescription !== undefined) {
        updatePayload.mainBomDescription = mainBomDescription.trim().slice(0, 500);
      }

      try {
        await updateDoc(doc(db, 'projects', projectId), updatePayload);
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
        return nextCoverImageUrl;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user, projects, pushToast, logUserActivity]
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
      const path = `projects/${projectId}`;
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
        updatedAt: serverTimestamp(),
      };
      if (mainBomName !== undefined) updatePayload.mainBomName = cleanName;
      if (mainBomNumber !== undefined) updatePayload.mainBomNumber = cleanNumber;
      if (mainBomDescription !== undefined) {
        updatePayload.mainBomDescription = mainBomDescription.trim().slice(0, 500);
      }
      if (mainBomDrawingPdfs !== undefined) {
        updatePayload.mainBomDrawingPdfs = mainBomDrawingPdfs
          .slice(0, 15)
          .map(sanitizeStoredFileRef)
          .filter((f): f is Record<string, unknown> => f !== null);
      }

      try {
        await updateDoc(doc(db, 'projects', projectId), updatePayload);
        if (!silent) {
          pushToast(
            'success',
            mainBomDrawingPdfs !== undefined &&
              mainBomName === undefined &&
              mainBomDescription === undefined
              ? 'Main BOM drawing PDFs updated.'
              : cleanNumber
              ? `Main BOM updated (${cleanNumber} · ${cleanName}).`
              : `Main BOM "${cleanName}" updated.`
          );
          void logUserActivity({
            action: 'updated',
            targetType: 'project',
            targetId: projectId,
            targetName: cleanNumber ? `${cleanNumber} · ${cleanName}` : cleanName,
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
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user, pushToast, logUserActivity]
  );

  const deleteProject = useCallback(
    async (
      projectId: string,
      options?: { preserveStorage?: boolean; silent?: boolean }
    ) => {
      const path = `projects/${projectId}`;
      const preserveStorage = Boolean(options?.preserveStorage);
      const silent = Boolean(options?.silent);
      const deletedProjectName =
        projectsRef.current.find((p) => p.id === projectId)?.name || projectId;
      try {
        if (!preserveStorage) {
          const projSnap = await getDoc(doc(db, 'projects', projectId));
          if (projSnap.exists()) {
            const projData = projSnap.data() as Project;
            if (projData.coverImageUrl) {
              await deleteTeamFileByUrl(projData.coverImageUrl);
            }
            for (const pdf of projData.mainBomDrawingPdfs || []) {
              await deleteTeamFile(pdf.storagePath, pdf.size);
            }
          }
        }
        const subsSnap = await getDocs(
          query(
            collection(db, 'projects', projectId, 'subassemblies'),
            where('teamCode', '==', 'FRC451')
          )
        );
        if (!preserveStorage) {
          for (const subDoc of subsSnap.docs) {
            const subData = subDoc.data() as Subassembly;
            for (const pdf of subData.drawingPdfs || []) {
              await deleteTeamFile(pdf.storagePath, pdf.size);
            }
          }
        }
        const subIdsToClear = [
          MAIN_BOM_SUBASSEMBLY_ID,
          ...subsSnap.docs.map((d) => d.id),
        ];
        for (const subId of subIdsToClear) {
          const partsSnap = await getDocs(
            query(
              collection(
                db,
                'projects',
                projectId,
                'subassemblies',
                subId,
                'parts'
              ),
              where('teamCode', '==', 'FRC451')
            )
          );
          if (!preserveStorage) {
            for (const partDoc of partsSnap.docs) {
              const p = partDoc.data() as Part;
              if (p.pictureUrl) await deleteTeamFileByUrl(p.pictureUrl);
              for (const pdf of getPartDrawingPdfs(p)) {
                await deleteTeamFile(pdf.storagePath, pdf.size);
              }
              for (const f of p.attachedFiles || []) {
                await deleteTeamFile(f.storagePath, f.size);
              }
            }
          }
          const partRefs = partsSnap.docs.map((p) => p.ref);
          for (let i = 0; i < partRefs.length; i += 450) {
            const batch = writeBatch(db);
            partRefs.slice(i, i + 450).forEach((r) => batch.delete(r));
            await batch.commit();
          }
        }
        for (const subDoc of subsSnap.docs) {
          await deleteDoc(subDoc.ref);
        }
        await deleteDoc(doc(db, 'projects', projectId));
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
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [pushToast, logUserActivity]
  );

  const snapshotProjectTree = useCallback(
    async (projectId: string): Promise<ProjectTreeSnapshot | null> => {
      try {
        const projSnap = await getDoc(doc(db, 'projects', projectId));
        if (!projSnap.exists()) return null;
        const project: Project = {
          ...(projSnap.data() as Omit<Project, 'id'>),
          id: projSnap.id,
        };
        const subsSnap = await getDocs(
          query(
            collection(db, 'projects', projectId, 'subassemblies'),
            where('teamCode', '==', 'FRC451')
          )
        );
        const subassemblies: Subassembly[] = subsSnap.docs.map((d) => ({
          ...(d.data() as Omit<Subassembly, 'id'>),
          id: d.id,
        }));
        const partsBySub: Record<string, Part[]> = {};
        const subIds = [
          MAIN_BOM_SUBASSEMBLY_ID,
          ...subassemblies.map((s) => s.id),
        ];
        for (const subId of subIds) {
          const partsSnap = await getDocs(
            query(
              collection(
                db,
                'projects',
                projectId,
                'subassemblies',
                subId,
                'parts'
              ),
              where('teamCode', '==', 'FRC451')
            )
          );
          partsBySub[subId] = partsSnap.docs.map((pd) => ({
            ...(pd.data() as Omit<Part, 'id'>),
            id: pd.id,
          }));
        }
        return { project, subassemblies, partsBySub };
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `projects/${projectId}`);
      }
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
        requestedAt: hadRequest ? serverTimestamp() : null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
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
      const partRef = doc(
        db,
        'projects',
        projectId,
        'subassemblies',
        subassemblyId,
        'parts',
        partId
      );
      const path = `projects/${projectId}/subassemblies/${subassemblyId}/parts/${partId}`;

      if (mode === 'create') {
        const hadReq = Boolean(target.requestedAt);
        const payload = buildCreatePartPayload(
          projectId,
          subassemblyId,
          target,
          hadReq
        );
        try {
          await setDoc(partRef, payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, path);
        }
        return;
      }

      const targetHasReq = Boolean(target.requestedAt);
      const prevHasReq = options?.currentHasRequest ?? false;
      const cleanUpdates: Record<string, unknown> = {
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
      };

      if (!targetHasReq) {
        cleanUpdates.requestedBy = '';
        cleanUpdates.requestedByName = '';
        cleanUpdates.requestedAt = null;
      } else if (!prevHasReq) {
        cleanUpdates.requestedBy = user.uid;
        cleanUpdates.requestedByName = actorLabel;
        cleanUpdates.requestedAt = serverTimestamp();
      }

      const payload: Record<string, unknown> = {
        ...sanitizePartFields(cleanUpdates),
        updatedBy: user.uid,
        updatedByName: actorLabel,
        updatedAt: serverTimestamp(),
      };

      try {
        await updateDoc(partRef, payload);
      } catch (err) {
        if (isPermDeniedError(err)) {
          try {
            const snap = await getDocFromServer(partRef).catch(() => getDoc(partRef));
            if (snap.exists()) {
              const existingData = snap.data() as Record<string, unknown>;
              const fullDoc = buildSanitizedFullPartDoc(
                existingData,
                payload,
                projectId,
                subassemblyId,
                user.uid,
                actorLabel
              );
              try {
                await setDoc(partRef, fullDoc);
                return;
              } catch (setErr) {
                const msg = setErr instanceof Error ? setErr.message : String(setErr);
                const diagErr = new Error(
                  `${msg} [restore-diag existing=${JSON.stringify(
                    summarizeDocForDiagnostic(existingData)
                  )}]`
                );
                handleFirestoreError(diagErr, OperationType.UPDATE, path);
              }
            }
            const missingErr = new Error(
              `${err instanceof Error ? err.message : String(err)} [doc-missing-at-path]`
            );
            handleFirestoreError(missingErr, OperationType.UPDATE, path);
          } catch (retryErr) {
            handleFirestoreError(retryErr, OperationType.UPDATE, path);
          }
        }
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user, buildCreatePartPayload]
  );

  const restoreProjectTree = useCallback(
    async (snapshot: ProjectTreeSnapshot) => {
      if (!user) throw new Error('Must be signed in.');
      const { project, subassemblies, partsBySub } = snapshot;
      const projPath = `projects/${project.id}`;
      try {
        await setDoc(doc(db, 'projects', project.id), {
          teamCode: 'FRC451',
          name: (project.name || 'Project').trim().slice(0, 100),
          description: (project.description || '').trim().slice(0, 500),
          mainBomName: (project.mainBomName || 'Main BOM').trim().slice(0, 100) || 'Main BOM',
          mainBomNumber: (project.mainBomNumber || '').trim().slice(0, 40),
          mainBomDescription: (project.mainBomDescription || '').trim().slice(0, 500),
          mainBomDrawingPdfs: (project.mainBomDrawingPdfs || [])
            .slice(0, 15)
            .map(sanitizeStoredFileRef)
            .filter((f): f is Record<string, unknown> => f !== null),
          coverImageUrl: (project.coverImageUrl || '').slice(0, 2000),
          editorPassword: (project.editorPassword || '451').trim().slice(0, 64),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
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
          await setDoc(
            doc(db, 'projects', project.id, 'subassemblies', sub.id),
            {
              projectId: project.id,
              teamCode: 'FRC451',
              name: (sub.name || 'Subassembly').trim().slice(0, 100),
              assemblyNumber: (sub.assemblyNumber || '000').trim().slice(0, 40),
              parentSubassemblyId: (sub.parentSubassemblyId || '')
                .trim()
                .slice(0, 128),
              description: (sub.description || '').trim().slice(0, 500),
              drawingPdfs: (sub.drawingPdfs || [])
                .slice(0, 15)
                .map(sanitizeStoredFileRef)
                .filter((f): f is Record<string, unknown> => f !== null),
              createdBy: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }
          );
          const parts = partsBySub[sub.id] || [];
          await Promise.all(
            parts.map((part) =>
              restorePartSnapshot(project.id, sub.id, part.id, part, 'create')
            )
          );
        }
        void logUserActivity({
          action: 'restored',
          targetType: 'project',
          targetId: project.id,
          targetName: project.name || 'Project',
          projectId: project.id,
          projectName: project.name || 'Project',
          summary: `Restored project (${subassemblies.length} subassemblies)`,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, projPath);
      }
    },
    [user, restorePartSnapshot, logUserActivity]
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
      const path = `projects/${projectId}/subassemblies/${subId}`;
      const cleanParent = (parentSubassemblyId || '').trim().slice(0, 128);
      const cleanDescription = (description || '').trim().slice(0, 500);
      const cleanPdfs = (drawingPdfs || [])
        .slice(0, 15)
        .map(sanitizeStoredFileRef)
        .filter((f): f is Record<string, unknown> => f !== null);
      try {
        await setDoc(doc(db, 'projects', projectId, 'subassemblies', subId), {
          projectId,
          teamCode: 'FRC451',
          name: name.trim().slice(0, 100),
          assemblyNumber: assemblyNumber.trim().slice(0, 40),
          parentSubassemblyId: cleanParent,
          description: cleanDescription,
          drawingPdfs: cleanPdfs,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        knownSubNamesRef.current.set(subId, {
          name: name.trim(),
          assemblyNumber: assemblyNumber.trim(),
        });
        pushToast('success', `Subassembly "${name.trim()}" created.`);
        void logUserActivity({
          action: 'created',
          targetType: 'subassembly',
          targetId: subId,
          targetName: `${assemblyNumber.trim()} · ${name.trim()}`,
          projectId,
          summary: cleanParent
            ? 'Created nested subassembly'
            : 'Created subassembly',
        });
        return subId;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [user, pushToast, logUserActivity]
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
      const path = `projects/${projectId}/subassemblies/${subassemblyId}`;
      const updates: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (name !== undefined) {
        updates.name = name.trim().slice(0, 100);
      }
      if (assemblyNumber !== undefined) {
        updates.assemblyNumber = assemblyNumber.trim().slice(0, 40);
      }
      if (parentSubassemblyId !== undefined) {
        const cleanParent = parentSubassemblyId.trim().slice(0, 128);
        updates.parentSubassemblyId =
          cleanParent === subassemblyId ? '' : cleanParent;
      }
      if (description !== undefined) {
        updates.description = description.trim().slice(0, 500);
      }
      if (drawingPdfs !== undefined) {
        updates.drawingPdfs = drawingPdfs
          .slice(0, 15)
          .map(sanitizeStoredFileRef)
          .filter((f): f is Record<string, unknown> => f !== null);
      }
      const prevKnown = knownSubNamesRef.current.get(subassemblyId);
      const effectiveName = (name ?? prevKnown?.name ?? 'Subassembly').trim();
      const effectiveNumber = (
        assemblyNumber ??
        prevKnown?.assemblyNumber ??
        ''
      ).trim();
      try {
        await updateDoc(
          doc(db, 'projects', projectId, 'subassemblies', subassemblyId),
          updates
        );
        if (name !== undefined || assemblyNumber !== undefined) {
          knownSubNamesRef.current.set(subassemblyId, {
            name: effectiveName,
            assemblyNumber: effectiveNumber,
          });
        }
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
              ? `${effectiveNumber} · ${effectiveName}`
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
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user, pushToast, logUserActivity]
  );

  const deleteSubassembly = useCallback(
    async (
      projectId: string,
      subassemblyId: string,
      options?: { preserveStorage?: boolean; silent?: boolean }
    ) => {
      const path = `projects/${projectId}/subassemblies/${subassemblyId}`;
      const preserveStorage = Boolean(options?.preserveStorage);
      const silent = Boolean(options?.silent);
      const knownSub = knownSubNamesRef.current.get(subassemblyId);
      const subLabel = knownSub
        ? `${knownSub.assemblyNumber} · ${knownSub.name}`
        : subassemblyId;
      try {
        const subsSnap = await getDocs(
          query(
            collection(db, 'projects', projectId, 'subassemblies'),
            where('teamCode', '==', 'FRC451')
          )
        );
        const allSubs: Subassembly[] = subsSnap.docs.map((d) => ({
          ...(d.data() as Omit<Subassembly, 'id'>),
          id: d.id,
        }));
        const subMap = new Map(allSubs.map((s) => [s.id, s]));
        const targetSubIds = collectDescendantIds(subassemblyId, allSubs);
        let totalDeletedParts = 0;

        for (const targetSubId of targetSubIds) {
          if (!preserveStorage) {
            const subObj = subMap.get(targetSubId);
            for (const pdf of subObj?.drawingPdfs || []) {
              await deleteTeamFile(pdf.storagePath, pdf.size);
            }
          }
          const partsSnap = await getDocs(
            query(
              collection(
                db,
                'projects',
                projectId,
                'subassemblies',
                targetSubId,
                'parts'
              ),
              where('teamCode', '==', 'FRC451')
            )
          );
          totalDeletedParts += partsSnap.docs.length;
          if (!preserveStorage) {
            for (const partDoc of partsSnap.docs) {
              const p = partDoc.data() as Part;
              if (p.pictureUrl) await deleteTeamFileByUrl(p.pictureUrl);
              for (const pdf of getPartDrawingPdfs(p)) {
                await deleteTeamFile(pdf.storagePath, pdf.size);
              }
              for (const f of p.attachedFiles || []) {
                await deleteTeamFile(f.storagePath, f.size);
              }
            }
          }
          const partRefs = partsSnap.docs.map((p) => p.ref);
          for (let i = 0; i < partRefs.length; i += 450) {
            const batch = writeBatch(db);
            partRefs.slice(i, i + 450).forEach((r) => batch.delete(r));
            await batch.commit();
          }
          await deleteDoc(
            doc(db, 'projects', projectId, 'subassemblies', targetSubId)
          );
        }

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
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [pushToast, logUserActivity]
  );

  const snapshotSubassemblyTree = useCallback(
    async (
      projectId: string,
      subassemblyId: string
    ): Promise<SubassemblyTreeSnapshot | null> => {
      const path = `projects/${projectId}/subassemblies/${subassemblyId}`;
      try {
        const subsSnap = await getDocs(
          query(
            collection(db, 'projects', projectId, 'subassemblies'),
            where('teamCode', '==', 'FRC451')
          )
        );
        const allSubs: Subassembly[] = subsSnap.docs.map((d) => ({
          ...(d.data() as Omit<Subassembly, 'id'>),
          id: d.id,
        }));
        const targetIds = new Set(collectDescendantIds(subassemblyId, allSubs));
        const subassemblies = allSubs.filter((s) => targetIds.has(s.id));
        if (subassemblies.length === 0) return null;

        const partsBySub: Record<string, Part[]> = {};
        for (const sub of subassemblies) {
          const partsSnap = await getDocs(
            query(
              collection(
                db,
                'projects',
                projectId,
                'subassemblies',
                sub.id,
                'parts'
              ),
              where('teamCode', '==', 'FRC451')
            )
          );
          partsBySub[sub.id] = partsSnap.docs.map((pd) => ({
            ...(pd.data() as Omit<Part, 'id'>),
            id: pd.id,
          }));
        }
        return { rootId: subassemblyId, subassemblies, partsBySub };
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, path);
      }
    },
    []
  );

  const restoreSubassemblyTree = useCallback(
    async (projectId: string, snapshot: SubassemblyTreeSnapshot) => {
      if (!user) throw new Error('Must be signed in.');
      const { rootId, subassemblies, partsBySub } = snapshot;
      const path = `projects/${projectId}/subassemblies/${rootId}`;
      const rootSub =
        subassemblies.find((s) => s.id === rootId) || subassemblies[0];
      let totalParts = 0;
      try {
        for (const subassembly of subassemblies) {
          await setDoc(
            doc(db, 'projects', projectId, 'subassemblies', subassembly.id),
            {
              projectId,
              teamCode: 'FRC451',
              name: (subassembly.name || 'Subassembly').trim().slice(0, 100),
              assemblyNumber: (subassembly.assemblyNumber || '000')
                .trim()
                .slice(0, 40),
              parentSubassemblyId: (subassembly.parentSubassemblyId || '')
                .trim()
                .slice(0, 128),
              description: (subassembly.description || '').trim().slice(0, 500),
              drawingPdfs: (subassembly.drawingPdfs || [])
                .slice(0, 15)
                .map(sanitizeStoredFileRef)
                .filter((f): f is Record<string, unknown> => f !== null),
              createdBy: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }
          );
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
        if (rootSub) {
          void logUserActivity({
            action: 'restored',
            targetType: 'subassembly',
            targetId: rootSub.id,
            targetName: `${rootSub.assemblyNumber} · ${rootSub.name}`,
            projectId,
            summary: `Restored subassembly (${totalParts} parts)`,
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [user, restorePartSnapshot, logUserActivity]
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
      const path = `projects/${projectId}/subassemblies/${subassemblyId}/parts/${partId}`;
      const actorLabel = getUserActorLabel(user);
      const isImmediateRequest =
        partData.status === 'Requested' || (partData.sparesRequested || 0) > 0;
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
        requestedAt: isImmediateRequest ? serverTimestamp() : null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(
          doc(db, 'projects', projectId, 'subassemblies', subassemblyId, 'parts', partId),
          payload
        );
        knownPartNamesRef.current.set(partId, {
          name: partData.name,
          partNumber: partData.partNumber,
        });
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
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [user, pushToast, logUserActivity]
  );

  const updatePart = useCallback(
    async (
      projectId: string,
      subassemblyId: string,
      partId: string,
      updates: Partial<Part>
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const path = `projects/${projectId}/subassemblies/${subassemblyId}/parts/${partId}`;
      const actorLabel = getUserActorLabel(user);
      const partRef = doc(
        db,
        'projects',
        projectId,
        'subassemblies',
        subassemblyId,
        'parts',
        partId
      );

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
        cleanUpdates.requestedAt = serverTimestamp();
      } else if (isClearingRequest) {
        cleanUpdates.requestedBy = '';
        cleanUpdates.requestedByName = '';
        cleanUpdates.requestedAt = null;
      }

      const payload: Record<string, unknown> = {
        ...sanitizePartFields(cleanUpdates),
        updatedBy: user.uid,
        updatedByName: actorLabel,
        updatedAt: serverTimestamp(),
      };

      const recordPartUpdateActivity = () => {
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
      };

      try {
        await updateDoc(partRef, payload);
        recordPartUpdateActivity();
      } catch (err) {
        if (isPermDeniedError(err)) {
          // Auto-repair any legacy missing, null, malformed, or deprecated fields on existing part doc
          try {
            const snap = await getDocFromServer(partRef).catch(() => getDoc(partRef));
            if (snap.exists()) {
              const existingData = snap.data() as Record<string, unknown>;
              const fullDoc = buildSanitizedFullPartDoc(
                existingData,
                payload,
                projectId,
                subassemblyId,
                user.uid,
                actorLabel
              );
              try {
                await setDoc(partRef, fullDoc);
                recordPartUpdateActivity();
                return;
              } catch (setErr) {
                const msg = setErr instanceof Error ? setErr.message : String(setErr);
                const diagErr = new Error(
                  `${msg} [repair-diag existing=${JSON.stringify(
                    summarizeDocForDiagnostic(existingData)
                  )}]`
                );
                handleFirestoreError(diagErr, OperationType.UPDATE, path);
              }
            }
            const missingErr = new Error(
              `${err instanceof Error ? err.message : String(err)} [doc-missing-at-path]`
            );
            handleFirestoreError(missingErr, OperationType.UPDATE, path);
          } catch (retryErr) {
            handleFirestoreError(retryErr, OperationType.UPDATE, path);
          }
        }

        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user, logUserActivity]
  );

  const deletePart = useCallback(
    async (
      projectId: string,
      subassemblyId: string,
      partId: string,
      options?: { preserveStorage?: boolean; silent?: boolean }
    ) => {
      const path = `projects/${projectId}/subassemblies/${subassemblyId}/parts/${partId}`;
      const preserveStorage = Boolean(options?.preserveStorage);
      const silent = Boolean(options?.silent);
      const cached = knownPartNamesRef.current.get(partId);
      let partLabel = cached
        ? cached.partNumber
          ? `${cached.partNumber} · ${cached.name}`
          : cached.name
        : partId;
      try {
        const partRef = doc(
          db,
          'projects',
          projectId,
          'subassemblies',
          subassemblyId,
          'parts',
          partId
        );
        if (!preserveStorage) {
          const partSnap = await getDoc(partRef);
          if (partSnap.exists()) {
            const p = partSnap.data() as Part;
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
        await deleteDoc(partRef);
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
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [pushToast, logUserActivity]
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
      const path = 'settings/machines';
      try {
        await setDoc(doc(db, 'settings', 'machines'), {
          teamCode: 'FRC451',
          machines: clean,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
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
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [user, pushToast, sanitizeSettingList, logUserActivity]
  );

  const saveCatalogLists = useCallback(
    async (nextCatalog: CatalogLists, options?: { silent?: boolean }) => {
      if (!user) throw new Error('Must be signed in.');
      const path = 'settings/catalog';
      try {
        await setDoc(doc(db, 'settings', 'catalog'), {
          teamCode: 'FRC451',
          vendors: sanitizeSettingList(nextCatalog.vendors),
          outsourcers: sanitizeSettingList(nextCatalog.outsourcers),
          filamentMaterials: sanitizeSettingList(nextCatalog.filamentMaterials),
          resinMaterials: sanitizeSettingList(nextCatalog.resinMaterials),
          stockMaterials: sanitizeSettingList(nextCatalog.stockMaterials),
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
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
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [user, pushToast, sanitizeSettingList, logUserActivity]
  );

  const saveModePasskeys = useCallback(
    async (nextPasskeys: ModePasskeys, options?: { silent?: boolean }) => {
      if (!user) throw new Error('Must be signed in.');
      const teamPasskey = clampUtf8(nextPasskeys.teamPasskey.trim(), 64);
      const spendingPasskey = clampUtf8(nextPasskeys.spendingPasskey.trim(), 64);
      const adminPasskey = clampUtf8(nextPasskeys.adminPasskey.trim(), 64);
      if (!teamPasskey || !spendingPasskey || !adminPasskey) {
        throw new Error('All mode passkeys must be at least 1 character.');
      }
      const path = 'settings/passkeys';
      try {
        await setDoc(doc(db, 'settings', 'passkeys'), {
          teamCode: 'FRC451',
          teamPasskey,
          spendingPasskey,
          adminPasskey,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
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
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [user, pushToast, logUserActivity]
  );

  const updateProjectPassword = useCallback(
    async (
      projectId: string,
      editorPassword: string,
      options?: { silent?: boolean }
    ) => {
      if (!user) throw new Error('Must be signed in.');
      const cleanPassword = clampUtf8(editorPassword.trim(), 64);
      if (!cleanPassword) {
        throw new Error('Project editor password cannot be empty.');
      }
      const path = `projects/${projectId}`;
      const projName =
        projectsRef.current.find((p) => p.id === projectId)?.name || projectId;
      try {
        await updateDoc(doc(db, 'projects', projectId), {
          editorPassword: cleanPassword,
          updatedAt: serverTimestamp(),
        });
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
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user, pushToast, logUserActivity]
  );

  const recalculateStorageUsage = useCallback(async () => {
    if (!user) return;
    const path = 'storageMeta/usage';
    try {
      let totalBytes = 0;
      let fileCount = 0;
      const projectsSnap = await getDocs(
        query(collection(db, 'projects'), where('teamCode', '==', 'FRC451'))
      );
      for (const projDoc of projectsSnap.docs) {
        const projData = projDoc.data() as Project;
        for (const pdf of projData.mainBomDrawingPdfs || []) {
          totalBytes += pdf.size || 0;
          fileCount += 1;
        }
        const subsSnap = await getDocs(
          query(
            collection(db, 'projects', projDoc.id, 'subassemblies'),
            where('teamCode', '==', 'FRC451')
          )
        );
        for (const subDoc of subsSnap.docs) {
          const subData = subDoc.data() as Subassembly;
          for (const pdf of subData.drawingPdfs || []) {
            totalBytes += pdf.size || 0;
            fileCount += 1;
          }
        }
        const subIdsToScan = [
          MAIN_BOM_SUBASSEMBLY_ID,
          ...subsSnap.docs.map((d) => d.id),
        ];
        for (const subId of subIdsToScan) {
          const partsSnap = await getDocs(
            query(
              collection(
                db,
                'projects',
                projDoc.id,
                'subassemblies',
                subId,
                'parts'
              ),
              where('teamCode', '==', 'FRC451')
            )
          );
          for (const partDoc of partsSnap.docs) {
            const p = partDoc.data() as Part;
            for (const pdf of getPartDrawingPdfs(p)) {
              totalBytes += pdf.size || 0;
              fileCount += 1;
            }
            for (const f of p.attachedFiles || []) {
              totalBytes += f.size || 0;
              fileCount += 1;
            }
          }
        }
      }
      const currentMonth = getCurrentMonthKey();
      const prevSnap = await getDoc(doc(db, 'storageMeta', 'usage'));
      const prev = prevSnap.exists() ? (prevSnap.data() as StorageUsage) : null;
      const monthlyUploadsCount =
        prev && prev.monthKey === currentMonth ? prev.monthlyUploadsCount || 0 : 0;

      await setDoc(doc(db, 'storageMeta', 'usage'), {
        teamCode: 'FRC451',
        totalBytesUsed: Math.min(totalBytes, MAX_TOTAL_STORAGE_BYTES),
        fileCount,
        monthlyUploadsCount,
        monthKey: currentMonth,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      pushToast('success', 'Storage usage recalculated.');
      void logUserActivity({
        action: 'settings',
        targetType: 'settings',
        targetId: 'usage',
        targetName: 'Storage Usage Ledger',
        summary: `Recalculated storage usage (${fileCount} files)`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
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
        modePasskeys,
        storageUsage,
        userPreferences,
        preferencesLoading,
        toasts,
        undoBusy,
        signInGoogle,
        signOutUser,
        unlockTeam,
        unlockAdmin,
        unlockSpending,
        unlockProjectEditor,
        toggleDarkMode,
        saveUserPreferences,
        fetchUserActivity,
        clearUserActivity,
        registerProjectMetadata,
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
        deletePart,
        restorePartSnapshot,
        saveMachinesRoster,
        saveCatalogLists,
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
  const { user, authReady, registerProjectMetadata } = useApp();
  const [subassemblies, setSubassemblies] = useState<Subassembly[]>([]);
  const [partsBySub, setPartsBySub] = useState<Record<string, Part[]>>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const refresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !projectId) {
      setSubassemblies([]);
      setPartsBySub({});
      setLoading(false);
      return;
    }

    setLoading(true);
    const nextPartsMap: Record<string, Part[]> = {};
    let mainResolved = false;
    let subsResolved = false;
    let currentSubs: Subassembly[] = [];
    const resolvedSubIds = new Set<string>();

    const checkFinished = () => {
      if (mainResolved && subsResolved && resolvedSubIds.size >= currentSubs.length) {
        setLoading(false);
      }
    };

    // Listen to direct Main BOM parts (main_bom)
    const mainPartsQ = query(
      collection(
        db,
        'projects',
        projectId,
        'subassemblies',
        MAIN_BOM_SUBASSEMBLY_ID,
        'parts'
      ),
      where('teamCode', '==', 'FRC451')
    );
    const unsubMainParts = onSnapshot(
      mainPartsQ,
      (pSnap) => {
        nextPartsMap[MAIN_BOM_SUBASSEMBLY_ID] = pSnap.docs.map((pd) => ({
          ...(pd.data() as Omit<Part, 'id'>),
          id: pd.id,
          projectId,
          subassemblyId: MAIN_BOM_SUBASSEMBLY_ID,
        }));
        const mapCopy = { ...nextPartsMap };
        setPartsBySub(mapCopy);
        registerProjectMetadata(currentSubs, mapCopy);
        mainResolved = true;
        checkFinished();
      },
      (err) => {
        mainResolved = true;
        checkFinished();
        handleFirestoreError(
          err,
          OperationType.LIST,
          `projects/${projectId}/subassemblies/${MAIN_BOM_SUBASSEMBLY_ID}/parts`
        );
      }
    );

    const subsQ = query(
      collection(db, 'projects', projectId, 'subassemblies'),
      where('teamCode', '==', 'FRC451')
    );

    const partUnsubs: Array<() => void> = [];

    const unsubSubs = onSnapshot(
      subsQ,
      (snap) => {
        const list: Subassembly[] = snap.docs.map((d) => ({
          ...(d.data() as Omit<Subassembly, 'id'>),
          id: d.id,
        }));
        list.sort((a, b) => a.assemblyNumber.localeCompare(b.assemblyNumber));
        currentSubs = list;
        subsResolved = true;
        setSubassemblies(list);
        registerProjectMetadata(list, { ...nextPartsMap });

        // Remove stale subassembly part entries (keep main_bom)
        const validSubSet = new Set(list.map((s) => s.id));
        Object.keys(nextPartsMap).forEach((k) => {
          if (k !== MAIN_BOM_SUBASSEMBLY_ID && !validSubSet.has(k)) {
            delete nextPartsMap[k];
          }
        });

        // Clean up old part listeners and attach fresh listeners per subassembly
        partUnsubs.forEach((fn) => fn());
        partUnsubs.length = 0;
        resolvedSubIds.clear();

        if (list.length === 0) {
          setPartsBySub({ ...nextPartsMap });
          checkFinished();
          return;
        }

        list.forEach((sub) => {
          const partsQ = query(
            collection(db, 'projects', projectId, 'subassemblies', sub.id, 'parts'),
            where('teamCode', '==', 'FRC451')
          );
          const unsubPart = onSnapshot(
            partsQ,
            (pSnap) => {
              nextPartsMap[sub.id] = pSnap.docs.map((pd) => ({
                ...(pd.data() as Omit<Part, 'id'>),
                id: pd.id,
                projectId,
                subassemblyId: sub.id,
              }));
              const mapCopy = { ...nextPartsMap };
              setPartsBySub(mapCopy);
              registerProjectMetadata(list, mapCopy);
              resolvedSubIds.add(sub.id);
              checkFinished();
            },
            (err) => {
              resolvedSubIds.add(sub.id);
              checkFinished();
              handleFirestoreError(
                err,
                OperationType.LIST,
                `projects/${projectId}/subassemblies/${sub.id}/parts`
              );
            }
          );
          partUnsubs.push(unsubPart);
        });
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(
          err,
          OperationType.LIST,
          `projects/${projectId}/subassemblies`
        );
      }
    );

    return () => {
      unsubMainParts();
      unsubSubs();
      partUnsubs.forEach((fn) => fn());
    };
  }, [authReady, user, projectId, refreshNonce, registerProjectMetadata]);

  const allParts = Object.values(partsBySub).flat();

  return { subassemblies, partsBySub, allParts, loading, refresh };
}
