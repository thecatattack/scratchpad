import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderInput,
  FolderOpen,
  GripVertical,
  History,
  Image as ImageIcon,
  Kanban,
  Layers,
  ListTree,
  Lock,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  StickyNote,
  Table2,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { useApp, useProjectDetails } from '../context/AppContext';
import {
  AggregatedPart,
  BomHierarchyMode,
  MAIN_BOM_SUBASSEMBLY_ID,
  NO_PING_ROLE_VALUE,
  PRIORITIES,
  Part,
  PartPriority,
  PartStatus,
  Project,
  ProjectTab,
  StoredFileRef,
  Subassembly,
} from '../types';
import {
  StructuredBomNode,
  buildFlattenedMainParts,
  buildFlattenedScopeParts,
  buildStructuredBomTree,
  buildSubassemblyTreeList,
  formatMainBomLabel,
  getDescendantSubassemblyIds,
  getMainBomName,
  getMainBomNumber,
  getPartDrawingPdfs,
  getSubassemblyBreadcrumb,
} from '../utils/bomAggregator';
import {
  buildBomExportFilename,
  buildBomExportTable,
  serializeBomCsv,
  serializeBomTsv,
  triggerCsvDownload,
} from '../utils/bomExporter';
import {
  PartFileAttachmentSelection,
  createAndUploadRequestFilesBundle,
  createDefaultPartFileSelection,
  formatWebhookMaterialSummary,
  notifyDiscordPurchaseRequests,
  resolveDefaultWebhookSelection,
  resolveWebhookPingSelection,
} from '../utils/discordWebhook';
import { computeNextPartSnapshot } from '../utils/undoHelpers';
import { uploadTeamFile, validateFileSize } from '../supabase';
import { useResizableSidebar } from '../hooks/useResizableSidebar';
import {
  AssemblySidebarResizeHandle,
  CollapseSidebarButton,
  CollapsedAssemblyRail,
} from './ui/ResizableAssemblySidebar';
import { CustomSelect } from './ui/CustomSelect';
import { Modal } from './ui/Modal';
import { TeamStorageImage } from './ui/SignedStorageMedia';
import { StatusProgressBar } from './ui/StatusProgressBar';
import { PriorityLabel, StatusLabel } from './ui/StatusText';
import { SubassemblyLabels } from './ui/SubassemblyLabels';
import { UndoRedoButtons } from './ui/UndoRedoButtons';
import { WebhookFileAttachments } from './ui/WebhookFileAttachments';
import { WebhookNotifyControls } from './ui/WebhookNotifyControls';
import {
  AssemblyDrawingsModal,
  AssemblyDrawingsTarget,
} from './modals/AssemblyDrawingsModal';
import { BulkEditModal } from './modals/BulkEditModal';
import { BulkRequestModal } from './modals/BulkRequestModal';
import { ActiveDetailModal, DetailModals } from './modals/DetailModals';
import { PartWizardModal } from './modals/PartWizardModal';

interface ProjectWorkspaceProps {
  editable: boolean;
  selectedProjectId: string | null;
  onSelectProject: (projectId: string | null) => void;
}

