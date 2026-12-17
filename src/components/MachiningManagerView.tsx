import React, { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  GripVertical,
  History,
  Image as ImageIcon,
  Kanban,
  Layers,
  LayoutGrid,
  Paperclip,
  Search,
  StickyNote,
  Wrench,
} from 'lucide-react';
import { useApp, useProjectDetails } from '../context/AppContext';
import { AggregatedPart, PRIORITIES, PartPriority, PartStatus } from '../types';
import {
  buildFlattenedScopeParts,
  buildSubassemblyTreeList,
  formatMainBomLabel,
  getDescendantSubassemblyIds,
  getPartDrawingPdfs,
} from '../utils/bomAggregator';
import { computeNextPartSnapshot } from '../utils/undoHelpers';
import { StatusProgressBar } from './ui/StatusProgressBar';
import { PriorityLabel, StatusLabel } from './ui/StatusText';
import { SubassemblyLabels } from './ui/SubassemblyLabels';
import { UndoRedoButtons } from './ui/UndoRedoButtons';
import { ActiveDetailModal, DetailModals } from './modals/DetailModals';

interface MachiningManagerViewProps {
  selectedProjectId: string | null;
  onSelectProject: (projectId: string | null) => void;
}

export const MachiningManagerView: React.FC<MachiningManagerViewProps> = ({
  selectedProjectId,
  onSelectProject,
}) => {
  const {
    projects,
    projectsLoading,
    machines,
    userPreferences,
    user,
    teamUnlocked,
    updatePart,
    restorePartSnapshot,
    recordUndo,
    pushToast,
  } = useApp();
  const canEditQueue = Boolean(user && user.emailVerified && teamUnlocked);
  const [selectedSubId, setSelectedSubId] = useState<'main' | string>('main');
  const [viewMode, setViewMode] = useState<'cards' | 'kanban'>(
    userPreferences.defaultQueueView
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PartStatus>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | PartPriority>('ALL');
  const [machineFilter, setMachineFilter] = useState<'ALL' | string>('ALL');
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

  const { subassemblies, allParts, loading } =
    useProjectDetails(selectedProjectId);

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

  const baseRequestedParts: AggregatedPart[] = useMemo(() => {
    const base = buildFlattenedScopeParts(
      allParts,
      subassemblies,
      selectedSubId,
      selectedProject
    );

    return base.filter((p) => {
      if (p.source !== 'In-House') return false;
      return (
        p.status === 'Requested' ||
        p.status === 'Needs Drawing' ||
        p.status === 'Needs CAM' ||
        p.status === 'Ready for Machine' ||
        p.status === 'In-Progress' ||
        p.status === 'Obtained' ||
        p.sparesRequested > 0
      );
    });
  }, [selectedSubId, allParts, subassemblies, selectedProject]);

  const handleKanbanDrop = async (targetStatus: PartStatus) => {
    const partId = draggedPartId;
    setDraggedPartId(null);
    setDragOverStatus(null);
    if (!canEditQueue || !partId || !selectedProject) return;

    const part =
      requestedParts.find((p) => p.id === partId) ||
      baseRequestedParts.find((p) => p.id === partId);
    if (!part || part.status === targetStatus) return;

    const refs = part.sourceParts;
    const entries = refs.map((r) => ({
      subId: r.subassemblyId,
      partId: r.part.id,
      before: r.part,
      after: computeNextPartSnapshot(r.part, { status: targetStatus }),
    }));
    const projId = selectedProject.id;

    try {
      await Promise.all(
        entries.map((e) =>
          updatePart(projId, e.subId, e.partId, {
            status: targetStatus,
          })
        )
      );

      recordUndo('machining', {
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
        err instanceof Error ? err.message : 'Failed to update machining status.'
      );
    }
  };

  const availableMachines = useMemo(() => {
    const set = new Set<string>(machines);
    for (const p of baseRequestedParts) {
      for (const m of p.machines || []) {
        if (m.trim()) set.add(m.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [machines, baseRequestedParts]);

  const matchesSearchAndNonStatus = (p: AggregatedPart) => {
    if (priorityFilter !== 'ALL' && p.priority !== priorityFilter) return false;
    if (machineFilter !== 'ALL' && !(p.machines || []).includes(machineFilter)) {
      return false;
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.partNumber.toLowerCase().includes(q) ||
      (p.revision || '').toLowerCase().includes(q) ||
      p.machines.some((m) => m.toLowerCase().includes(q)) ||
      p.assignedMachinist.toLowerCase().includes(q) ||
      p.sourceParts.some(
        (s) =>
          s.subassemblyName.toLowerCase().includes(q) ||
          s.assemblyNumber.toLowerCase().includes(q)
      )
    );
  };

  const statusStatsParts = useMemo(
    () => baseRequestedParts.filter(matchesSearchAndNonStatus),
    [baseRequestedParts, searchQuery, priorityFilter, machineFilter]
  );

  const requestedParts: AggregatedPart[] = useMemo(
    () =>
      statusStatsParts.filter(
        (p) => statusFilter === 'ALL' || p.status === statusFilter
      ),
    [statusStatsParts, statusFilter]
  );

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'ALL' ||
    priorityFilter !== 'ALL' ||
    machineFilter !== 'ALL';

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('ALL');
    setPriorityFilter('ALL');
    setMachineFilter('ALL');
  };

  if (!selectedProject) {
    return (
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-zinc-900 dark:text-white">
              Machining Manager — Select Project
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">
              Choose a Project to view and update shop floor machining requests.
            </p>
          </div>
          <UndoRedoButtons scope="machining" />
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
            No Projects available yet. Create one in Parts Manager first.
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
                  <Wrench className="w-6 h-6 text-red-500" />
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
                  <p className="text-xs text-zinc-500 mt-0.5">Open Machining Queue →</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const renderCard = (p: AggregatedPart, isKanbanCard = false) => {
    const canDragCard = isKanbanCard && canEditQueue;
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
                <div className="text-xs font-mono-tabular text-zinc-500 dark:text-zinc-400">
                  {p.partNumber}
                  {p.type === 'Custom' && p.revision ? ` · Rev ${p.revision}` : ''}
                </div>
                {showProvenanceLabels ? (
                  <SubassemblyLabels part={p} compact />
                ) : null}
              </div>
            </div>
            <StatusLabel status={p.status} />
          </div>

        <div className="grid grid-cols-2 gap-2 text-xs pt-1">
          <div className="p-2 rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200/70 dark:border-zinc-800/80">
            <span className="text-zinc-500 block">Qty / Spares Req</span>
            <span className="font-mono-tabular font-semibold">
              {p.quantity} / {p.sparesRequested}
            </span>
          </div>
          <div className="p-2 rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200/70 dark:border-zinc-800/80">
            <span className="text-zinc-500 block">Priority</span>
            <PriorityLabel priority={p.priority} />
          </div>
        </div>

        <div className="text-xs space-y-1">
          <div>
            <span className="text-zinc-500">Machines: </span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200">
              {p.machines.join(', ') || 'None assigned'}
            </span>
          </div>
          <div>
            <span className="text-zinc-500">Material: </span>
            <button
              type="button"
              onClick={() => setDetailModal({ type: 'material', part: p })}
              className="font-medium underline decoration-dotted underline-offset-4 hover:text-red-500"
            >
              {p.materialName || 'View Stock'}
            </button>
          </div>
          {p.assignedMachinist ? (
            <div>
              <span className="text-zinc-500">Assigned Student: </span>
              <span className="font-medium">{p.assignedMachinist}</span>
            </div>
          ) : null}
          {(p.totalMachined || 0) > 0 || (p.machinesUsed && p.machinesUsed.length > 0) ? (
            <div>
              <span className="text-zinc-500">Progress: </span>
              <span className="font-medium font-mono-tabular text-zinc-800 dark:text-zinc-200">
                {p.totalMachined || 0} / {p.quantity} machined
              </span>
              {p.machinesUsed && p.machinesUsed.length > 0 ? (
                <span className="text-zinc-500">
                  {' '}
                  · Done: {p.machinesUsed.join(', ')}
                </span>
              ) : null}
            </div>
          ) : null}
          {p.machiningNotes?.trim() ? (
            <div className="mt-1.5 p-2 rounded-lg bg-zinc-50 dark:bg-[#09090B] border border-zinc-200/70 dark:border-zinc-800/80 text-[11px] text-zinc-700 dark:text-zinc-300">
              <span className="text-zinc-500 font-semibold block mb-0.5">
                Machinist Notes
              </span>
              <p className="whitespace-pre-wrap line-clamp-3">
                {p.machiningNotes.trim()}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(() => {
            const pdfCount = getPartDrawingPdfs(p).length;
            return (
              <button
                type="button"
                onClick={() =>
                  setDetailModal({ type: 'drawing', part: p, canEdit: false })
                }
                title={
                  pdfCount > 0
                    ? `View Drawing PDFs (${pdfCount})`
                    : 'View Drawing PDFs'
                }
                className={`min-h-[40px] min-w-[40px] px-2 inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-red-500 ${
                  pdfCount > 0 ? 'text-red-500' : 'text-zinc-500'
                }`}
              >
                <FileText className="w-4 h-4" />
                {pdfCount > 0 ? (
                  <span className="text-[11px] font-mono-tabular font-bold">
                    {pdfCount}
                  </span>
                ) : null}
              </button>
            );
          })()}
          {(() => {
            const hasNotes = Boolean(p.notes && p.notes.trim());
            return (
              <button
                type="button"
                onClick={() =>
                  setDetailModal({ type: 'notes', part: p, canEdit: false })
                }
                title={hasNotes ? 'View Notes (notes attached)' : 'View Notes'}
                className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border hover:border-red-500 ${
                  hasNotes
                    ? 'border-amber-500/50 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                    : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
                }`}
              >
                <StickyNote className="w-4 h-4" />
              </button>
            );
          })()}
          <button
            type="button"
            onClick={() =>
              setDetailModal({ type: 'files', part: p, canEdit: false })
            }
            title="View / Download Files"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-red-500 text-zinc-500"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setDetailModal({ type: 'history', part: p })}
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
          onClick={() => setDetailModal({ type: 'machine-action', part: p })}
          className="min-h-[44px] px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98]"
        >
          <Wrench className="w-4 h-4" />
          <span>Machine</span>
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
            {selectedProject.name} — Machining Queue
          </h1>
          {selectedProject.description ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-2xl">
              {selectedProject.description}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <UndoRedoButtons scope="machining" />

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
              placeholder="Search part, machine, machinist..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs"
            />
          </div>

          <select
            aria-label="Filter by machine"
            value={machineFilter}
            onChange={(e) => setMachineFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium"
          >
            <option value="ALL">All Machines</option>
            {availableMachines.map((m) => (
              <option key={m} value={m}>
                {m}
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
          title="Machining Queue Progress"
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
      ) : requestedParts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-2 text-sm text-zinc-500">
          {baseRequestedParts.length === 0 ? (
            <p>
              No requested In-House machining jobs right now. Requests sent from
              Parts Manager appear here automatically.
            </p>
          ) : (
            <>
              <p>No machining jobs match the current filters.</p>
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
          {requestedParts.map((p) => renderCard(p, false))}
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 md:grid-cols-2 gap-4 ${
            statusFilter !== 'ALL' ? 'lg:grid-cols-1 max-w-xl' : 'lg:grid-cols-3'
          }`}
        >
          {(statusFilter !== 'ALL'
            ? [statusFilter]
            : ([
                'Requested',
                'Needs Drawing',
                'Needs CAM',
                'Ready for Machine',
                'In-Progress',
                'Obtained',
              ] as PartStatus[])
          ).map((statusKey) => {
            const col = requestedParts.filter((p) => p.status === statusKey);
            const isOver = dragOverStatus === statusKey;
            return (
              <div
                key={statusKey}
                onDragOver={(e) => {
                  if (!canEditQueue || !draggedPartId) return;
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
                  if (!canEditQueue) return;
                  e.preventDefault();
                  handleKanbanDrop(statusKey);
                }}
                className={`rounded-xl border p-3.5 space-y-3 transition-colors ${
                  isOver
                    ? 'border-red-500 ring-2 ring-red-500/30 bg-red-500/5'
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-100/60 dark:bg-[#0E0E12]'
                }`}
              >
                <div className="flex items-center justify-between px-1">
                  <StatusLabel status={statusKey} />
                  <span className="text-xs font-mono-tabular text-zinc-500">
                    {col.length}
                  </span>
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
        undoScope="machining"
      />
    </div>
  );
};
