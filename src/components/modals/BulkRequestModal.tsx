import React, { useEffect, useMemo, useState } from 'react';
import { CheckSquare, Paperclip, Send, Square } from 'lucide-react';
import {
  AggregatedPart,
  NO_PING_ROLE_VALUE,
  PRIORITIES,
  Part,
  PartPriority,
} from '../../types';
import { useApp } from '../../context/AppContext';
import { formatFileSize } from '../../supabase';
import { computeNextPartSnapshot } from '../../utils/undoHelpers';
import { getPartDrawingPdfs } from '../../utils/bomAggregator';
import {
  DiscordPurchaseRequestItem,
  PartFileAttachmentSelection,
  classifyPartAttachedFiles,
  collectWebhookAttachmentsForEntries,
  createAndUploadRequestFilesBundle,
  createDefaultPartFileSelection,
  formatWebhookMaterialSummary,
  notifyDiscordPurchaseRequests,
  resolveDefaultWebhookSelection,
  resolveWebhookPingSelection,
} from '../../utils/discordWebhook';
import { CustomSelect } from '../ui/CustomSelect';
import { Modal } from '../ui/Modal';
import { SubassemblyLabels } from '../ui/SubassemblyLabels';
import { WebhookFileAttachments } from '../ui/WebhookFileAttachments';
import { WebhookNotifyControls } from '../ui/WebhookNotifyControls';

interface BulkRequestModalProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  mode: 'purchased' | 'outsourced';
  candidates: AggregatedPart[];
  initialSelectedIds?: string[];
  onSubmitted?: () => void;
}

interface RowDraft {
  priority: PartPriority;
  sparesInput: string;
  priceInput: string;
  vendorLink: string;
  notes: string;
  fileSelection: PartFileAttachmentSelection;
}

interface OutsourcedBatchGroup {
  key: string;
  manufacturer: string;
  costsMoney: boolean;
  parts: AggregatedPart[];
}

function parseNonNegativeInt(raw: string, max: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(0, Math.floor(n)));
}

function parseOptionalPrice(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(Math.min(1000000, n) * 100) / 100;
}

