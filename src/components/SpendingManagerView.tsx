import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  DollarSign,
  GripVertical,
  History,
  Image as ImageIcon,
  Kanban,
  Layers,
  LayoutGrid,
  ListTree,
  Lock,
  Search,
  StickyNote,
} from 'lucide-react';
import { useApp, useProjectDetails } from '../context/AppContext';
import {
  AggregatedPart,
  PRIORITIES,
  PartPriority,
  PartStatus,
  SPENDING_SORT_OPTIONS,
  SpendingSortOption,
} from '../types';
import {
  buildFlattenedScopeParts,
  buildSubassemblyTreeList,
  formatMainBomLabel,
  getDescendantSubassemblyIds,
  getSubassemblyBreadcrumb,
} from '../utils/bomAggregator';
import { computeNextPartSnapshot } from '../utils/undoHelpers';
import { useResizableSidebar } from '../hooks/useResizableSidebar';
import {
  AssemblySidebarResizeHandle,
  CollapseSidebarButton,
  CollapsedAssemblyRail,
} from './ui/ResizableAssemblySidebar';
import { CustomSelect } from './ui/CustomSelect';
import { StatusProgressBar } from './ui/StatusProgressBar';
import { PriorityLabel, StatusLabel } from './ui/StatusText';
import { SubassemblyLabels } from './ui/SubassemblyLabels';
import { UndoRedoButtons } from './ui/UndoRedoButtons';
import { ActiveDetailModal, DetailModals } from './modals/DetailModals';

function getEffectiveSpendingStatus(p: AggregatedPart): PartStatus {
  const isInventorySparesOnly = p.source === 'Inventory';
  if (
    isInventorySparesOnly &&
    p.status === 'Obtained' &&
    p.totalOrdered === 0 &&
    p.sparesRequested > 0
  ) {
    return 'Requested';
  }
  return p.status;
}

function isSpendingQueuePart(p: AggregatedPart): boolean {
  const isBuyableCots = p.type === 'COTS';
  const isPaidOutsourced = p.source === 'Outsourced' && p.costsMoney;
  if (!isBuyableCots && !isPaidOutsourced) return false;

  const isActiveStatus =
    p.status === 'Requested' ||
    p.status === 'Needs Drawing' ||
    p.status === 'Needs CAM' ||
    p.status === 'Ready for Machine' ||
    p.status === 'In-Progress' ||
    p.status === 'Denied' ||
    p.status === 'Shipping' ||
    (p.source !== 'Inventory' && p.status === 'Obtained');
  const isInventorySparesPurchase =
    p.source === 'Inventory' &&
    (p.sparesRequested > 0 || p.totalOrdered > 0);
  return isActiveStatus || isInventorySparesPurchase;
}

function getOrderQtyForEstimate(p: AggregatedPart): number {
  if (p.totalOrdered > 0) return p.totalOrdered;
  if (p.source === 'Inventory') return p.sparesRequested || 0;
  return p.quantity + (p.sparesRequested || 0);
}

function getEstimatedLineCost(p: AggregatedPart): number | null {
  if (typeof p.price !== 'number' || !Number.isFinite(p.price)) return null;
  return Math.round(p.price * getOrderQtyForEstimate(p) * 100) / 100;
}

function getUnitPrice(p: AggregatedPart): number | null {
  return typeof p.price === 'number' && Number.isFinite(p.price)
    ? p.price
    : null;
}

interface SpendingManagerViewProps {
  selectedProjectId: string | null;
  onSelectProject: (projectId: string | null) => void;
}

