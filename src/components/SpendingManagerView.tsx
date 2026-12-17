import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  DollarSign,
  GripVertical,
  History,
  Image as ImageIcon,
  Kanban,
  Layers,
  LayoutGrid,
  Lock,
  Search,
  StickyNote,
} from 'lucide-react';
import { useApp, useProjectDetails } from '../context/AppContext';
import { AggregatedPart, PRIORITIES, PartPriority, PartStatus } from '../types';
import {
  buildFlattenedScopeParts,
  buildSubassemblyTreeList,
  formatMainBomLabel,
  getDescendantSubassemblyIds,
} from '../utils/bomAggregator';
import { computeNextPartSnapshot } from '../utils/undoHelpers';
import { StatusProgressBar } from './ui/StatusProgressBar';
import { PriorityLabel, StatusLabel } from './ui/StatusText';
import { SubassemblyLabels } from './ui/SubassemblyLabels';
import { UndoRedoButtons } from './ui/UndoRedoButtons';
import { ActiveDetailModal, DetailModals } from './modals/DetailModals';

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
    updatePart,
    restorePartSnapshot,
    recordUndo,
    pushToast,
  } = useApp();
  const [passInput, setPassInput] = useState('');
  const [passError, setPassError] = useState('');
  const [selectedSubId, setSelectedSubId] = useState<'main' | string>('main');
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
  const [detailModal, setDetailModal] = useState<ActiveDetailModal>(null);
  const [draggedPartId, setDraggedPartId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<PartStatus | null>(null);

  useEffect(() => {
    setViewMode(userPreferences.defaultQueueView);
  }, [userPreferences.defaultQueueView]);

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

  const showProvenanceLabels = useMemo(
    () =>
      selectedSubId === 'main' ||
      getDescendantSubassemblyIds(selectedSubId, subassemblies).length > 1,
    [selectedSubId, subassemblies]
  );

  const getEffectiveStatus = (p: AggregatedPart): PartStatus => {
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
  };

  const basePurchaseRequests: AggregatedPart[] = useMemo(() => {
    const base = buildFlattenedScopeParts(
      allParts,
      subassemblies,
      selectedSubId,
      selectedProject
    );

    return base.filter((p) => {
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
    });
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
      const s = (p.type === 'COTS' ? p.vendor : p.manufacturer).trim();
      if (s) set.add(s);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [basePurchaseRequests]);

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

  const purchaseRequests: AggregatedPart[] = useMemo(
    () =>
      basePurchaseRequests.filter((p) => {
        if (!matchesSearchAndNonStatus(p)) return false;
        if (statusFilter !== 'ALL' && getEffectiveStatus(p) !== statusFilter) {
          return false;
        }
        return true;
      }),
    [
      basePurchaseRequests,
      searchQuery,
      sourceFilter,
      priorityFilter,
      supplierFilter,
      statusFilter,
    ]
  );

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

  const getOrderQtyForEstimate = (p: AggregatedPart): number => {
    if (p.totalOrdered > 0) return p.totalOrdered;
    if (p.source === 'Inventory') return p.sparesRequested || 0;
    return p.quantity + (p.sparesRequested || 0);
  };

  const getEstimatedLineCost = (p: AggregatedPart): number | null => {
    if (typeof p.price !== 'number' || !Number.isFinite(p.price)) return null;
    return Math.round(p.price * getOrderQtyForEstimate(p) * 100) / 100;
  };

  const queueEstimatedTotal = purchaseRequests.reduce((sum, p) => {
    if (getEffectiveStatus(p) === 'Denied') return sum;
    const est = getEstimatedLineCost(p);
    return est !== null ? sum + est : sum;
  }, 0);
  const hasAnyPricedItem = purchaseRequests.some(
    (p) => typeof p.price === 'number' && Number.isFinite(p.price)
  );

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
        className={`rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-4 space-y-3.5 flex flex-col justify-between transition-all ${
          canDragCard ? 'cursor-grab active:cursor-grabbing hover:border-red-500/60' : ''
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

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="p-2 rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200/70 dark:border-zinc-800/80">
              <span className="text-zinc-500 block">
                {isInventorySparesOnly ? 'Spares to Buy' : 'Qty / Spares Req'}
              </span>
              <span className="font-mono-tabular font-semibold">
                {isInventorySparesOnly
                  ? `${p.sparesRequested} (${p.quantity} in stock)`
                  : `${p.quantity} / ${p.sparesRequested}`}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200/70 dark:border-zinc-800/80">
              <span className="text-zinc-500 block">Priority</span>
              <PriorityLabel priority={p.priority} />
            </div>
            <div className="p-2 rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200/70 dark:border-zinc-800/80">
              <span className="text-zinc-500 block">Unit Price</span>
              <span className="font-mono-tabular font-semibold text-zinc-900 dark:text-white">
                {hasPrice ? formatUsd(p.price as number) : '—'}
              </span>
            </div>
            <div className="p-2 rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200/70 dark:border-zinc-800/80">
              <span className="text-zinc-500 block">
                Est. Total ({getOrderQtyForEstimate(p)} ea)
              </span>
              <span className="font-mono-tabular font-semibold text-zinc-900 dark:text-white">
                {estTotal !== null ? formatUsd(estTotal) : '—'}
              </span>
            </div>
          </div>

          <div className="text-xs space-y-1">
            <div>
              <span className="text-zinc-500">Pathway: </span>
              <span className="font-medium">{pathway}</span>
            </div>
            <div>
              <span className="text-zinc-500">
                {p.type === 'COTS' ? 'Vendor: ' : 'Manufacturer: '}
              </span>
              <button
                type="button"
                onClick={() =>
                  setDetailModal({ type: 'vendor-link', part: p })
                }
                className="font-semibold underline decoration-dotted underline-offset-4 hover:text-red-500"
              >
                {supplier || 'View Link'}
              </button>
            </div>
          </div>
        </div>

        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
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
                  className={`min-h-[40px] px-2.5 inline-flex items-center gap-1.5 rounded-lg border hover:border-red-500 text-xs font-medium ${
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
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-red-500 text-zinc-500"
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
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-red-500 text-red-500"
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
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98]"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Log Status</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onSelectProject(null)}
            className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline"
          >
            ← All Projects
          </button>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900 dark:text-white mt-0.5">
            {selectedProject.name} — Purchase Requests
          </h1>
          {selectedProject.description ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-2xl">
              {selectedProject.description}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {hasAnyPricedItem ? (
            <div className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs flex items-center gap-2">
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
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold ${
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
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold ${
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
      </div>

      {/* Subassembly Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSelectedSubId('main')}
          className={`px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border transition-colors ${
            selectedSubId === 'main'
              ? 'border-red-600 bg-red-600 text-white'
              : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]'
          }`}
        >
          <Layers className="w-3.5 h-3.5 inline mr-1.5" />
          {formatMainBomLabel(selectedProject)} (All)
        </button>
        {subTreeList.map((item) => {
          const sub = item.subassembly;
          const prefix = item.depth > 0 ? `${'↳ '.repeat(Math.min(item.depth, 3))}` : '';
          return (
            <button
              key={sub.id}
              type="button"
              onClick={() => setSelectedSubId(sub.id)}
              className={`px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border transition-colors ${
                selectedSubId === sub.id
                  ? 'border-red-600 bg-red-600 text-white'
                  : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317]'
              }`}
            >
              {prefix}
              {sub.assemblyNumber} · {sub.name}
            </button>
          );
        })}
      </div>

      {/* Search + Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search part, vendor, manufacturer..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs"
            />
          </div>

          <select
            aria-label="Filter by pathway"
            value={sourceFilter}
            onChange={(e) =>
              setSourceFilter(
                e.target.value as
                  | 'ALL'
                  | 'Purchased'
                  | 'Outsourced'
                  | 'Inventory'
              )
            }
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium"
          >
            <option value="ALL">All Pathways</option>
            <option value="Purchased">Purchased</option>
            <option value="Outsourced">Outsourced</option>
            <option value="Inventory">Inventory (Spares)</option>
          </select>

          <select
            aria-label="Filter by vendor or manufacturer"
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium"
          >
            <option value="ALL">All Vendors / Mfg</option>
            {availableSuppliers.map((sup) => (
              <option key={sup} value={sup}>
                {sup}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value as 'ALL' | PartPriority)
            }
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium"
          >
            <option value="ALL">All Priorities</option>
            {PRIORITIES.map((pr) => (
              <option key={pr} value={pr}>
                {pr}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'ALL' | PartStatus)
            }
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium"
          >
            <option value="ALL">All Statuses</option>
            <option value="Requested">Requested</option>
            <option value="Needs Drawing">Needs Drawing</option>
            <option value="Needs CAM">Needs CAM</option>
            <option value="Ready for Machine">Ready for Machine</option>
            <option value="In-Progress">In-Progress</option>
            <option value="Shipping">Shipping</option>
            <option value="Denied">Denied</option>
            <option value="Obtained">Obtained</option>
          </select>

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-semibold text-red-600 dark:text-red-400 hover:border-red-500 transition-colors whitespace-nowrap"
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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {purchaseRequests.map((p) => renderCard(p, false))}
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 md:grid-cols-2 gap-4 ${
            statusFilter !== 'ALL'
              ? 'lg:grid-cols-1 max-w-xl'
              : kanbanStatuses.length <= 4
              ? 'lg:grid-cols-4'
              : 'lg:grid-cols-3 xl:grid-cols-4'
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
