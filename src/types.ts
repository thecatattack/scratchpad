export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per file (Supabase Free plan limit)
export const MAX_TOTAL_STORAGE_BYTES = 1024 * 1024 * 1024; // 1 GB total storage cap (Supabase Free plan limit)

export interface StorageUsage {
  teamCode: 'FRC451';
  totalBytesUsed: number;
  fileCount: number;
  monthlyUploadsCount: number;
  monthKey: string;
}

export const DEFAULT_MACHINES: string[] = [
  'Hacksaw/Jigsaw',
  'Bandsaw',
  'Hand Drill',
  'Drill Press',
  'Belt Sander',
  'Mill',
  'Lathe',
  'CNC',
  'Sandblaster',
  'Tap',
  'Press Brake',
];

export const COTS_VENDORS: string[] = [
  'AndyMark',
  'WCP',
  'McMaster-Carr',
  'REV',
  'CTRE',
  'SDS',
  'TTB',
  'Swyft',
  'Other',
];

export const OUTSOURCED_MANUFACTURERS: string[] = [
  'Formlabs',
  'Dana Printers',
  'Send-cut-send',
  'Fabworks',
  'Other',
];

export const FILAMENT_MATERIALS: string[] = [
  'Onyx/PA6-CF',
  'PC',
  'PETG',
  'PLA',
  '72D TPU',
  'Normal TPU',
  'Other',
];

export const RESIN_MATERIALS: string[] = [
  'Standard Resin',
  'Engineering Resin',
  'Other',
];

export const STOCK_MATERIALS: string[] = [
  'Polycarbonate',
  'SRPP',
  'Aluminum 6061',
  'Aluminum 7075',
  'Aluminum 5052',
  'Other',
];

export interface CatalogLists {
  vendors: string[];
  outsourcers: string[];
  filamentMaterials: string[];
  resinMaterials: string[];
  stockMaterials: string[];
}

export const DEFAULT_CATALOG_LISTS: CatalogLists = {
  vendors: COTS_VENDORS,
  outsourcers: OUTSOURCED_MANUFACTURERS,
  filamentMaterials: FILAMENT_MATERIALS,
  resinMaterials: RESIN_MATERIALS,
  stockMaterials: STOCK_MATERIALS,
};

export const NO_PING_ROLE_VALUE = 'none';

export interface WebhookPingRole {
  id: string;
  name: string;
  roleId: string;
}

export interface WebhookSettings {
  roles: WebhookPingRole[];
  defaultSelection: string;
  freeDefaultSelection: string;
}

export const DEFAULT_WEBHOOK_SETTINGS: WebhookSettings = {
  roles: [],
  defaultSelection: NO_PING_ROLE_VALUE,
  freeDefaultSelection: NO_PING_ROLE_VALUE,
};

export type SpendingSortOption =
  | 'default'
  | 'total-desc'
  | 'total-asc'
  | 'unit-desc'
  | 'unit-asc';

export const SPENDING_SORT_OPTIONS: Array<{
  value: SpendingSortOption;
  label: string;
}> = [
  { value: 'default', label: 'Default Order' },
  { value: 'total-desc', label: 'Est. Total: High → Low' },
  { value: 'total-asc', label: 'Est. Total: Low → High' },
  { value: 'unit-desc', label: 'Unit Price: High → Low' },
  { value: 'unit-asc', label: 'Unit Price: Low → High' },
];

export interface SpendingSettings {
  highCostThreshold: number;
  defaultHighlightHighCost: boolean;
  defaultPriceSort: SpendingSortOption;
}

export const DEFAULT_SPENDING_SETTINGS: SpendingSettings = {
  highCostThreshold: 200,
  defaultHighlightHighCost: false,
  defaultPriceSort: 'default',
};

export const STOCK_SHAPES: StockShape[] = [
  'Box Tube',
  'Plate',
  'Tube',
  'Hex Shaft',
  '8020 Extrusion',
  'Churro',
];

export const PRIORITIES: PartPriority[] = [
  'Low Priority',
  'Regular Priority',
  'High Priority',
  'Critical Priority',
];

export type PartType = 'Custom' | 'COTS';
export type PartSource = 'In-House' | 'Outsourced' | 'Purchased' | 'Inventory';
export type MaterialCategory = '' | '3D Printer Filaments' | 'Resin' | 'Stock Material';
export type StockShape =
  | ''
  | 'Box Tube'
  | 'Plate'
  | 'Tube'
  | 'Hex Shaft'
  | '8020 Extrusion'
  | 'Churro';