export const SpendingManagerView: React.FC<SpendingManagerViewProps> = ({
  selectedProjectId,
  onSelectProject,
}) => {
  const {
    projects,
    projectsLoading,
    spendingUnlocked,
    unlockSpending,
    userPreferences,
    spendingSettings,
    updatePart,
    restorePartSnapshot,
    recordUndo,
    pushToast,
  } = useApp();
  const [passInput, setPassInput] = useState('');
  const [passError, setPassError] = useState('');
  const [selectedSubId, setSelectedSubId] = useState<'main' | string>('main');
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<
    Record<string, boolean>
  >({});
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'cards' | 'kanban'>(
    userPreferences.defaultQueueView
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<
    'ALL' | 'Purchased' | 'Outsourced' | 'Inventory'
  >('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PartStatus>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | PartPriority>('ALL');
  const [supplierFilter, setSupplierFilter] = useState<'ALL' | string>('ALL');
  const [sortBy, setSortBy] = useState<SpendingSortOption>(
    spendingSettings.defaultPriceSort
  );
  const [highlightHighCost, setHighlightHighCost] = useState<boolean>(
    spendingSettings.defaultHighlightHighCost
  );
  const [detailModal, setDetailModal] = useState<ActiveDetailModal>(null);
  const [draggedPartId, setDraggedPartId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<PartStatus | null>(null);
  const sidebar = useResizableSidebar();

  useEffect(() => {
    setViewMode(userPreferences.defaultQueueView);
  }, [userPreferences.defaultQueueView]);

  useEffect(() => {
    setSortBy(spendingSettings.defaultPriceSort);
  }, [spendingSettings.defaultPriceSort]);

  useEffect(() => {
    setHighlightHighCost(spendingSettings.defaultHighlightHighCost);
  }, [spendingSettings.defaultHighlightHighCost]);

  useEffect(() => {
    setSelectedSubId('main');
    setCollapsedTreeIds({});
    setMobileTreeOpen(false);
  }, [selectedProjectId]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const { subassemblies, allParts, loading } = useProjectDetails(
    spendingUnlocked ? selectedProjectId : null
  );

  const subTreeList = useMemo(
    () => buildSubassemblyTreeList(subassemblies),
    [subassemblies]
  );

  useEffect(() => {
    if (
      selectedSubId !== 'main' &&
      !loading &&
      !subassemblies.some((s) => s.id === selectedSubId)
    ) {
      setSelectedSubId('main');
    }
  }, [selectedSubId, loading, subassemblies]);

  const activeSubassembly = useMemo(
    () => subassemblies.find((s) => s.id === selectedSubId) ?? null,
    [subassemblies, selectedSubId]
  );

  const breadcrumbChain = useMemo(() => {
    if (selectedSubId === 'main') return [];
    return getSubassemblyBreadcrumb(selectedSubId, subassemblies);
  }, [selectedSubId, subassemblies]);

  const nestedChildCount = useMemo(() => {
    if (selectedSubId === 'main') return subassemblies.length;
    return Math.max(
      0,
      getDescendantSubassemblyIds(selectedSubId, subassemblies).length - 1
    );
  }, [selectedSubId, subassemblies]);

  const hasNestedSubassemblies = useMemo(
    () => subTreeList.some((item) => item.childrenIds.length > 0),
    [subTreeList]
  );

  const visibleSubTreeList = useMemo(() => {
    const parentById = new Map(
      subTreeList.map((t) => [t.subassembly.id, t.parentId])
    );
    return subTreeList.filter((item) => {
      let curParent = item.parentId;
      const seen = new Set<string>();
      while (curParent && !seen.has(curParent)) {
        seen.add(curParent);
        if (collapsedTreeIds[curParent]) return false;
        curParent = parentById.get(curParent) || '';
      }
      return true;
    });
  }, [subTreeList, collapsedTreeIds]);

  const scopeJobStats = useMemo(() => {
    const map = new Map<string, { total: number; active: number }>();
    const mainJobs = buildFlattenedScopeParts(
      allParts,
      subassemblies,
      'main',
      selectedProject
    ).filter(isSpendingQueuePart);
    map.set('main', {
      total: mainJobs.length,
      active: mainJobs.filter((p) => {
        const st = getEffectiveSpendingStatus(p);
        return st !== 'Obtained' && st !== 'Denied';
      }).length,
    });
    for (const sub of subassemblies) {
      const jobs = buildFlattenedScopeParts(
        allParts,
        subassemblies,
        sub.id,
        selectedProject
      ).filter(isSpendingQueuePart);
      map.set(sub.id, {
        total: jobs.length,
        active: jobs.filter((p) => {
          const st = getEffectiveSpendingStatus(p);
          return st !== 'Obtained' && st !== 'Denied';
        }).length,
      });
    }
    return map;
  }, [allParts, subassemblies, selectedProject]);

  const showProvenanceLabels = useMemo(
    () =>
      selectedSubId === 'main' ||
      getDescendantSubassemblyIds(selectedSubId, subassemblies).length > 1,
    [selectedSubId, subassemblies]
  );

  const getEffectiveStatus = getEffectiveSpendingStatus;

  const basePurchaseRequests: AggregatedPart[] = useMemo(() => {
    const base = buildFlattenedScopeParts(
      allParts,
      subassemblies,
      selectedSubId,
      selectedProject
    );

    return base.filter(isSpendingQueuePart);
  }, [selectedSubId, allParts, subassemblies, selectedProject]);

  const handleKanbanDrop = async (targetStatus: PartStatus) => {
    const partId = draggedPartId;
    setDraggedPartId(null);
    setDragOverStatus(null);
    if (!spendingUnlocked || !partId || !selectedProject) return;

    const part =
      purchaseRequests.find((p) => p.id === partId) ||
      basePurchaseRequests.find((p) => p.id === partId);
    if (!part) return;

    const currentEffectiveStatus = getEffectiveStatus(part);
    if (currentEffectiveStatus === targetStatus) return;

    if (
      part.type === 'COTS' &&
      (targetStatus === 'Needs Drawing' ||
        targetStatus === 'Needs CAM' ||
        targetStatus === 'Ready for Machine' ||
        targetStatus === 'In-Progress')
    ) {
      pushToast(
        'info',
        'COTS parts only move between Requested, Shipping, Denied, and Obtained.'
      );
      return;
    }

    const projId = selectedProject.id;
    const refs = part.sourceParts;
    const entries = refs.map((ref) => {
      const updates =
        part.source === 'Inventory'
          ? targetStatus === 'Requested'
            ? { status: 'Obtained' as PartStatus, totalOrdered: 0 }
            : targetStatus === 'Obtained'
            ? {
                status: 'Obtained' as PartStatus,
                totalOrdered:
                  ref.part.sparesRequested || ref.part.totalOrdered || 0,
                sparesCount:
                  (ref.part.sparesCount || 0) +
                  (ref.part.totalOrdered === 0
                    ? ref.part.sparesRequested || 0
                    : 0),
              }
            : { status: targetStatus }
          : { status: targetStatus };

      return {
        subId: ref.subassemblyId,
        partId: ref.part.id,
        updates,
        before: ref.part,
        after: computeNextPartSnapshot(ref.part, updates),
      };
    });

    try {
      await Promise.all(
        entries.map((e) => updatePart(projId, e.subId, e.partId, e.updates))
      );

      recordUndo('spending', {
        label: `Moved ${part.partNumber} to ${targetStatus}`,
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
      pushToast('success', `Moved ${part.partNumber} to ${targetStatus}.`);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to update purchase status.'
      );
    }
  };

  const availableSuppliers = useMemo(() => {
    const set = new Set<string>();
    for (const p of basePurchaseRequests) {
      if (sourceFilter !== 'ALL' && p.source !== sourceFilter) continue;
      const s = (p.type === 'COTS' ? p.vendor : p.manufacturer).trim();
      if (s) set.add(s);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [basePurchaseRequests, sourceFilter]);

  useEffect(() => {
    if (
      supplierFilter !== 'ALL' &&
      !availableSuppliers.includes(supplierFilter)
    ) {
      setSupplierFilter('ALL');
    }
  }, [supplierFilter, availableSuppliers]);

  const matchesSearchAndNonStatus = (p: AggregatedPart) => {
    if (sourceFilter !== 'ALL' && p.source !== sourceFilter) return false;
    if (priorityFilter !== 'ALL' && p.priority !== priorityFilter) return false;
    if (supplierFilter !== 'ALL') {
      const sup = (p.type === 'COTS' ? p.vendor : p.manufacturer).trim();
      if (sup !== supplierFilter) return false;
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.partNumber.toLowerCase().includes(q) ||
      (p.type === 'Custom' && (p.revision || '').toLowerCase().includes(q)) ||
      p.vendor.toLowerCase().includes(q) ||
      p.manufacturer.toLowerCase().includes(q) ||
      p.sourceParts.some(
        (s) =>
          s.subassemblyName.toLowerCase().includes(q) ||
          s.assemblyNumber.toLowerCase().includes(q)
      )
    );
  };

  const statusStatsParts = useMemo(
    () =>
      basePurchaseRequests
        .filter(matchesSearchAndNonStatus)
        .map((p) => ({ ...p, status: getEffectiveStatus(p) })),
    [
      basePurchaseRequests,
      searchQuery,
      sourceFilter,
      priorityFilter,
      supplierFilter,
    ]
  );

  const purchaseRequests: AggregatedPart[] = useMemo(() => {
    const filtered = basePurchaseRequests.filter((p) => {
      if (!matchesSearchAndNonStatus(p)) return false;
      if (statusFilter !== 'ALL' && getEffectiveStatus(p) !== statusFilter) {
        return false;
      }
      return true;
    });

    if (sortBy === 'default') return filtered;

    const direction = sortBy.endsWith('-asc') ? 1 : -1;
    const useUnitPrice = sortBy.startsWith('unit-');

    return [...filtered].sort((a, b) => {
      const aVal = useUnitPrice ? getUnitPrice(a) : getEstimatedLineCost(a);
      const bVal = useUnitPrice ? getUnitPrice(b) : getEstimatedLineCost(b);
      if (aVal === null && bVal === null) return 0;
      if (aVal === null) return 1;
      if (bVal === null) return -1;
      return (aVal - bVal) * direction;
    });
  }, [
    basePurchaseRequests,
    searchQuery,
    sourceFilter,
    priorityFilter,
    supplierFilter,
    statusFilter,
    sortBy,
  ]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    sourceFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    priorityFilter !== 'ALL' ||
    supplierFilter !== 'ALL';

  const clearFilters = () => {
    setSearchQuery('');
    setSourceFilter('ALL');
    setStatusFilter('ALL');
    setPriorityFilter('ALL');
    setSupplierFilter('ALL');
  };

  if (!spendingUnlocked) {
    return (
      <div className="min-h-[calc(100vh-3.5rem)] flex items-center justify-center p-4">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!(await unlockSpending(passInput))) {
              setPassError('Incorrect Spending Manager passkey.');
            }
          }}
          className="w-full max-w-sm rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-6 space-y-4 shadow-xl"
        >
          <div className="flex items-center gap-2.5">
            <Lock className="w-5 h-5 text-red-500" />
            <h1 className="text-xl font-bold">Spending Manager Access</h1>
          </div>
          <p className="text-xs text-zinc-500">
            Enter the Spending Manager passkey to view and approve purchase
            requests.
          </p>
          <input
            type="password"
            autoFocus
            value={passInput}
            onChange={(e) => {
              setPassInput(e.target.value);
              setPassError('');
            }}
            placeholder="Enter passkey"
            className="w-full px-3.5 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm"
          />
          {passError ? (
            <p className="text-xs font-medium text-red-500">{passError}</p>
          ) : null}
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
          >
            Unlock Spending Manager
          </button>
        </form>
      </div>
    );
  }

  if (!selectedProject) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              Spending Manager — Select Project
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
              Select a Project to review and approve COTS and paid outsourced
              purchase requests.
            </p>
          </div>
          <UndoRedoButtons scope="spending" />
        </div>

        {projectsLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-44 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] animate-pulse"
              />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center text-sm text-zinc-500">
            No Projects available yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {projects.map((proj) => (
              <button
                key={proj.id}
                type="button"
                onClick={() => {
                  setSelectedSubId('main');
                  onSelectProject(proj.id);
                }}
                className="group text-left rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] hover:border-red-500/70 p-5 transition-all active:scale-[0.985] flex items-center gap-4"
              >
                <div className="w-12 h-12 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center shrink-0">
                  <DollarSign className="w-6 h-6 text-red-500" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-zinc-900 dark:text-white truncate group-hover:text-red-500 transition-colors">
                    {proj.name}
                  </h2>
                  {proj.description ? (
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2 mt-0.5">
                      {proj.description}
                    </p>
                  ) : null}
                  <p className="text-xs text-zinc-500 mt-0.5">Open Purchase Queue →</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const formatUsd = (amount: number) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);

  const thresholdAmount = spendingSettings.highCostThreshold;
  const thresholdLabel = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: Number.isInteger(thresholdAmount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(thresholdAmount);

  const queueEstimatedTotal = purchaseRequests.reduce((sum, p) => {
    if (getEffectiveStatus(p) === 'Denied') return sum;
    const est = getEstimatedLineCost(p);
    return est !== null ? sum + est : sum;
  }, 0);
  const hasAnyPricedItem = purchaseRequests.some(
    (p) => typeof p.price === 'number' && Number.isFinite(p.price)
  );
  const activeQueueCount = purchaseRequests.filter((p) => {
    const st = getEffectiveStatus(p);
    return st !== 'Obtained' && st !== 'Denied';
  }).length;
  const highCostCount = purchaseRequests.filter((p) => {
    if (getEffectiveStatus(p) === 'Denied') return false;
    const est = getEstimatedLineCost(p);
    return est !== null && est > thresholdAmount;
  }).length;

  const kanbanStatuses: PartStatus[] = [
    'Requested',
    ...(
      [
        'Needs Drawing',
        'Needs CAM',
        'Ready for Machine',
        'In-Progress',
      ] as PartStatus[]
    ).filter((st) =>
      purchaseRequests.some((p) => getEffectiveStatus(p) === st)
    ),
    'Shipping',
    'Denied',
    'Obtained',
  ];

  const renderCard = (p: AggregatedPart, isKanbanCard = false) => {
    const canDragCard = isKanbanCard && spendingUnlocked;
    const isInventorySparesOnly = p.source === 'Inventory';
    const pathway =
      p.source === 'Outsourced'
        ? 'Outsourced'
        : isInventorySparesOnly
        ? 'Inventory (Spares Only)'
        : 'Purchased';
    const supplier = p.type === 'COTS' ? p.vendor : p.manufacturer;
    const effectiveStatus = getEffectiveStatus(p);
    const hasPrice = typeof p.price === 'number' && Number.isFinite(p.price);
    const estTotal = getEstimatedLineCost(p);
    const isHighCost =
      highlightHighCost && estTotal !== null && estTotal > thresholdAmount;

    return (
      <div
        key={p.id}
        draggable={canDragCard}
        onDragStart={(e) => {
          if (!canDragCard) return;
          setDraggedPartId(p.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', p.id);
        }}
        onDragEnd={() => {
          setDraggedPartId(null);
          setDragOverStatus(null);
        }}
        className={`rounded-xl border p-4 space-y-3.5 flex flex-col justify-between transition-all ${
          isHighCost
            ? 'border-amber-500 ring-1 ring-amber-500/40 bg-amber-500/[0.04] dark:bg-amber-500/[0.06]'
            : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]'
        } ${
          canDragCard
            ? isHighCost
              ? 'cursor-grab active:cursor-grabbing hover:border-amber-400'
              : 'cursor-grab active:cursor-grabbing hover:border-red-500/60'
            : ''
        } ${draggedPartId === p.id ? 'opacity-50' : ''}`}
      >
        <div className="space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex items-start gap-1.5">
              {canDragCard ? (
                <GripVertical className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-1" />
              ) : null}
              <div className="min-w-0">
                <h3 className="text-base font-bold text-zinc-900 dark:text-white leading-snug">
                  {p.name}
                </h3>
                <div className="text-xs font-mono-tabular text-zinc-500">
                  {p.partNumber}
                  {p.type === 'Custom' && p.revision ? ` · Rev ${p.revision}` : ''}
                </div>
                {showProvenanceLabels ? (
                  <SubassemblyLabels part={p} compact />
                ) : null}
              </div>
            </div>
            <StatusLabel status={effectiveStatus} />
          </div>

          {/* Financial Highlight Strip */}
          <div
            className={`rounded-lg border px-3 py-2.5 flex items-center justify-between gap-3 ${
              isHighCost
                ? 'bg-amber-500/15 border-amber-500/50'
                : 'bg-zinc-50 dark:bg-[#09090B] border-zinc-200/80 dark:border-zinc-800/80'
            }`}
          >
            <div className="min-w-0">
              <div
                className={`text-[10px] uppercase tracking-wider font-semibold flex items-center gap-1 ${
                  isHighCost
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <span className="truncate">
                  Est. Total ({getOrderQtyForEstimate(p)} ea)
                </span>
                {isHighCost ? (
                  <AlertTriangle
                    className="w-3.5 h-3.5 text-amber-500 shrink-0"
                    aria-label={`Over ${thresholdLabel}`}
                  />
                ) : null}
              </div>
              <div
                className={`text-lg sm:text-base font-bold font-mono-tabular leading-tight mt-0.5 ${
                  isHighCost
                    ? 'text-amber-800 dark:text-amber-200'
                    : 'text-zinc-900 dark:text-white'
                }`}
              >
                {estTotal !== null ? formatUsd(estTotal) : '—'}
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                Unit Price
              </div>
              <div className="text-sm font-mono-tabular font-semibold text-zinc-800 dark:text-zinc-200 mt-0.5">
                {hasPrice ? formatUsd(p.price as number) : '—'}
              </div>
            </div>
          </div>

          {/* Core Queue Metadata */}
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-100 dark:border-zinc-800/80 text-xs">
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                {isInventorySparesOnly ? 'Spares to Buy' : 'Qty / Spares Req'}
              </span>
              <span className="block mt-0.5 font-mono-tabular font-semibold text-zinc-900 dark:text-zinc-100">
                {isInventorySparesOnly
                  ? `${p.sparesRequested} (${p.quantity} stock)`
                  : `${p.quantity} / ${p.sparesRequested}`}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-zinc-500 font-medium">
                Priority
              </span>
              <div className="mt-0.5">
                <PriorityLabel priority={p.priority} />
              </div>
            </div>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800/80 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 shrink-0">Pathway</span>
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                {pathway}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 shrink-0">
                {p.type === 'COTS' ? 'Vendor' : 'Manufacturer'}
              </span>
              <button
                type="button"
                onClick={() =>
                  setDetailModal({ type: 'vendor-link', part: p })
                }
                className="font-semibold text-right underline decoration-dotted underline-offset-4 hover:text-red-500 py-0.5 truncate max-w-[65%]"
              >
                {supplier || 'View Link'}
              </button>
            </div>
          </div>
        </div>

        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(() => {
              const hasNotes = Boolean(p.notes && p.notes.trim());
              return (
                <button
                  type="button"
                  onClick={() =>
                    setDetailModal({ type: 'notes', part: p, canEdit: false })
                  }
                  title={hasNotes ? 'View Notes (notes attached)' : 'View Notes'}
                  className={`min-h-[42px] sm:min-h-[40px] px-2.5 inline-flex items-center gap-1.5 rounded-lg border hover:border-red-500 text-xs font-medium ${
                    hasNotes
                      ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  <StickyNote className="w-4 h-4" />
                  <span>Notes</span>
                </button>
              );
            })()}
            <button
              type="button"
              onClick={() =>
                setDetailModal({ type: 'history', part: p })
              }
              title="View Activity & History"
              className="min-h-[42px] min-w-[42px] sm:min-h-[40px] sm:min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-red-500 text-zinc-500"
            >
              <History className="w-4 h-4" />
            </button>
            {p.pictureUrl ? (
              <button
                type="button"
                onClick={() =>
                  setDetailModal({ type: 'picture', part: p, canEdit: false })
                }
                title="View Part Picture"
                className="min-h-[42px] min-w-[42px] sm:min-h-[40px] sm:min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-red-500 text-red-500"
              >
                <ImageIcon className="w-4 h-4" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() =>
              setDetailModal({ type: 'approved-action', part: p })
            }
            className="min-h-[42px] sm:min-h-[40px] px-4 sm:px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-all active:scale-[0.98]"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Log Status</span>
          </button>
        </div>
      </div>
    );
  };

  const mainScopeStats = scopeJobStats.get('main') ?? { total: 0, active: 0 };

  const renderAssemblyTreeContent = (closeMobileOnSelect: boolean) => (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 min-w-0">
          <ListTree className="w-3.5 h-3.5 text-red-500 shrink-0" />
          <span className="truncate">Assembly Hierarchy</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {hasNestedSubassemblies ? (
            <button
              type="button"
              onClick={() => {
                const anyCollapsed = subTreeList.some(
                  (item) =>
                    item.childrenIds.length > 0 &&
                    collapsedTreeIds[item.subassembly.id]
                );
                if (anyCollapsed) {
                  setCollapsedTreeIds({});
                } else {
                  const next: Record<string, boolean> = {};
                  for (const item of subTreeList) {
                    if (item.childrenIds.length > 0) {
                      next[item.subassembly.id] = true;
                    }
                  }
                  setCollapsedTreeIds(next);
                }
              }}
              className="text-[11px] font-medium text-zinc-500 hover:text-red-600 dark:hover:text-red-400 transition-colors"
            >
              {subTreeList.some(
                (item) =>
                  item.childrenIds.length > 0 &&
                  collapsedTreeIds[item.subassembly.id]
              )
                ? 'Expand all'
                : 'Collapse all'}
            </button>
          ) : null}
          {!closeMobileOnSelect ? (
            <CollapseSidebarButton onCollapse={sidebar.collapse} />
          ) : null}
        </div>
      </div>

      {/* Root Main BOM node */}
      <button
        type="button"
        onClick={() => {
          setSelectedSubId('main');
          if (closeMobileOnSelect) setMobileTreeOpen(false);
        }}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors text-left ${
          selectedSubId === 'main'
            ? 'bg-red-600 text-white'
            : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Layers
            className={`w-3.5 h-3.5 shrink-0 ${
              selectedSubId === 'main' ? 'text-white' : 'text-red-500'
            }`}
          />
          <span className="truncate">
            {formatMainBomLabel(selectedProject)}
          </span>
        </span>
        <span
          title={`${mainScopeStats.active} open / ${mainScopeStats.total} total purchase requests`}
          className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded shrink-0 ${
            selectedSubId === 'main'
              ? 'bg-white/20 text-white'
              : mainScopeStats.active > 0
              ? 'bg-red-500/10 text-red-600 dark:text-red-400'
              : 'text-zinc-400 dark:text-zinc-500'
          }`}
        >
          {mainScopeStats.total}
        </span>
      </button>

      {/* Nested Subassembly Tree */}
      {subassemblies.length === 0 ? (
        <div className="px-2.5 py-2 text-[11px] text-zinc-500 dark:text-zinc-400">
          No subassemblies defined in this project yet.
        </div>
      ) : (
        <div className="space-y-0.5 pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            Subassemblies ({subassemblies.length})
          </div>
          <div className="space-y-0.5 max-h-[58vh] overflow-y-auto pr-0.5">
            {visibleSubTreeList.map((item) => {
              const sub = item.subassembly;
              const active = selectedSubId === sub.id;
              const hasChildren = item.childrenIds.length > 0;
              const isCollapsed = Boolean(collapsedTreeIds[sub.id]);
              const stats = scopeJobStats.get(sub.id) ?? { total: 0, active: 0 };

              return (
                <div
                  key={sub.id}
                  className="flex items-stretch gap-0.5 rounded-lg"
                >
                  {/* Visual depth guide rails so parent/child relationships read immediately */}
                  {item.depth > 0 ? (
                    <div
                      className="flex items-stretch shrink-0"
                      aria-hidden="true"
                    >
                      {Array.from({ length: item.depth }).map((_, levelIdx) => (
                        <span
                          key={levelIdx}
                          className={`w-3.5 shrink-0 flex items-center justify-center ${
                            levelIdx === item.depth - 1
                              ? 'border-l border-zinc-200 dark:border-zinc-800'
                              : 'border-l border-zinc-200/70 dark:border-zinc-800/70'
                          }`}
                        >
                          {levelIdx === item.depth - 1 && !hasChildren ? (
                            <span className="w-2 border-t border-zinc-300 dark:border-zinc-700" />
                          ) : null}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedTreeIds((prev) => ({
                          ...prev,
                          [sub.id]: !prev[sub.id],
                        }))
                      }
                      aria-label={
                        isCollapsed
                          ? `Expand ${sub.name} child assemblies`
                          : `Collapse ${sub.name} child assemblies`
                      }
                      title={
                        isCollapsed
                          ? 'Expand child subassemblies'
                          : 'Collapse child subassemblies'
                      }
                      className="p-1.5 my-auto rounded text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  ) : item.depth === 0 && hasNestedSubassemblies ? (
                    <span className="w-6 shrink-0" aria-hidden="true" />
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubId(sub.id);
                      if (closeMobileOnSelect) setMobileTreeOpen(false);
                    }}
                    className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left ${
                      active
                        ? 'bg-red-600 text-white font-semibold'
                        : stats.total === 0
                        ? 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
                        : 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 font-medium'
                    }`}
                  >
                    <span className="min-w-0 flex items-baseline gap-1.5 truncate">
                      <span className="truncate">{sub.name}</span>
                      {sub.assemblyNumber ? (
                        <span
                          className={`font-mono-tabular text-[11px] shrink-0 ${
                            active
                              ? 'text-red-100'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {sub.assemblyNumber}
                        </span>
                      ) : null}
                    </span>
                    <span
                      title={`${stats.active} open / ${stats.total} total purchase requests`}
                      className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded shrink-0 ${
                        active
                          ? 'bg-white/20 text-white'
                          : stats.active > 0
                          ? 'bg-red-500/10 text-red-600 dark:text-red-400 font-semibold'
                          : stats.total > 0
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                          : 'text-zinc-400 dark:text-zinc-600'
                      }`}
                    >
                      {stats.total}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onSelectProject(null)}
            className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline"
          >
            ← All Projects
          </button>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900 dark:text-white mt-0.5 leading-tight">
            {selectedProject.name} — Purchase Requests
          </h1>
          {selectedProject.description ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-2xl">
              {selectedProject.description}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
          {hasAnyPricedItem ? (
            <div className="hidden sm:flex px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs items-center gap-2">
              <span className="text-zinc-500">Est. Active Spend:</span>
              <span className="font-mono-tabular font-bold text-zinc-900 dark:text-white">
                {formatUsd(queueEstimatedTotal)}
              </span>
            </div>
          ) : null}

          <UndoRedoButtons scope="spending" />

          <div className="flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`min-h-[34px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold ${
                viewMode === 'cards'
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-500'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`min-h-[34px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold ${
                viewMode === 'kanban'
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-500'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </button>
          </div>
        </div>

        {/* Mobile Spend Summary Strip */}
        <div className="sm:hidden grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] px-3.5 py-2.5">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500">
              Est. Active Spend
            </div>
            <div className="text-lg font-bold font-mono-tabular text-zinc-900 dark:text-white mt-0.5 leading-tight">
              {hasAnyPricedItem ? formatUsd(queueEstimatedTotal) : '—'}
            </div>
          </div>
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] px-3.5 py-2.5">
            <div className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500">
              Open / Total
            </div>
            <div className="flex items-baseline gap-2 mt-0.5 leading-tight">
              <span className="text-lg font-bold font-mono-tabular text-zinc-900 dark:text-white">
                {activeQueueCount} / {purchaseRequests.length}
              </span>
              {highCostCount > 0 ? (
                <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  · {highCostCount} &gt;{thresholdLabel}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* Structured Workspace Layout: Assembly Tree Sidebar + Purchase Queue */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Desktop Structured Assembly Tree Sidebar */}
        {sidebar.collapsed ? (
          <CollapsedAssemblyRail onExpand={sidebar.expand} label="Assemblies" />
        ) : (
          <aside
            style={
              {
                '--assembly-sidebar-w': `${sidebar.width}px`,
              } as React.CSSProperties
            }
            className="hidden lg:block relative w-[var(--assembly-sidebar-w)] shrink-0 lg:sticky lg:top-20 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-3.5"
          >
            {renderAssemblyTreeContent(false)}
            <AssemblySidebarResizeHandle
              isDragging={sidebar.isDragging}
              width={sidebar.width}
              minWidth={sidebar.minWidth}
              maxWidth={sidebar.maxWidth}
              onPointerDown={sidebar.startResize}
              onDoubleClick={sidebar.resetWidth}
              onKeyDown={sidebar.handleResizeKeyDown}
            />
          </aside>
        )}

        {/* Mobile / Tablet Collapsible Assembly Scope Selector */}
        <div className="w-full lg:hidden rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-3 space-y-2.5">
          <button
            type="button"
            onClick={() => setMobileTreeOpen((prev) => !prev)}
            className="w-full flex items-center justify-between gap-3 text-left"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <ListTree className="w-3.5 h-3.5 text-red-500" />
                <span>Viewing Assembly</span>
              </div>
              <div className="text-sm font-bold text-zinc-900 dark:text-white truncate mt-0.5">
                {selectedSubId === 'main'
                  ? `${formatMainBomLabel(selectedProject)} (All)`
                  : activeSubassembly
                  ? `${activeSubassembly.name}${activeSubassembly.assemblyNumber ? ` · ${activeSubassembly.assemblyNumber}` : ''}`
                  : 'Subassembly'}
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-semibold text-zinc-700 dark:text-zinc-200 shrink-0">
              <span>{mobileTreeOpen ? 'Hide Tree' : 'Switch'}</span>
              {mobileTreeOpen ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </span>
          </button>

          {mobileTreeOpen ? (
            <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800">
              {renderAssemblyTreeContent(true)}
            </div>
          ) : null}
        </div>

        {/* Main Queue Column */}
        <div className="flex-1 min-w-0 w-full space-y-4">
          {/* Active Scope Breadcrumb & Assembly Context Header */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] px-4 py-3 space-y-1">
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

            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-white">
                {selectedSubId === 'main'
                  ? `${formatMainBomLabel(selectedProject)} (All Assemblies)`
                  : activeSubassembly
                  ? `${activeSubassembly.name}${activeSubassembly.assemblyNumber ? ` — ${activeSubassembly.assemblyNumber}` : ''}`
                  : 'Subassembly'}
              </h2>
              <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono-tabular">
                {nestedChildCount > 0
                  ? `Includes ${nestedChildCount} nested subassembl${
                      nestedChildCount === 1 ? 'y' : 'ies'
                    } · `
                  : ''}
                {basePurchaseRequests.length} request
                {basePurchaseRequests.length === 1 ? '' : 's'}
              </span>
            </div>
            {selectedSubId !== 'main' && activeSubassembly?.description?.trim() ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {activeSubassembly.description.trim()}
              </p>
            ) : null}
          </div>

          {/* Search + Filter Toolbar */}
          <div className="space-y-2 sm:space-y-0 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
            <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search part, vendor, manufacturer..."
                className="w-full min-h-[42px] sm:min-h-0 pl-9 pr-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-sm sm:text-xs"
              />
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 sm:gap-2.5">
              <CustomSelect
                ariaLabel="Filter by pathway"
                value={sourceFilter}
                onChange={(val) =>
                  setSourceFilter(
                    val as 'ALL' | 'Purchased' | 'Outsourced' | 'Inventory'
                  )
                }
                surface="card"
                size="sm"
                className="w-full sm:w-auto"
                options={[
                  { value: 'ALL', label: 'All Pathways' },
                  { value: 'Purchased', label: 'Purchased' },
                  { value: 'Outsourced', label: 'Outsourced' },
                  { value: 'Inventory', label: 'Inventory (Spares)' },
                ]}
              />

              <CustomSelect
                ariaLabel={
                  sourceFilter === 'Outsourced'
                    ? 'Filter by manufacturer'
                    : sourceFilter === 'Purchased' || sourceFilter === 'Inventory'
                    ? 'Filter by vendor'
                    : 'Filter by vendor or manufacturer'
                }
                value={supplierFilter}
                onChange={setSupplierFilter}
                surface="card"
                size="sm"
                className="w-full sm:w-auto"
                options={[
                  {
                    value: 'ALL',
                    label:
                      sourceFilter === 'Outsourced'
                        ? 'All Manufacturers'
                        : sourceFilter === 'Purchased' ||
                          sourceFilter === 'Inventory'
                        ? 'All Vendors'
                        : 'All Vendors / Mfg',
                  },
                  ...availableSuppliers.map((sup) => ({ value: sup, label: sup })),
                ]}
              />

              <CustomSelect
                ariaLabel="Filter by priority"
                value={priorityFilter}
                onChange={(val) => setPriorityFilter(val as 'ALL' | PartPriority)}
                surface="card"
                size="sm"
                className="w-full sm:w-auto"
                options={[
                  { value: 'ALL', label: 'All Priorities' },
                  ...PRIORITIES.map((pr) => ({ value: pr, label: pr })),
                ]}
              />

              <CustomSelect
                ariaLabel="Sort by price"
                value={sortBy}
                onChange={(val) => setSortBy(val as SpendingSortOption)}
                surface="card"
                size="sm"
                className="w-full sm:w-auto"
                options={SPENDING_SORT_OPTIONS}
              />

              <label
                className={`col-span-2 sm:col-span-1 min-h-[40px] sm:min-h-0 inline-flex items-center justify-center sm:justify-start gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer select-none transition-colors whitespace-nowrap ${
                  highlightHighCost
                    ? 'border-amber-500/70 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-zinc-700 dark:text-zinc-200 hover:border-amber-500/60'
                }`}
              >
                <input
                  type="checkbox"
                  checked={highlightHighCost}
                  onChange={(e) => setHighlightHighCost(e.target.checked)}
                  className="w-4 h-4 sm:w-3.5 sm:h-3.5 rounded accent-amber-500 cursor-pointer"
                />
                <span>Highlight over {thresholdLabel}</span>
              </label>

              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="col-span-2 sm:col-span-1 min-h-[40px] sm:min-h-0 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-semibold text-red-600 dark:text-red-400 hover:border-red-500 transition-colors whitespace-nowrap"
                >
                  Clear Filters
                </button>
              ) : null}
            </div>
          </div>

          {!loading && viewMode === 'cards' ? (
            <StatusProgressBar
              parts={statusStatsParts}
              activeStatusFilter={statusFilter}
              onSelectStatusFilter={setStatusFilter}
              title="Purchase Queue Progress"
            />
          ) : null}

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-48 rounded-xl bg-zinc-200/70 dark:bg-zinc-800/60 animate-pulse"
                />
              ))}
            </div>
          ) : purchaseRequests.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-2 text-sm text-zinc-500">
              {basePurchaseRequests.length === 0 ? (
                <p>
                  No active purchase requests for this selection. (Outsourced parts
                  only appear here if marked as costing money.)
                </p>
              ) : (
                <>
                  <p>No purchase requests match the current filters.</p>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline"
                  >
                    Clear all filters
                  </button>
                </>
              )}
            </div>
          ) : viewMode === 'cards' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {purchaseRequests.map((p) => renderCard(p, false))}
            </div>
          ) : (
            <div
              className={`grid grid-cols-1 md:grid-cols-2 gap-4 ${
                statusFilter !== 'ALL' ? 'xl:grid-cols-1 max-w-xl' : 'xl:grid-cols-3'
              }`}
            >
              {(statusFilter !== 'ALL' ? [statusFilter] : kanbanStatuses).map((statusKey) => {
                const col = purchaseRequests.filter(
                  (p) => getEffectiveStatus(p) === statusKey
                );
                const colSubtotal = col.reduce((sum, p) => {
                  const est = getEstimatedLineCost(p);
                  return est !== null ? sum + est : sum;
                }, 0);
                const colHasPrice = col.some(
                  (p) => typeof p.price === 'number' && Number.isFinite(p.price)
                );
                const isOver = dragOverStatus === statusKey;
                return (
                  <div
                    key={statusKey}
                    onDragOver={(e) => {
                      if (!spendingUnlocked || !draggedPartId) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverStatus !== statusKey) {
                        setDragOverStatus(statusKey);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverStatus === statusKey) {
                        setDragOverStatus(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!spendingUnlocked) return;
                      e.preventDefault();
                      handleKanbanDrop(statusKey);
                    }}
                    className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                      isOver
                        ? 'border-red-500 ring-2 ring-red-500/30 bg-red-500/5'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-100/60 dark:bg-[#0E0E12]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 px-1">
                      <StatusLabel status={statusKey} />
                      <div className="flex items-center gap-2 text-xs font-mono-tabular text-zinc-500">
                        {colHasPrice ? (
                          <span className="font-semibold text-zinc-700 dark:text-zinc-300">
                            {formatUsd(colSubtotal)}
                          </span>
                        ) : null}
                        <span>{col.length}</span>
                      </div>
                    </div>
                    <div className="space-y-3 min-h-[72px]">
                      {col.length === 0 ? (
                        <div className="text-xs text-zinc-500 text-center py-6">
                          {isOver ? 'Drop to move here' : 'None'}
                        </div>
                      ) : (
                        col.map((p) => renderCard(p, true))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <DetailModals
        modal={detailModal}
        onClose={() => setDetailModal(null)}
        onSwitchModal={(next) => setDetailModal(next)}
        projectId={selectedProject.id}
        undoScope="spending"
      />
    </div>
  );
};