function buildOutsourcedGroups(
  candidates: AggregatedPart[]
): OutsourcedBatchGroup[] {
  const groupMap = new Map<string, OutsourcedBatchGroup>();
  for (const part of candidates) {
    const manufacturer =
      (part.manufacturer || '').trim() || 'Unspecified Manufacturer';
    const costsMoney = Boolean(part.costsMoney);
    const key = `${costsMoney ? 'paid' : 'free'}::${manufacturer.toLowerCase()}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.parts.push(part);
    } else {
      groupMap.set(key, {
        key,
        manufacturer,
        costsMoney,
        parts: [part],
      });
    }
  }
  return Array.from(groupMap.values()).sort((a, b) => {
    const nameCmp = a.manufacturer.localeCompare(b.manufacturer, undefined, {
      sensitivity: 'base',
    });
    if (nameCmp !== 0) return nameCmp;
    if (a.costsMoney === b.costsMoney) return 0;
    return a.costsMoney ? -1 : 1;
  });
}

export const BulkRequestModal: React.FC<BulkRequestModalProps> = ({
  open,
  onClose,
  projectId,
  mode,
  candidates,
  initialSelectedIds = [],
  onSubmitted,
}) => {
  const {
    user,
    projects,
    webhookSettings,
    updatePart,
    restorePartSnapshot,
    recordUndo,
    pushToast,
  } = useApp();

  const projectName =
    projects.find((p) => p.id === projectId)?.name || projectId;

  const outsourcedGroups = useMemo(
    () => (mode === 'outsourced' ? buildOutsourcedGroups(candidates) : []),
    [mode, candidates]
  );

  const [activeGroupKey, setActiveGroupKey] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [batchPriority, setBatchPriority] =
    useState<PartPriority>('Regular Priority');
  const [sendWebhook, setSendWebhook] = useState(true);
  const [webhookPingSelection, setWebhookPingSelection] = useState<string>(
    NO_PING_ROLE_VALUE
  );
  const [pingTouched, setPingTouched] = useState(false);
  const [batchAttachFilesEnabled, setBatchAttachFilesEnabled] = useState(false);
  const [batchAttachStl, setBatchAttachStl] = useState(false);
  const [batchAttachDxf, setBatchAttachDxf] = useState(true);
  const [batchRenameFiles, setBatchRenameFiles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const activeGroup = useMemo(() => {
    if (mode !== 'outsourced' || outsourcedGroups.length === 0) return null;
    return (
      outsourcedGroups.find((g) => g.key === activeGroupKey) ||
      outsourcedGroups[0]
    );
  }, [mode, outsourcedGroups, activeGroupKey]);

  const activeCandidates = useMemo(
    () => (mode === 'outsourced' ? activeGroup?.parts ?? [] : candidates),
    [mode, activeGroup, candidates]
  );

  const computeBatchFileDefaults = (
    groupParts: AggregatedPart[],
    isFreeBatch: boolean
  ) => {
    const hasMatchingDefault = groupParts.some((p) => {
      const classified = classifyPartAttachedFiles(p.attachedFiles || []);
      return isFreeBatch
        ? classified.stlFiles.length > 0
        : classified.dxfFiles.length > 0;
    });
    return {
      enabled: hasMatchingDefault,
      attachStl: isFreeBatch,
      attachDxf: !isFreeBatch,
      renameFiles: true,
    };
  };

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');
    setSubmitting(false);
    setPingTouched(false);
    setBatchPriority('Regular Priority');

    const nextDrafts: Record<string, RowDraft> = {};
    for (const part of candidates) {
      const isFreePart =
        mode === 'outsourced' && part.source === 'Outsourced' && !part.costsMoney;
      nextDrafts[part.id] = {
        priority: PRIORITIES.includes(part.priority)
          ? part.priority
          : 'Regular Priority',
        sparesInput: String(part.sparesRequested || 0),
        priceInput:
          typeof part.price === 'number' && Number.isFinite(part.price)
            ? part.price.toFixed(2)
            : '',
        vendorLink: part.vendorLink || '',
        notes: part.notes || '',
        fileSelection: createDefaultPartFileSelection(
          part.attachedFiles || [],
          isFreePart
        ),
      };
    }
    setDrafts(nextDrafts);

    const initialSet = new Set(initialSelectedIds);
    if (mode === 'outsourced') {
      const groups = buildOutsourcedGroups(candidates);
      const preferredGroup =
        groups.find((g) => g.parts.some((p) => initialSet.has(p.id))) ||
        groups[0] ||
        null;
      setActiveGroupKey(preferredGroup?.key || '');
      const groupParts = preferredGroup?.parts ?? [];
      const matched = groupParts
        .filter((p) => initialSet.has(p.id))
        .map((p) => p.id);
      setSelectedIds(
        matched.length > 0 ? matched : groupParts.map((p) => p.id)
      );
      setSendWebhook(true);
      const isFreeGroup = Boolean(preferredGroup && !preferredGroup.costsMoney);
      setWebhookPingSelection(
        resolveDefaultWebhookSelection(
          webhookSettings,
          isFreeGroup ? 'free' : 'paid'
        )
      );
      const fileDefaults = computeBatchFileDefaults(groupParts, isFreeGroup);
      setBatchAttachFilesEnabled(fileDefaults.enabled);
      setBatchAttachStl(fileDefaults.attachStl);
      setBatchAttachDxf(fileDefaults.attachDxf);
      setBatchRenameFiles(fileDefaults.renameFiles);
      return;
    }

    setActiveGroupKey('');
    const candidateIdSet = new Set(candidates.map((c) => c.id));
    const matchedInitial = initialSelectedIds.filter((id) =>
      candidateIdSet.has(id)
    );
    const initialIds =
      matchedInitial.length > 0
        ? matchedInitial
        : candidates.map((c) => c.id);
    setSelectedIds(initialIds);
    setSendWebhook(true);
    setWebhookPingSelection(
      resolveDefaultWebhookSelection(webhookSettings, 'paid')
    );
    const fileDefaults = computeBatchFileDefaults(candidates, false);
    setBatchAttachFilesEnabled(fileDefaults.enabled);
    setBatchAttachStl(fileDefaults.attachStl);
    setBatchAttachDxf(fileDefaults.attachDxf);
    setBatchRenameFiles(fileDefaults.renameFiles);
  }, [open, mode, candidates, initialSelectedIds, webhookSettings]);

  const handleSelectOutsourcedGroup = (group: OutsourcedBatchGroup) => {
    setActiveGroupKey(group.key);
    setErrorMsg('');
    setPingTouched(false);
    setBatchPriority('Regular Priority');
    const initialSet = new Set(initialSelectedIds);
    const matched = group.parts
      .filter((p) => initialSet.has(p.id))
      .map((p) => p.id);
    setSelectedIds(
      matched.length > 0 ? matched : group.parts.map((p) => p.id)
    );
    setWebhookPingSelection(
      resolveDefaultWebhookSelection(
        webhookSettings,
        group.costsMoney ? 'paid' : 'free'
      )
    );
    const fileDefaults = computeBatchFileDefaults(
      group.parts,
      !group.costsMoney
    );
    setBatchAttachFilesEnabled(fileDefaults.enabled);
    setBatchAttachStl(fileDefaults.attachStl);
    setBatchAttachDxf(fileDefaults.attachDxf);
    setBatchRenameFiles(fileDefaults.renameFiles);
  };

  const selectedParts = useMemo(
    () => activeCandidates.filter((c) => selectedIds.includes(c.id)),
    [activeCandidates, selectedIds]
  );

  const isCurrentGroupFreeOutsourced =
    mode === 'outsourced' && Boolean(activeGroup && !activeGroup.costsMoney);

  useEffect(() => {
    if (!open || pingTouched) return;
    setWebhookPingSelection(
      resolveDefaultWebhookSelection(
        webhookSettings,
        isCurrentGroupFreeOutsourced ? 'free' : 'paid'
      )
    );
  }, [open, pingTouched, isCurrentGroupFreeOutsourced, webhookSettings]);

  const allSelected =
    activeCandidates.length > 0 &&
    selectedParts.length === activeCandidates.length;

  const estimatedTotal = useMemo(() => {
    let total = 0;
    let pricedCount = 0;
    for (const part of selectedParts) {
      if (mode === 'outsourced' && !part.costsMoney) continue;
      const draft = drafts[part.id];
      const unitPrice = parseOptionalPrice(draft?.priceInput || '');
      if (unitPrice === null) continue;
      const spares = parseNonNegativeInt(draft?.sparesInput || '0', 10000);
      total += (part.quantity + spares) * unitPrice;
      pricedCount += 1;
    }
    return { total, pricedCount };
  }, [selectedParts, drafts, mode]);

  const hasAnyAttachedFiles = useMemo(
    () => activeCandidates.some((c) => (c.attachedFiles || []).length > 0),
    [activeCandidates]
  );

  const batchAttachmentsPreview = useMemo(() => {
    if (!sendWebhook || !batchAttachFilesEnabled) {
      return {
        files: [],
        totalSelectedCount: 0,
        totalBytes: 0,
      };
    }
    return collectWebhookAttachmentsForEntries(
      selectedParts.map((part) => {
        const draft = drafts[part.id];
        const spares = parseNonNegativeInt(draft?.sparesInput || '0', 10000);
        const selection =
          draft?.fileSelection ||
          createDefaultPartFileSelection(
            part.attachedFiles || [],
            mode === 'outsourced' && !part.costsMoney
          );
        return {
          partName: part.name,
          totalQty: part.quantity + spares,
          files: part.attachedFiles || [],
          selection,
        };
      })
    );
  }, [
    sendWebhook,
    batchAttachFilesEnabled,
    selectedParts,
    drafts,
    mode,
  ]);

  const updateDraft = (partId: string, patch: Partial<RowDraft>) => {
    setDrafts((prev) => {
      const existing = prev[partId] || {
        priority: 'Regular Priority' as PartPriority,
        sparesInput: '0',
        priceInput: '',
        vendorLink: '',
        notes: '',
        fileSelection: createDefaultPartFileSelection(
          [],
          isCurrentGroupFreeOutsourced
        ),
      };
      return {
        ...prev,
        [partId]: { ...existing, ...patch },
      };
    });
  };

  const applyBatchFilePatch = (
    patch: Partial<PartFileAttachmentSelection>
  ) => {
    const activeSet = new Set(activeCandidates.map((c) => c.id));
    setDrafts((prev) => {
      const next = { ...prev };
      for (const id of activeSet) {
        if (!next[id]) continue;
        next[id] = {
          ...next[id],
          fileSelection: {
            ...next[id].fileSelection,
            ...patch,
          },
        };
      }
      return next;
    });
  };

  const togglePart = (partId: string) => {
    setSelectedIds((prev) =>
      prev.includes(partId)
        ? prev.filter((id) => id !== partId)
        : [...prev, partId]
    );
  };

  const applyPriorityToSelected = (nextPriority: PartPriority) => {
    setBatchPriority(nextPriority);
    if (selectedIds.length === 0) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const id of selectedIds) {
        if (next[id]) {
          next[id] = { ...next[id], priority: nextPriority };
        }
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (selectedParts.length === 0) {
      setErrorMsg('Select at least one part to request.');
      return;
    }

    setSubmitting(true);
    try {
      const pendingChanges: Array<{
        subassemblyId: string;
        partId: string;
        before: Part;
        updates: Partial<Part>;
      }> = [];
      const discordItems: DiscordPurchaseRequestItem[] = [];

      for (const agg of selectedParts) {
        const draft = drafts[agg.id];
        const isFreeOutsourced =
          mode === 'outsourced' && agg.source === 'Outsourced' && !agg.costsMoney;
        const nextPriority = draft?.priority || agg.priority;
        const nextSpares = parseNonNegativeInt(
          draft?.sparesInput || '0',
          10000
        );
        const nextPrice = isFreeOutsourced
          ? null
          : parseOptionalPrice(draft?.priceInput || '');
        const nextLink = isFreeOutsourced
          ? ''
          : (draft?.vendorLink || '').trim().slice(0, 1000);
        const nextNotes = (draft?.notes || '').trim().slice(0, 2000);

        const updates: Partial<Part> = {
          status: 'Requested',
          priority: nextPriority,
          sparesRequested: nextSpares,
          notes: nextNotes,
          ...(isFreeOutsourced
            ? {}
            : { vendorLink: nextLink, price: nextPrice }),
        };

        for (const ref of agg.sourceParts) {
          pendingChanges.push({
            subassemblyId: ref.subassemblyId,
            partId: ref.part.id,
            before: { ...ref.part },
            updates,
          });
        }

        const subassemblyLabel = agg.sourceParts
          .map((ref) =>
            ref.assemblyNumber
              ? `${ref.subassemblyName} · ${ref.assemblyNumber}`
              : ref.subassemblyName
          )
          .filter(Boolean)
          .join(', ');

        discordItems.push({
          partName: agg.name,
          partNumber: agg.partNumber,
          revision: agg.type === 'Custom' ? agg.revision : '',
          partType: agg.type,
          status: 'Requested',
          subassemblyLabel,
          source: mode === 'outsourced' ? 'Outsourced' : 'Purchased',
          costsMoney: mode === 'outsourced' ? agg.costsMoney : true,
          vendorOrManufacturer:
            mode === 'outsourced' ? agg.manufacturer || '' : agg.vendor || '',
          quantity: agg.quantity,
          sparesRequested: nextSpares,
          unitPrice: nextPrice,
          priority: nextPriority,
          vendorLink: nextLink,
          pictureUrl: agg.pictureUrl || '',
          notes: nextNotes,
          ...(mode === 'outsourced'
            ? { materialSummary: formatWebhookMaterialSummary(agg) }
            : {}),
        });
      }

      await Promise.all(
        pendingChanges.map((item) =>
          updatePart(projectId, item.subassemblyId, item.partId, item.updates)
        )
      );

      const undoChanges = pendingChanges.map((item) => ({
        subassemblyId: item.subassemblyId,
        partId: item.partId,
        before: item.before,
        after: computeNextPartSnapshot(item.before, item.updates),
      }));

      const requestedCount = selectedParts.length;
      const batchScopeLabel =
        mode === 'outsourced' && activeGroup
          ? ` for ${activeGroup.manufacturer} (${
              activeGroup.costsMoney ? 'Paid' : 'No Cost'
            })`
          : '';
      recordUndo('parts-manager', {
        label: `Bulk request ${requestedCount} ${
          mode === 'outsourced' ? 'outsourced' : 'purchased'
        } part${requestedCount === 1 ? '' : 's'}${batchScopeLabel}`,
        undo: async () => {
          await Promise.all(
            undoChanges.map((c) =>
              restorePartSnapshot(
                projectId,
                c.subassemblyId,
                c.partId,
                c.before,
                'update',
                { currentHasRequest: Boolean(c.after.requestedAt) }
              )
            )
          );
        },
        redo: async () => {
          await Promise.all(
            undoChanges.map((c) =>
              restorePartSnapshot(
                projectId,
                c.subassemblyId,
                c.partId,
                c.after,
                'update',
                { currentHasRequest: Boolean(c.before.requestedAt) }
              )
            )
          );
        },
      });

      if (sendWebhook && discordItems.length > 0) {
        const pingResolved = resolveWebhookPingSelection(
          webhookSettings,
          webhookPingSelection
        );
        const bulkRequestKind =
          discordItems.length === 1
            ? mode === 'outsourced'
              ? 'outsourced'
              : 'purchase'
            : 'bulk';

        let filesUrl = '';
        let filesCount = 0;
        let bundleWarning = '';

        if (batchAttachFilesEnabled) {
          const bundleEntries = selectedParts
            .filter((agg) => (agg.attachedFiles || []).length > 0)
            .map((agg) => {
              const draft = drafts[agg.id];
              const isFreeOutsourced =
                mode === 'outsourced' &&
                agg.source === 'Outsourced' &&
                !agg.costsMoney;
              const nextPriority = draft?.priority || agg.priority;
              const nextSpares = parseNonNegativeInt(
                draft?.sparesInput || '0',
                10000
              );
              const nextPrice = isFreeOutsourced
                ? null
                : parseOptionalPrice(draft?.priceInput || '');
              const nextLink = isFreeOutsourced
                ? ''
                : (draft?.vendorLink || '').trim().slice(0, 1000);
              const nextNotes = (draft?.notes || '').trim().slice(0, 2000);
              const subassemblyLabel = agg.sourceParts
                .map((ref) =>
                  ref.assemblyNumber
                    ? `${ref.subassemblyName} · ${ref.assemblyNumber}`
                    : ref.subassemblyName
                )
                .filter(Boolean)
                .join(', ');
              const fileSelection =
                draft?.fileSelection ||
                createDefaultPartFileSelection(
                  agg.attachedFiles || [],
                  isFreeOutsourced
                );

              return {
                partIds: agg.sourceParts.map((s) => s.part.id),
                partName: agg.name,
                partNumber: agg.partNumber,
                revision: agg.type === 'Custom' ? agg.revision : '',
                partType: agg.type,
                status: 'Requested',
                source: agg.source,
                costsMoney: mode === 'outsourced' ? agg.costsMoney : true,
                vendorOrManufacturer:
                  mode === 'outsourced'
                    ? agg.manufacturer || ''
                    : agg.vendor || '',
                subassemblyLabel,
                quantity: agg.quantity,
                sparesRequested: nextSpares,
                totalOrderQty: agg.quantity + nextSpares,
                unitPrice: nextPrice,
                priority: nextPriority,
                vendorLink: nextLink,
                pictureUrl: agg.pictureUrl || '',
                notes: nextNotes,
                materialCategory: agg.materialCategory,
                materialName: agg.materialName,
                stockShape: agg.stockShape,
                dimensions: agg.dimensions,
                machines: agg.machines,
                drawingPdfs: getPartDrawingPdfs(agg),
                allAttachedFiles: agg.attachedFiles || [],
                sourceFiles: agg.attachedFiles || [],
                fileSelection,
              };
            });

          if (bundleEntries.length > 0) {
            try {
              const bundleRes = await createAndUploadRequestFilesBundle({
                projectId,
                projectName,
                requestKind: bulkRequestKind,
                createdByName:
                  user?.displayName || user?.email || 'Team Member',
                entries: bundleEntries,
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
        }

        const discordRes = await notifyDiscordPurchaseRequests({
          projectId,
          projectName,
          requestKind: bulkRequestKind,
          pingMode: pingResolved.pingMode,
          pingRoleId: pingResolved.pingRoleId,
          filesUrl,
          filesCount,
          items: discordItems,
        });

        if (discordRes.ok) {
          if (bundleWarning) {
            pushToast(
              'info',
              `Requested ${requestedCount} part${
                requestedCount === 1 ? '' : 's'
              }${batchScopeLabel} and sent 1 Discord notification, but file download link failed: ${bundleWarning}`
            );
          } else {
            pushToast(
              'success',
              `Requested ${requestedCount} part${
                requestedCount === 1 ? '' : 's'
              }${batchScopeLabel} and sent 1 Discord notification.`
            );
          }
        } else {
          pushToast(
            'info',
            `Requested ${requestedCount} part${
              requestedCount === 1 ? '' : 's'
            }${batchScopeLabel}, but Discord post failed: ${
              discordRes.error || 'unknown error'
            }`
          );
        }
      } else {
        pushToast(
          'success',
          `Requested ${requestedCount} part${
            requestedCount === 1 ? '' : 's'
          }${batchScopeLabel}.`
        );
      }

      onSubmitted?.();
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to submit bulk request.';
      setErrorMsg(msg);
      pushToast('error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      preventClose={submitting}
      title={
        mode === 'outsourced'
          ? 'Bulk Request Outsourced Parts'
          : 'Bulk Request Purchased Parts'
      }
      subtitle={
        mode === 'outsourced'
          ? 'Outsourced bulk requests are grouped separately by manufacturer and cost type (Paid vs. Free) so each batch has its own webhook and role ping.'
          : 'Select Purchased parts to request together in one batch with a single Discord webhook.'
      }
      maxWidth="3xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {candidates.length === 0 ? (
          <div className="p-8 text-center rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 space-y-1.5">
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">
              No Unrequested Parts Available
            </p>
            <p className="text-xs text-zinc-500">
              Only parts currently in Not Started or Denied status appear here.
            </p>
          </div>
        ) : (
          <>
            {/* Manufacturer + Paid/Free Batch Selector for Outsourced Parts */}
            {mode === 'outsourced' && outsourcedGroups.length > 0 ? (
              <div className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                    Manufacturer Batch ({outsourcedGroups.length} available)
                  </span>
                  {activeGroup ? (
                    <span className="text-[11px] text-zinc-500">
                      Sending batch:{' '}
                      <strong className="text-zinc-900 dark:text-white">
                        {activeGroup.manufacturer}
                      </strong>{' '}
                      ·{' '}
                      <span
                        className={
                          activeGroup.costsMoney
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        }
                      >
                        {activeGroup.costsMoney ? 'Paid' : 'No Cost'}
                      </span>
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {outsourcedGroups.map((group) => {
                    const isActive = activeGroup?.key === group.key;
                    return (
                      <button
                        key={group.key}
                        type="button"
                        disabled={submitting}
                        onClick={() => handleSelectOutsourcedGroup(group)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-40 ${
                          isActive
                            ? 'border-red-600 bg-red-600 text-white'
                            : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] text-zinc-700 dark:text-zinc-200 hover:border-red-500'
                        }`}
                      >
                        <span className="truncate max-w-[180px]">
                          {group.manufacturer}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : group.costsMoney
                              ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {group.costsMoney ? 'Paid' : 'Free'}
                        </span>
                        <span
                          className={`font-mono-tabular text-[11px] ${
                            isActive ? 'text-white/90' : 'text-zinc-400'
                          }`}
                        >
                          ({group.parts.length})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Top Selection & Batch Priority Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]">
              <div className="flex items-center gap-2.5 text-xs">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    setSelectedIds(
                      allSelected ? [] : activeCandidates.map((c) => c.id)
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#131317] font-semibold hover:border-red-500 disabled:opacity-40"
                >
                  {allSelected ? (
                    <CheckSquare className="w-3.5 h-3.5 text-red-500" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                  <span>{allSelected ? 'Deselect All' : 'Select All'}</span>
                </button>
                <span className="font-mono-tabular font-semibold text-zinc-700 dark:text-zinc-300">
                  {selectedParts.length} of {activeCandidates.length} selected
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-zinc-500 whitespace-nowrap">
                  Set Selected Priority:
                </span>
                <CustomSelect
                  ariaLabel="Apply priority to selected parts"
                  value={batchPriority}
                  onChange={(val) =>
                    applyPriorityToSelected(val as PartPriority)
                  }
                  size="xs"
                  options={PRIORITIES.map((pr) => ({ value: pr, label: pr }))}
                />
              </div>
            </div>

            {selectedParts.length > 25 ? (
              <div className="px-3 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300">
                All {selectedParts.length} selected parts will be marked{' '}
                <strong>Requested</strong>. Discord allows up to 25 items in a
                single webhook embed, so the Discord summary will list the first
                25 items.
              </div>
            ) : null}

            {/* Overall Batch Webhook File Download Link Controls (Hideable) */}
            {sendWebhook && hasAnyAttachedFiles ? (
              <div className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={batchAttachFilesEnabled}
                      disabled={submitting}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setBatchAttachFilesEnabled(checked);
                      }}
                      className="rounded border-zinc-400 text-red-600 focus:ring-red-500"
                    />
                    <Paperclip className="w-3.5 h-3.5 text-red-500 shrink-0" />
                    <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Include File Download Link in Bulk Webhook
                    </span>
                  </label>
                  {batchAttachFilesEnabled ? (
                    <span className="text-[11px] font-mono-tabular text-zinc-500">
                      {batchAttachmentsPreview.totalSelectedCount} file
                      {batchAttachmentsPreview.totalSelectedCount === 1
                        ? ''
                        : 's'}{' '}
                      in link ({formatFileSize(batchAttachmentsPreview.totalBytes)})
                    </span>
                  ) : (
                    <span className="text-[11px] text-zinc-500">
                      Hidden · No file download link will be sent
                    </span>
                  )}
                </div>

                {batchAttachFilesEnabled ? (
                  <div className="space-y-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={batchAttachStl}
                          disabled={submitting}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setBatchAttachStl(next);
                            applyBatchFilePatch({
                              attachStl: next,
                              ...(next ? { enabled: true } : {}),
                            });
                          }}
                          className="rounded border-zinc-400 text-red-600 focus:ring-red-500"
                        />
                        <span>Include .STL files (All)</span>
                      </label>

                      <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={batchAttachDxf}
                          disabled={submitting}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setBatchAttachDxf(next);
                            applyBatchFilePatch({
                              attachDxf: next,
                              ...(next ? { enabled: true } : {}),
                            });
                          }}
                          className="rounded border-zinc-400 text-red-600 focus:ring-red-500"
                        />
                        <span>Include .DXF files (All)</span>
                      </label>

                      <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={batchRenameFiles}
                          disabled={submitting}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setBatchRenameFiles(next);
                            applyBatchFilePatch({ renameFiles: next });
                          }}
                          className="rounded border-zinc-400 text-red-600 focus:ring-red-500"
                        />
                        <span>Rename (partName(QTY)[A/B].ext)</span>
                      </label>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Scrollable Part Rows */}
            <div className="space-y-2.5 max-h-[42vh] overflow-y-auto pr-1">
              {activeCandidates.map((part) => {
                const checked = selectedIds.includes(part.id);
                const isFreeOutsourced =
                  mode === 'outsourced' &&
                  part.source === 'Outsourced' &&
                  !part.costsMoney;
                const draft = drafts[part.id] || {
                  priority: part.priority,
                  sparesInput: String(part.sparesRequested || 0),
                  priceInput:
                    typeof part.price === 'number' &&
                    Number.isFinite(part.price)
                      ? part.price.toFixed(2)
                      : '',
                  vendorLink: part.vendorLink || '',
                  notes: part.notes || '',
                  fileSelection: createDefaultPartFileSelection(
                    part.attachedFiles || [],
                    isFreeOutsourced
                  ),
                };
                const totalPartQty =
                  part.quantity + parseNonNegativeInt(draft.sparesInput || '0', 10000);

                return (
                  <div
                    key={part.id}
                    className={`p-3 rounded-xl border transition-colors space-y-2.5 ${
                      checked
                        ? 'border-red-500/40 bg-white dark:bg-[#131317]'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#09090B]/60 opacity-65'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={submitting}
                          onChange={() => togglePart(part.id)}
                          className="mt-0.5 rounded border-zinc-400 text-red-600 focus:ring-red-500 cursor-pointer"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono-tabular text-xs font-semibold text-red-600 dark:text-red-400">
                              {part.partNumber}
                            </span>
                            <span className="text-xs font-semibold text-zinc-900 dark:text-white truncate">
                              {part.name}
                            </span>
                            {isFreeOutsourced ? (
                              <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                                No Cost
                              </span>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                            <span>
                              BOM Qty:{' '}
                              <strong className="font-mono-tabular text-zinc-700 dark:text-zinc-300">
                                {part.quantity}
                              </strong>
                            </span>
                            <span>·</span>
                            <span>
                              {mode === 'outsourced'
                                ? part.manufacturer || 'Outsourced'
                                : part.vendor || 'Purchased'}
                            </span>
                            {part.sourceParts.length > 0 ? (
                              <>
                                <span>·</span>
                                <SubassemblyLabels part={part} inTable />
                              </>
                            ) : null}
                          </div>
                        </div>
                      </label>
                    </div>

                    {checked ? (
                      <div className="pl-6 space-y-2">
                        <div
                          className={`grid grid-cols-1 ${
                            isFreeOutsourced
                              ? 'sm:grid-cols-2'
                              : 'sm:grid-cols-3'
                          } gap-2`}
                        >
                          <div className="space-y-1">
                            <label className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                              Priority
                            </label>
                            <CustomSelect
                              ariaLabel={`Priority for ${part.name}`}
                              value={draft.priority}
                              onChange={(val) =>
                                updateDraft(part.id, {
                                  priority: val as PartPriority,
                                })
                              }
                              size="xs"
                              className="w-full"
                              options={PRIORITIES.map((pr) => ({
                                value: pr,
                                label: pr,
                              }))}
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                              Spares Needed
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              disabled={submitting}
                              value={draft.sparesInput}
                              onChange={(e) =>
                                updateDraft(part.id, {
                                  sparesInput: e.target.value,
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs font-mono-tabular"
                            />
                          </div>

                          {!isFreeOutsourced ? (
                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                                Unit Price ($ USD)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={1000000}
                                step="0.01"
                                disabled={submitting}
                                value={draft.priceInput}
                                onChange={(e) =>
                                  updateDraft(part.id, {
                                    priceInput: e.target.value,
                                  })
                                }
                                placeholder="0.00 (Optional)"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs font-mono-tabular"
                              />
                            </div>
                          ) : null}
                        </div>

                        <div
                          className={`grid grid-cols-1 ${
                            isFreeOutsourced ? '' : 'sm:grid-cols-2'
                          } gap-2`}
                        >
                          {!isFreeOutsourced ? (
                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                                {mode === 'outsourced'
                                  ? 'Manufacturer Website Link'
                                  : 'Vendor Website Link'}{' '}
                                (Optional)
                              </label>
                              <input
                                type="url"
                                disabled={submitting}
                                value={draft.vendorLink}
                                onChange={(e) =>
                                  updateDraft(part.id, {
                                    vendorLink: e.target.value,
                                  })
                                }
                                placeholder={
                                  mode === 'outsourced'
                                    ? 'https://www.sendcutsend.com/...'
                                    : 'https://www.revrobotics.com/...'
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs"
                              />
                            </div>
                          ) : null}

                          <div className="space-y-1">
                            <label className="block text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                              Optional Notes
                            </label>
                            <input
                              type="text"
                              maxLength={2000}
                              disabled={submitting}
                              value={draft.notes}
                              onChange={(e) =>
                                updateDraft(part.id, { notes: e.target.value })
                              }
                              placeholder="Notes for this request..."
                              className="w-full px-2.5 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-xs"
                            />
                          </div>
                        </div>

                        {sendWebhook &&
                        batchAttachFilesEnabled &&
                        (part.attachedFiles || []).length > 0 ? (
                          <WebhookFileAttachments
                            partName={part.name}
                            totalQuantity={totalPartQty}
                            attachedFiles={part.attachedFiles || []}
                            selection={draft.fileSelection}
                            onChange={(nextFileSel) =>
                              updateDraft(part.id, { fileSelection: nextFileSel })
                            }
                            disabled={submitting}
                            nested
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {estimatedTotal.pricedCount > 0 ? (
              <div className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-xs flex items-center justify-between">
                <span className="text-zinc-500 dark:text-zinc-400">
                  Estimated Batch Total ({estimatedTotal.pricedCount} priced
                  part{estimatedTotal.pricedCount === 1 ? '' : 's'})
                </span>
                <span className="font-mono-tabular font-bold text-zinc-900 dark:text-white">
                  ${estimatedTotal.total.toFixed(2)}
                </span>
              </div>
            ) : null}

            <WebhookNotifyControls
              sendWebhook={sendWebhook}
              onSendWebhookChange={setSendWebhook}
              pingSelection={webhookPingSelection}
              onPingSelectionChange={(val) => {
                setPingTouched(true);
                setWebhookPingSelection(val);
              }}
              roles={webhookSettings.roles}
              disabled={submitting}
              compact
            />
          </>
        )}

        {errorMsg ? (
          <div className="p-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-400">
            {errorMsg}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-300 dark:border-zinc-700 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || selectedParts.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white"
          >
            <Send className="w-3.5 h-3.5" />
            <span>
              {submitting
                ? 'Requesting...'
                : `Request ${selectedParts.length} Part${
                    selectedParts.length === 1 ? '' : 's'
                  }`}
            </span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