export const ProjectWorkspace: React.FC<ProjectWorkspaceProps> = ({
  editable,
  selectedProjectId,
  onSelectProject,
}) => {
  const {
    user,
    projects,
    projectsLoading,
    unlockedProjectIds,
    userPreferences,
    webhookSettings,
    unlockProjectEditor,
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
    deletePart,
    updatePart,
    moveAndReorderParts,
    restorePartSnapshot,
    recordUndo,
    pushToast,
  } = useApp();

  // Password gate state for Parts Manager
  const [pwdTargetProject, setPwdTargetProject] = useState<Project | null>(null);
  const [pwdInput, setPwdInput] = useState('');
  const [pwdError, setPwdError] = useState('');

  // Create Project modal
  const [createProjOpen, setCreateProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [newProjMainBomName, setNewProjMainBomName] = useState('Main BOM');
  const [newProjMainBomNumber, setNewProjMainBomNumber] = useState('');
  const [newProjMainBomDesc, setNewProjMainBomDesc] = useState('');
  const [newProjPassword, setNewProjPassword] = useState('');
  const [newProjCover, setNewProjCover] = useState<File | null>(null);
  const [creatingProj, setCreatingProj] = useState(false);

  // Edit Project modal
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [editProjName, setEditProjName] = useState('');
  const [editProjDesc, setEditProjDesc] = useState('');
  const [editProjMainBomName, setEditProjMainBomName] = useState('Main BOM');
  const [editProjMainBomNumber, setEditProjMainBomNumber] = useState('');
  const [editProjMainBomDesc, setEditProjMainBomDesc] = useState('');
  const [editProjPassword, setEditProjPassword] = useState('');
  const [editProjCoverFile, setEditProjCoverFile] = useState<File | null>(null);
  const [editProjCoverPreview, setEditProjCoverPreview] = useState('');
  const [editProjRemoveCover, setEditProjRemoveCover] = useState(false);
  const [savingProjEdit, setSavingProjEdit] = useState(false);

  // Edit Main BOM modal
  const [editMainBomOpen, setEditMainBomOpen] = useState(false);
  const [editMainBomName, setEditMainBomName] = useState('Main BOM');
  const [editMainBomNumber, setEditMainBomNumber] = useState('');
  const [editMainBomDesc, setEditMainBomDesc] = useState('');
  const [savingMainBom, setSavingMainBom] = useState(false);

  // Create Subassembly modal
  const [createSubOpen, setCreateSubOpen] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [newSubNumber, setNewSubNumber] = useState('');
  const [newSubParentId, setNewSubParentId] = useState('');
  const [newSubDesc, setNewSubDesc] = useState('');
  const [newSubPdfFiles, setNewSubPdfFiles] = useState<File[]>([]);
  const [creatingSub, setCreatingSub] = useState(false);

  // Edit Subassembly modal
  const [editingSub, setEditingSub] = useState<Subassembly | null>(null);
  const [editSubName, setEditSubName] = useState('');
  const [editSubNumber, setEditSubNumber] = useState('');
  const [editSubParentId, setEditSubParentId] = useState('');
  const [editSubDesc, setEditSubDesc] = useState('');
  const [savingSubEdit, setSavingSubEdit] = useState(false);

  // Assembly Drawing PDFs modal target
  const [assemblyDrawingsTarget, setAssemblyDrawingsTarget] = useState<
    { kind: 'main' } | { kind: 'subassembly'; subId: string } | null
  >(null);

  // Active workspace selection
  const [selectedSubId, setSelectedSubId] = useState<'main' | string>('main');
  const [bomMode, setBomMode] = useState<BomHierarchyMode>('flattened');
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Record<string, boolean>>({});
  const [collapsedBomNodeIds, setCollapsedBomNodeIds] = useState<Record<string, boolean>>({});
  const [activeTab, setActiveTab] = useState<ProjectTab>(
    userPreferences.defaultProjectTab
  );
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>(
    userPreferences.defaultWorkspaceView
  );
  const sidebar = useResizableSidebar();

  // Kanban drag-and-drop state (edit mode only)
  const [draggedKanbanPart, setDraggedKanbanPart] = useState<AggregatedPart | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<PartStatus | null>(null);
  const [kanbanRequestPrompt, setKanbanRequestPrompt] = useState<{
    part: AggregatedPart;
    targetStatus: PartStatus;
  } | null>(null);
  const [kanbanSendWebhook, setKanbanSendWebhook] = useState(true);
  const [kanbanPingSelection, setKanbanPingSelection] = useState<string>(
    NO_PING_ROLE_VALUE
  );
  const [kanbanFileSelection, setKanbanFileSelection] =
    useState<PartFileAttachmentSelection>(() =>
      createDefaultPartFileSelection([], false)
    );
  const [kanbanRequestBusy, setKanbanRequestBusy] = useState(false);

  useEffect(() => {
    setViewMode(userPreferences.defaultWorkspaceView);
  }, [userPreferences.defaultWorkspaceView]);

  useEffect(() => {
    setActiveTab(userPreferences.defaultProjectTab);
  }, [userPreferences.defaultProjectTab]);

  // Search & filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'Custom' | 'COTS'>('ALL');
  const [sourceFilter, setSourceFilter] = useState<
    'ALL' | 'In-House' | 'Outsourced' | 'Purchased' | 'Inventory'
  >('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PartStatus>('ALL');
  const [attributeFilter, setAttributeFilter] = useState<string>('ALL');

  // Wizard & Detail modals
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardTargetSubId, setWizardTargetSubId] = useState<string>(MAIN_BOM_SUBASSEMBLY_ID);
  const [editingPart, setEditingPart] = useState<Part | null>(null);
  const [detailModal, setDetailModal] = useState<ActiveDetailModal>(null);
  const [confirmDeletePart, setConfirmDeletePart] =
    useState<AggregatedPart | null>(null);
  const [confirmDeleteSub, setConfirmDeleteSub] =
    useState<Subassembly | null>(null);
  const [deletingSub, setDeletingSub] = useState(false);

  // Delete Project confirmation modal
  const [confirmDeleteProject, setConfirmDeleteProject] = useState<Project | null>(
    null
  );
  const [deletingProject, setDeletingProject] = useState(false);

  // Multi-select & Bulk Edit / Move / Request state
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [selectedPartIds, setSelectedPartIds] = useState<string[]>([]);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkRequestOpen, setBulkRequestOpen] = useState(false);
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkMoveTargetSubId, setBulkMoveTargetSubId] = useState<string>(
    MAIN_BOM_SUBASSEMBLY_ID
  );
  const [bulkMoving, setBulkMoving] = useState(false);
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Table / Sidebar Drag-and-Drop Move to Subassembly state (Parts Manager only)
  const [dragPartIds, setDragPartIds] = useState<string[] | null>(null);
  const dragPartIdsRef = useRef<string[] | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const [dragOverSubId, setDragOverSubId] = useState<string | null>(null);

  // Export dropdown menu state
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const selectedProjectIdRef = useRef(selectedProjectId);
  selectedProjectIdRef.current = selectedProjectId;
  const selectedSubIdRef = useRef(selectedSubId);
  selectedSubIdRef.current = selectedSubId;

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const isProjectAuthorized =
    !editable ||
    (selectedProject !== null && Boolean(unlockedProjectIds[selectedProject.id]));

  const {
    subassemblies,
    partsBySub,
    allParts,
    loading: projectDataLoading,
    refresh,
  } = useProjectDetails(isProjectAuthorized ? selectedProjectId : null);

  const rawPartsById = useMemo(
    () => new Map(allParts.map((part) => [part.id, part])),
    [allParts]
  );

  const activeSubassembly = useMemo(
    () => subassemblies.find((s) => s.id === selectedSubId) ?? null,
    [subassemblies, selectedSubId]
  );

  const resolvedAssemblyDrawingsTarget: AssemblyDrawingsTarget | null = useMemo(() => {
    if (!assemblyDrawingsTarget || !selectedProject) return null;
    if (assemblyDrawingsTarget.kind === 'main') {
      return { kind: 'main', project: selectedProject };
    }
    const sub = subassemblies.find((s) => s.id === assemblyDrawingsTarget.subId);
    if (!sub) return null;
    return {
      kind: 'subassembly',
      projectId: selectedProject.id,
      subassembly: sub,
    };
  }, [assemblyDrawingsTarget, selectedProject, subassemblies]);

  const subTreeList = useMemo(
    () => buildSubassemblyTreeList(subassemblies),
    [subassemblies]
  );

  const breadcrumbChain = useMemo(() => {
    if (selectedSubId === 'main') return [];
    return getSubassemblyBreadcrumb(selectedSubId, subassemblies);
  }, [selectedSubId, subassemblies]);

  const activeSubHasChildren = useMemo(() => {
    if (selectedSubId === 'main') return subassemblies.length > 0;
    return getDescendantSubassemblyIds(selectedSubId, subassemblies).length > 1;
  }, [selectedSubId, subassemblies]);

  const showSubassemblyCol =
    bomMode === 'flattened' && (selectedSubId === 'main' || activeSubHasChildren);

  const structuredRoot: StructuredBomNode | null = useMemo(
    () =>
      buildStructuredBomTree(
        partsBySub,
        subassemblies,
        selectedSubId,
        selectedProject
      ),
    [partsBySub, subassemblies, selectedSubId, selectedProject]
  );

  const structuredFlatDirectParts: AggregatedPart[] = useMemo(() => {
    if (!structuredRoot) return [];
    const list: AggregatedPart[] = [];
    const walk = (node: StructuredBomNode) => {
      list.push(...node.directParts);
      node.children.forEach(walk);
    };
    walk(structuredRoot);
    return list;
  }, [structuredRoot]);

  const displayParts: AggregatedPart[] = useMemo(() => {
    if (bomMode === 'structured') {
      return structuredFlatDirectParts;
    }
    return buildFlattenedScopeParts(
      allParts,
      subassemblies,
      selectedSubId,
      selectedProject
    );
  }, [
    bomMode,
    structuredFlatDirectParts,
    allParts,
    subassemblies,
    selectedSubId,
    selectedProject,
  ]);

  const matchesSearch = (p: AggregatedPart) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.partNumber.toLowerCase().includes(q) ||
      (p.type === 'Custom' && (p.revision || '').toLowerCase().includes(q)) ||
      p.materialName.toLowerCase().includes(q) ||
      p.vendor.toLowerCase().includes(q) ||
      p.manufacturer.toLowerCase().includes(q) ||
      (p.createdByName || p.createdBy || '').toLowerCase().includes(q) ||
      (p.updatedByName || p.updatedBy || '').toLowerCase().includes(q) ||
      (p.requestedByName || p.requestedBy || '').toLowerCase().includes(q) ||
      p.sourceParts.some(
        (ref) =>
          ref.subassemblyName.toLowerCase().includes(q) ||
          ref.assemblyNumber.toLowerCase().includes(q)
      )
    );
  };

  const attributeFilterMeta = useMemo(() => {
    const collectSorted = (items: AggregatedPart[], getter: (p: AggregatedPart) => string) => {
      const set = new Set<string>();
      for (const item of items) {
        const val = getter(item).trim();
        if (val) set.add(val);
      }
      return Array.from(set).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' })
      );
    };

    if (activeTab === 'in-house') {
      const mats = collectSorted(
        displayParts.filter((p) => p.source === 'In-House'),
        (p) => (p.type === 'Custom' ? p.materialName : '')
      );
      return {
        ariaLabel: 'Filter by material',
        options: [
          { value: 'ALL', label: 'All Materials' },
          ...mats.map((m) => ({ value: `material::${m}`, label: m })),
        ],
      };
    }

    if (activeTab === 'purchased') {
      const vendors = collectSorted(
        displayParts.filter((p) => p.type === 'COTS'),
        (p) => p.vendor
      );
      return {
        ariaLabel: 'Filter by vendor',
        options: [
          { value: 'ALL', label: 'All Vendors' },
          ...vendors.map((v) => ({ value: `vendor::${v}`, label: v })),
        ],
      };
    }

    if (activeTab === 'outsourced') {
      const manufacturers = collectSorted(
        displayParts.filter((p) => p.source === 'Outsourced'),
        (p) => p.manufacturer
      );
      return {
        ariaLabel: 'Filter by manufacturer',
        options: [
          { value: 'ALL', label: 'All Manufacturers' },
          ...manufacturers.map((m) => ({
            value: `manufacturer::${m}`,
            label: m,
          })),
        ],
      };
    }

    // BOM Table or Spare Parts: adapt to typeFilter / sourceFilter when narrowed
    const scopedParts = (
      activeTab === 'spares'
        ? displayParts.filter((p) => p.sparesCount > 0)
        : displayParts
    ).filter((p) => {
      if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
      if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
      return true;
    });

    if (
      sourceFilter === 'Purchased' ||
      sourceFilter === 'Inventory' ||
      typeFilter === 'COTS'
    ) {
      const vendors = collectSorted(
        scopedParts.filter((p) => p.type === 'COTS'),
        (p) => p.vendor
      );
      return {
        ariaLabel: 'Filter by vendor',
        options: [
          { value: 'ALL', label: 'All Vendors' },
          ...vendors.map((v) => ({ value: `vendor::${v}`, label: v })),
        ],
      };
    }

    if (sourceFilter === 'Outsourced') {
      const manufacturers = collectSorted(
        scopedParts.filter((p) => p.source === 'Outsourced'),
        (p) => p.manufacturer
      );
      return {
        ariaLabel: 'Filter by manufacturer',
        options: [
          { value: 'ALL', label: 'All Manufacturers' },
          ...manufacturers.map((m) => ({
            value: `manufacturer::${m}`,
            label: m,
          })),
        ],
      };
    }

    if (sourceFilter === 'In-House') {
      const mats = collectSorted(
        scopedParts.filter((p) => p.source === 'In-House'),
        (p) => (p.type === 'Custom' ? p.materialName : '')
      );
      return {
        ariaLabel: 'Filter by material',
        options: [
          { value: 'ALL', label: 'All Materials' },
          ...mats.map((m) => ({ value: `material::${m}`, label: m })),
        ],
      };
    }

    const mats = collectSorted(
      scopedParts.filter((p) => p.type === 'Custom'),
      (p) => p.materialName
    );
    const vendors =
      typeFilter === 'Custom'
        ? []
        : collectSorted(
            scopedParts.filter((p) => p.type === 'COTS'),
            (p) => p.vendor
          );
    const manufacturers = collectSorted(
      scopedParts.filter((p) => p.source === 'Outsourced'),
      (p) => p.manufacturer
    );

    return {
      ariaLabel:
        typeFilter === 'Custom'
          ? 'Filter by material or manufacturer'
          : 'Filter by material, vendor, or manufacturer',
      options: [
        {
          value: 'ALL',
          label:
            typeFilter === 'Custom'
              ? 'All Materials / Mfg'
              : 'All Materials / Vendors',
        },
        ...mats.map((m) => ({
          value: `material::${m}`,
          label: `Material: ${m}`,
        })),
        ...vendors.map((v) => ({
          value: `vendor::${v}`,
          label: `Vendor: ${v}`,
        })),
        ...manufacturers.map((m) => ({
          value: `manufacturer::${m}`,
          label: `Manufacturer: ${m}`,
        })),
      ],
    };
  }, [activeTab, displayParts, typeFilter, sourceFilter]);

  const matchesAttributeFilter = (p: AggregatedPart): boolean => {
    if (attributeFilter === 'ALL') return true;
    if (attributeFilter.startsWith('material::')) {
      const target = attributeFilter.slice('material::'.length);
      return p.type === 'Custom' && p.materialName.trim() === target;
    }
    if (attributeFilter.startsWith('vendor::')) {
      const target = attributeFilter.slice('vendor::'.length);
      return p.type === 'COTS' && p.vendor.trim() === target;
    }
    if (attributeFilter.startsWith('manufacturer::')) {
      const target = attributeFilter.slice('manufacturer::'.length);
      return p.source === 'Outsourced' && p.manufacturer.trim() === target;
    }
    return true;
  };

  const bomParts = useMemo(
    () =>
      displayParts.filter((p) => {
        if (!matchesSearch(p)) return false;
        if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
        if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
        if (!matchesAttributeFilter(p)) return false;
        if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
        return true;
      }),
    [
      displayParts,
      searchQuery,
      typeFilter,
      sourceFilter,
      attributeFilter,
      statusFilter,
    ]
  );

  const inHouseParts = useMemo(
    () =>
      displayParts.filter((p) => {
        if (p.source !== 'In-House') return false;
        if (!matchesSearch(p)) return false;
        if (!matchesAttributeFilter(p)) return false;
        if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
        return true;
      }),
    [displayParts, searchQuery, attributeFilter, statusFilter]
  );

  const purchasedParts = useMemo(
    () =>
      displayParts.filter((p) => {
        if (p.type !== 'COTS') return false;
        if (!matchesSearch(p)) return false;
        if (!matchesAttributeFilter(p)) return false;
        if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
        return true;
      }),
    [displayParts, searchQuery, attributeFilter, statusFilter]
  );

  const outsourcedParts = useMemo(
    () =>
      displayParts.filter((p) => {
        if (p.source !== 'Outsourced') return false;
        if (!matchesSearch(p)) return false;
        if (!matchesAttributeFilter(p)) return false;
        if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
        return true;
      }),
    [displayParts, searchQuery, attributeFilter, statusFilter]
  );

  const spareParts = useMemo(
    () =>
      displayParts.filter((p) => {
        if (p.sparesCount <= 0) return false;
        if (!matchesSearch(p)) return false;
        if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
        if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
        if (!matchesAttributeFilter(p)) return false;
        if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
        return true;
      }),
    [
      displayParts,
      searchQuery,
      typeFilter,
      sourceFilter,
      attributeFilter,
      statusFilter,
    ]
  );

  const statusStatsParts = useMemo(() => {
    if (activeTab === 'bom') {
      return displayParts.filter((p) => {
        if (!matchesSearch(p)) return false;
        if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
        if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
        if (!matchesAttributeFilter(p)) return false;
        return true;
      });
    }
    if (activeTab === 'in-house') {
      return displayParts.filter(
        (p) =>
          p.source === 'In-House' &&
          matchesSearch(p) &&
          matchesAttributeFilter(p)
      );
    }
    if (activeTab === 'purchased') {
      return displayParts.filter(
        (p) =>
          p.type === 'COTS' && matchesSearch(p) && matchesAttributeFilter(p)
      );
    }
    if (activeTab === 'outsourced') {
      return displayParts.filter(
        (p) =>
          p.source === 'Outsourced' &&
          matchesSearch(p) &&
          matchesAttributeFilter(p)
      );
    }
    return displayParts.filter((p) => {
      if (p.sparesCount <= 0) return false;
      if (!matchesSearch(p)) return false;
      if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
      if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
      if (!matchesAttributeFilter(p)) return false;
      return true;
    });
  }, [
    activeTab,
    displayParts,
    searchQuery,
    typeFilter,
    sourceFilter,
    attributeFilter,
  ]);

  const currentTabParts = useMemo(() => {
    if (activeTab === 'bom') return bomParts;
    if (activeTab === 'in-house') return inHouseParts;
    if (activeTab === 'purchased') return purchasedParts;
    if (activeTab === 'outsourced') return outsourcedParts;
    return spareParts;
  }, [activeTab, bomParts, inHouseParts, purchasedParts, outsourcedParts, spareParts]);

  const selectedParts = useMemo(
    () => currentTabParts.filter((p) => selectedPartIds.includes(p.id)),
    [currentTabParts, selectedPartIds]
  );

  const bulkRequestCandidates = useMemo(() => {
    if (activeTab === 'purchased') {
      return purchasedParts.filter(
        (p) =>
          p.source === 'Purchased' &&
          (p.status === 'Not Started' || p.status === 'Denied')
      );
    }
    if (activeTab === 'outsourced') {
      return outsourcedParts.filter(
        (p) =>
          p.source === 'Outsourced' &&
          (p.status === 'Not Started' || p.status === 'Denied')
      );
    }
    return [];
  }, [activeTab, purchasedParts, outsourcedParts]);

  const partMatchesActiveTab = (p: AggregatedPart): boolean => {
    if (activeTab === 'bom') {
      if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
      if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
      if (!matchesAttributeFilter(p)) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      return matchesSearch(p);
    }
    if (activeTab === 'in-house') {
      if (p.source !== 'In-House') return false;
      if (!matchesAttributeFilter(p)) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      return matchesSearch(p);
    }
    if (activeTab === 'purchased') {
      if (p.type !== 'COTS') return false;
      if (!matchesAttributeFilter(p)) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      return matchesSearch(p);
    }
    if (activeTab === 'outsourced') {
      if (p.source !== 'Outsourced') return false;
      if (!matchesAttributeFilter(p)) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      return matchesSearch(p);
    }
    if (p.sparesCount <= 0) return false;
    if (typeFilter !== 'ALL' && p.type !== typeFilter) return false;
    if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
    if (!matchesAttributeFilter(p)) return false;
    if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
    return matchesSearch(p);
  };

  const allVisibleSelected =
    currentTabParts.length > 0 &&
    currentTabParts.every((p) => selectedPartIds.includes(p.id));

  const togglePartSelected = (id: string) => {
    setSelectedPartIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedPartIds([]);
    } else {
      setSelectedPartIds(currentTabParts.map((p) => p.id));
    }
  };

  useEffect(() => {
    setSelectedPartIds([]);
  }, [selectedSubId, activeTab, selectedProjectId]);

  useEffect(() => {
    if (
      attributeFilter !== 'ALL' &&
      !attributeFilterMeta.options.some((opt) => opt.value === attributeFilter)
    ) {
      setAttributeFilter('ALL');
    }
  }, [attributeFilter, attributeFilterMeta]);

  useEffect(() => {
    if (!editable) {
      setBulkSelectMode(false);
      setSelectedPartIds([]);
    }
  }, [editable]);

  useEffect(() => {
    return () => {
      if (editProjCoverPreview && editProjCoverPreview.startsWith('blob:')) {
        URL.revokeObjectURL(editProjCoverPreview);
      }
    };
  }, [editProjCoverPreview]);

  useEffect(() => {
    return () => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  const handleOpenProject = (proj: Project) => {
    setSelectedSubId('main');
    setActiveTab('bom');
    setViewMode('table');
    if (editable && !unlockedProjectIds[proj.id]) {
      setPwdTargetProject(proj);
      setPwdInput('');
      setPwdError('');
      return;
    }
    onSelectProject(proj.id);
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjName.trim() || !newProjPassword.trim()) return;
    setCreatingProj(true);
    try {
      const id = await createProject({
        name: newProjName,
        description: newProjDesc,
        mainBomName: newProjMainBomName,
        mainBomNumber: newProjMainBomNumber,
        mainBomDescription: newProjMainBomDesc,
        editorPassword: newProjPassword,
        coverImageFile: newProjCover,
      });
      const snap = await snapshotProjectTree(id);
      if (snap) {
        recordUndo('parts-manager', {
          label: `Create project "${snap.project.name}"`,
          undo: async () => {
            if (selectedProjectIdRef.current === id) {
              onSelectProject(null);
            }
            await deleteProject(id, { preserveStorage: true, silent: true });
          },
          redo: async () => {
            await restoreProjectTree(snap);
          },
        });
      }
      setCreateProjOpen(false);
      setNewProjName('');
      setNewProjDesc('');
      setNewProjMainBomName('Main BOM');
      setNewProjMainBomNumber('');
      setNewProjMainBomDesc('');
      setNewProjPassword('');
      setNewProjCover(null);
      setSelectedSubId('main');
      onSelectProject(id);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to create project.'
      );
    } finally {
      setCreatingProj(false);
    }
  };

  const openEditProjectModal = (proj: Project) => {
    setEditingProject(proj);
    setEditProjName(proj.name);
    setEditProjDesc(proj.description || '');
    setEditProjMainBomName(getMainBomName(proj));
    setEditProjMainBomNumber(getMainBomNumber(proj));
    setEditProjMainBomDesc(proj.mainBomDescription || '');
    setEditProjPassword('');
    setEditProjCoverFile(null);
    setEditProjCoverPreview(proj.coverImageUrl || '');
    setEditProjRemoveCover(false);
  };

  const handleUpdateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject || !editProjName.trim()) return;
    const targetId = editingProject.id;
    const before = {
      name: editingProject.name,
      description: editingProject.description || '',
      mainBomName: getMainBomName(editingProject),
      mainBomNumber: getMainBomNumber(editingProject),
      mainBomDescription: editingProject.mainBomDescription || '',
      coverImageUrl: editingProject.coverImageUrl || '',
    };
    const afterBase = {
      name: editProjName.trim().slice(0, 100),
      description: editProjDesc.trim().slice(0, 500),
      mainBomName: (editProjMainBomName.trim() || 'Main BOM').slice(0, 100),
      mainBomNumber: editProjMainBomNumber.trim().slice(0, 40),
      mainBomDescription: editProjMainBomDesc.trim().slice(0, 500),
    };
    setSavingProjEdit(true);
    try {
      const updatedRes = await updateProject(targetId, {
        name: editProjName,
        description: editProjDesc,
        mainBomName: editProjMainBomName,
        mainBomNumber: editProjMainBomNumber,
        mainBomDescription: editProjMainBomDesc,
        ...(editProjPassword.trim() ? { editorPassword: editProjPassword } : {}),
        coverImageFile: editProjCoverFile,
        removeCoverImage: editProjRemoveCover,
        preserveStorage: true,
      });
      const after = {
        ...afterBase,
        coverImageUrl: updatedRes.coverImageUrl,
      };
      recordUndo('parts-manager', {
        label: `Edit project "${after.name}"`,
        undo: async () => {
          await updateProject(targetId, {
            name: before.name,
            description: before.description,
            mainBomName: before.mainBomName,
            mainBomNumber: before.mainBomNumber,
            mainBomDescription: before.mainBomDescription,
            coverImageUrlOverride: before.coverImageUrl,
            preserveStorage: true,
            silent: true,
          });
        },
        redo: async () => {
          await updateProject(targetId, {
            name: after.name,
            description: after.description,
            mainBomName: after.mainBomName,
            mainBomNumber: after.mainBomNumber,
            mainBomDescription: after.mainBomDescription,
            coverImageUrlOverride: after.coverImageUrl,
            preserveStorage: true,
            silent: true,
          });
        },
      });
      setEditingProject(null);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to update project.'
      );
    } finally {
      setSavingProjEdit(false);
    }
  };

  const openEditMainBomModal = () => {
    if (!selectedProject) return;
    setEditMainBomName(getMainBomName(selectedProject));
    setEditMainBomNumber(getMainBomNumber(selectedProject));
    setEditMainBomDesc(selectedProject.mainBomDescription || '');
    setEditMainBomOpen(true);
  };

  const handleUpdateMainBom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || !editMainBomName.trim()) return;
    const projId = selectedProject.id;
    const before = {
      mainBomName: getMainBomName(selectedProject),
      mainBomNumber: getMainBomNumber(selectedProject),
      mainBomDescription: selectedProject.mainBomDescription || '',
    };
    const after = {
      mainBomName: (editMainBomName.trim() || 'Main BOM').slice(0, 100),
      mainBomNumber: editMainBomNumber.trim().slice(0, 40),
      mainBomDescription: editMainBomDesc.trim().slice(0, 500),
    };
    setSavingMainBom(true);
    try {
      await updateMainBomMeta(projId, after);
      recordUndo('parts-manager', {
        label: `Update main BOM "${after.mainBomName}"`,
        undo: async () => {
          await updateMainBomMeta(projId, { ...before, silent: true });
        },
        redo: async () => {
          await updateMainBomMeta(projId, { ...after, silent: true });
        },
      });
      setEditMainBomOpen(false);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to update Main BOM.'
      );
    } finally {
      setSavingMainBom(false);
    }
  };

  const handleConfirmDeleteProject = async () => {
    if (!confirmDeleteProject) return;
    const target = confirmDeleteProject;
    setDeletingProject(true);
    try {
      const snap = await snapshotProjectTree(target.id);
      await deleteProject(target.id, { preserveStorage: true });
      if (selectedProjectIdRef.current === target.id) {
        onSelectProject(null);
      }
      if (snap) {
        recordUndo('parts-manager', {
          label: `Delete project "${target.name}"`,
          undo: async () => {
            await restoreProjectTree(snap);
          },
          redo: async () => {
            if (selectedProjectIdRef.current === target.id) {
              onSelectProject(null);
            }
            await deleteProject(target.id, {
              preserveStorage: true,
              silent: true,
            });
          },
        });
      }
      setConfirmDeleteProject(null);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to delete project.'
      );
    } finally {
      setDeletingProject(false);
    }
  };

  const openCreateSubassemblyModal = (parentId = '') => {
    setNewSubName('');
    setNewSubNumber('');
    setNewSubParentId(parentId);
    setNewSubDesc('');
    setNewSubPdfFiles([]);
    setCreateSubOpen(true);
  };

  const handleCreateSubassembly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || !newSubName.trim() || !newSubNumber.trim()) return;
    const projId = selectedProject.id;
    const trimmedName = newSubName.trim().slice(0, 100);
    const trimmedNumber = newSubNumber.trim().slice(0, 40);
    const trimmedDesc = newSubDesc.trim().slice(0, 500);
    const parentId = newSubParentId.trim();
    const queuedFiles = [...newSubPdfFiles].slice(0, 15);
    setCreatingSub(true);
    try {
      for (const f of queuedFiles) {
        validateFileSize(f);
      }
      const subId = await createSubassembly(projId, {
        name: newSubName,
        assemblyNumber: newSubNumber,
        parentSubassemblyId: parentId,
        description: trimmedDesc,
      });
      const uploadedPdfs: StoredFileRef[] = [];
      if (queuedFiles.length > 0) {
        const stamp = Date.now();
        for (let i = 0; i < queuedFiles.length; i++) {
          const f = queuedFiles[i];
          const ref = await uploadTeamFile(
            f,
            `projects/${projId}/subassemblies/${subId}/drawing_${stamp}_${i}_${f.name}`
          );
          uploadedPdfs.push(ref);
        }
        await updateSubassembly(projId, subId, {
          drawingPdfs: uploadedPdfs,
          silent: true,
        });
      }
      const subSnap = {
        rootId: subId,
        subassemblies: [
          {
            id: subId,
            projectId: projId,
            teamCode: 'FRC451' as const,
            name: trimmedName,
            assemblyNumber: trimmedNumber,
            parentSubassemblyId: parentId,
            description: trimmedDesc,
            drawingPdfs: uploadedPdfs,
            createdBy: user?.uid || '',
          },
        ],
        partsBySub: { [subId]: [] },
      };
      recordUndo('parts-manager', {
        label: `Create subassembly "${trimmedName}"`,
        undo: async () => {
          if (selectedSubIdRef.current === subId) {
            setSelectedSubId('main');
          }
          await deleteSubassembly(projId, subId, {
            preserveStorage: true,
            silent: true,
          });
        },
        redo: async () => {
          await restoreSubassemblyTree(projId, subSnap);
        },
      });
      if (parentId) {
        setCollapsedTreeIds((prev) => ({ ...prev, [parentId]: false }));
      }
      setCreateSubOpen(false);
      setNewSubName('');
      setNewSubNumber('');
      setNewSubParentId('');
      setNewSubDesc('');
      setNewSubPdfFiles([]);
      setSelectedSubId(subId);
      setActiveTab('bom');
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to create subassembly.'
      );
    } finally {
      setCreatingSub(false);
    }
  };

  const openEditSubassemblyModal = (sub: Subassembly) => {
    setEditingSub(sub);
    setEditSubName(sub.name);
    setEditSubNumber(sub.assemblyNumber);
    setEditSubParentId(sub.parentSubassemblyId || '');
    setEditSubDesc(sub.description || '');
  };

  const handleUpdateSubassembly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !selectedProject ||
      !editingSub ||
      !editSubName.trim() ||
      !editSubNumber.trim()
    ) {
      return;
    }
    const projId = selectedProject.id;
    const subId = editingSub.id;
    const nextParentId = editSubParentId.trim();
    const invalidParentIds = new Set(
      getDescendantSubassemblyIds(subId, subassemblies)
    );
    const safeNextParentId = invalidParentIds.has(nextParentId)
      ? ''
      : nextParentId;

    const before = {
      name: editingSub.name,
      assemblyNumber: editingSub.assemblyNumber,
      parentSubassemblyId: editingSub.parentSubassemblyId || '',
      description: editingSub.description || '',
    };
    const after = {
      name: editSubName.trim().slice(0, 100),
      assemblyNumber: editSubNumber.trim().slice(0, 40),
      parentSubassemblyId: safeNextParentId,
      description: editSubDesc.trim().slice(0, 500),
    };
    setSavingSubEdit(true);
    try {
      await updateSubassembly(projId, subId, after);
      recordUndo('parts-manager', {
        label: `Edit subassembly "${after.name}"`,
        undo: async () => {
          await updateSubassembly(projId, subId, { ...before, silent: true });
        },
        redo: async () => {
          await updateSubassembly(projId, subId, { ...after, silent: true });
        },
      });
      setEditingSub(null);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to update subassembly.'
      );
    } finally {
      setSavingSubEdit(false);
    }
  };

  const executeDeleteSubassembly = async (sub: Subassembly) => {
    if (!selectedProject) return;
    const projId = selectedProject.id;
    const removedIds = new Set(
      getDescendantSubassemblyIds(sub.id, subassemblies)
    );
    try {
      const snap = await snapshotSubassemblyTree(projId, sub.id);
      if (removedIds.has(selectedSubId)) setSelectedSubId('main');
      await deleteSubassembly(projId, sub.id, { preserveStorage: true });
      if (snap) {
        recordUndo('parts-manager', {
          label: `Delete subassembly "${sub.name}"`,
          undo: async () => {
            await restoreSubassemblyTree(projId, snap);
          },
          redo: async () => {
            if (removedIds.has(selectedSubIdRef.current)) {
              setSelectedSubId('main');
            }
            await deleteSubassembly(projId, sub.id, {
              preserveStorage: true,
              silent: true,
            });
          },
        });
      }
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to delete subassembly.'
      );
    }
  };

  const handleDeleteSubassembly = (sub: Subassembly) => {
    const descendantIds = getDescendantSubassemblyIds(sub.id, subassemblies);
    const hasNestedChildren = descendantIds.length > 1;
    const totalPartsInSubtree = descendantIds.reduce(
      (sum, id) => sum + (partsBySub[id]?.length || 0),
      0
    );
    if (hasNestedChildren || totalPartsInSubtree > 0) {
      setConfirmDeleteSub(sub);
      return;
    }
    void executeDeleteSubassembly(sub);
  };

  const editProjectModal = (
    <Modal
      open={editingProject !== null}
      onClose={() => setEditingProject(null)}
      title="Edit Project"
      subtitle={editingProject ? `Update settings for ${editingProject.name}` : ''}
      maxWidth="md"
    >
      <form onSubmit={handleUpdateProject} className="space-y-4">
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Project Name
          </label>
          <input
            type="text"
            required
            maxLength={100}
            value={editProjName}
            onChange={(e) => setEditProjName(e.target.value)}
            placeholder="e.g., 2026 Competition Robot"
            className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Description (Optional)
          </label>
          <textarea
            rows={3}
            maxLength={500}
            value={editProjDesc}
            onChange={(e) => setEditProjDesc(e.target.value)}
            placeholder="Describe this robot or mechanism project..."
            className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Main BOM Name
            </label>
            <input
              type="text"
              maxLength={100}
              value={editProjMainBomName}
              onChange={(e) => setEditProjMainBomName(e.target.value)}
              placeholder="Main BOM"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Main BOM Assembly #
            </label>
            <input
              type="text"
              maxLength={40}
              value={editProjMainBomNumber}
              onChange={(e) => setEditProjMainBomNumber(e.target.value)}
              placeholder="e.g., 451-000"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm font-mono-tabular"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Main BOM Description (Optional)
          </label>
          <textarea
            rows={2}
            maxLength={500}
            value={editProjMainBomDesc}
            onChange={(e) => setEditProjMainBomDesc(e.target.value)}
            placeholder="Notes or scope for the Main BOM assembly..."
            className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            New Editor Password (Optional)
          </label>
          <input
            type="password"
            maxLength={64}
            autoComplete="new-password"
            value={editProjPassword}
            onChange={(e) => setEditProjPassword(e.target.value)}
            placeholder="Leave blank to keep current password"
            className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
          />
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            Cover Picture (max 50 MB)
          </label>
          {editProjCoverPreview ? (
            <div className="relative h-32 rounded-lg border border-zinc-200 dark:border-zinc-800 overflow-hidden bg-zinc-100 dark:bg-[#09090B]">
              <TeamStorageImage
                src={editProjCoverPreview}
                alt={editProjName || 'Project cover'}
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => {
                  setEditProjCoverFile(null);
                  setEditProjCoverPreview('');
                  setEditProjRemoveCover(true);
                }}
                className="absolute top-2 right-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900/85 hover:bg-red-600 text-white text-xs font-semibold shadow"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Cover</span>
              </button>
            </div>
          ) : null}
          <label className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-red-500 cursor-pointer text-xs font-medium">
            <Upload className="w-4 h-4 text-red-500" />
            <span className="truncate">
              {editProjCoverFile
                ? editProjCoverFile.name
                : editProjCoverPreview
                ? 'Replace cover image'
                : 'Choose cover image'}
            </span>
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                e.target.value = '';
                if (!f) return;
                try {
                  validateFileSize(f);
                  setEditProjCoverFile(f);
                  setEditProjCoverPreview(URL.createObjectURL(f));
                  setEditProjRemoveCover(false);
                } catch (err) {
                  pushToast(
                    'error',
                    err instanceof Error ? err.message : 'File too large.'
                  );
                }
              }}
            />
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              const target = editingProject;
              setEditingProject(null);
              if (target) setConfirmDeleteProject(target);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-600/10"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete Project</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditingProject(null)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingProjEdit}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
            >
              {savingProjEdit ? 'Saving...' : 'Save Project'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );

  const confirmDeleteProjectModal = (
    <Modal
      open={confirmDeleteProject !== null}
      onClose={() => {
        if (!deletingProject) setConfirmDeleteProject(null);
      }}
      title="Delete Project"
      subtitle={confirmDeleteProject ? confirmDeleteProject.name : ''}
      maxWidth="sm"
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
          Delete{' '}
          <strong className="text-zinc-900 dark:text-white">
            {confirmDeleteProject?.name}
          </strong>{' '}
          and all of its subassemblies and BOM parts? You can restore it with Undo
          during this session.
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={deletingProject}
            onClick={() => setConfirmDeleteProject(null)}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deletingProject}
            onClick={() => void handleConfirmDeleteProject()}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white"
          >
            {deletingProject ? 'Deleting...' : 'Delete Project'}
          </button>
        </div>
      </div>
    </Modal>
  );

  // ---------------------------------------------------------------------------
  // VIEW A: PROJECT SELECTION SCREEN
  // ---------------------------------------------------------------------------
  if (!selectedProject || !isProjectAuthorized) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {editable ? 'Parts Manager — Projects' : 'BOM Viewer — Projects'}
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
              {editable
                ? 'Select a Project and enter its Editor password, or create a new Project.'
                : 'Select any team Project to inspect its Main and Subassembly BOMs.'}
            </p>
          </div>
          {editable ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <UndoRedoButtons scope="parts-manager" />
              <button
                type="button"
                onClick={() => setCreateProjOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-all active:scale-[0.98]"
              >
                <Plus className="w-4 h-4" />
                <span>Create New Project</span>
              </button>
            </div>
          ) : null}
        </div>

        {projectsLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-52 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] animate-pulse"
              />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#131317] p-12 text-center space-y-3">
            <FolderOpen className="w-10 h-10 text-zinc-400 mx-auto" />
            <div className="text-base font-semibold">No Projects Yet</div>
            <p className="text-sm text-zinc-500 max-w-md mx-auto">
              {editable
                ? 'Create your first robot or mechanism Project to start organizing subassemblies and parts.'
                : 'No team projects have been created in Parts Manager yet.'}
            </p>
            {editable ? (
              <button
                type="button"
                onClick={() => setCreateProjOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Project</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {projects.map((proj) => (
              <div
                key={proj.id}
                role="button"
                tabIndex={0}
                onClick={() => handleOpenProject(proj)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenProject(proj);
                  }
                }}
                className="group text-left rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] hover:border-red-500/70 overflow-hidden transition-all active:scale-[0.985] cursor-pointer flex flex-col"
              >
                <div className="h-36 bg-zinc-100 dark:bg-[#09090B] border-b border-zinc-200 dark:border-zinc-800 overflow-hidden flex items-center justify-center">
                  {proj.coverImageUrl ? (
                    <TeamStorageImage
                      src={proj.coverImageUrl}
                      alt={proj.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      fallback={
                        <div className="flex flex-col items-center gap-1.5 text-zinc-400 dark:text-zinc-600">
                          <Layers className="w-8 h-8 text-red-600/70" />
                          <span className="text-xs font-medium">FRC #451 Project</span>
                        </div>
                      }
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 text-zinc-400 dark:text-zinc-600">
                      <Layers className="w-8 h-8 text-red-600/70" />
                      <span className="text-xs font-medium">FRC #451 Project</span>
                    </div>
                  )}
                </div>
                <div className="p-4 flex items-start justify-between gap-3 flex-1">
                  <div className="min-w-0 space-y-1">
                    <h2 className="text-lg font-bold text-zinc-900 dark:text-white truncate group-hover:text-red-500 transition-colors">
                      {proj.name}
                    </h2>
                    {proj.description ? (
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">
                        {proj.description}
                      </p>
                    ) : null}
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {editable
                        ? unlockedProjectIds[proj.id]
                          ? 'Unlocked for editing'
                          : 'Editor access required'
                        : 'Read-only BOM view'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {editable && unlockedProjectIds[proj.id] ? (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditProjectModal(proj);
                          }}
                          title="Edit Project"
                          className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-red-500 hover:border-red-500/60"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteProject(proj);
                          }}
                          title="Delete Project"
                          className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-red-500 hover:border-red-500/60"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : editable && !unlockedProjectIds[proj.id] ? (
                      <Lock className="w-4 h-4 text-zinc-400 shrink-0" />
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Editor Password Prompt */}
        <Modal
          open={pwdTargetProject !== null}
          onClose={() => setPwdTargetProject(null)}
          title={`Unlock ${pwdTargetProject?.name || 'Project'}`}
          subtitle="Enter this Project's Editor password to modify BOMs and parts."
          maxWidth="sm"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!pwdTargetProject) return;
              try {
                if (await unlockProjectEditor(pwdTargetProject.id, pwdInput)) {
                  const id = pwdTargetProject.id;
                  setPwdTargetProject(null);
                  onSelectProject(id);
                } else {
                  setPwdError('Incorrect Editor password for this Project.');
                }
              } catch (err) {
                setPwdError(
                  err instanceof Error
                    ? err.message
                    : 'Could not verify Editor password for this Project.'
                );
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Editor Password
              </label>
              <input
                type="password"
                autoFocus
                value={pwdInput}
                onChange={(e) => {
                  setPwdInput(e.target.value);
                  setPwdError('');
                }}
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
              />
              {pwdError ? (
                <p className="text-xs font-medium text-red-500">{pwdError}</p>
              ) : null}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPwdTargetProject(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
              >
                Open Project
              </button>
            </div>
          </form>
        </Modal>

        {/* Create Project Modal */}
        <Modal
          open={createProjOpen}
          onClose={() => setCreateProjOpen(false)}
          title="Create New Project"
          subtitle="Starts with an empty Main cumulative BOM and lets you add Subassemblies."
          maxWidth="md"
        >
          <form onSubmit={handleCreateProject} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Project Name
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={newProjName}
                onChange={(e) => setNewProjName(e.target.value)}
                placeholder="e.g., 2026 Competition Robot"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Description (Optional)
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={newProjDesc}
                onChange={(e) => setNewProjDesc(e.target.value)}
                placeholder="Describe this robot or mechanism project..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Main BOM Name
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={newProjMainBomName}
                  onChange={(e) => setNewProjMainBomName(e.target.value)}
                  placeholder="Main BOM"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Main BOM Assembly # (Optional)
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={newProjMainBomNumber}
                  onChange={(e) => setNewProjMainBomNumber(e.target.value)}
                  placeholder="e.g., 451-000"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm font-mono-tabular"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Main BOM Description (Optional)
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={newProjMainBomDesc}
                onChange={(e) => setNewProjMainBomDesc(e.target.value)}
                placeholder="Notes or scope for the Main BOM assembly..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Create Editor Password
              </label>
              <input
                type="password"
                required
                maxLength={64}
                autoComplete="new-password"
                value={newProjPassword}
                onChange={(e) => setNewProjPassword(e.target.value)}
                placeholder="Shared with CAD leads to edit this Project"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Optional Cover Picture (max 50 MB)
              </label>
              <label className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-red-500 cursor-pointer text-xs font-medium">
                <Upload className="w-4 h-4 text-red-500" />
                <span className="truncate">
                  {newProjCover ? newProjCover.name : 'Choose cover image'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    if (!f) return;
                    try {
                      validateFileSize(f);
                      setNewProjCover(f);
                    } catch (err) {
                      pushToast(
                        'error',
                        err instanceof Error ? err.message : 'File too large.'
                      );
                    }
                  }}
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateProjOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingProj}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
              >
                {creatingProj ? 'Creating...' : 'Create Project'}
              </button>
            </div>
          </form>
        </Modal>
        {editProjectModal}
        {confirmDeleteProjectModal}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // VIEW B: INSIDE PROJECT WORKSPACE
  // ---------------------------------------------------------------------------
  const getAllowedPartsManagerTargets = (p: AggregatedPart): PartStatus[] => {
    if (!editable) return [];

    if (p.source === 'Inventory') {
      const targets: PartStatus[] = [];
      if (
        p.status === 'Obtained' ||
        p.status === 'Not Started' ||
        p.status === 'Denied'
      ) {
        targets.push('Requested');
      }
      if (
        p.status !== 'Obtained' &&
        p.sparesRequested > 0 &&
        p.totalOrdered === 0
      ) {
        targets.push('Obtained');
      }
      return targets.filter((s) => s !== p.status);
    }

    if (p.source === 'Outsourced' && !p.costsMoney) {
      if (
        (
          [
            'Needs Drawing',
            'Needs CAM',
            'Ready for Machine',
            'Shipping',
          ] as PartStatus[]
        ).includes(p.status)
      ) {
        return [];
      }
      return (
        ['Not Started', 'Requested', 'In-Progress', 'Obtained'] as PartStatus[]
      ).filter((s) => s !== p.status);
    }

    if (p.source === 'Purchased' && p.status === 'Shipping') {
      return ['Obtained'];
    }

    // In-House, Purchased, and Paid Outsourced can only be requested or unsent in Parts Manager
    if (p.status === 'Not Started' || p.status === 'Denied') {
      return ['Requested'];
    }
    if (p.status === 'Requested') {
      return ['Not Started'];
    }
    return [];
  };

  const executeKanbanDrop = async (
    p: AggregatedPart,
    targetStatus: PartStatus,
    webhookOpts?: {
      sendWebhook: boolean;
      pingSelection: string;
      fileSelection?: PartFileAttachmentSelection;
    }
  ) => {
    const projId = selectedProject.id;
    const entries = p.sourceParts.map((ref) => ({
      subId: ref.subassemblyId,
      partId: ref.part.id,
      before: { ...ref.part },
      after: computeNextPartSnapshot(ref.part, { status: targetStatus }),
    }));

    try {
      await Promise.all(
        entries.map((e) =>
          updatePart(projId, e.subId, e.partId, { status: targetStatus })
        )
      );

      recordUndo('parts-manager', {
        label: `Move "${p.name}" to ${targetStatus}`,
        undo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.before, 'update', {
                currentHasRequest: Boolean(e.after.requestedAt),
              })
            )
          );
        },
        redo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.after, 'update', {
                currentHasRequest: Boolean(e.before.requestedAt),
              })
            )
          );
        },
      });

      const isPurchaseOrOutsourcedRequest =
        targetStatus === 'Requested' &&
        (p.source === 'Purchased' || p.source === 'Outsourced');

      if (isPurchaseOrOutsourcedRequest) {
        const isFreeOutsourced = p.source === 'Outsourced' && !p.costsMoney;
        if (webhookOpts?.sendWebhook ?? true) {
          const pingResolved = resolveWebhookPingSelection(
            webhookSettings,
            webhookOpts?.pingSelection ??
              resolveDefaultWebhookSelection(
                webhookSettings,
                isFreeOutsourced ? 'free' : 'paid'
              )
          );
          const subLabel = p.sourceParts
            .map((ref) =>
              ref.assemblyNumber
                ? `${ref.subassemblyName} · ${ref.assemblyNumber}`
                : ref.subassemblyName
            )
            .filter(Boolean)
            .join(', ');
          const requestKind =
            p.source === 'Outsourced' ? 'outsourced' : 'purchase';
          const source = p.source === 'Outsourced' ? 'Outsourced' : 'Purchased';
          const costsMoney = p.source === 'Outsourced' ? p.costsMoney : true;
          const vendorOrMfg =
            p.source === 'Outsourced' ? p.manufacturer || '' : p.vendor || '';

          let filesUrl = '';
          let filesCount = 0;
          let bundleWarning = '';
          if (
            webhookOpts?.fileSelection?.enabled &&
            (p.attachedFiles || []).length > 0
          ) {
            try {
              const bundleRes = await createAndUploadRequestFilesBundle({
                projectId: projId,
                projectName: selectedProject.name,
                requestKind,
                createdByName:
                  user?.displayName || user?.email || 'Team Member',
                entries: [
                  {
                    partIds: p.sourceParts.map((s) => s.part.id),
                    partName: p.name,
                    partNumber: p.partNumber,
                    revision: p.type === 'Custom' ? p.revision : '',
                    partType: p.type,
                    status: 'Requested',
                    source,
                    costsMoney,
                    vendorOrManufacturer: vendorOrMfg,
                    subassemblyLabel: subLabel,
                    quantity: p.quantity,
                    sparesRequested: p.sparesRequested,
                    totalOrderQty: p.quantity + p.sparesRequested,
                    unitPrice: isFreeOutsourced ? null : p.price ?? null,
                    priority: p.priority,
                    vendorLink: isFreeOutsourced ? '' : p.vendorLink,
                    pictureUrl: p.pictureUrl || '',
                    notes: p.notes,
                    materialCategory: p.materialCategory,
                    materialName: p.materialName,
                    stockShape: p.stockShape,
                    dimensions: p.dimensions,
                    machines: p.machines,
                    drawingPdfs: getPartDrawingPdfs(p),
                    allAttachedFiles: p.attachedFiles || [],
                    sourceFiles: p.attachedFiles || [],
                    fileSelection: webhookOpts.fileSelection,
                  },
                ],
              });
              filesUrl = bundleRes.filesUrl;
              filesCount = bundleRes.filesCount;
            } catch (bundleErr) {
              bundleWarning =
                bundleErr instanceof Error
                  ? bundleErr.message
                  : 'Failed to prepare file download link.';
            }
          }

          const discordRes = await notifyDiscordPurchaseRequests({
            projectId: projId,
            projectName: selectedProject.name,
            requestKind,
            pingMode: pingResolved.pingMode,
            pingRoleId: pingResolved.pingRoleId,
            filesUrl,
            filesCount,
            items: [
              {
                partName: p.name,
                partNumber: p.partNumber,
                revision: p.type === 'Custom' ? p.revision : '',
                partType: p.type,
                status: 'Requested',
                subassemblyLabel: subLabel,
                source,
                costsMoney,
                vendorOrManufacturer: vendorOrMfg,
                quantity: p.quantity,
                sparesRequested: p.sparesRequested,
                unitPrice: isFreeOutsourced ? null : p.price ?? null,
                priority: p.priority,
                vendorLink: isFreeOutsourced ? '' : p.vendorLink,
                pictureUrl: p.pictureUrl || '',
                notes: p.notes,
                ...(source === 'Outsourced'
                  ? { materialSummary: formatWebhookMaterialSummary(p) }
                  : {}),
              },
            ],
          });
          if (discordRes.ok) {
            if (bundleWarning) {
              pushToast(
                'info',
                `Moved "${p.name}" to Requested and posted to Discord, but file download link failed: ${bundleWarning}`
              );
            } else {
              pushToast(
                'success',
                `Moved "${p.name}" to Requested and posted to Discord.`
              );
            }
          } else {
            pushToast(
              'info',
              `Moved "${p.name}" to Requested, but Discord post failed: ${
                discordRes.error || 'unknown error'
              }`
            );
          }
        } else {
          pushToast(
            'success',
            `Moved "${p.name}" to Requested (Discord webhook skipped).`
          );
        }
      } else {
        pushToast('success', `Moved "${p.name}" to ${targetStatus}.`);
      }
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to move part status.'
      );
    }
  };

  const handleKanbanDropStatus = async (
    p: AggregatedPart,
    targetStatus: PartStatus
  ) => {
    if (!editable || p.status === targetStatus) return;

    const allowedTargets = getAllowedPartsManagerTargets(p);
    if (!allowedTargets.includes(targetStatus)) {
      if (p.source === 'Inventory') {
        pushToast(
          'info',
          'In Parts Manager, Inventory parts can only request spares (drag to Requested).'
        );
      } else if (p.source === 'Outsourced' && !p.costsMoney) {
        pushToast(
          'info',
          'Free Outsourced parts in Parts Manager only move between Not Started, Requested, In-Progress, and Obtained.'
        );
      } else if (p.source === 'In-House') {
        pushToast(
          'info',
          'In Parts Manager, In-House parts can only be moved between Not Started and Requested. Use Machining Manager for shop-floor statuses.'
        );
      } else {
        pushToast(
          'info',
          'In Parts Manager, purchased parts in Shipping can be marked Obtained; otherwise use Spending Manager for Shipping, Obtained, or Denied.'
        );
      }
      return;
    }

    if (p.source === 'Inventory') {
      if (targetStatus === 'Requested') {
        setDetailModal({ type: 'request-more-spares', part: p });
        return;
      }
      if (
        targetStatus === 'Obtained' &&
        p.sparesRequested > 0 &&
        p.totalOrdered === 0
      ) {
        await handleUnsendRequest(p);
        return;
      }
      return;
    }

    if (
      targetStatus === 'Not Started' &&
      (p.status === 'Requested' || p.sparesRequested > 0)
    ) {
      await handleUnsendRequest(p);
      return;
    }

    const isPurchaseOrOutsourcedRequest =
      targetStatus === 'Requested' &&
      (p.source === 'Purchased' || p.source === 'Outsourced');

    if (isPurchaseOrOutsourcedRequest) {
      const isFreeOutsourced = p.source === 'Outsourced' && !p.costsMoney;
      setKanbanSendWebhook(true);
      setKanbanPingSelection(
        resolveDefaultWebhookSelection(
          webhookSettings,
          isFreeOutsourced ? 'free' : 'paid'
        )
      );
      setKanbanFileSelection(
        createDefaultPartFileSelection(p.attachedFiles || [], isFreeOutsourced)
      );
      setKanbanRequestPrompt({ part: p, targetStatus });
      return;
    }

    await executeKanbanDrop(p, targetStatus);
  };

  const renderKanban = (
    items: AggregatedPart[],
    statuses: PartStatus[],
    extraAction?: (p: AggregatedPart) => React.ReactNode
  ) => (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
      {statuses.map((st) => {
        const colItems = items.filter((i) => i.status === st);
        const canDropHere =
          editable &&
          draggedKanbanPart !== null &&
          getAllowedPartsManagerTargets(draggedKanbanPart).includes(st);
        const isDropTarget = canDropHere && dragOverStatus === st;
        return (
          <div
            key={st}
            onDragOver={(e) => {
              if (!editable || !draggedKanbanPart) return;
              if (!getAllowedPartsManagerTargets(draggedKanbanPart).includes(st)) {
                return;
              }
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverStatus !== st) setDragOverStatus(st);
            }}
            onDragLeave={(e) => {
              if (!editable) return;
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDragOverStatus((prev) => (prev === st ? null : prev));
              }
            }}
            onDrop={(e) => {
              if (!editable) return;
              e.preventDefault();
              const dropped = draggedKanbanPart;
              setDraggedKanbanPart(null);
              setDragOverStatus(null);
              if (dropped) {
                void handleKanbanDropStatus(dropped, st);
              }
            }}
            className={`rounded-xl border p-3 space-y-3 transition-colors ${
              isDropTarget
                ? 'border-red-500 ring-2 ring-red-500/30 bg-red-500/5 dark:bg-red-500/10'
                : 'border-zinc-200 dark:border-zinc-800 bg-zinc-100/60 dark:bg-[#0E0E12]'
            }`}
          >
            <div className="flex items-center justify-between px-1">
              <StatusLabel status={st} />
              <span className="text-xs font-mono-tabular text-zinc-500">
                {colItems.length}
              </span>
            </div>
            <div className="space-y-2.5 min-h-[48px]">
              {colItems.length === 0 ? (
                <div className="text-xs text-zinc-500 py-6 text-center">
                  {isDropTarget ? 'Drop to move here' : 'None'}
                </div>
              ) : (
                colItems.map((p) => {
                  const canDragCard =
                    editable && getAllowedPartsManagerTargets(p).length > 0;
                  const isBeingDragged =
                    canDragCard &&
                    draggedKanbanPart?.id === p.id &&
                    draggedKanbanPart?.subassemblyId === p.subassemblyId;
                  return (
                    <div
                      key={`${p.subassemblyId}-${p.id}`}
                      draggable={canDragCard}
                      onDragStart={(e) => {
                        if (!canDragCard) return;
                        setDraggedKanbanPart(p);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', p.id);
                      }}
                      onDragEnd={() => {
                        setDraggedKanbanPart(null);
                        setDragOverStatus(null);
                        setDragOverSubId(null);
                      }}
                      className={`rounded-lg border p-3 space-y-2 transition-all ${
                        canDragCard ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${isBeingDragged ? 'opacity-45 scale-[0.98]' : ''} ${
                        editable && bulkSelectMode && selectedPartIds.includes(p.id)
                          ? 'border-red-500 bg-red-500/5 dark:bg-red-500/10'
                          : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {canDragCard ? (
                            <GripVertical className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                          ) : null}
                          {editable && bulkSelectMode ? (
                            <input
                              type="checkbox"
                              aria-label={`Select ${p.name}`}
                              checked={selectedPartIds.includes(p.id)}
                              onChange={() => togglePartSelected(p.id)}
                              className="mt-0.5 rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer shrink-0"
                            />
                          ) : null}
                          <div className="min-w-0 space-y-1">
                            <div className="text-sm font-semibold truncate">
                              {p.name}
                            </div>
                            <div className="text-xs font-mono-tabular text-zinc-500">
                              {p.partNumber}
                              {p.type === 'Custom' && p.revision
                                ? ` · Rev ${p.revision}`
                                : ''}{' '}
                              · Qty {p.quantity}
                            </div>
                            {selectedSubId === 'main' ||
                            activeSubHasChildren ||
                            bomMode === 'structured' ? (
                              <SubassemblyLabels part={p} compact />
                            ) : null}
                          </div>
                        </div>
                        {p.type === 'Custom' &&
                        p.source === 'In-House' &&
                        (p.status === 'In-Progress' ||
                          Boolean(p.machiningNotes?.trim()) ||
                          (p.machinesUsed && p.machinesUsed.length > 0) ||
                          (p.totalMachined || 0) > 0) ? (
                          <button
                            type="button"
                            onClick={() =>
                              setDetailModal({
                                type: 'in-progress-details',
                                part: p,
                              })
                            }
                            title="View machinist progress & notes"
                            className="shrink-0 underline decoration-dotted underline-offset-4 decoration-amber-500/70 hover:opacity-80 cursor-pointer"
                          >
                            <StatusLabel status={p.status} />
                          </button>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                        <span className="truncate">
                          {p.source === 'In-House'
                            ? p.machines.join(', ') || 'In-House'
                            : p.type === 'COTS' ? (
                              <>
                                {renderVendorTrigger(p)}
                                {` · ${p.source}${
                                  p.sparesRequested > 0
                                    ? ` (${p.sparesRequested} spares req)`
                                    : ''
                                }`}
                              </>
                            ) : (
                              p.manufacturer
                            )}
                        </span>
                        {renderPriorityCell(p, true)}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setDetailModal({
                                type: 'history',
                                part: p,
                              })
                            }
                            title="Part Activity & Audit Log"
                            className="p-1.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDetailModal({
                                type: 'notes',
                                part: p,
                                canEdit: editable,
                              })
                            }
                            title={
                              p.notes?.trim() ? 'Notes attached' : 'Notes'
                            }
                            className={`p-1.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                              p.notes?.trim()
                                ? 'text-amber-500'
                                : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                            }`}
                          >
                            <StickyNote className="w-3.5 h-3.5" />
                          </button>
                          {editable || p.pictureUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setDetailModal({
                                  type: 'picture',
                                  part: p,
                                  canEdit: editable,
                                })
                              }
                              title={
                                p.pictureUrl
                                  ? 'View / Manage Part Picture'
                                  : 'Attach Part Picture'
                              }
                              className={`p-1.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                                p.pictureUrl
                                  ? 'text-red-500'
                                  : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                              }`}
                            >
                              <ImageIcon className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                          {p.type === 'Custom' ? (
                            <>
                              {(() => {
                                const pdfCount = getPartDrawingPdfs(p).length;
                                return (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDetailModal({
                                        type: 'drawing',
                                        part: p,
                                        canEdit: editable,
                                      })
                                    }
                                    title={
                                      pdfCount > 0
                                        ? `Drawing PDFs (${pdfCount})`
                                        : 'Drawing PDFs'
                                    }
                                    className={`inline-flex items-center gap-0.5 p-1.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                                      pdfCount > 0
                                        ? 'text-red-500'
                                        : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                                    }`}
                                  >
                                    <FileText className="w-3.5 h-3.5" />
                                    {pdfCount > 0 ? (
                                      <span className="text-[10px] font-mono-tabular font-bold">
                                        {pdfCount}
                                      </span>
                                    ) : null}
                                  </button>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() =>
                                  setDetailModal({
                                    type: 'files',
                                    part: p,
                                    canEdit: editable,
                                  })
                                }
                                title={
                                  p.attachedFiles.length > 0
                                    ? `Files (${p.attachedFiles.length})`
                                    : 'Files'
                                }
                                className={`inline-flex items-center gap-0.5 p-1.5 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                                  p.attachedFiles.length > 0
                                    ? 'text-red-500'
                                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                                }`}
                              >
                                <Paperclip className="w-3.5 h-3.5" />
                                {p.attachedFiles.length > 0 ? (
                                  <span className="text-[10px] font-mono-tabular font-bold">
                                    {p.attachedFiles.length}
                                  </span>
                                ) : null}
                              </button>
                            </>
                          ) : null}
                        </div>
                        {extraAction ? extraAction(p) : null}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderVendorTrigger = (p: AggregatedPart) => {
    const label = p.vendor || '—';
    if (!editable && !p.vendorLink) {
      return <span>{label}</span>;
    }
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setDetailModal({
            type: 'vendor-link',
            part: p,
            canEdit: editable,
          });
        }}
        title={
          editable
            ? p.vendorLink
              ? `Edit vendor link (${p.vendorLink})`
              : 'Add vendor link'
            : 'View vendor link'
        }
        className="inline-flex items-center gap-1 text-left underline decoration-dotted underline-offset-4 hover:text-red-500 transition-colors"
      >
        <span>{label}</span>
        {p.vendorLink ? (
          <ExternalLink className="w-3 h-3 text-red-500 shrink-0" />
        ) : null}
      </button>
    );
  };

  const renderMaterialOrVendorCell = (p: AggregatedPart) => {
    if (p.type === 'COTS') {
      return renderVendorTrigger(p);
    }
    return (
      <button
        type="button"
        onClick={() => setDetailModal({ type: 'material', part: p })}
        className="text-left underline decoration-dotted underline-offset-4 hover:text-red-500 transition-colors"
      >
        {p.materialName || '—'}
      </button>
    );
  };

  const renderSourceCell = (p: AggregatedPart) => {
    if (p.source === 'In-House') {
      return (
        <button
          type="button"
          onClick={() => setDetailModal({ type: 'machines', part: p })}
          className="underline decoration-dotted underline-offset-4 hover:text-red-500 transition-colors whitespace-nowrap"
        >
          In-House
        </button>
      );
    }
    if (p.source === 'Outsourced') {
      return (
        <button
          type="button"
          onClick={() => setDetailModal({ type: 'manufacturer', part: p })}
          className="underline decoration-dotted underline-offset-4 hover:text-red-500 transition-colors whitespace-nowrap"
        >
          Outsourced
        </button>
      );
    }
    return <span className="whitespace-nowrap">{p.source}</span>;
  };

  const renderStatusCell = (p: AggregatedPart) => {
    const hasMachiningDetails =
      p.type === 'Custom' &&
      p.source === 'In-House' &&
      (p.status === 'In-Progress' ||
        Boolean(p.machiningNotes?.trim()) ||
        (p.machinesUsed && p.machinesUsed.length > 0) ||
        (p.totalMachined || 0) > 0);

    if (hasMachiningDetails) {
      return (
        <button
          type="button"
          onClick={() =>
            setDetailModal({ type: 'in-progress-details', part: p })
          }
          title={
            p.machiningNotes?.trim()
              ? 'View machinist progress & notes'
              : 'View what has been done by the machinist'
          }
          className="inline-flex items-center gap-1.5 underline decoration-dotted underline-offset-4 decoration-amber-500/70 hover:opacity-80 transition-opacity cursor-pointer"
        >
          <StatusLabel status={p.status} />
          {p.machiningNotes?.trim() ? (
            <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
              Notes
            </span>
          ) : null}
        </button>
      );
    }
    if (editable && p.source === 'Purchased' && p.status === 'Shipping') {
      return (
        <CustomSelect
          ariaLabel={`Status for ${p.name}`}
          value={p.status}
          onChange={(val) =>
            void handleOutsourcedStatusChange(p, val as PartStatus)
          }
          size="xs"
          className="bg-white dark:bg-[#09090B]"
          options={[
            { value: 'Shipping', label: 'Shipping' },
            { value: 'Obtained', label: 'Obtained' },
          ]}
        />
      );
    }
    return <StatusLabel status={p.status} />;
  };

  const renderActivityButton = (p: AggregatedPart) => (
    <button
      type="button"
      onClick={() => setDetailModal({ type: 'history', part: p })}
      title="View Part Activity & Audit Log"
      className="p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
    >
      <History className="w-4 h-4" />
    </button>
  );

  const handlePriorityChange = async (
    p: AggregatedPart,
    nextPriority: PartPriority
  ) => {
    const projId = selectedProject.id;
    const entries = p.sourceParts.map((ref) => ({
      subId: ref.subassemblyId,
      partId: ref.part.id,
      before: { ...ref.part },
      after: computeNextPartSnapshot(ref.part, { priority: nextPriority }),
    }));
    try {
      await Promise.all(
        entries.map((e) =>
          updatePart(projId, e.subId, e.partId, {
            priority: nextPriority,
          })
        )
      );
      recordUndo('parts-manager', {
        label: `Change priority for "${p.name}"`,
        undo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.before, 'update', {
                currentHasRequest: Boolean(e.after.requestedAt),
              })
            )
          );
        },
        redo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.after, 'update', {
                currentHasRequest: Boolean(e.before.requestedAt),
              })
            )
          );
        },
      });
      pushToast('success', `Updated priority for "${p.name}" to ${nextPriority}.`);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to update priority.'
      );
    }
  };

  const getSubassemblyDisplayLabel = (targetSubId: string): string => {
    if (!selectedProject) return targetSubId;
    if (targetSubId === MAIN_BOM_SUBASSEMBLY_ID || targetSubId === 'main') {
      return formatMainBomLabel(selectedProject);
    }
    const subObj = subassemblies.find((s) => s.id === targetSubId);
    return subObj
      ? subObj.assemblyNumber
        ? `${subObj.name} · ${subObj.assemblyNumber}`
        : subObj.name
      : targetSubId;
  };

  const clearPartDragState = () => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    dragPartIdsRef.current = null;
    setDragPartIds(null);
    setDragOverSubId(null);
    setDraggedKanbanPart(null);
  };

  const getDraggedPartIds = (e?: React.DragEvent): string[] | null => {
    if (dragPartIdsRef.current && dragPartIdsRef.current.length > 0) {
      return dragPartIdsRef.current;
    }
    if (dragPartIds && dragPartIds.length > 0) return dragPartIds;
    if (draggedKanbanPart && draggedKanbanPart.sourceParts.length > 0) {
      return draggedKanbanPart.sourceParts.map((sp) => sp.part.id);
    }
    if (e) {
      try {
        const raw = e.dataTransfer.getData('application/x-scratchpad-parts');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.filter((x): x is string => typeof x === 'string');
          }
        }
      } catch {
        // Ignore malformed drag payload
      }
    }
    return null;
  };

  const resolveOrderedRawDraggedParts = (rawIds: string[]): Part[] => {
    const uniqueIds = Array.from(new Set(rawIds));
    const idSet = new Set(uniqueIds);
    const ordered: Part[] = [];
    const seen = new Set<string>();
    for (const agg of currentTabParts) {
      for (const ref of agg.sourceParts) {
        if (idSet.has(ref.part.id) && !seen.has(ref.part.id)) {
          seen.add(ref.part.id);
          ordered.push(ref.part);
        }
      }
    }
    for (const id of uniqueIds) {
      if (!seen.has(id)) {
        const found = rawPartsById.get(id);
        if (found) {
          seen.add(id);
          ordered.push(found);
        }
      }
    }
    return ordered;
  };

  const executeMovePartsToSubassembly = async (
    rawIds: string[],
    targetSubId: string,
    options?: { clearBulkSelection?: boolean }
  ) => {
    if (!editable || !selectedProject) return;
    const ordered = resolveOrderedRawDraggedParts(rawIds);
    const movable = ordered.filter((part) => part.subassemblyId !== targetSubId);
    if (movable.length === 0) {
      pushToast(
        'info',
        `Selected part${ordered.length === 1 ? ' is' : 's are'} already in ${getSubassemblyDisplayLabel(targetSubId)}.`
      );
      return;
    }

    const baseOrder =
      (partsBySub[targetSubId] || []).reduce(
        (max, item) => Math.max(max, item.sortOrder ?? 0),
        0
      ) + 10;

    const updates = movable.map((part, idx) => ({
      partId: part.id,
      subassemblyId: targetSubId,
      sortOrder: baseOrder + idx * 10,
    }));

    const beforeSnapshots = movable.map((part) => ({
      partId: part.id,
      subassemblyId: part.subassemblyId,
      sortOrder: part.sortOrder ?? 0,
    }));

    const targetLabel = getSubassemblyDisplayLabel(targetSubId);
    const projId = selectedProject.id;

    try {
      await moveAndReorderParts(projId, updates, {
        targetName:
          movable.length === 1
            ? `${movable[0].partNumber} · ${movable[0].name}`
            : `${movable.length} parts`,
        activitySummary: `Moved ${
          movable.length === 1 ? 'part' : `${movable.length} parts`
        } to ${targetLabel}`,
      });

      recordUndo('parts-manager', {
        label: `Move ${movable.length === 1 ? `"${movable[0].name}"` : `${movable.length} parts`} to ${targetLabel}`,
        undo: async () => {
          await moveAndReorderParts(projId, beforeSnapshots, { silent: true });
        },
        redo: async () => {
          await moveAndReorderParts(projId, updates, { silent: true });
        },
      });

      pushToast(
        'success',
        `Moved ${movable.length} part${movable.length === 1 ? '' : 's'} to ${targetLabel}.`
      );

      if (options?.clearBulkSelection) {
        setSelectedPartIds([]);
        setBulkSelectMode(false);
      }
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to move parts.'
      );
    }
  };

  const handleExportBom = async (
    mode: 'csv-current' | 'csv-full' | 'tsv-copy'
  ) => {
    setExportMenuOpen(false);
    if (!selectedProject) return;
    const isFullScope = mode === 'csv-full';
    const exportTab: ProjectTab = isFullScope ? 'bom' : activeTab;
    const flattenedParts = isFullScope
      ? buildFlattenedScopeParts(
          allParts,
          subassemblies,
          selectedSubId,
          selectedProject
        )
      : currentTabParts;

    const table = buildBomExportTable({
      tab: exportTab,
      bomMode,
      flattenedParts,
      structuredRoot,
      partMatchesFilter: isFullScope ? undefined : partMatchesActiveTab,
      includeSubassemblyCol:
        selectedSubId === 'main' || activeSubHasChildren,
    });

    if (table.rows.length === 0) {
      pushToast('info', 'No parts in the selected BOM view to export.');
      return;
    }

    if (mode === 'tsv-copy') {
      const tsv = serializeBomTsv(table);
      try {
        await navigator.clipboard.writeText(tsv);
        pushToast(
          'success',
          `Copied ${table.rows.length} row${table.rows.length === 1 ? '' : 's'} for Sheets / Excel.`
        );
      } catch {
        const ta = document.createElement('textarea');
        ta.value = tsv;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          pushToast(
            'success',
            `Copied ${table.rows.length} row${table.rows.length === 1 ? '' : 's'} for Sheets / Excel.`
          );
        } catch {
          pushToast('error', 'Clipboard access was blocked by the browser.');
        } finally {
          document.body.removeChild(ta);
        }
      }
      return;
    }

    const csv = serializeBomCsv(table);
    const filename = buildBomExportFilename({
      project: selectedProject,
      selectedSubId,
      subassemblies,
      tab: exportTab,
      bomMode,
      fullScope: isFullScope,
    });
    triggerCsvDownload(filename, csv);
    pushToast(
      'success',
      `Exported ${table.rows.length} row${table.rows.length === 1 ? '' : 's'} to CSV.`
    );
  };

  const renderPriorityCell = (p: AggregatedPart, compact = false) => {
    if (!editable) {
      return <PriorityLabel priority={p.priority} />;
    }
    const colorClass =
      p.priority === 'Critical Priority'
        ? 'text-red-600 dark:text-red-400 border-red-500/40'
        : p.priority === 'High Priority'
        ? 'text-amber-600 dark:text-amber-400 border-amber-500/40'
        : p.priority === 'Regular Priority'
        ? 'text-sky-600 dark:text-sky-400 border-sky-500/30'
        : 'text-zinc-500 dark:text-zinc-400 border-zinc-300 dark:border-zinc-700';

    return (
      <CustomSelect
        ariaLabel={`Priority for ${p.name}`}
        value={p.priority}
        onChange={(val) => void handlePriorityChange(p, val as PartPriority)}
        size={compact ? 'xs' : 'sm'}
        toneClassName={`bg-white dark:bg-[#09090B] font-semibold ${colorClass}`}
        options={PRIORITIES.map((pr) => ({ value: pr, label: pr }))}
      />
    );
  };

  const handleUnsendRequest = async (p: AggregatedPart) => {
    const nextStatus: PartStatus =
      p.source === 'Inventory' ? 'Obtained' : 'Not Started';
    const projId = selectedProject.id;
    const entries = p.sourceParts.map((ref) => ({
      subId: ref.subassemblyId,
      partId: ref.part.id,
      before: { ...ref.part },
      after: computeNextPartSnapshot(ref.part, {
        status: nextStatus,
        sparesRequested: 0,
      }),
    }));
    try {
      await Promise.all(
        entries.map((e) =>
          updatePart(projId, e.subId, e.partId, {
            status: nextStatus,
            sparesRequested: 0,
          })
        )
      );
      recordUndo('parts-manager', {
        label: `Unsend request for "${p.name}"`,
        undo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.before, 'update', {
                currentHasRequest: Boolean(e.after.requestedAt),
              })
            )
          );
        },
        redo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.after, 'update', {
                currentHasRequest: Boolean(e.before.requestedAt),
              })
            )
          );
        },
      });
      pushToast('info', `Request unsent for "${p.name}".`);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to unsend request.'
      );
    }
  };

  const handleOutsourcedStatusChange = async (
    p: AggregatedPart,
    next: PartStatus
  ) => {
    const projId = selectedProject.id;
    const entries = p.sourceParts.map((ref) => ({
      subId: ref.subassemblyId,
      partId: ref.part.id,
      before: { ...ref.part },
      after: computeNextPartSnapshot(ref.part, { status: next }),
    }));
    try {
      await Promise.all(
        entries.map((e) =>
          updatePart(projId, e.subId, e.partId, { status: next })
        )
      );
      recordUndo('parts-manager', {
        label: `Change status for "${p.name}"`,
        undo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.before, 'update', {
                currentHasRequest: Boolean(e.after.requestedAt),
              })
            )
          );
        },
        redo: async () => {
          await Promise.all(
            entries.map((e) =>
              restorePartSnapshot(projId, e.subId, e.partId, e.after, 'update', {
                currentHasRequest: Boolean(e.before.requestedAt),
              })
            )
          );
        },
      });
      pushToast('success', `Updated status for "${p.name}" to ${next}.`);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to update status.'
      );
    }
  };

  const renderRequestOrUnsendAction = (
    p: AggregatedPart,
    modalType: 'request-in-house' | 'request-purchased' | 'request-outsourced',
    compact = false
  ) => {
    const isPendingInventorySpares =
      p.source === 'Inventory' &&
      p.sparesRequested > 0 &&
      p.totalOrdered === 0 &&
      (p.status === 'Obtained' || p.status === 'Requested');

    if (p.status === 'Requested' || isPendingInventorySpares) {
      return (
        <button
          type="button"
          onClick={() => void handleUnsendRequest(p)}
          title={
            isPendingInventorySpares
              ? 'Withdraw spare purchase request'
              : 'Withdraw request back to Not Started'
          }
          className={`inline-flex items-center gap-1 rounded-lg border border-amber-500/60 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 font-semibold whitespace-nowrap transition-all active:scale-[0.98] ${
            compact ? 'px-2.5 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
          }`}
        >
          <Undo2 className="w-3 h-3" />
          <span>Unsend</span>
        </button>
      );
    }

    if (p.source === 'Inventory') {
      if (
        p.status === 'Obtained' ||
        p.status === 'Not Started' ||
        p.status === 'Denied'
      ) {
        return (
          <button
            type="button"
            onClick={() =>
              setDetailModal({ type: 'request-more-spares', part: p })
            }
            className={`inline-flex items-center gap-1 rounded-lg border border-red-600 text-red-600 dark:text-red-400 hover:bg-red-600/10 font-semibold whitespace-nowrap transition-all active:scale-[0.98] ${
              compact ? 'px-2.5 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
            }`}
          >
            <Send className="w-3 h-3" />
            <span>Request Spares</span>
          </button>
        );
      }
      if (compact) return null;
      return (
        <span className="inline-flex items-center px-2 py-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500 whitespace-nowrap">
          {p.status}
        </span>
      );
    }

    if (p.source === 'Purchased' && p.status === 'Shipping') {
      return (
        <button
          type="button"
          onClick={() => void handleOutsourcedStatusChange(p, 'Obtained')}
          title="Mark this shipping purchased part as Obtained"
          className={`inline-flex items-center gap-1 rounded-lg border border-emerald-500/60 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-semibold whitespace-nowrap transition-all active:scale-[0.98] ${
            compact ? 'px-2.5 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
          }`}
        >
          <CheckCircle2 className="w-3 h-3" />
          <span>Mark Obtained</span>
        </button>
      );
    }

    if (p.status === 'Not Started' || p.status === 'Denied') {
      return (
        <button
          type="button"
          onClick={() => setDetailModal({ type: modalType, part: p })}
          className={`inline-flex items-center gap-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold whitespace-nowrap transition-all active:scale-[0.98] ${
            compact ? 'px-2.5 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
          }`}
        >
          <Send className="w-3 h-3" />
          <span>Request</span>
        </button>
      );
    }

    if (compact) return null;

    return (
      <span className="inline-flex items-center px-2 py-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500 whitespace-nowrap">
        {p.status}
      </span>
    );
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6 items-start">
      {sidebar.collapsed ? (
        <CollapsedAssemblyRail
          onExpand={sidebar.expand}
          label="Assemblies"
          sticky={true}
        />
      ) : null}

      {/* Left Sidebar: Project + Subassemblies */}
      <aside
        style={
          sidebar.collapsed
            ? undefined
            : ({
                '--assembly-sidebar-w': `${sidebar.width}px`,
              } as React.CSSProperties)
        }
        className={
          sidebar.collapsed
            ? 'w-full lg:hidden shrink-0 space-y-4'
            : 'relative w-full lg:w-[var(--assembly-sidebar-w)] shrink-0 space-y-4'
        }
      >
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectProject(null)}
              className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline truncate"
            >
              ← All Projects
            </button>
            <div className="flex items-center gap-1.5 shrink-0">
              {editable ? (
                <>
                  <button
                    type="button"
                    onClick={() => openEditProjectModal(selectedProject)}
                    title="Edit Project (name, description, password, picture)"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 hover:border-red-500 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 hover:text-red-500"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteProject(selectedProject)}
                    title="Delete Project"
                    className="p-1 rounded border border-zinc-200 dark:border-zinc-700 hover:border-red-500 text-zinc-500 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              ) : (
                <span className="text-[11px] font-medium text-zinc-500">
                  Viewer
                </span>
              )}
              <CollapseSidebarButton onCollapse={sidebar.collapse} />
            </div>
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-white leading-tight">
              {selectedProject.name}
            </h1>
            {selectedProject.description ? (
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {selectedProject.description}
              </p>
            ) : null}
          </div>

          <div className="space-y-1 pt-2 border-t border-zinc-200 dark:border-zinc-800">
            <div
              onDragOver={(e) => {
                if (!editable) return;
                const ids = getDraggedPartIds(e);
                if (!ids || ids.length === 0) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverSubId !== MAIN_BOM_SUBASSEMBLY_ID) {
                  setDragOverSubId(MAIN_BOM_SUBASSEMBLY_ID);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDragOverSubId((prev) =>
                    prev === MAIN_BOM_SUBASSEMBLY_ID ? null : prev
                  );
                }
              }}
              onDrop={(e) => {
                if (!editable) return;
                e.preventDefault();
                const ids = getDraggedPartIds(e);
                clearPartDragState();
                if (ids && ids.length > 0) {
                  void executeMovePartsToSubassembly(
                    ids,
                    MAIN_BOM_SUBASSEMBLY_ID
                  );
                }
              }}
              className={`flex items-center gap-1 rounded-lg transition-all ${
                dragOverSubId === MAIN_BOM_SUBASSEMBLY_ID
                  ? 'ring-2 ring-red-500 bg-red-500/10'
                  : ''
              }`}
            >
              <button
                type="button"
                onClick={() => setSelectedSubId('main')}
                className={`flex-1 min-w-0 flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  selectedSubId === 'main'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <span className="truncate">{formatMainBomLabel(selectedProject)}</span>
                <span className="font-mono-tabular opacity-80 ml-2 shrink-0">
                  {buildFlattenedMainParts(allParts, subassemblies, selectedProject).length}
                </span>
              </button>
              {editable || (selectedProject.mainBomDrawingPdfs?.length || 0) > 0 ? (
                <button
                  type="button"
                  onClick={() => setAssemblyDrawingsTarget({ kind: 'main' })}
                  title={`Assembly Drawing PDFs (${selectedProject.mainBomDrawingPdfs?.length || 0})`}
                  className={`inline-flex items-center gap-0.5 p-1.5 rounded shrink-0 ${
                    (selectedProject.mainBomDrawingPdfs?.length || 0) > 0
                      ? 'text-red-500 hover:bg-red-500/10'
                      : 'text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  {(selectedProject.mainBomDrawingPdfs?.length || 0) > 0 ? (
                    <span className="text-[10px] font-mono-tabular font-bold">
                      {selectedProject.mainBomDrawingPdfs?.length}
                    </span>
                  ) : null}
                </button>
              ) : null}
              {editable ? (
                <button
                  type="button"
                  onClick={openEditMainBomModal}
                  title="Edit Main BOM (name, assembly #, description)"
                  className="p-1.5 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>

            <div className="pt-2 pb-1 px-1 flex items-center justify-between text-[11px] font-semibold text-zinc-500">
              <span>Subassemblies ({subassemblies.length})</span>
              {editable ? (
                <button
                  type="button"
                  onClick={() =>
                    openCreateSubassemblyModal(
                      selectedSubId !== 'main' ? selectedSubId : ''
                    )
                  }
                  className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New</span>
                </button>
              ) : null}
            </div>

            {(() => {
              const subMap = new Map(subassemblies.map((s) => [s.id, s]));
              const sidebarIndentClasses = [
                'pl-0',
                'pl-3',
                'pl-6',
                'pl-9',
                'pl-12',
              ];
              return subTreeList
                .filter((item) => {
                  let curParent = item.parentId;
                  const seen = new Set<string>();
                  while (curParent && !seen.has(curParent)) {
                    seen.add(curParent);
                    if (collapsedTreeIds[curParent]) return false;
                    const pSub = subMap.get(curParent);
                    curParent = pSub?.parentSubassemblyId || '';
                  }
                  return true;
                })
                .map((item) => {
                  const sub = item.subassembly;
                  const descIds = getDescendantSubassemblyIds(sub.id, subassemblies);
                  const count = descIds.reduce(
                    (sum, id) => sum + (partsBySub[id]?.length || 0),
                    0
                  );
                  const active = selectedSubId === sub.id;
                  const hasChildren = item.childrenIds.length > 0;
                  const isCollapsed = Boolean(collapsedTreeIds[sub.id]);
                  const pdfCount = sub.drawingPdfs?.length || 0;
                  const indentCls =
                    sidebarIndentClasses[
                      Math.min(item.depth, sidebarIndentClasses.length - 1)
                    ];
                  return (
                    <div
                      key={sub.id}
                      onDragOver={(e) => {
                        if (!editable) return;
                        const ids = getDraggedPartIds(e);
                        if (!ids || ids.length === 0) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverSubId !== sub.id) {
                          setDragOverSubId(sub.id);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                          setDragOverSubId((prev) =>
                            prev === sub.id ? null : prev
                          );
                        }
                      }}
                      onDrop={(e) => {
                        if (!editable) return;
                        e.preventDefault();
                        const ids = getDraggedPartIds(e);
                        clearPartDragState();
                        if (ids && ids.length > 0) {
                          void executeMovePartsToSubassembly(ids, sub.id);
                        }
                      }}
                      className={`flex items-center gap-0.5 rounded-lg transition-all ${indentCls} ${
                        dragOverSubId === sub.id
                          ? 'ring-2 ring-red-500 bg-red-500/10'
                          : ''
                      }`}
                    >
                      {hasChildren ? (
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedTreeIds((prev) => ({
                              ...prev,
                              [sub.id]: !prev[sub.id],
                            }))
                          }
                          title={isCollapsed ? 'Expand child subassemblies' : 'Collapse child subassemblies'}
                          className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white shrink-0"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      ) : item.depth > 0 ? (
                        <span className="w-5 text-center text-[10px] text-zinc-400 shrink-0 select-none">
                          └
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setSelectedSubId(sub.id)}
                        className={`flex-1 min-w-0 flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                          active
                            ? 'bg-red-600 text-white font-semibold'
                            : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                        }`}
                      >
                        <span className="truncate">
                          {sub.assemblyNumber
                            ? `${sub.name} · ${sub.assemblyNumber}`
                            : sub.name}
                        </span>
                        <span className="font-mono-tabular opacity-75 ml-1.5 shrink-0">
                          {count}
                        </span>
                      </button>
                      {editable || pdfCount > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setAssemblyDrawingsTarget({
                              kind: 'subassembly',
                              subId: sub.id,
                            })
                          }
                          title={`Assembly Drawing PDFs (${pdfCount})`}
                          className={`inline-flex items-center gap-0.5 p-1 rounded shrink-0 ${
                            pdfCount > 0
                              ? 'text-red-500 hover:bg-red-500/10'
                              : 'text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                          }`}
                        >
                          <FileText className="w-3.5 h-3.5" />
                          {pdfCount > 0 ? (
                            <span className="text-[10px] font-mono-tabular font-bold">
                              {pdfCount}
                            </span>
                          ) : null}
                        </button>
                      ) : null}
                      {editable ? (
                        <>
                          <button
                            type="button"
                            onClick={() => openCreateSubassemblyModal(sub.id)}
                            title="Add nested subassembly inside this subassembly"
                            className="p-1 rounded text-zinc-400 hover:text-red-500 shrink-0"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditSubassemblyModal(sub)}
                            title="Edit subassembly"
                            className="p-1 rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white shrink-0"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSubassembly(sub)}
                            title="Delete subassembly"
                            className="p-1 rounded text-zinc-400 hover:text-red-500 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : null}
                    </div>
                  );
                });
            })()}
          </div>

          {editable ? (
            <button
              type="button"
              onClick={() =>
                openCreateSubassemblyModal(
                  selectedSubId !== 'main' ? selectedSubId : ''
                )
              }
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:border-red-500 text-xs font-semibold transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-red-500" />
              <span>Create Subassembly</span>
            </button>
          ) : null}
        </div>
        {!sidebar.collapsed ? (
          <AssemblySidebarResizeHandle
            isDragging={sidebar.isDragging}
            width={sidebar.width}
            minWidth={sidebar.minWidth}
            maxWidth={sidebar.maxWidth}
            onPointerDown={sidebar.startResize}
            onDoubleClick={sidebar.resetWidth}
            onKeyDown={sidebar.handleResizeKeyDown}
          />
        ) : null}
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 space-y-4">
        {/* Top Context Header + Actions */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            {breadcrumbChain.length > 0 ? (
              <nav
                aria-label="Assembly breadcrumb"
                className="flex flex-wrap items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400"
              >
                <button
                  type="button"
                  onClick={() => setSelectedSubId('main')}
                  className="hover:text-red-600 dark:hover:text-red-400 font-medium hover:underline"
                >
                  {formatMainBomLabel(selectedProject)}
                </button>
                {breadcrumbChain.map((crumb, idx) => {
                  const isLast = idx === breadcrumbChain.length - 1;
                  return (
                    <React.Fragment key={crumb.id}>
                      <ChevronRight className="w-3 h-3 shrink-0" />
                      {isLast ? (
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {crumb.assemblyNumber
                            ? `${crumb.name} · ${crumb.assemblyNumber}`
                            : crumb.name}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSelectedSubId(crumb.id)}
                          className="hover:text-red-600 dark:hover:text-red-400 font-medium hover:underline"
                        >
                          {crumb.assemblyNumber
                            ? `${crumb.name} · ${crumb.assemblyNumber}`
                            : crumb.name}
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </nav>
            ) : null}

            {(() => {
              const activePdfCount =
                selectedSubId === 'main'
                  ? selectedProject.mainBomDrawingPdfs?.length || 0
                  : activeSubassembly?.drawingPdfs?.length || 0;
              const activeDesc =
                selectedSubId === 'main'
                  ? selectedProject.mainBomDescription?.trim() || ''
                  : activeSubassembly?.description?.trim() || '';
              return (
                <>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-white">
                      {selectedSubId === 'main'
                        ? formatMainBomLabel(selectedProject)
                        : `${activeSubassembly?.name ?? ''}${
                            activeSubassembly?.assemblyNumber
                              ? ` — ${activeSubassembly.assemblyNumber}`
                              : ''
                          }`}
                    </h2>
                    {editable && selectedSubId === 'main' ? (
                      <button
                        type="button"
                        onClick={openEditMainBomModal}
                        title="Edit Main BOM (name, assembly #, description)"
                        className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-zinc-500 hover:text-red-500 hover:border-red-500/60"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                    {editable && selectedSubId !== 'main' && activeSubassembly ? (
                      <button
                        type="button"
                        onClick={() => openEditSubassemblyModal(activeSubassembly)}
                        title="Edit subassembly details & description"
                        className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-zinc-500 hover:text-red-500 hover:border-red-500/60"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                    {editable || activePdfCount > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setAssemblyDrawingsTarget(
                            selectedSubId === 'main'
                              ? { kind: 'main' }
                              : { kind: 'subassembly', subId: selectedSubId }
                          )
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                          activePdfCount > 0
                            ? 'border-red-500/40 bg-red-600/10 text-red-600 dark:text-red-400 hover:border-red-500'
                            : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-zinc-600 dark:text-zinc-300 hover:border-red-500'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>
                          {activePdfCount > 0
                            ? `Drawings (${activePdfCount})`
                            : 'Attach Drawings'}
                        </span>
                      </button>
                    ) : null}
                  </div>
                  {activeDesc ? (
                    <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap max-w-3xl">
                      {activeDesc}
                    </p>
                  ) : null}
                </>
              );
            })()}
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {bomMode === 'flattened'
                ? selectedSubId === 'main'
                  ? 'Flattened BOM combines identical parts across the Main BOM and all subassemblies and sums quantities.'
                  : activeSubHasChildren
                  ? 'Flattened view combines identical parts across this subassembly and its nested child subassemblies.'
                  : 'Subassembly parts workspace (flattened quantities).'
                : 'Structured view groups direct parts and nested child subassemblies in hierarchy.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editable ? <UndoRedoButtons scope="parts-manager" /> : null}
            {editable ? (
              <button
                type="button"
                onClick={refresh}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-semibold hover:border-zinc-400 transition-all active:scale-[0.98]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reload</span>
              </button>
            ) : null}

            {editable ? (
              <button
                type="button"
                onClick={() => {
                  setEditingPart(null);
                  setWizardTargetSubId(
                    selectedSubId === 'main'
                      ? MAIN_BOM_SUBASSEMBLY_ID
                      : selectedSubId
                  );
                  setWizardOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold transition-all active:scale-[0.98]"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {selectedSubId === 'main'
                    ? `Add Part to ${getMainBomName(selectedProject)}`
                    : 'Add Parts'}
                </span>
              </button>
            ) : null}
          </div>
        </div>

        {/* 5 Tabs — single-line horizontal scroll on mobile, wrapped on md+ */}
        <div className="flex flex-nowrap overflow-x-auto md:flex-wrap md:overflow-visible items-center gap-1 p-1 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#131317] [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(
            [
              ['bom', 'BOM Table'],
              ['in-house', 'In-House Parts'],
              ['purchased', 'Purchased Parts'],
              ['outsourced', 'Outsourced Parts'],
              ['spares', 'Spare Parts'],
            ] as Array<[ProjectTab, string]>
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              onClick={() => {
                setActiveTab(tabKey);
              }}
              className={`min-h-[40px] sm:min-h-0 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-all ${
                activeTab === tabKey
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Search + Filter Toolbar */}
        <div className="flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2.5 md:gap-3">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-2.5 flex-1 min-w-0 md:min-w-[240px]">
            <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search part name, number, material, vendor..."
                className="w-full min-h-[42px] sm:min-h-0 pl-9 pr-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-sm sm:text-xs"
              />
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 sm:gap-2.5">
              {editable ? (
                <button
                  type="button"
                  onClick={() => {
                    setBulkSelectMode((prev) => {
                      const next = !prev;
                      if (!next) setSelectedPartIds([]);
                      return next;
                    });
                  }}
                  className={`min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                    bulkSelectMode
                      ? 'border-red-600 bg-red-600 text-white'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-zinc-700 dark:text-zinc-200 hover:border-red-500'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                  <span>{bulkSelectMode ? 'Done Selecting' : 'Select Multi'}</span>
                </button>
              ) : null}

              {editable &&
              (activeTab === 'purchased' || activeTab === 'outsourced') ? (
                <button
                  type="button"
                  disabled={bulkRequestCandidates.length === 0}
                  onClick={() => setBulkRequestOpen(true)}
                  title={
                    bulkRequestCandidates.length === 0
                      ? 'No Not Started or Denied parts available to bulk request'
                      : `Bulk request ${bulkRequestCandidates.length} ${
                          activeTab === 'outsourced' ? 'outsourced' : 'purchased'
                        } part${
                          bulkRequestCandidates.length === 1 ? '' : 's'
                        } with one webhook`
                  }
                  className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:hover:bg-red-600 text-white text-xs font-semibold transition-all active:scale-[0.98] whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 shrink-0" />
                  <span>Bulk Request ({bulkRequestCandidates.length})</span>
                </button>
              ) : null}

              {activeTab === 'bom' || activeTab === 'spares' ? (
                <>
                  <CustomSelect
                    ariaLabel="Filter by part type"
                    value={typeFilter}
                    onChange={(val) =>
                      setTypeFilter(val as 'ALL' | 'Custom' | 'COTS')
                    }
                    surface="card"
                    size="sm"
                    className="w-full sm:w-auto"
                    options={[
                      { value: 'ALL', label: 'All Types' },
                      { value: 'Custom', label: 'Custom' },
                      { value: 'COTS', label: 'COTS' },
                    ]}
                  />
                  <CustomSelect
                    ariaLabel="Filter by source"
                    value={sourceFilter}
                    onChange={(val) =>
                      setSourceFilter(
                        val as
                          | 'ALL'
                          | 'In-House'
                          | 'Outsourced'
                          | 'Purchased'
                          | 'Inventory'
                      )
                    }
                    surface="card"
                    size="sm"
                    className="w-full sm:w-auto"
                    options={[
                      { value: 'ALL', label: 'All Sources' },
                      { value: 'In-House', label: 'In-House' },
                      { value: 'Outsourced', label: 'Outsourced' },
                      { value: 'Purchased', label: 'Purchased' },
                      { value: 'Inventory', label: 'Inventory' },
                    ]}
                  />
                </>
              ) : null}

              <CustomSelect
                ariaLabel={attributeFilterMeta.ariaLabel}
                value={attributeFilter}
                onChange={setAttributeFilter}
                surface="card"
                size="sm"
                className="w-full sm:w-auto"
                options={attributeFilterMeta.options}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]">
              <button
                type="button"
                onClick={() => setBomMode('flattened')}
                className={`min-h-[34px] sm:min-h-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-semibold ${
                  bomMode === 'flattened'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Flattened</span>
              </button>
              <button
                type="button"
                onClick={() => setBomMode('structured')}
                className={`min-h-[34px] sm:min-h-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-semibold ${
                  bomMode === 'structured'
                    ? 'bg-red-600 text-white'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                <ListTree className="w-3.5 h-3.5" />
                <span>Structured</span>
              </button>
            </div>

            {activeTab === 'in-house' ||
            activeTab === 'purchased' ||
            activeTab === 'outsourced' ? (
              <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]">
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`min-h-[34px] sm:min-h-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-semibold ${
                    viewMode === 'table'
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                      : 'text-zinc-500'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span className="md:hidden">List</span>
                  <span className="hidden md:inline">Table</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('kanban')}
                  className={`min-h-[34px] sm:min-h-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-semibold ${
                    viewMode === 'kanban'
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                      : 'text-zinc-500'
                  }`}
                >
                  <Kanban className="w-3.5 h-3.5" />
                  <span>Kanban</span>
                </button>
              </div>
            ) : null}

            {/* BOM Table Export Dropdown */}
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={exportMenuOpen}
                onClick={() => setExportMenuOpen((prev) => !prev)}
                className={`min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                  exportMenuOpen
                    ? 'border-red-500 bg-white dark:bg-[#131317] text-zinc-900 dark:text-white'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-zinc-700 dark:text-zinc-200 hover:border-red-500'
                }`}
              >
                <Download className="w-3.5 h-3.5 text-red-500" />
                <span>Export</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                    exportMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {exportMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Export BOM options"
                  className="absolute right-0 mt-1.5 w-64 z-40 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#131317] shadow-xl shadow-black/15 dark:shadow-black/50 p-1.5 space-y-0.5"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleExportBom('csv-current')}
                    className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Export Current View (CSV)
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {bomMode === 'structured' ? 'Structured' : 'Flattened'} ·{' '}
                        {activeTab === 'bom'
                          ? 'BOM Table'
                          : activeTab === 'in-house'
                          ? 'In-House'
                          : activeTab === 'purchased'
                          ? 'Purchased'
                          : activeTab === 'outsourced'
                          ? 'Outsourced'
                          : 'Spares'}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleExportBom('csv-full')}
                    className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors"
                  >
                    <Download className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Export Full Scope BOM (CSV)
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        All parts in {getSubassemblyDisplayLabel(selectedSubId)}
                      </div>
                    </div>
                  </button>

                  <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleExportBom('tsv-copy')}
                    className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors"
                  >
                    <Copy className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Copy for Sheets / Excel
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Paste directly into Google Sheets
                      </div>
                    </div>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Multi-Select Action Bar */}
        {editable && bulkSelectMode ? (
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 sm:gap-3 px-3.5 py-3 rounded-xl border border-red-500/40 bg-red-500/5 dark:bg-red-500/10 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-zinc-900 dark:text-white font-mono-tabular">
                {selectedParts.length} of {currentTabParts.length} selected
              </span>
              <button
                type="button"
                disabled={currentTabParts.length === 0}
                onClick={toggleSelectAllVisible}
                className="min-h-[36px] sm:min-h-0 px-2.5 py-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] font-semibold hover:border-red-500 disabled:opacity-40"
              >
                {allVisibleSelected ? 'Deselect All' : 'Select All Visible'}
              </button>
              {selectedParts.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSelectedPartIds([])}
                  className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white font-medium"
                >
                  Clear
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-3 sm:flex sm:flex-wrap sm:items-center gap-2">
              <button
                type="button"
                disabled={selectedParts.length === 0}
                onClick={() => {
                  setBulkMoveTargetSubId(
                    selectedSubId === 'main'
                      ? MAIN_BOM_SUBASSEMBLY_ID
                      : selectedSubId
                  );
                  setBulkMoveOpen(true);
                }}
                className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] hover:border-red-500 disabled:opacity-40 text-zinc-900 dark:text-zinc-100 font-semibold whitespace-nowrap"
              >
                <FolderInput className="w-3.5 h-3.5 text-red-500 shrink-0" />
                <span>Move ({selectedParts.length})</span>
              </button>
              <button
                type="button"
                disabled={selectedParts.length === 0}
                onClick={() => setBulkEditOpen(true)}
                className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white font-semibold whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>Edit ({selectedParts.length})</span>
              </button>
              <button
                type="button"
                disabled={selectedParts.length === 0}
                onClick={() => setConfirmBulkDeleteOpen(true)}
                className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/15 disabled:opacity-40 font-semibold whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete ({selectedParts.length})</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* BOM Table Status Progress Bar */}
        {!projectDataLoading &&
        (activeTab === 'bom' || activeTab === 'spares' || viewMode === 'table') ? (
          <StatusProgressBar
            parts={statusStatsParts}
            activeStatusFilter={statusFilter}
            onSelectStatusFilter={setStatusFilter}
            title={
              activeTab === 'bom'
                ? 'BOM Status Progress'
                : activeTab === 'in-house'
                ? 'In-House Parts Status Progress'
                : activeTab === 'purchased'
                ? 'Purchased Parts Status Progress'
                : activeTab === 'outsourced'
                ? 'Outsourced Parts Status Progress'
                : 'Spare Parts Status Progress'
            }
          />
        ) : null}

        {/* Loading State */}
        {projectDataLoading ? (
          <div className="space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-12 rounded-lg bg-zinc-200/70 dark:bg-zinc-800/60 animate-pulse"
              />
            ))}
          </div>
        ) : null}

        {/* Table Renderers (Flattened + Structured Hierarchy) */}
        {(() => {
          const tableIndentClasses = [
            'pl-4',
            'pl-8',
            'pl-12',
            'pl-16',
            'pl-20',
            'pl-24',
          ];
          const getTableIndent = (depth: number) =>
            tableIndentClasses[
              Math.min(Math.max(depth, 0), tableIndentClasses.length - 1)
            ];

          const hasStructuredFilters =
            searchQuery.trim() !== '' ||
            statusFilter !== 'ALL' ||
            attributeFilter !== 'ALL' ||
            ((activeTab === 'bom' || activeTab === 'spares') &&
              (typeFilter !== 'ALL' || sourceFilter !== 'ALL'));

          const countSubtreeMatches = (node: StructuredBomNode): number => {
            const directMatches = node.directParts.filter(partMatchesActiveTab).length;
            return (
              directMatches +
              node.children.reduce((sum, c) => sum + countSubtreeMatches(c), 0)
            );
          };

          const renderStructuredTableBody = (
            colSpan: number,
            renderRow: (p: AggregatedPart, nameIndentClass: string) => React.ReactNode
          ): React.ReactNode => {
            if (!structuredRoot) return null;

            const renderNode = (node: StructuredBomNode): React.ReactNode => {
              const directMatches = node.directParts.filter(partMatchesActiveTab);
              const subtreeTotal = countSubtreeMatches(node);
              if (hasStructuredFilters && subtreeTotal === 0) return null;

              const isCollapsed = Boolean(collapsedBomNodeIds[node.id]);
              const isFocused =
                (node.isMain && selectedSubId === 'main') ||
                (!node.isMain && selectedSubId === node.id);

              const headerTargetSubId = node.isMain
                ? MAIN_BOM_SUBASSEMBLY_ID
                : node.id;

              return (
                <React.Fragment key={node.id}>
                  <tr
                    onDragOver={(e) => {
                      if (!editable) return;
                      const ids = getDraggedPartIds(e);
                      if (!ids || ids.length === 0) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverSubId !== headerTargetSubId) {
                        setDragOverSubId(headerTargetSubId);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setDragOverSubId((prev) =>
                          prev === headerTargetSubId ? null : prev
                        );
                      }
                    }}
                    onDrop={(e) => {
                      if (!editable) return;
                      e.preventDefault();
                      const ids = getDraggedPartIds(e);
                      clearPartDragState();
                      if (ids && ids.length > 0) {
                        void executeMovePartsToSubassembly(
                          ids,
                          headerTargetSubId
                        );
                      }
                    }}
                    className={`border-y border-zinc-200 dark:border-zinc-800 transition-colors ${
                      dragOverSubId === headerTargetSubId
                        ? 'bg-red-500/15 ring-1 ring-inset ring-red-500'
                        : 'bg-zinc-100/80 dark:bg-[#0E0E13]'
                    }`}
                  >
                    <td
                      colSpan={colSpan}
                      className={`py-2 pr-4 ${getTableIndent(node.depth)}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 min-w-0 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedBomNodeIds((prev) => ({
                                  ...prev,
                                  [node.id]: !prev[node.id],
                                }))
                              }
                              className="p-0.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-500"
                              title={isCollapsed ? 'Expand assembly' : 'Collapse assembly'}
                            >
                              {isCollapsed ? (
                                <ChevronRight className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                            <span className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                              {node.assemblyNumber
                                ? `${node.name} · ${node.assemblyNumber}`
                                : node.name}
                            </span>
                            <span className="text-[11px] font-mono-tabular text-zinc-500">
                              ({directMatches.length} direct
                              {node.children.length > 0
                                ? ` · ${subtreeTotal} total`
                                : ''}
                              )
                            </span>
                          </div>
                          {node.description ? (
                            <p className="pl-6 text-[11px] text-zinc-600 dark:text-zinc-400 line-clamp-2">
                              {node.description}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {editable || node.drawingPdfs.length > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setAssemblyDrawingsTarget(
                                  node.isMain
                                    ? { kind: 'main' }
                                    : { kind: 'subassembly', subId: node.id }
                                )
                              }
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${
                                node.drawingPdfs.length > 0
                                  ? 'border-red-500/40 bg-red-600/10 text-red-600 dark:text-red-400 hover:border-red-500'
                                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] text-zinc-600 dark:text-zinc-300 hover:border-red-500'
                              }`}
                            >
                              <FileText className="w-3 h-3" />
                              <span>
                                {node.drawingPdfs.length > 0
                                  ? `Drawings (${node.drawingPdfs.length})`
                                  : 'Drawings'}
                              </span>
                            </button>
                          ) : null}
                          {!isFocused ? (
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedSubId(
                                  node.isMain ? 'main' : node.id
                                )
                              }
                              className="px-2 py-0.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] hover:border-red-500 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300"
                            >
                              Focus
                            </button>
                          ) : null}
                          {editable ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPart(null);
                                  setWizardTargetSubId(
                                    node.isMain
                                      ? MAIN_BOM_SUBASSEMBLY_ID
                                      : node.id
                                  );
                                  setWizardOpen(true);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Part</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openCreateSubassemblyModal(
                                    node.isMain ? '' : node.id
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] hover:border-red-500 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Sub</span>
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </td>
                  </tr>
                  {!isCollapsed ? (
                    <>
                      {directMatches.map((p) =>
                        renderRow(p, getTableIndent(node.depth + 1))
                      )}
                      {directMatches.length === 0 &&
                      node.children.length === 0 &&
                      !hasStructuredFilters ? (
                        <tr>
                          <td
                            colSpan={colSpan}
                            className={`py-2.5 pr-4 text-[11px] italic text-zinc-400 ${getTableIndent(
                              node.depth + 1
                            )}`}
                          >
                            No direct parts in this assembly yet.
                          </td>
                        </tr>
                      ) : null}
                      {node.children.map((child) => renderNode(child))}
                    </>
                  ) : null}
                </React.Fragment>
              );
            };

            return <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">{renderNode(structuredRoot)}</tbody>;
          };

          const getRowDragProps = (p: AggregatedPart) => {
            const rowKey = `${p.subassemblyId}-${p.id}`;
            if (!editable) {
              return {
                rowKey,
                rowClassName: 'hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors',
                rowHandlers: {} as React.HTMLAttributes<HTMLTableRowElement>,
              };
            }
            const isSelected = bulkSelectMode && selectedPartIds.includes(p.id);
            const isDragging =
              dragPartIds !== null &&
              p.sourceParts.some((sp) => dragPartIds.includes(sp.part.id));

            return {
              rowKey,
              rowClassName: `group/row transition-colors ${
                isDragging
                  ? 'opacity-45'
                  : isSelected
                    ? 'bg-red-500/5 dark:bg-red-500/10 hover:bg-red-500/10'
                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/50'
              }`,
              rowHandlers: {
                draggable: true,
                onDragStart: (e: React.DragEvent<HTMLTableRowElement>) => {
                  const targetEl = e.target as HTMLElement | null;
                  if (
                    targetEl &&
                    targetEl.closest(
                      'input, textarea, select, option, a, [role="listbox"], button:not([data-drag-handle="true"])'
                    )
                  ) {
                    e.preventDefault();
                    return;
                  }
                  const ids =
                    bulkSelectMode && selectedPartIds.includes(p.id)
                      ? selectedParts.flatMap((agg) =>
                          agg.sourceParts.map((sp) => sp.part.id)
                        )
                      : p.sourceParts.map((sp) => sp.part.id);
                  const deduped = Array.from(new Set(ids));
                  dragPartIdsRef.current = deduped;
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData(
                    'application/x-scratchpad-parts',
                    JSON.stringify(deduped)
                  );
                  e.dataTransfer.setData('text/plain', deduped.join(','));
                  if (dragRafRef.current !== null) {
                    cancelAnimationFrame(dragRafRef.current);
                  }
                  dragRafRef.current = requestAnimationFrame(() => {
                    dragRafRef.current = null;
                    if (dragPartIdsRef.current) {
                      setDragPartIds(dragPartIdsRef.current);
                    }
                  });
                },
                onDragEnd: () => {
                  clearPartDragState();
                },
              } as React.HTMLAttributes<HTMLTableRowElement>,
            };
          };

          const renderPartNameCellContent = (p: AggregatedPart) => {
            return (
              <div className="flex items-center gap-1.5 min-w-0">
                {editable ? (
                  <span
                    data-drag-handle="true"
                    title="Drag onto a subassembly to move"
                    className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 cursor-grab active:cursor-grabbing p-0.5 rounded shrink-0 select-none"
                  >
                    <GripVertical className="w-3.5 h-3.5" />
                  </span>
                ) : null}
                <span className="min-w-0">{p.name}</span>
              </div>
            );
          };

          const renderBomRow = (p: AggregatedPart, nameIndentClass = 'px-4') => {
            const { rowKey, rowClassName, rowHandlers } = getRowDragProps(p);
            return (
              <tr key={rowKey} {...rowHandlers} className={rowClassName}>
                {editable && bulkSelectMode ? (
                  <td className="py-2.5 pl-4 pr-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.name}`}
                      checked={selectedPartIds.includes(p.id)}
                      onChange={() => togglePartSelected(p.id)}
                      className="rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                  </td>
                ) : null}
                <td
                  className={`py-2.5 pr-4 font-semibold text-zinc-900 dark:text-white ${nameIndentClass}`}
                >
                  {renderPartNameCellContent(p)}
                </td>
              {showSubassemblyCol ? (
                <td className="py-2.5 px-3">
                  <SubassemblyLabels part={p} inTable />
                </td>
              ) : null}
              <td className="py-2.5 px-3 font-mono-tabular text-zinc-600 dark:text-zinc-300">
                {p.partNumber}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-zinc-600 dark:text-zinc-300">
                {p.type === 'Custom' ? p.revision || '—' : '—'}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-right font-semibold">
                {p.quantity}
              </td>
              <td className="py-2.5 px-3">{p.type}</td>
              <td className="py-2.5 px-3">{renderSourceCell(p)}</td>
              <td className="py-2.5 px-3">{renderMaterialOrVendorCell(p)}</td>
              <td className="py-2.5 px-3">{renderPriorityCell(p)}</td>
              <td className="py-2.5 px-3">{renderStatusCell(p)}</td>
              <td className="py-2.5 px-3">
                <button
                  type="button"
                  onClick={() =>
                    setDetailModal({
                      type: 'files',
                      part: p,
                      canEdit: editable,
                    })
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium whitespace-nowrap transition-colors ${
                    p.attachedFiles.length > 0
                      ? 'border-red-500/40 bg-red-600/10 text-red-600 dark:text-red-400 hover:border-red-500'
                      : 'border-zinc-200 dark:border-zinc-700 hover:border-red-500'
                  }`}
                >
                  <Paperclip className="w-3 h-3" />
                  <span>Files ({p.attachedFiles.length})</span>
                </button>
              </td>
              <td className="py-2.5 px-4">
                <div className="flex items-center justify-end gap-1">
                  {renderActivityButton(p)}
                  <button
                    type="button"
                    onClick={() =>
                      setDetailModal({
                        type: 'notes',
                        part: p,
                        canEdit: editable,
                      })
                    }
                    title={p.notes?.trim() ? 'Notes attached' : 'Notes'}
                    className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                      p.notes?.trim()
                        ? 'text-amber-500'
                        : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    <StickyNote className="w-4 h-4" />
                  </button>
                  {editable || p.pictureUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'picture',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      title={
                        p.pictureUrl
                          ? 'View / Delete Part Picture'
                          : 'Attach Part Picture'
                      }
                      className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                        p.pictureUrl
                          ? 'text-red-500'
                          : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>
                  ) : null}
                  {(() => {
                    const pdfCount = getPartDrawingPdfs(p).length;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setDetailModal({
                            type: 'drawing',
                            part: p,
                            canEdit: editable,
                          })
                        }
                        title={
                          pdfCount > 0
                            ? `Drawing PDFs (${pdfCount})`
                            : 'Drawing PDFs'
                        }
                        className={`inline-flex items-center gap-0.5 p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                          pdfCount > 0
                            ? 'text-red-500'
                            : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                        }`}
                      >
                        <FileText className="w-4 h-4" />
                        {pdfCount > 0 ? (
                          <span className="text-[10px] font-mono-tabular font-bold">
                            {pdfCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })()}
                  {editable ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPart(p.sourceParts[0].part);
                          setWizardTargetSubId(p.sourceParts[0].subassemblyId);
                          setWizardOpen(true);
                        }}
                        title="Edit Properties (resets status)"
                        className="p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePart(p)}
                        title="Delete Part"
                        className="p-1.5 rounded hover:bg-red-500/15 text-red-500"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  ) : null}
                </div>
              </td>
            </tr>
            );
          };

          const renderInHouseRow = (p: AggregatedPart, nameIndentClass = 'px-4') => {
            const { rowKey, rowClassName, rowHandlers } = getRowDragProps(p);
            return (
              <tr key={rowKey} {...rowHandlers} className={rowClassName}>
                {editable && bulkSelectMode ? (
                  <td className="py-2.5 pl-4 pr-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.name}`}
                      checked={selectedPartIds.includes(p.id)}
                      onChange={() => togglePartSelected(p.id)}
                      className="rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                  </td>
                ) : null}
                <td className={`py-2.5 pr-4 font-semibold ${nameIndentClass}`}>
                  {renderPartNameCellContent(p)}
                </td>
              {showSubassemblyCol ? (
                <td className="py-2.5 px-3">
                  <SubassemblyLabels part={p} inTable />
                </td>
              ) : null}
              <td className="py-2.5 px-3 font-mono-tabular">{p.partNumber}</td>
              <td className="py-2.5 px-3 font-mono-tabular text-zinc-600 dark:text-zinc-300">
                {p.revision || '—'}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-right font-semibold">
                {p.quantity}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-right">
                {p.sparesRequested > 0 ? (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {p.sparesRequested}
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </td>
              <td className="py-2.5 px-3">{renderMaterialOrVendorCell(p)}</td>
              <td className="py-2.5 px-3">{p.machines.join(', ') || '—'}</td>
              <td className="py-2.5 px-3">{renderPriorityCell(p)}</td>
              <td className="py-2.5 px-3">{renderStatusCell(p)}</td>
              <td className="py-2.5 px-4">
                <div className="flex items-center justify-end gap-1.5">
                  {renderActivityButton(p)}
                  <button
                    type="button"
                    onClick={() =>
                      setDetailModal({
                        type: 'notes',
                        part: p,
                        canEdit: editable,
                      })
                    }
                    title={p.notes?.trim() ? 'Notes attached' : 'Notes'}
                    className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                      p.notes?.trim() ? 'text-amber-500' : 'text-zinc-500'
                    }`}
                  >
                    <StickyNote className="w-4 h-4" />
                  </button>
                  {editable || p.pictureUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'picture',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      title={
                        p.pictureUrl
                          ? 'View / Delete Part Picture'
                          : 'Attach Part Picture'
                      }
                      className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                        p.pictureUrl ? 'text-red-500' : 'text-zinc-500'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      setDetailModal({
                        type: 'files',
                        part: p,
                        canEdit: editable,
                      })
                    }
                    title={
                      p.attachedFiles.length > 0
                        ? `Files (${p.attachedFiles.length})`
                        : 'Files'
                    }
                    className={`inline-flex items-center gap-0.5 p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                      p.attachedFiles.length > 0 ? 'text-red-500' : 'text-zinc-500'
                    }`}
                  >
                    <Paperclip className="w-4 h-4" />
                    {p.attachedFiles.length > 0 ? (
                      <span className="text-[10px] font-mono-tabular font-bold">
                        {p.attachedFiles.length}
                      </span>
                    ) : null}
                  </button>
                  {(() => {
                    const pdfCount = getPartDrawingPdfs(p).length;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setDetailModal({
                            type: 'drawing',
                            part: p,
                            canEdit: editable,
                          })
                        }
                        title={
                          pdfCount > 0
                            ? `Drawing PDFs (${pdfCount})`
                            : 'Drawing PDFs'
                        }
                        className={`inline-flex items-center gap-0.5 p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                          pdfCount > 0 ? 'text-red-500' : 'text-zinc-500'
                        }`}
                      >
                        <FileText className="w-4 h-4" />
                        {pdfCount > 0 ? (
                          <span className="text-[10px] font-mono-tabular font-bold">
                            {pdfCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })()}
                  {editable
                    ? renderRequestOrUnsendAction(p, 'request-in-house')
                    : null}
                </div>
              </td>
            </tr>
            );
          };

          const renderPurchasedRow = (p: AggregatedPart, nameIndentClass = 'px-4') => {
            const { rowKey, rowClassName, rowHandlers } = getRowDragProps(p);
            return (
              <tr key={rowKey} {...rowHandlers} className={rowClassName}>
                {editable && bulkSelectMode ? (
                  <td className="py-2.5 pl-4 pr-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.name}`}
                      checked={selectedPartIds.includes(p.id)}
                      onChange={() => togglePartSelected(p.id)}
                      className="rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                  </td>
                ) : null}
                <td className={`py-2.5 pr-4 font-semibold ${nameIndentClass}`}>
                  {renderPartNameCellContent(p)}
                </td>
              {showSubassemblyCol ? (
                <td className="py-2.5 px-3">
                  <SubassemblyLabels part={p} inTable />
                </td>
              ) : null}
              <td className="py-2.5 px-3 font-mono-tabular">{p.partNumber}</td>
              <td className="py-2.5 px-3 font-mono-tabular text-right font-semibold">
                {p.quantity}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-right">
                {p.sparesRequested > 0 ? (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {p.sparesRequested}
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </td>
              <td className="py-2.5 px-3">{p.source}</td>
              <td className="py-2.5 px-3">{renderVendorTrigger(p)}</td>
              <td className="py-2.5 px-3">{renderPriorityCell(p)}</td>
              <td className="py-2.5 px-3">
                {editable && p.source === 'Purchased' && p.status === 'Shipping' ? (
                  <CustomSelect
                    ariaLabel={`Status for ${p.name}`}
                    value={p.status}
                    onChange={(val) =>
                      void handleOutsourcedStatusChange(p, val as PartStatus)
                    }
                    size="xs"
                    className="bg-white dark:bg-[#09090B]"
                    options={[
                      { value: 'Shipping', label: 'Shipping' },
                      { value: 'Obtained', label: 'Obtained' },
                    ]}
                  />
                ) : (
                  <StatusLabel status={p.status} />
                )}
              </td>
              <td className="py-2.5 px-4">
                <div className="flex items-center justify-end gap-1.5">
                  {renderActivityButton(p)}
                  <button
                    type="button"
                    onClick={() =>
                      setDetailModal({
                        type: 'notes',
                        part: p,
                        canEdit: editable,
                      })
                    }
                    title={p.notes?.trim() ? 'Notes attached' : 'Notes'}
                    className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                      p.notes?.trim() ? 'text-amber-500' : 'text-zinc-500'
                    }`}
                  >
                    <StickyNote className="w-4 h-4" />
                  </button>
                  {editable || p.pictureUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'picture',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      title={
                        p.pictureUrl
                          ? 'View / Delete Part Picture'
                          : 'Attach Part Picture'
                      }
                      className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                        p.pictureUrl ? 'text-red-500' : 'text-zinc-500'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>
                  ) : null}
                  {editable
                    ? renderRequestOrUnsendAction(p, 'request-purchased')
                    : null}
                </div>
              </td>
            </tr>
            );
          };

          const renderOutsourcedRow = (p: AggregatedPart, nameIndentClass = 'px-4') => {
            const { rowKey, rowClassName, rowHandlers } = getRowDragProps(p);
            return (
              <tr key={rowKey} {...rowHandlers} className={rowClassName}>
                {editable && bulkSelectMode ? (
                  <td className="py-2.5 pl-4 pr-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.name}`}
                      checked={selectedPartIds.includes(p.id)}
                      onChange={() => togglePartSelected(p.id)}
                      className="rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                  </td>
                ) : null}
                <td className={`py-2.5 pr-4 font-semibold ${nameIndentClass}`}>
                  {renderPartNameCellContent(p)}
                </td>
              {showSubassemblyCol ? (
                <td className="py-2.5 px-3">
                  <SubassemblyLabels part={p} inTable />
                </td>
              ) : null}
              <td className="py-2.5 px-3 font-mono-tabular">{p.partNumber}</td>
              <td className="py-2.5 px-3 font-mono-tabular text-zinc-600 dark:text-zinc-300">
                {p.revision || '—'}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-right font-semibold">
                {p.quantity}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-right">
                {p.sparesRequested > 0 ? (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {p.sparesRequested}
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                )}
              </td>
              <td className="py-2.5 px-3">{renderMaterialOrVendorCell(p)}</td>
              <td className="py-2.5 px-3">
                {p.manufacturer || '—'}
                {!p.costsMoney ? ' (No Cost)' : ''}
              </td>
              <td className="py-2.5 px-3">
                <button
                  type="button"
                  onClick={() =>
                    setDetailModal({
                      type: 'files',
                      part: p,
                      canEdit: editable,
                    })
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium whitespace-nowrap transition-colors ${
                    p.attachedFiles.length > 0
                      ? 'border-red-500/40 bg-red-600/10 text-red-600 dark:text-red-400 hover:border-red-500'
                      : 'border-zinc-200 dark:border-zinc-700 hover:border-red-500'
                  }`}
                >
                  <Paperclip className="w-3 h-3" />
                  <span>Files ({p.attachedFiles.length})</span>
                </button>
              </td>
              <td className="py-2.5 px-3">{renderPriorityCell(p)}</td>
              <td className="py-2.5 px-3">
                {editable &&
                !p.costsMoney &&
                !(
                  [
                    'Needs Drawing',
                    'Needs CAM',
                    'Ready for Machine',
                    'Shipping',
                  ] as PartStatus[]
                ).includes(p.status) ? (
                  <CustomSelect
                    ariaLabel={`Status for ${p.name}`}
                    value={p.status}
                    onChange={(val) =>
                      void handleOutsourcedStatusChange(p, val as PartStatus)
                    }
                    size="xs"
                    className="bg-white dark:bg-[#09090B]"
                    options={[
                      { value: 'Not Started', label: 'Not Started' },
                      { value: 'Requested', label: 'Requested' },
                      { value: 'In-Progress', label: 'In-Progress' },
                      { value: 'Obtained', label: 'Obtained' },
                    ]}
                  />
                ) : (
                  <StatusLabel status={p.status} />
                )}
              </td>
              <td className="py-2.5 px-4">
                <div className="flex items-center justify-end gap-1.5">
                  {renderActivityButton(p)}
                  <button
                    type="button"
                    onClick={() =>
                      setDetailModal({
                        type: 'notes',
                        part: p,
                        canEdit: editable,
                      })
                    }
                    title={p.notes?.trim() ? 'Notes attached' : 'Notes'}
                    className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                      p.notes?.trim() ? 'text-amber-500' : 'text-zinc-500'
                    }`}
                  >
                    <StickyNote className="w-4 h-4" />
                  </button>
                  {editable || p.pictureUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'picture',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      title={
                        p.pictureUrl
                          ? 'View / Delete Part Picture'
                          : 'Attach Part Picture'
                      }
                      className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                        p.pictureUrl ? 'text-red-500' : 'text-zinc-500'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>
                  ) : null}
                  {(() => {
                    const pdfCount = getPartDrawingPdfs(p).length;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setDetailModal({
                            type: 'drawing',
                            part: p,
                            canEdit: editable,
                          })
                        }
                        title={
                          pdfCount > 0
                            ? `Drawing PDFs (${pdfCount})`
                            : 'Drawing PDFs'
                        }
                        className={`inline-flex items-center gap-0.5 p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                          pdfCount > 0 ? 'text-red-500' : 'text-zinc-500'
                        }`}
                      >
                        <FileText className="w-4 h-4" />
                        {pdfCount > 0 ? (
                          <span className="text-[10px] font-mono-tabular font-bold">
                            {pdfCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })()}
                  {editable &&
                  (p.costsMoney ||
                    p.status === 'Not Started' ||
                    p.status === 'Denied' ||
                    p.status === 'Requested')
                    ? renderRequestOrUnsendAction(p, 'request-outsourced')
                    : null}
                </div>
              </td>
            </tr>
            );
          };

          const renderSparesRow = (p: AggregatedPart, nameIndentClass = 'px-4') => {
            const { rowKey, rowClassName, rowHandlers } = getRowDragProps(p);
            return (
              <tr key={rowKey} {...rowHandlers} className={rowClassName}>
                {editable && bulkSelectMode ? (
                  <td className="py-2.5 pl-4 pr-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.name}`}
                      checked={selectedPartIds.includes(p.id)}
                      onChange={() => togglePartSelected(p.id)}
                      className="rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer"
                    />
                  </td>
                ) : null}
                <td className={`py-2.5 pr-4 font-semibold ${nameIndentClass}`}>
                  {renderPartNameCellContent(p)}
                </td>
              {showSubassemblyCol ? (
                <td className="py-2.5 px-3">
                  <SubassemblyLabels part={p} inTable />
                </td>
              ) : null}
              <td className="py-2.5 px-3 font-mono-tabular">{p.partNumber}</td>
              <td className="py-2.5 px-3 font-mono-tabular text-zinc-600 dark:text-zinc-300">
                {p.type === 'Custom' ? p.revision || '—' : '—'}
              </td>
              <td className="py-2.5 px-3 font-mono-tabular text-right font-bold text-emerald-600 dark:text-emerald-400">
                {p.sparesCount}
              </td>
              <td className="py-2.5 px-3">{p.type}</td>
              <td className="py-2.5 px-3">{renderSourceCell(p)}</td>
              <td className="py-2.5 px-3">{renderMaterialOrVendorCell(p)}</td>
              <td className="py-2.5 px-3">
                <button
                  type="button"
                  onClick={() =>
                    setDetailModal({
                      type: 'files',
                      part: p,
                      canEdit: editable,
                    })
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-medium whitespace-nowrap transition-colors ${
                    p.attachedFiles.length > 0
                      ? 'border-red-500/40 bg-red-600/10 text-red-600 dark:text-red-400 hover:border-red-500'
                      : 'border-zinc-200 dark:border-zinc-700 hover:border-red-500'
                  }`}
                >
                  <Paperclip className="w-3 h-3" />
                  <span>Files ({p.attachedFiles.length})</span>
                </button>
              </td>
              <td className="py-2.5 px-4">
                <div className="flex items-center justify-end gap-1">
                  {renderActivityButton(p)}
                  <button
                    type="button"
                    onClick={() =>
                      setDetailModal({
                        type: 'notes',
                        part: p,
                        canEdit: editable,
                      })
                    }
                    title={p.notes?.trim() ? 'Notes attached' : 'Notes'}
                    className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                      p.notes?.trim() ? 'text-amber-500' : 'text-zinc-500'
                    }`}
                  >
                    <StickyNote className="w-4 h-4" />
                  </button>
                  {editable || p.pictureUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'picture',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      title={
                        p.pictureUrl
                          ? 'View / Delete Part Picture'
                          : 'Attach Part Picture'
                      }
                      className={`p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                        p.pictureUrl ? 'text-red-500' : 'text-zinc-500'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>
                  ) : null}
                  {(() => {
                    const pdfCount = getPartDrawingPdfs(p).length;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setDetailModal({
                            type: 'drawing',
                            part: p,
                            canEdit: editable,
                          })
                        }
                        title={
                          pdfCount > 0
                            ? `Drawing PDFs (${pdfCount})`
                            : 'Drawing PDFs'
                        }
                        className={`inline-flex items-center gap-0.5 p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 ${
                          pdfCount > 0 ? 'text-red-500' : 'text-zinc-500'
                        }`}
                      >
                        <FileText className="w-4 h-4" />
                        {pdfCount > 0 ? (
                          <span className="text-[10px] font-mono-tabular font-bold">
                            {pdfCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })()}
                  {editable ? (
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({ type: 'spare-edit', part: p })
                      }
                      title="Edit Spares / Request More"
                      className="p-1.5 rounded hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-500 hover:text-red-500"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  ) : null}
                </div>
              </td>
            </tr>
            );
          };

          const renderMobilePrimaryAction = (
            p: AggregatedPart,
            modalType: 'request-in-house' | 'request-purchased' | 'request-outsourced'
          ): React.ReactNode => {
            if (!editable) return null;

            const isPendingInventorySpares =
              p.source === 'Inventory' &&
              p.sparesRequested > 0 &&
              p.totalOrdered === 0 &&
              (p.status === 'Obtained' || p.status === 'Requested');

            if (p.status === 'Requested' || isPendingInventorySpares) {
              return (
                <button
                  type="button"
                  onClick={() => void handleUnsendRequest(p)}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-amber-500/60 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-sm font-semibold transition-all active:scale-[0.98]"
                >
                  <Undo2 className="w-4 h-4 shrink-0" />
                  <span>{isPendingInventorySpares ? 'Unsend Spares Request' : 'Unsend Request'}</span>
                </button>
              );
            }

            if (p.source === 'Inventory') {
              if (
                p.status === 'Obtained' ||
                p.status === 'Not Started' ||
                p.status === 'Denied'
              ) {
                return (
                  <button
                    type="button"
                    onClick={() =>
                      setDetailModal({ type: 'request-more-spares', part: p })
                    }
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-red-600 text-red-600 dark:text-red-400 hover:bg-red-600/10 text-sm font-semibold transition-all active:scale-[0.98]"
                  >
                    <Send className="w-4 h-4 shrink-0" />
                    <span>Request Spares</span>
                  </button>
                );
              }
              return null;
            }

            if (p.source === 'Purchased' && p.status === 'Shipping') {
              return (
                <button
                  type="button"
                  onClick={() => void handleOutsourcedStatusChange(p, 'Obtained')}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-emerald-500/60 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-sm font-semibold transition-all active:scale-[0.98]"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Mark Obtained</span>
                </button>
              );
            }

            if (p.status === 'Not Started' || p.status === 'Denied') {
              const actionLabel =
                modalType === 'request-in-house'
                  ? 'Request Machining'
                  : modalType === 'request-purchased'
                  ? 'Request Purchase'
                  : 'Request Outsourced';
              return (
                <button
                  type="button"
                  onClick={() => setDetailModal({ type: modalType, part: p })}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-all active:scale-[0.98]"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>{actionLabel}</span>
                </button>
              );
            }

            return null;
          };

          const renderMobilePartCard = (p: AggregatedPart, tab: ProjectTab) => {
            const isSelected = editable && bulkSelectMode && selectedPartIds.includes(p.id);
            const pdfCount = getPartDrawingPdfs(p).length;
            const hasFiles = p.attachedFiles.length > 0;
            const hasNotes = Boolean(p.notes && p.notes.trim());
            const isFreeOutsourcedEditable =
              editable &&
              tab === 'outsourced' &&
              !p.costsMoney &&
              !(
                [
                  'Needs Drawing',
                  'Needs CAM',
                  'Ready for Machine',
                  'Shipping',
                ] as PartStatus[]
              ).includes(p.status);
            const isPurchasedShippingEditable =
              editable && p.source === 'Purchased' && p.status === 'Shipping';
            const primaryAction =
              tab === 'in-house'
                ? renderMobilePrimaryAction(p, 'request-in-house')
                : tab === 'purchased'
                ? renderMobilePrimaryAction(p, 'request-purchased')
                : tab === 'outsourced'
                ? renderMobilePrimaryAction(p, 'request-outsourced')
                : null;

            return (
              <div
                key={`${tab}-${p.subassemblyId}-${p.id}`}
                className={`rounded-xl border p-4 space-y-3 transition-colors ${
                  isSelected
                    ? 'border-red-500 bg-red-500/5 dark:bg-red-500/10'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]'
                }`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {editable && bulkSelectMode ? (
                      <input
                        type="checkbox"
                        aria-label={`Select ${p.name}`}
                        checked={isSelected}
                        onChange={() => togglePartSelected(p.id)}
                        className="mt-1 w-4 h-4 rounded border-zinc-400 text-red-600 focus:ring-red-500 shrink-0 cursor-pointer"
                      />
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-bold text-zinc-900 dark:text-white leading-snug break-words">
                        {p.name}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-mono-tabular text-zinc-500 dark:text-zinc-400">
                        <span>{p.partNumber}</span>
                        {p.type === 'Custom' && p.revision ? (
                          <span>· Rev {p.revision}</span>
                        ) : null}
                        {tab !== 'in-house' && tab !== 'outsourced' ? (
                          <span className="font-sans">· {p.type}</span>
                        ) : null}
                      </div>
                      {showSubassemblyCol ? (
                        <div className="mt-1">
                          <SubassemblyLabels part={p} compact />
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {tab === 'spares' ? (
                      <div className="text-right">
                        <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                          Spares
                        </span>
                        <span className="text-lg font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400 leading-none">
                          {p.sparesCount}
                        </span>
                      </div>
                    ) : isFreeOutsourcedEditable ? (
                      <CustomSelect
                        ariaLabel={`Status for ${p.name}`}
                        value={p.status}
                        onChange={(val) =>
                          void handleOutsourcedStatusChange(p, val as PartStatus)
                        }
                        size="xs"
                        className="bg-white dark:bg-[#09090B]"
                        options={[
                          { value: 'Not Started', label: 'Not Started' },
                          { value: 'Requested', label: 'Requested' },
                          { value: 'In-Progress', label: 'In-Progress' },
                          { value: 'Obtained', label: 'Obtained' },
                        ]}
                      />
                    ) : isPurchasedShippingEditable ? (
                      <CustomSelect
                        ariaLabel={`Status for ${p.name}`}
                        value={p.status}
                        onChange={(val) =>
                          void handleOutsourcedStatusChange(p, val as PartStatus)
                        }
                        size="xs"
                        className="bg-white dark:bg-[#09090B]"
                        options={[
                          { value: 'Shipping', label: 'Shipping' },
                          { value: 'Obtained', label: 'Obtained' },
                        ]}
                      />
                    ) : (
                      renderStatusCell(p)
                    )}
                  </div>
                </div>

                {/* Key Metrics Grid */}
                <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-zinc-100 dark:border-zinc-800/80 text-xs">
                  <div>
                    <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                      {tab === 'spares' ? 'Source' : 'Qty'}
                    </span>
                    <div className="mt-0.5 font-mono-tabular font-semibold text-zinc-900 dark:text-zinc-100">
                      {tab === 'spares' ? renderSourceCell(p) : p.quantity}
                    </div>
                  </div>

                  {tab === 'bom' ? (
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                        Source
                      </span>
                      <div className="mt-0.5 font-medium text-zinc-800 dark:text-zinc-200 truncate">
                        {renderSourceCell(p)}
                      </div>
                    </div>
                  ) : tab === 'spares' ? (
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                        Type
                      </span>
                      <div className="mt-0.5 font-medium text-zinc-800 dark:text-zinc-200">
                        {p.type}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                        Spares Req
                      </span>
                      <div className="mt-0.5 font-mono-tabular font-semibold">
                        {p.sparesRequested > 0 ? (
                          <span className="text-amber-600 dark:text-amber-400">
                            {p.sparesRequested}
                          </span>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </div>
                    </div>
                  )}

                  {tab === 'spares' ? (
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                        Built Qty
                      </span>
                      <div className="mt-0.5 font-mono-tabular font-semibold text-zinc-900 dark:text-zinc-100">
                        {p.quantity}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                        Priority
                      </span>
                      <div className="mt-0.5">{renderPriorityCell(p)}</div>
                    </div>
                  )}
                </div>

                {/* Secondary Details */}
                <div className="space-y-1.5 text-xs pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
                  {tab === 'purchased' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-500 shrink-0">Vendor</span>
                        <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {renderVendorTrigger(p)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-500 shrink-0">Pathway</span>
                        <span className="font-medium text-zinc-800 dark:text-zinc-200">
                          {p.source}
                        </span>
                      </div>
                    </>
                  ) : tab === 'in-house' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-500 shrink-0">Material</span>
                        <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {renderMaterialOrVendorCell(p)}
                        </span>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-zinc-500 shrink-0">Machines</span>
                        <span className="font-medium text-zinc-800 dark:text-zinc-200 text-right">
                          {p.machines.join(', ') || '—'}
                        </span>
                      </div>
                    </>
                  ) : tab === 'outsourced' ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-500 shrink-0">Material</span>
                        <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {renderMaterialOrVendorCell(p)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-500 shrink-0">Manufacturer</span>
                        <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                          {p.manufacturer || '—'}
                          {!p.costsMoney ? ' (No Cost)' : ''}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-500 shrink-0">
                        {p.type === 'COTS' ? 'Vendor' : 'Material'}
                      </span>
                      <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {renderMaterialOrVendorCell(p)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Primary Request Action */}
                {primaryAction ? <div className="pt-1">{primaryAction}</div> : null}

                {/* Utility & Edit Icon Bar */}
                <div className="pt-2.5 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'files',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      aria-label={`Files (${p.attachedFiles.length})`}
                      className={`min-h-[40px] px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                        hasFiles
                          ? 'border-red-500/40 bg-red-600/10 text-red-600 dark:text-red-400'
                          : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      <Paperclip className="w-3.5 h-3.5 shrink-0" />
                      <span className="font-mono-tabular">{p.attachedFiles.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'drawing',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      aria-label={pdfCount > 0 ? `Drawings (${pdfCount})` : 'Drawings'}
                      className={`min-h-[40px] ${
                        pdfCount > 0 ? 'px-2.5' : 'min-w-[40px]'
                      } inline-flex items-center justify-center gap-1 rounded-lg border text-xs font-semibold ${
                        pdfCount > 0
                          ? 'border-red-500/40 bg-red-600/10 text-red-600 dark:text-red-400'
                          : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      {pdfCount > 0 ? (
                        <span className="font-mono-tabular">{pdfCount}</span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDetailModal({
                          type: 'notes',
                          part: p,
                          canEdit: editable,
                        })
                      }
                      aria-label="Notes"
                      className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border ${
                        hasNotes
                          ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
                      }`}
                    >
                      <StickyNote className="w-3.5 h-3.5" />
                    </button>
                    {editable || p.pictureUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setDetailModal({
                            type: 'picture',
                            part: p,
                            canEdit: editable,
                          })
                        }
                        aria-label="Picture"
                        className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border ${
                          p.pictureUrl
                            ? 'border-red-500/40 text-red-500'
                            : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
                        }`}
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setDetailModal({ type: 'history', part: p })}
                      aria-label="Activity History"
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500"
                    >
                      <History className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {editable ? (
                    <div className="flex items-center gap-1 shrink-0">
                      {tab === 'spares' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setDetailModal({ type: 'spare-edit', part: p })
                          }
                          aria-label="Edit Spares"
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPart(p.sourceParts[0].part);
                              setWizardTargetSubId(p.sourceParts[0].subassemblyId);
                              setWizardOpen(true);
                            }}
                            aria-label="Edit Part"
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePart(p)}
                            aria-label="Delete Part"
                            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-red-500/30 text-red-500 hover:bg-red-500/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          };

          const renderStructuredMobileBody = (tab: ProjectTab): React.ReactNode => {
            if (!structuredRoot) return null;

            const renderNode = (node: StructuredBomNode): React.ReactNode => {
              const directMatches = node.directParts.filter(partMatchesActiveTab);
              const subtreeTotal = countSubtreeMatches(node);
              if (hasStructuredFilters && subtreeTotal === 0) return null;

              const isCollapsed = Boolean(collapsedBomNodeIds[node.id]);

              return (
                <div key={`m-${tab}-${node.id}`} className="space-y-2.5">
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100/90 dark:bg-[#0E0E13] px-3 py-2.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedBomNodeIds((prev) => ({
                            ...prev,
                            [node.id]: !prev[node.id],
                          }))
                        }
                        className="flex items-start gap-2 min-w-0 text-left flex-1"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-zinc-900 dark:text-white leading-snug break-words">
                            {node.assemblyNumber
                              ? `${node.name} · ${node.assemblyNumber}`
                              : node.name}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-zinc-500 mt-0.5">
                            {directMatches.length} direct
                            {node.children.length > 0
                              ? ` · ${subtreeTotal} total`
                              : ''}
                          </div>
                        </div>
                      </button>

                      {editable ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPart(null);
                            setWizardTargetSubId(
                              node.isMain ? MAIN_BOM_SUBASSEMBLY_ID : node.id
                            );
                            setWizardOpen(true);
                          }}
                          className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Part</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {!isCollapsed ? (
                    <div className={node.depth > 0 ? 'pl-2.5 border-l border-zinc-200 dark:border-zinc-800 space-y-2.5' : 'space-y-2.5'}>
                      {directMatches.map((p) => renderMobilePartCard(p, tab))}
                      {directMatches.length === 0 &&
                      node.children.length === 0 &&
                      !hasStructuredFilters ? (
                        <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 px-3 py-4 text-xs italic text-zinc-400 text-center">
                          No direct parts in this assembly yet.
                        </div>
                      ) : null}
                      {node.children.map((child) => renderNode(child))}
                    </div>
                  ) : null}
                </div>
              );
            };

            return <div className="space-y-3.5">{renderNode(structuredRoot)}</div>;
          };

          const renderMobilePartsList = (
            partsList: AggregatedPart[],
            tab: ProjectTab,
            emptyNode: React.ReactNode
          ) => {
            if (
              partsList.length === 0 &&
              !(
                bomMode === 'structured' &&
                tab === 'bom' &&
                !hasStructuredFilters &&
                structuredRoot &&
                structuredRoot.children.length > 0
              )
            ) {
              return (
                <div className="md:hidden rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]">
                  {emptyNode}
                </div>
              );
            }
            return (
              <div className="md:hidden space-y-3">
                {bomMode === 'structured'
                  ? renderStructuredMobileBody(tab)
                  : partsList.map((p) => renderMobilePartCard(p, tab))}
              </div>
            );
          };

          const selectAllHead =
            editable && bulkSelectMode ? (
              <th className="py-3 pl-4 pr-2 w-9">
                <input
                  type="checkbox"
                  aria-label="Select all visible parts"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  className="rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer"
                />
              </th>
            ) : null;

          const extraCols =
            (editable && bulkSelectMode ? 1 : 0) + (showSubassemblyCol ? 1 : 0);

          return (
            <>
              {/* TAB 1: BOM TABLE */}
              {!projectDataLoading && activeTab === 'bom' ? (
                <>
                  {renderMobilePartsList(
                    bomParts,
                    'bom',
                    <div className="p-8 text-center space-y-2">
                      <p className="text-sm font-semibold">
                        No parts in this BOM yet.
                      </p>
                      <p className="text-xs text-zinc-500">
                        {editable
                          ? 'Tap "Add Parts" above or create a Subassembly to add parts.'
                          : 'Parts added in Parts Manager will appear here in real time.'}
                      </p>
                    </div>
                  )}
                  <div className="hidden md:block rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] overflow-x-auto">
                    {bomParts.length === 0 &&
                    !(
                      bomMode === 'structured' &&
                      !hasStructuredFilters &&
                      structuredRoot &&
                      structuredRoot.children.length > 0
                    ) ? (
                      <div className="p-10 text-center space-y-2">
                        <p className="text-sm font-semibold">
                          No parts in this BOM yet.
                        </p>
                        <p className="text-xs text-zinc-500">
                          {editable
                            ? 'Click "Add Part" above or create a Subassembly on the left to add parts.'
                            : 'Parts added in Parts Manager will appear here in real time.'}
                        </p>
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                            {selectAllHead}
                            <th className="py-3 px-4 font-semibold">Part Name</th>
                            {showSubassemblyCol ? (
                              <th className="py-3 px-3 font-semibold">Subassembly</th>
                            ) : null}
                            <th className="py-3 px-3 font-semibold">Part Number</th>
                            <th className="py-3 px-3 font-semibold">Rev</th>
                            <th className="py-3 px-3 font-semibold text-right">Qty</th>
                            <th className="py-3 px-3 font-semibold">Type</th>
                            <th className="py-3 px-3 font-semibold">Source</th>
                            <th className="py-3 px-3 font-semibold">
                              Material / Vendor
                            </th>
                            <th className="py-3 px-3 font-semibold">Priority</th>
                            <th className="py-3 px-3 font-semibold">Status</th>
                            <th className="py-3 px-3 font-semibold">Files</th>
                            <th className="py-3 px-4 font-semibold text-right">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        {bomMode === 'structured' ? (
                          renderStructuredTableBody(11 + extraCols, renderBomRow)
                        ) : (
                          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                            {bomParts.map((p) => renderBomRow(p))}
                          </tbody>
                        )}
                      </table>
                    )}
                  </div>
                </>
              ) : null}

              {/* TAB 2: IN-HOUSE PARTS */}
              {!projectDataLoading && activeTab === 'in-house' ? (
                viewMode === 'kanban' ? (
                  renderKanban(
                    inHouseParts,
                    [
                      'Not Started',
                      'Requested',
                      'Needs Drawing',
                      'Needs CAM',
                      'Ready for Machine',
                      'In-Progress',
                      'Obtained',
                    ],
                    editable
                      ? (p) =>
                          renderRequestOrUnsendAction(p, 'request-in-house', true)
                      : undefined
                  )
                ) : (
                  <>
                    {renderMobilePartsList(
                      inHouseParts,
                      'in-house',
                      <div className="p-8 text-center text-sm text-zinc-500">
                        No In-House parts found.
                      </div>
                    )}
                    <div className="hidden md:block rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] overflow-x-auto">
                      {inHouseParts.length === 0 ? (
                        <div className="p-10 text-center text-sm text-zinc-500">
                          No In-House parts found.
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                              {selectAllHead}
                              <th className="py-3 px-4 font-semibold">Part Name</th>
                              {showSubassemblyCol ? (
                                <th className="py-3 px-3 font-semibold">Subassembly</th>
                              ) : null}
                              <th className="py-3 px-3 font-semibold">Part Number</th>
                              <th className="py-3 px-3 font-semibold">Rev</th>
                              <th className="py-3 px-3 font-semibold text-right">Qty</th>
                              <th className="py-3 px-3 font-semibold text-right">
                                Spares Req
                              </th>
                              <th className="py-3 px-3 font-semibold">Material</th>
                              <th className="py-3 px-3 font-semibold">Machines</th>
                              <th className="py-3 px-3 font-semibold">Priority</th>
                              <th className="py-3 px-3 font-semibold">Status</th>
                              <th className="py-3 px-4 font-semibold text-right">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          {bomMode === 'structured' ? (
                            renderStructuredTableBody(10 + extraCols, renderInHouseRow)
                          ) : (
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                              {inHouseParts.map((p) => renderInHouseRow(p))}
                            </tbody>
                          )}
                        </table>
                      )}
                    </div>
                  </>
                )
              ) : null}

              {/* TAB 3: PURCHASED PARTS (COTS) */}
              {!projectDataLoading && activeTab === 'purchased' ? (
                viewMode === 'kanban' ? (
                  renderKanban(
                    purchasedParts,
                    purchasedParts.some((p) => p.status === 'Denied')
                      ? ['Not Started', 'Requested', 'Shipping', 'Denied', 'Obtained']
                      : ['Not Started', 'Requested', 'Shipping', 'Obtained'],
                    editable
                      ? (p) =>
                          renderRequestOrUnsendAction(p, 'request-purchased', true)
                      : undefined
                  )
                ) : (
                  <>
                    {renderMobilePartsList(
                      purchasedParts,
                      'purchased',
                      <div className="p-8 text-center text-sm text-zinc-500">
                        No COTS / Purchased parts found.
                      </div>
                    )}
                    <div className="hidden md:block rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] overflow-x-auto">
                      {purchasedParts.length === 0 ? (
                        <div className="p-10 text-center text-sm text-zinc-500">
                          No COTS / Purchased parts found.
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                              {selectAllHead}
                              <th className="py-3 px-4 font-semibold">Part Name</th>
                              {showSubassemblyCol ? (
                                <th className="py-3 px-3 font-semibold">Subassembly</th>
                              ) : null}
                              <th className="py-3 px-3 font-semibold">Part Number</th>
                              <th className="py-3 px-3 font-semibold text-right">Qty</th>
                              <th className="py-3 px-3 font-semibold text-right">
                                Spares Req
                              </th>
                              <th className="py-3 px-3 font-semibold">Source</th>
                              <th className="py-3 px-3 font-semibold">Vendor</th>
                              <th className="py-3 px-3 font-semibold">Priority</th>
                              <th className="py-3 px-3 font-semibold">Status</th>
                              <th className="py-3 px-4 font-semibold text-right">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          {bomMode === 'structured' ? (
                            renderStructuredTableBody(9 + extraCols, renderPurchasedRow)
                          ) : (
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                              {purchasedParts.map((p) => renderPurchasedRow(p))}
                            </tbody>
                          )}
                        </table>
                      )}
                    </div>
                  </>
                )
              ) : null}

              {/* TAB 4: OUTSOURCED PARTS */}
              {!projectDataLoading && activeTab === 'outsourced' ? (
                viewMode === 'kanban' ? (
                  renderKanban(
                    outsourcedParts,
                    (
                      [
                        'Not Started',
                        'Requested',
                        ...(
                          [
                            'Needs Drawing',
                            'Needs CAM',
                            'Ready for Machine',
                            'Shipping',
                            'Denied',
                          ] as PartStatus[]
                        ).filter((st) =>
                          outsourcedParts.some((p) => p.status === st)
                        ),
                        'In-Progress',
                        'Obtained',
                      ] as PartStatus[]
                    ),
                    editable
                      ? (p) => {
                          if (p.costsMoney) {
                            return renderRequestOrUnsendAction(
                              p,
                              'request-outsourced',
                              true
                            );
                          }
                          if (
                            (
                              [
                                'Needs Drawing',
                                'Needs CAM',
                                'Ready for Machine',
                                'Shipping',
                              ] as PartStatus[]
                            ).includes(p.status)
                          ) {
                            return null;
                          }
                          const showRequestAction =
                            p.status === 'Not Started' ||
                            p.status === 'Denied' ||
                            p.status === 'Requested';
                          return (
                            <div className="flex items-center gap-1.5">
                              {showRequestAction
                                ? renderRequestOrUnsendAction(
                                    p,
                                    'request-outsourced',
                                    true
                                  )
                                : null}
                              <CustomSelect
                                ariaLabel={`Status for ${p.name}`}
                                value={p.status}
                                onChange={(val) =>
                                  void handleOutsourcedStatusChange(
                                    p,
                                    val as PartStatus
                                  )
                                }
                                size="xs"
                                className="bg-white dark:bg-[#09090B]"
                                options={[
                                  { value: 'Not Started', label: 'Not Started' },
                                  { value: 'Requested', label: 'Requested' },
                                  { value: 'In-Progress', label: 'In-Progress' },
                                  { value: 'Obtained', label: 'Obtained' },
                                ]}
                              />
                            </div>
                          );
                        }
                      : undefined
                  )
                ) : (
                  <>
                    {renderMobilePartsList(
                      outsourcedParts,
                      'outsourced',
                      <div className="p-8 text-center text-sm text-zinc-500">
                        No Outsourced parts found.
                      </div>
                    )}
                    <div className="hidden md:block rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] overflow-x-auto">
                      {outsourcedParts.length === 0 ? (
                        <div className="p-10 text-center text-sm text-zinc-500">
                          No Outsourced parts found.
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                              {selectAllHead}
                              <th className="py-3 px-4 font-semibold">Part Name</th>
                              {showSubassemblyCol ? (
                                <th className="py-3 px-3 font-semibold">Subassembly</th>
                              ) : null}
                              <th className="py-3 px-3 font-semibold">Part Number</th>
                              <th className="py-3 px-3 font-semibold">Rev</th>
                              <th className="py-3 px-3 font-semibold text-right">Qty</th>
                              <th className="py-3 px-3 font-semibold text-right">
                                Spares Req
                              </th>
                              <th className="py-3 px-3 font-semibold">Material</th>
                              <th className="py-3 px-3 font-semibold">Pathway</th>
                              <th className="py-3 px-3 font-semibold">Files</th>
                              <th className="py-3 px-3 font-semibold">Priority</th>
                              <th className="py-3 px-3 font-semibold">Status</th>
                              <th className="py-3 px-4 font-semibold text-right">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          {bomMode === 'structured' ? (
                            renderStructuredTableBody(11 + extraCols, renderOutsourcedRow)
                          ) : (
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                              {outsourcedParts.map((p) => renderOutsourcedRow(p))}
                            </tbody>
                          )}
                        </table>
                      )}
                    </div>
                  </>
                )
              ) : null}

              {/* TAB 5: SPARE PARTS */}
              {!projectDataLoading && activeTab === 'spares' ? (
                <>
                  {renderMobilePartsList(
                    spareParts,
                    'spares',
                    <div className="p-8 text-center space-y-1.5">
                      <p className="text-sm font-semibold">
                        No Spare Parts Recorded Yet
                      </p>
                      <p className="text-xs text-zinc-500">
                        Spare parts appear here automatically once Machining Manager or
                        Spending Manager records extras machined or ordered.
                      </p>
                    </div>
                  )}
                  <div className="hidden md:block rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] overflow-x-auto">
                    {spareParts.length === 0 ? (
                      <div className="p-10 text-center space-y-1.5">
                        <p className="text-sm font-semibold">
                          No Spare Parts Recorded Yet
                        </p>
                        <p className="text-xs text-zinc-500">
                          Spare parts appear here automatically once Machining Manager or
                          Spending Manager records extras machined or ordered.
                        </p>
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                            {selectAllHead}
                            <th className="py-3 px-4 font-semibold">Part Name</th>
                            {showSubassemblyCol ? (
                              <th className="py-3 px-3 font-semibold">Subassembly</th>
                            ) : null}
                            <th className="py-3 px-3 font-semibold">Part Number</th>
                            <th className="py-3 px-3 font-semibold">Rev</th>
                            <th className="py-3 px-3 font-semibold text-right">
                              Qty of Spares
                            </th>
                            <th className="py-3 px-3 font-semibold">Type</th>
                            <th className="py-3 px-3 font-semibold">Source</th>
                            <th className="py-3 px-3 font-semibold">
                              Material / Vendor
                            </th>
                            <th className="py-3 px-3 font-semibold">Files</th>
                            <th className="py-3 px-4 font-semibold text-right">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        {bomMode === 'structured' ? (
                          renderStructuredTableBody(9 + extraCols, renderSparesRow)
                        ) : (
                          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                            {spareParts.map((p) => renderSparesRow(p))}
                          </tbody>
                        )}
                      </table>
                    )}
                  </div>
                </>
              ) : null}
            </>
          );
        })()}
      </main>

      {/* Create Subassembly Modal */}
      <Modal
        open={createSubOpen}
        onClose={() => setCreateSubOpen(false)}
        title="Create Subassembly"
        subtitle={`Inside ${selectedProject.name}`}
        maxWidth="md"
      >
        <form onSubmit={handleCreateSubassembly} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Parent Assembly
            </label>
            <CustomSelect
              ariaLabel="Parent Assembly"
              value={newSubParentId}
              onChange={setNewSubParentId}
              size="md"
              className="w-full py-2.5"
              options={[
                {
                  value: '',
                  label: `${formatMainBomLabel(selectedProject)} (Top Level)`,
                },
                ...subTreeList.map((item) => ({
                  value: item.subassembly.id,
                  label: `${'— '.repeat(item.depth)}${
                    item.subassembly.assemblyNumber
                      ? `${item.subassembly.name} · ${item.subassembly.assemblyNumber}`
                      : item.subassembly.name
                  }`,
                })),
              ]}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Subassembly Name
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={newSubName}
                onChange={(e) => setNewSubName(e.target.value)}
                placeholder="e.g., Swerve Drive"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Assembly Number
              </label>
              <input
                type="text"
                required
                maxLength={40}
                value={newSubNumber}
                onChange={(e) => setNewSubNumber(e.target.value)}
                placeholder="e.g., 451-100"
                className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm font-mono-tabular"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Description (Optional)
            </label>
            <textarea
              rows={2}
              maxLength={500}
              value={newSubDesc}
              onChange={(e) => setNewSubDesc(e.target.value)}
              placeholder="Assembly notes, mechanisms, or build instructions..."
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
            />
          </div>
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Drawing PDFs (Optional · up to 15, max 50 MB each)
            </label>
            <label className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-red-500 cursor-pointer text-xs font-medium">
              <Upload className="w-4 h-4 text-red-500" />
              <span>Attach Drawing PDFs ({newSubPdfFiles.length} / 15)</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="sr-only"
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = '';
                  if (files.length === 0) return;
                  try {
                    const valid: File[] = [];
                    for (const f of files) {
                      if (
                        f.type !== 'application/pdf' &&
                        !f.name.toLowerCase().endsWith('.pdf')
                      ) {
                        pushToast('error', `"${f.name}" is not a PDF file.`);
                        continue;
                      }
                      validateFileSize(f);
                      valid.push(f);
                    }
                    setNewSubPdfFiles((prev) => [...prev, ...valid].slice(0, 15));
                  } catch (err) {
                    pushToast(
                      'error',
                      err instanceof Error ? err.message : 'PDF file too large.'
                    );
                  }
                }}
              />
            </label>
            {newSubPdfFiles.length > 0 ? (
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {newSubPdfFiles.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-zinc-200 dark:border-zinc-800 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <FileText className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      <span className="truncate">{f.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setNewSubPdfFiles((prev) =>
                          prev.filter((_, i) => i !== idx)
                        )
                      }
                      className="text-zinc-400 hover:text-red-500 shrink-0"
                      title="Remove file"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateSubOpen(false)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingSub}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
            >
              {creatingSub ? 'Creating...' : 'Create Subassembly'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Main BOM Modal */}
      <Modal
        open={editMainBomOpen}
        onClose={() => setEditMainBomOpen(false)}
        title="Edit Main BOM"
        subtitle={`Project: ${selectedProject.name}`}
        maxWidth="sm"
      >
        <form onSubmit={handleUpdateMainBom} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Main BOM Name
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={editMainBomName}
              onChange={(e) => setEditMainBomName(e.target.value)}
              placeholder="Main BOM"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Main Assembly Number (Optional)
            </label>
            <input
              type="text"
              maxLength={40}
              value={editMainBomNumber}
              onChange={(e) => setEditMainBomNumber(e.target.value)}
              placeholder="e.g., 451-000"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm font-mono-tabular"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Description (Optional)
            </label>
            <textarea
              rows={3}
              maxLength={500}
              value={editMainBomDesc}
              onChange={(e) => setEditMainBomDesc(e.target.value)}
              placeholder="Notes or scope for the Main BOM assembly..."
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
            />
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => {
                setEditMainBomOpen(false);
                setAssemblyDrawingsTarget({ kind: 'main' });
              }}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:border-red-500 text-xs font-semibold"
            >
              <FileText className="w-3.5 h-3.5 text-red-500" />
              <span>
                Manage Drawing PDFs ({selectedProject.mainBomDrawingPdfs?.length || 0})
              </span>
            </button>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditMainBomOpen(false)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingMainBom}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
            >
              {savingMainBom ? 'Saving...' : 'Save Main BOM'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Subassembly Delete Modal (when subtree has nested children or parts) */}
      <Modal
        open={confirmDeleteSub !== null}
        onClose={() => {
          if (!deletingSub) setConfirmDeleteSub(null);
        }}
        title="Delete Subassembly"
        subtitle={
          confirmDeleteSub
            ? confirmDeleteSub.assemblyNumber
              ? `${confirmDeleteSub.name} · ${confirmDeleteSub.assemblyNumber}`
              : confirmDeleteSub.name
            : ''
        }
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
            Delete{' '}
            <strong className="text-zinc-900 dark:text-white">
              {confirmDeleteSub?.name}
            </strong>{' '}
            and all parts and nested child subassemblies inside it? You can restore
            the full subtree with Undo during this session.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={deletingSub}
              onClick={() => setConfirmDeleteSub(null)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deletingSub}
              onClick={async () => {
                if (!confirmDeleteSub) return;
                const target = confirmDeleteSub;
                setDeletingSub(true);
                await executeDeleteSubassembly(target);
                setDeletingSub(false);
                setConfirmDeleteSub(null);
              }}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white"
            >
              {deletingSub ? 'Deleting...' : 'Delete Subassembly'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Confirm Part Delete Modal */}
      <Modal
        open={confirmDeletePart !== null}
        onClose={() => setConfirmDeletePart(null)}
        title="Delete Part"
        subtitle={
          confirmDeletePart
            ? `${confirmDeletePart.partNumber}${
                confirmDeletePart.type === 'Custom' && confirmDeletePart.revision
                  ? ` (Rev ${confirmDeletePart.revision})`
                  : ''
              } · ${confirmDeletePart.name}`
            : ''
        }
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            Are you sure you want to remove this part from the BOM? You can restore
            it with Undo during this session.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmDeletePart(null)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!confirmDeletePart) return;
                const target = confirmDeletePart;
                const projId = selectedProject.id;
                const refs = target.sourceParts.map((ref) => ({
                  subId: ref.subassemblyId,
                  part: { ...ref.part },
                }));
                try {
                  for (const item of refs) {
                    await deletePart(projId, item.subId, item.part.id, {
                      preserveStorage: true,
                      silent: refs.length > 1,
                    });
                  }
                  if (refs.length > 1) {
                    pushToast(
                      'success',
                      `Removed "${target.name}" across ${refs.length} subassemblies.`
                    );
                  }
                  recordUndo('parts-manager', {
                    label: `Delete part "${target.name}"`,
                    undo: async () => {
                      await Promise.all(
                        refs.map((item) =>
                          restorePartSnapshot(
                            projId,
                            item.subId,
                            item.part.id,
                            item.part,
                            'create'
                          )
                        )
                      );
                    },
                    redo: async () => {
                      await Promise.all(
                        refs.map((item) =>
                          deletePart(projId, item.subId, item.part.id, {
                            preserveStorage: true,
                            silent: true,
                          })
                        )
                      );
                    },
                  });
                  setConfirmDeletePart(null);
                } catch (err) {
                  pushToast(
                    'error',
                    err instanceof Error ? err.message : 'Failed to delete part.'
                  );
                }
              }}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
            >
              Delete Part
            </button>
          </div>
        </div>
      </Modal>

      {/* Conditional Add/Edit Part Wizard */}
      {editable ? (
        <PartWizardModal
          open={wizardOpen}
          onClose={() => {
            setWizardOpen(false);
            setEditingPart(null);
          }}
          projectId={selectedProject.id}
          subassemblyId={
            editingPart
              ? editingPart.subassemblyId
              : wizardTargetSubId ||
                (selectedSubId === 'main'
                  ? MAIN_BOM_SUBASSEMBLY_ID
                  : selectedSubId)
          }
          subassemblyLabel={(() => {
            const targetSubId = editingPart
              ? editingPart.subassemblyId
              : wizardTargetSubId ||
                (selectedSubId === 'main'
                  ? MAIN_BOM_SUBASSEMBLY_ID
                  : selectedSubId);
            if (
              targetSubId === MAIN_BOM_SUBASSEMBLY_ID ||
              targetSubId === 'main'
            ) {
              return formatMainBomLabel(selectedProject);
            }
            const subObj = subassemblies.find((s) => s.id === targetSubId);
            return subObj
              ? subObj.assemblyNumber
                ? `${subObj.name} · ${subObj.assemblyNumber}`
                : subObj.name
              : targetSubId;
          })()}
          existingPartsInProject={allParts}
          editingPart={editingPart}
        />
      ) : null}

      {/* Edit Subassembly Modal */}
      <Modal
        open={editingSub !== null}
        onClose={() => setEditingSub(null)}
        title="Edit Subassembly"
        subtitle={`Inside ${selectedProject.name}`}
        maxWidth="sm"
      >
        <form onSubmit={handleUpdateSubassembly} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Parent Assembly
            </label>
            <CustomSelect
              ariaLabel="Parent Assembly"
              value={editSubParentId}
              onChange={setEditSubParentId}
              size="md"
              className="w-full py-2.5"
              options={[
                {
                  value: '',
                  label: `${formatMainBomLabel(selectedProject)} (Top Level)`,
                },
                ...(() => {
                  const excluded = editingSub
                    ? new Set(
                        getDescendantSubassemblyIds(editingSub.id, subassemblies)
                      )
                    : new Set<string>();
                  return subTreeList
                    .filter((item) => !excluded.has(item.subassembly.id))
                    .map((item) => ({
                      value: item.subassembly.id,
                      label: `${'— '.repeat(item.depth)}${
                        item.subassembly.assemblyNumber
                          ? `${item.subassembly.name} · ${item.subassembly.assemblyNumber}`
                          : item.subassembly.name
                      }`,
                    }));
                })(),
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Subassembly Name
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={editSubName}
              onChange={(e) => setEditSubName(e.target.value)}
              placeholder="e.g., Swerve Drive"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Assembly Number
            </label>
            <input
              type="text"
              required
              maxLength={40}
              value={editSubNumber}
              onChange={(e) => setEditSubNumber(e.target.value)}
              placeholder="e.g., 451-100"
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm font-mono-tabular"
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              Description (Optional)
            </label>
            <textarea
              rows={3}
              maxLength={500}
              value={editSubDesc}
              onChange={(e) => setEditSubDesc(e.target.value)}
              placeholder="Assembly notes, mechanisms, or build instructions..."
              className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
            />
          </div>
          {editingSub ? (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  const targetId = editingSub.id;
                  setEditingSub(null);
                  setAssemblyDrawingsTarget({
                    kind: 'subassembly',
                    subId: targetId,
                  });
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:border-red-500 text-xs font-semibold"
              >
                <FileText className="w-3.5 h-3.5 text-red-500" />
                <span>
                  Manage Drawing PDFs ({editingSub.drawingPdfs?.length || 0})
                </span>
              </button>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingSub(null)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingSubEdit}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white"
            >
              {savingSubEdit ? 'Saving...' : 'Save Subassembly'}
            </button>
          </div>
        </form>
      </Modal>

      {editProjectModal}
      {confirmDeleteProjectModal}

      {/* Bulk Edit Modal */}
      {editable ? (
        <BulkEditModal
          open={bulkEditOpen}
          onClose={() => setBulkEditOpen(false)}
          projectId={selectedProject.id}
          selectedParts={selectedParts}
          onSaved={() => {
            setSelectedPartIds([]);
            setBulkSelectMode(false);
          }}
        />
      ) : null}

      {/* Bulk Request Modal (Purchased / Outsourced) */}
      {editable &&
      (activeTab === 'purchased' || activeTab === 'outsourced') ? (
        <BulkRequestModal
          open={bulkRequestOpen}
          onClose={() => setBulkRequestOpen(false)}
          projectId={selectedProject.id}
          mode={activeTab === 'outsourced' ? 'outsourced' : 'purchased'}
          candidates={bulkRequestCandidates}
          initialSelectedIds={bulkSelectMode ? selectedPartIds : []}
          onSubmitted={() => {
            if (bulkSelectMode) {
              setSelectedPartIds([]);
              setBulkSelectMode(false);
            }
          }}
        />
      ) : null}

      {/* Bulk Move Parts Modal */}
      {editable ? (
        <Modal
          open={bulkMoveOpen}
          onClose={() => {
            if (!bulkMoving) setBulkMoveOpen(false);
          }}
          title={`Move ${selectedParts.length} Selected Part${
            selectedParts.length === 1 ? '' : 's'
          }`}
          subtitle={selectedProject.name}
          maxWidth="md"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (bulkMoving || selectedParts.length === 0) return;
              setBulkMoving(true);
              const rawIds = selectedParts.flatMap((agg) =>
                agg.sourceParts.map((sp) => sp.part.id)
              );
              try {
                await executeMovePartsToSubassembly(
                  rawIds,
                  bulkMoveTargetSubId,
                  { clearBulkSelection: true }
                );
                setBulkMoveOpen(false);
              } finally {
                setBulkMoving(false);
              }
            }}
            className="space-y-4"
          >
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]">
              {selectedParts.map((p) => (
                <span
                  key={`${p.subassemblyId}-${p.id}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#131317] border border-zinc-200 dark:border-zinc-800 text-[11px] font-medium"
                >
                  <span className="font-mono-tabular text-red-600 dark:text-red-400">
                    {p.partNumber}
                  </span>
                  <span className="truncate max-w-[160px]">{p.name}</span>
                </span>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                Destination Assembly / Subassembly
              </label>
              <CustomSelect
                ariaLabel="Destination assembly"
                value={bulkMoveTargetSubId}
                onChange={setBulkMoveTargetSubId}
                size="md"
                className="w-full py-2.5"
                options={[
                  {
                    value: MAIN_BOM_SUBASSEMBLY_ID,
                    label: `${formatMainBomLabel(selectedProject)} (Main BOM)`,
                  },
                  ...subTreeList.map((item) => ({
                    value: item.subassembly.id,
                    label: `${'— '.repeat(item.depth)}${
                      item.subassembly.assemblyNumber
                        ? `${item.subassembly.name} · ${item.subassembly.assemblyNumber}`
                        : item.subassembly.name
                    }`,
                  })),
                ]}
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={bulkMoving}
                onClick={() => setBulkMoveOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bulkMoving || selectedParts.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white"
              >
                <FolderInput className="w-3.5 h-3.5" />
                <span>
                  {bulkMoving
                    ? 'Moving...'
                    : `Move ${selectedParts.length} Part${
                        selectedParts.length === 1 ? '' : 's'
                      }`}
                </span>
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {/* Confirm Bulk Delete Modal */}
      <Modal
        open={confirmBulkDeleteOpen}
        onClose={() => setConfirmBulkDeleteOpen(false)}
        title={`Delete ${selectedParts.length} Selected Part${
          selectedParts.length === 1 ? '' : 's'
        }`}
        subtitle={selectedProject.name}
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            Are you sure you want to remove the {selectedParts.length} selected
            part{selectedParts.length === 1 ? '' : 's'} from the BOM? You can
            restore them with Undo during this session.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={bulkDeleting}
              onClick={() => setConfirmBulkDeleteOpen(false)}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={bulkDeleting}
              onClick={async () => {
                setBulkDeleting(true);
                const projId = selectedProject.id;
                const count = selectedParts.length;
                const refs = selectedParts.flatMap((agg) =>
                  agg.sourceParts.map((ref) => ({
                    subId: ref.subassemblyId,
                    part: { ...ref.part },
                  }))
                );
                try {
                  for (const item of refs) {
                    await deletePart(projId, item.subId, item.part.id, {
                      preserveStorage: true,
                      silent: true,
                    });
                  }
                  pushToast(
                    'success',
                    `Removed ${count} selected part${count === 1 ? '' : 's'} from BOM.`
                  );
                  recordUndo('parts-manager', {
                    label: `Bulk delete ${count} part${count === 1 ? '' : 's'}`,
                    undo: async () => {
                      await Promise.all(
                        refs.map((item) =>
                          restorePartSnapshot(
                            projId,
                            item.subId,
                            item.part.id,
                            item.part,
                            'create'
                          )
                        )
                      );
                    },
                    redo: async () => {
                      await Promise.all(
                        refs.map((item) =>
                          deletePart(projId, item.subId, item.part.id, {
                            preserveStorage: true,
                            silent: true,
                          })
                        )
                      );
                    },
                  });
                  setConfirmBulkDeleteOpen(false);
                  setSelectedPartIds([]);
                  setBulkSelectMode(false);
                } catch (err) {
                  pushToast(
                    'error',
                    err instanceof Error
                      ? err.message
                      : 'Failed to delete selected parts.'
                  );
                } finally {
                  setBulkDeleting(false);
                }
              }}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white"
            >
              {bulkDeleting ? 'Deleting...' : 'Delete Selected'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Kanban Purchase Request Webhook Confirmation Modal */}
      <Modal
        open={kanbanRequestPrompt !== null}
        onClose={() => {
          if (!kanbanRequestBusy) setKanbanRequestPrompt(null);
        }}
        preventClose={kanbanRequestBusy}
        title={
          kanbanRequestPrompt?.part.source === 'Outsourced' &&
          !kanbanRequestPrompt.part.costsMoney
            ? 'Send Outsourced Request'
            : 'Send Purchase Request'
        }
        subtitle={
          kanbanRequestPrompt
            ? `${kanbanRequestPrompt.part.partNumber} · ${kanbanRequestPrompt.part.name}`
            : ''
        }
        maxWidth="md"
      >
        {kanbanRequestPrompt ? (
          <div className="space-y-4">
            <p className="text-xs text-zinc-600 dark:text-zinc-300">
              Move <strong>{kanbanRequestPrompt.part.name}</strong> to{' '}
              <strong>Requested</strong>
              {kanbanRequestPrompt.part.source === 'Outsourced' &&
              !kanbanRequestPrompt.part.costsMoney
                ? '.'
                : ' in Spending Manager.'}
            </p>

            <WebhookNotifyControls
              sendWebhook={kanbanSendWebhook}
              onSendWebhookChange={setKanbanSendWebhook}
              pingSelection={kanbanPingSelection}
              onPingSelectionChange={setKanbanPingSelection}
              roles={webhookSettings.roles}
              disabled={kanbanRequestBusy}
              compact
            />

            {kanbanSendWebhook && kanbanRequestPrompt.part.attachedFiles.length > 0 ? (
              <WebhookFileAttachments
                partName={kanbanRequestPrompt.part.name}
                totalQuantity={
                  kanbanRequestPrompt.part.quantity +
                  kanbanRequestPrompt.part.sparesRequested
                }
                attachedFiles={kanbanRequestPrompt.part.attachedFiles}
                selection={kanbanFileSelection}
                onChange={setKanbanFileSelection}
                disabled={kanbanRequestBusy}
              />
            ) : null}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={kanbanRequestBusy}
                onClick={() => setKanbanRequestPrompt(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={kanbanRequestBusy}
                onClick={async () => {
                  const pending = kanbanRequestPrompt;
                  if (!pending) return;
                  setKanbanRequestBusy(true);
                  try {
                    await executeKanbanDrop(pending.part, pending.targetStatus, {
                      sendWebhook: kanbanSendWebhook,
                      pingSelection: kanbanPingSelection,
                      fileSelection: kanbanFileSelection,
                    });
                    setKanbanRequestPrompt(null);
                  } finally {
                    setKanbanRequestBusy(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white disabled:opacity-50"
              >
                {kanbanRequestBusy ? 'Sending...' : 'Confirm Request'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Detail & Action Modals */}
      <DetailModals
        modal={detailModal}
        onClose={() => setDetailModal(null)}
        onSwitchModal={(next) => setDetailModal(next)}
        projectId={selectedProject.id}
        undoScope="parts-manager"
      />

      {/* Assembly Drawing PDFs Modal */}
      <AssemblyDrawingsModal
        target={resolvedAssemblyDrawingsTarget}
        editable={editable}
        onClose={() => setAssemblyDrawingsTarget(null)}
      />
    </div>
  );
};