export type PartStatus =
  | 'Not Started'
  | 'Requested'
  | 'Needs Drawing'
  | 'Needs CAM'
  | 'Ready for Machine'
  | 'In-Progress'
  | 'Denied'
  | 'Shipping'
  | 'Obtained';
export type PartPriority =
  | 'Low Priority'
  | 'Regular Priority'
  | 'High Priority'
  | 'Critical Priority';

export interface StockDimensions {
  length?: string;
  width?: string;
  height?: string;
  thickness?: string;
  innerDiameter?: string;
  outerDiameter?: string;
}

export interface StoredFileRef {
  name: string;
  size: number;
  url: string;
  storagePath: string;
  contentType?: string;
}

export const MAIN_BOM_SUBASSEMBLY_ID = 'main_bom';
export type BomHierarchyMode = 'flattened' | 'structured';

export interface Project {
  id: string;
  teamCode: 'FRC451';
  name: string;
  description?: string;
  mainBomName?: string;
  mainBomNumber?: string;
  mainBomDescription?: string;
  mainBomDrawingPdfs?: StoredFileRef[];
  coverImageUrl: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Subassembly {
  id: string;
  projectId: string;
  teamCode: 'FRC451';
  name: string;
  assemblyNumber: string;
  parentSubassemblyId?: string;
  description?: string;
  drawingPdfs?: StoredFileRef[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Part {
  id: string;
  projectId: string;
  subassemblyId: string;
  teamCode: 'FRC451';
  name: string;
  partNumber: string;
  revision?: string;
  quantity: number;
  type: PartType;
  source: PartSource;
  vendor: string;
  manufacturer: string;
  costsMoney: boolean;
  machines: string[];
  materialCategory: MaterialCategory;
  materialName: string;
  stockShape: StockShape;
  dimensions: StockDimensions;
  pictureUrl: string;
  drawingPdf: StoredFileRef | null;
  drawingPdfs?: StoredFileRef[];
  attachedFiles: StoredFileRef[];
  identicalGroupId: string;
  notes: string;
  status: PartStatus;
  priority: PartPriority;
  assignedMachinist: string;
  vendorLink: string;
  price?: number | null;
  sparesRequested: number;
  sparesCount: number;
  totalMachined: number;
  totalOrdered: number;
  machinesUsed: string[];
  machiningNotes?: string;
  sortOrder?: number;
  createdBy: string;
  createdByName?: string;
  updatedBy?: string;
  updatedByName?: string;
  requestedBy?: string;
  requestedByName?: string;
  requestedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AggregatedPart extends Part {
  isAggregated: boolean;
  sourceParts: Array<{
    subassemblyId: string;
    subassemblyName: string;
    assemblyNumber: string;
    part: Part;
  }>;
}

export type AppMode =
  | 'gate'
  | 'modes'
  | 'bom'
  | 'parts-manager'
  | 'machining'
  | 'spending'
  | 'admin'
  | 'request-files';

export type ProjectTab = 'bom' | 'in-house' | 'purchased' | 'outsourced' | 'spares';

export type UserWorkspaceView = 'table' | 'kanban';
export type UserQueueView = 'cards' | 'kanban';
export type UserLandingMode =
  | 'modes'
  | 'bom'
  | 'parts-manager'
  | 'machining'
  | 'spending';
export type UserPathwayDefault = 'In-House' | 'Outsourced' | 'COTS';

export interface UserPreferences {
  darkMode: boolean;
  defaultWorkspaceView: UserWorkspaceView;
  defaultQueueView: UserQueueView;
  defaultProjectTab: ProjectTab;
  defaultLandingMode: UserLandingMode;
  defaultPartPathway: UserPathwayDefault;
  defaultPartPriority: PartPriority;
  updatedAt?: unknown;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  darkMode: true,
  defaultWorkspaceView: 'table',
  defaultQueueView: 'cards',
  defaultProjectTab: 'bom',
  defaultLandingMode: 'modes',
  defaultPartPathway: 'In-House',
  defaultPartPriority: 'Regular Priority',
};

export type UserActivityAction =
  | 'created'
  | 'updated'
  | 'requested'
  | 'deleted'
  | 'restored'
  | 'settings';

export type UserActivityTargetType =
  | 'part'
  | 'subassembly'
  | 'project'
  | 'settings'
  | 'preferences';

export interface UserActivityEntry {
  id: string;
  uid: string;
  actorName?: string;
  action: UserActivityAction;
  targetType: UserActivityTargetType;
  targetId: string;
  targetName: string;
  projectId: string;
  projectName: string;
  summary: string;
  createdAt?: unknown;
}

