import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  Info,
  Layers,
  Loader2,
  Package,
  Search,
} from 'lucide-react';
import { useApp, useProjectDetails } from '../context/AppContext';
import { AppMode, Part, StoredFileRef } from '../types';
import {
  downloadStoredFileWithFilename,
  formatFileSize,
} from '../supabase';
import { formatTimestamp } from '../utils/dateFormat';
import { getPartDrawingPdfs } from '../utils/bomAggregator';
import {
  RequestBundleFileEntry,
  RequestBundlePartEntry,
  RequestFilesBundle,
  loadRequestFilesBundle,
} from '../utils/discordWebhook';
import { Modal } from './ui/Modal';
import { TeamStorageImage, useSignedTeamFileUrl } from './ui/SignedStorageMedia';
import { PriorityLabel, StatusLabel } from './ui/StatusText';

interface RequestFilesViewProps {
  projectId: string | null;
  bundleId: string | null;
  onNavigate: (mode: AppMode, projectId?: string | null) => void;
}

interface FlattenedDownloadRow {
  rowKey: string;
  file: RequestBundleFileEntry;
  item: RequestBundlePartEntry;
  livePart: Part | null;
}

function getFileExtBadge(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx > 0 && idx < filename.length - 1) {
    return filename.slice(idx + 1).toUpperCase().slice(0, 6);
  }
  return 'FILE';
}

function formatRequestKindLabel(
  kind: RequestFilesBundle['requestKind']
): string {
  switch (kind) {
    case 'outsourced':
      return 'Outsourced Request Files';
    case 'spares':
      return 'Spares Request Files';
    case 'split':
      return 'Split Purchase Request Files';
    case 'bulk':
      return 'Bulk Request Files';
    default:
      return 'Purchase Request Files';
  }
}

const SignedStorageAnchor: React.FC<{
  url?: string;
  storagePath?: string;
  className?: string;
  children: React.ReactNode;
}> = ({ url, storagePath, className, children }) => {
  const { resolvedUrl } = useSignedTeamFileUrl(url, storagePath);
  return (
    <a
      href={resolvedUrl || undefined}
      target="_blank"
      rel="noopener noreferrer"
      className={`${className || ''} ${
        resolvedUrl ? '' : 'opacity-50 pointer-events-none'
      }`}
    >
      {children}
    </a>
  );
};

export const RequestFilesView: React.FC<RequestFilesViewProps> = ({
  projectId,
  bundleId,
  onNavigate,
}) => {
  const { projects, pushToast } = useApp();
  const [bundle, setBundle] = useState<RequestFilesBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [selectedPartEntry, setSelectedPartEntry] = useState<{
    item: RequestBundlePartEntry;
    livePart: Part | null;
  } | null>(null);

  const effectiveProjectId = bundle?.projectId || projectId || null;
  const { allParts: parts, subassemblies } = useProjectDetails(effectiveProjectId);
  const liveProject = useMemo(
    () => projects.find((p) => p.id === effectiveProjectId) || null,
    [projects, effectiveProjectId]
  );

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!projectId || !bundleId) {
        setBundle(null);
        setLoadError('Invalid or incomplete request files link.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError('');
      try {
        const loaded = await loadRequestFilesBundle(projectId, bundleId);
        if (cancelled) return;
        if (!loaded) {
          setBundle(null);
          setLoadError(
            'Request files bundle could not be found or is no longer available.'
          );
        } else {
          setBundle(loaded);
        }
      } catch (err) {
        if (cancelled) return;
        setBundle(null);
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Failed to load request files.'
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [projectId, bundleId]);

  const partLookupById = useMemo(() => {
    const map = new Map<string, Part>();
    for (const p of parts) {
      map.set(p.id, p);
    }
    return map;
  }, [parts]);

  const subassemblyMap = useMemo(() => {
    const map = new Map<string, { name: string; number: string }>();
    for (const s of subassemblies) {
      map.set(s.id, { name: s.name, number: s.assemblyNumber });
    }
    return map;
  }, [subassemblies]);

  const resolveLivePart = (item: RequestBundlePartEntry): Part | null => {
    for (const id of item.partIds || []) {
      const matched = partLookupById.get(id);
      if (matched) return matched;
    }
    const byIdentity = parts.find(
      (p) =>
        p.partNumber === item.partNumber &&
        p.name === item.partName &&
        p.source === item.source
    );
    return byIdentity || null;
  };

  const flattenedRows = useMemo<FlattenedDownloadRow[]>(() => {
    if (!bundle) return [];
    const rows: FlattenedDownloadRow[] = [];
    for (let itemIdx = 0; itemIdx < bundle.items.length; itemIdx++) {
      const item = bundle.items[itemIdx];
      const livePart = resolveLivePart(item);
      for (let fileIdx = 0; fileIdx < item.files.length; fileIdx++) {
        const file = item.files[fileIdx];
        rows.push({
          rowKey: `${itemIdx}_${fileIdx}_${file.storagePath || file.downloadName}`,
          file,
          item,
          livePart,
        });
      }
    }
    return rows;
  }, [bundle, parts]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return flattenedRows;
    return flattenedRows.filter((row) => {
      const hay = [
        row.file.downloadName,
        row.file.originalName,
        row.item.partName,
        row.item.partNumber,
        row.item.vendorOrManufacturer,
        row.item.subassemblyLabel,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [flattenedRows, searchQuery]);

  const totalBytes = useMemo(
    () => flattenedRows.reduce((sum, r) => sum + (r.file.size || 0), 0),
    [flattenedRows]
  );

  const handleDownloadSingle = async (row: FlattenedDownloadRow) => {
    setDownloadingKey(row.rowKey);
    try {
      await downloadStoredFileWithFilename({
        url: row.file.url,
        storagePath: row.file.storagePath,
        downloadName: row.file.downloadName,
      });
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error
          ? err.message
          : `Failed to download ${row.file.downloadName}.`
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadAll = async () => {
    if (flattenedRows.length === 0 || downloadingAll) return;
    setDownloadingAll(true);
    let succeeded = 0;
    let failed = 0;
    try {
      for (const row of flattenedRows) {
        try {
          await downloadStoredFileWithFilename({
            url: row.file.url,
            storagePath: row.file.storagePath,
            downloadName: row.file.downloadName,
          });
          succeeded += 1;
        } catch {
          failed += 1;
        }
      }
      if (failed === 0) {
        pushToast(
          'success',
          `Downloaded ${succeeded} file${succeeded === 1 ? '' : 's'}.`
        );
      } else {
        pushToast(
          'info',
          `Downloaded ${succeeded} file${succeeded === 1 ? '' : 's'} (${failed} failed).`
        );
      }
    } finally {
      setDownloadingAll(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-16 flex flex-col items-center justify-center gap-3 text-zinc-500">
        <Loader2 className="w-6 h-6 animate-spin text-red-500" />
        <p className="text-sm font-medium">Loading request files...</p>
      </div>
    );
  }

  if (loadError || !bundle) {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-red-500/10 text-red-500 flex items-center justify-center mx-auto">
            <FolderOpen className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-zinc-900 dark:text-white">
              Request Files Unavailable
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {loadError || 'This request link could not be loaded.'}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('parts-manager', projectId)}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
            >
              Open Parts Manager
            </button>
            <button
              type="button"
              onClick={() => onNavigate('modes')}
              className="px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
            >
              Back to App Modes
            </button>
          </div>
        </div>
      </div>
    );
  }

  const hasPaidItems = bundle.items.some(
    (item) => !(item.source === 'Outsourced' && !item.costsMoney)
  );

  const modalData = selectedPartEntry
    ? (() => {
        const { item, livePart } = selectedPartEntry;
        const status = livePart?.status || item.status;
        const priority = livePart?.priority || item.priority;
        const price =
          livePart && typeof livePart.price === 'number'
            ? livePart.price
            : item.unitPrice;
        const vendorLink = (livePart?.vendorLink || item.vendorLink || '').trim();
        const notes = livePart?.notes ?? item.notes ?? '';
        const pictureUrl = livePart?.pictureUrl || item.pictureUrl || '';
        const materialCategory =
          livePart?.materialCategory || item.materialCategory || '';
        const materialName = livePart?.materialName || item.materialName || '';
        const stockShape = livePart?.stockShape || item.stockShape || '';
        const dimensions = livePart?.dimensions || item.dimensions || {};
        const machines = livePart?.machines || item.machines || [];
        const drawingPdfs: StoredFileRef[] = livePart
          ? getPartDrawingPdfs(livePart)
          : item.drawingPdfs || [];
        const allAttachedFiles: StoredFileRef[] =
          livePart?.attachedFiles && livePart.attachedFiles.length > 0
            ? livePart.attachedFiles
            : item.allAttachedFiles || [];
        const liveSubInfo = livePart
          ? subassemblyMap.get(livePart.subassemblyId)
          : null;
        const subLabel =
          item.subassemblyLabel ||
          (liveSubInfo
            ? liveSubInfo.number
              ? `${liveSubInfo.name} · ${liveSubInfo.number}`
              : liveSubInfo.name
            : '');
        const dimEntries = Object.entries(dimensions).filter(([, v]) =>
          Boolean(v)
        );
        const estTotal =
          item.costsMoney && typeof price === 'number' && Number.isFinite(price)
            ? price * item.totalOrderQty
            : null;
        return {
          item,
          status,
          priority,
          price,
          vendorLink,
          notes,
          pictureUrl,
          materialCategory,
          materialName,
          stockShape,
          dimEntries,
          machines,
          drawingPdfs,
          allAttachedFiles,
          subLabel,
          estTotal,
        };
      })()
    : null;

  return (
    <div className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
      {/* Header & Actions Card */}
      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] p-4 sm:p-5 space-y-3.5 sm:space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('parts-manager', bundle.projectId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-semibold hover:border-red-500"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Parts Manager</span>
            </button>
            {hasPaidItems ? (
              <button
                type="button"
                onClick={() => onNavigate('spending', bundle.projectId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-semibold hover:border-red-500"
              >
                <span>Spending Manager</span>
              </button>
            ) : null}
          </div>

          <button
            type="button"
            disabled={downloadingAll || flattenedRows.length === 0}
            onClick={handleDownloadAll}
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
          >
            {downloadingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>
              {downloadingAll
                ? 'Downloading All...'
                : `Download All (${flattenedRows.length})`}
            </span>
          </button>
        </div>

        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <div className="space-y-1.5 min-w-0">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-zinc-900 dark:text-white">
              {formatRequestKindLabel(bundle.requestKind)}
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
              <span>
                Project:{' '}
                <strong className="text-zinc-900 dark:text-zinc-100">
                  {liveProject?.name || bundle.projectName}
                </strong>
              </span>
              <span>
                By{' '}
                <strong className="text-zinc-900 dark:text-zinc-100">
                  {bundle.createdByName || 'Team Member'}
                </strong>
              </span>
              <span>{formatTimestamp(bundle.createdAt)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono-tabular shrink-0">
            <div className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <span className="text-zinc-500">Parts: </span>
              <strong className="text-zinc-900 dark:text-white">
                {bundle.items.length}
              </strong>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <span className="text-zinc-500">Files: </span>
              <strong className="text-zinc-900 dark:text-white">
                {flattenedRows.length}
              </strong>{' '}
              <span className="text-zinc-500">({formatFileSize(totalBytes)})</span>
            </div>
          </div>
        </div>
      </div>

      {/* Search Bar */}
      {flattenedRows.length > 1 ? (
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by filename, part name, part #, or manufacturer..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-sm placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-red-600"
          />
        </div>
      ) : null}

      {/* File Download List */}
      <div className="space-y-2.5">
        {filteredRows.length === 0 ? (
          <div className="p-8 text-center rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-700 text-xs text-zinc-500">
            No files match your search.
          </div>
        ) : (
          filteredRows.map((row) => {
            const extBadge = getFileExtBadge(row.file.downloadName);
            const isRenamed =
              row.file.downloadName.trim() !== row.file.originalName.trim();
            const isBusy = downloadingKey === row.rowKey;

            return (
              <div
                key={row.rowKey}
                className="p-3.5 sm:p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3.5 sm:gap-4 hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-red-500/10 border border-red-500/20 flex flex-col items-center justify-center shrink-0 mt-0.5 sm:mt-0">
                    <FileCode2 className="w-4 h-4 text-red-500" />
                    <span className="text-[9px] font-bold tracking-wider text-red-600 dark:text-red-400">
                      {extBadge}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5 sm:space-y-1">
                    <div className="flex items-start justify-between sm:justify-start gap-2">
                      <span className="font-mono text-xs sm:text-sm font-bold text-zinc-900 dark:text-white [overflow-wrap:anywhere] leading-snug">
                        {row.file.downloadName}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-zinc-500 shrink-0 pt-0.5">
                        {formatFileSize(row.file.size)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {row.item.partNumber ? (
                        <span className="px-1.5 py-0.5 rounded bg-red-500/10 font-mono-tabular text-[11px] font-semibold text-red-600 dark:text-red-400">
                          {row.item.partNumber}
                        </span>
                      ) : null}
                      <span className="font-semibold text-zinc-800 dark:text-zinc-200 break-words">
                        {row.item.partName}
                      </span>
                      <span className="font-mono-tabular whitespace-nowrap">
                        QTY: <strong className="text-zinc-800 dark:text-zinc-200">{row.item.totalOrderQty}</strong>
                      </span>
                      {row.item.vendorOrManufacturer ? (
                        <span className="truncate max-w-full sm:max-w-[220px]">
                          {row.item.vendorOrManufacturer}
                        </span>
                      ) : null}
                    </div>

                    {isRenamed ? (
                      <div
                        title={row.file.originalName}
                        className="text-[11px] text-zinc-400 truncate"
                      >
                        Original: {row.file.originalName}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedPartEntry({
                        item: row.item,
                        livePart: row.livePart,
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:border-red-500 text-xs font-semibold text-zinc-800 dark:text-zinc-200 whitespace-nowrap"
                  >
                    <Info className="w-3.5 h-3.5 text-red-500 shrink-0" />
                    <span>Part Details</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy || downloadingAll}
                    onClick={() => handleDownloadSingle(row)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Download className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{isBusy ? 'Downloading...' : 'Download'}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Part Details Pop-up Window */}
      <Modal
        open={modalData !== null}
        onClose={() => setSelectedPartEntry(null)}
        title={modalData ? modalData.item.partName : 'Part Details'}
        subtitle={
          modalData
            ? `${modalData.item.partNumber}${
                modalData.item.partType === 'Custom' && modalData.item.revision
                  ? ` · Rev ${modalData.item.revision}`
                  : ''
              } · ${modalData.item.source}`
            : ''
        }
        maxWidth="lg"
      >
        {modalData ? (
          <div className="space-y-4 text-xs">
            {/* Top summary + Picture */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2 flex-1 min-w-[200px]">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusLabel status={modalData.status as Part['status']} />
                  <PriorityLabel priority={modalData.priority} />
                  <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-semibold text-zinc-700 dark:text-zinc-300">
                    {modalData.item.partType}
                  </span>
                  {modalData.item.source === 'Outsourced' &&
                  !modalData.item.costsMoney ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold">
                      No Cost / Free
                    </span>
                  ) : null}
                </div>

                {modalData.subLabel ? (
                  <div className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
                    <Layers className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <span>{modalData.subLabel}</span>
                  </div>
                ) : null}
              </div>

              {modalData.pictureUrl ? (
                <SignedStorageAnchor
                  url={modalData.pictureUrl}
                  className="block w-24 h-24 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] shrink-0"
                >
                  <TeamStorageImage
                    src={modalData.pictureUrl}
                    alt={modalData.item.partName}
                    className="w-full h-full object-cover"
                  />
                </SignedStorageAnchor>
              ) : null}
            </div>

            {/* Quantities & Cost Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  BOM Qty
                </div>
                <div className="font-mono-tabular font-bold text-sm mt-0.5">
                  {modalData.item.quantity}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Spares Requested
                </div>
                <div className="font-mono-tabular font-bold text-sm mt-0.5">
                  {modalData.item.sparesRequested}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Total Order Qty
                </div>
                <div className="font-mono-tabular font-bold text-sm mt-0.5 text-red-600 dark:text-red-400">
                  {modalData.item.totalOrderQty}
                </div>
              </div>
              <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  {modalData.item.costsMoney ? 'Unit / Est. Total' : 'Cost'}
                </div>
                <div className="font-mono-tabular font-bold text-sm mt-0.5">
                  {!modalData.item.costsMoney
                    ? 'Free'
                    : typeof modalData.price === 'number'
                    ? `$${modalData.price.toFixed(2)}${
                        modalData.estTotal !== null
                          ? ` / $${modalData.estTotal.toFixed(2)}`
                          : ''
                      }`
                    : '—'}
                </div>
              </div>
            </div>

            {/* Vendor / Manufacturer & Material */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  {modalData.item.partType === 'COTS'
                    ? 'Vendor'
                    : 'Manufacturer'}
                </div>
                <div className="font-semibold text-sm text-zinc-900 dark:text-white">
                  {modalData.item.vendorOrManufacturer || 'Not specified'}
                </div>
                {modalData.item.costsMoney && modalData.vendorLink ? (
                  <a
                    href={
                      modalData.vendorLink.startsWith('http')
                        ? modalData.vendorLink
                        : `https://${modalData.vendorLink}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 hover:underline font-medium pt-0.5 break-all"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span>Open Supplier Link</span>
                  </a>
                ) : null}
              </div>

              {modalData.materialName ||
              modalData.materialCategory ||
              modalData.stockShape ? (
                <div className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    {modalData.materialCategory || 'Material'}
                  </div>
                  <div className="font-semibold text-sm text-zinc-900 dark:text-white">
                    {modalData.materialName || 'Not specified'}
                    {modalData.stockShape ? ` · ${modalData.stockShape}` : ''}
                  </div>
                  {modalData.dimEntries.length > 0 ? (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[11px] text-zinc-600 dark:text-zinc-300">
                      {modalData.dimEntries.map(([k, v]) => (
                        <span key={k}>
                          <span className="text-zinc-500 capitalize">
                            {k.replace(/([A-Z])/g, ' $1')}:{' '}
                          </span>
                          <span className="font-mono-tabular font-semibold">
                            {v}
                          </span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                    Part Category
                  </div>
                  <div className="font-semibold text-sm text-zinc-900 dark:text-white inline-flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-zinc-400" />
                    <span>
                      {modalData.item.source} ({modalData.item.partType})
                    </span>
                  </div>
                </div>
              )}
            </div>

            {modalData.machines.length > 0 ? (
              <div className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                  Assigned Machines
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {modalData.machines.map((m) => (
                    <span
                      key={m}
                      className="px-2 py-0.5 rounded bg-white dark:bg-[#131317] border border-zinc-200 dark:border-zinc-800 font-medium"
                    >
                      {m}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                Notes
              </div>
              <p className="text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                {modalData.notes || 'None'}
              </p>
            </div>

            {/* Request Files for this part */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Files Included in This Request ({modalData.item.files.length})
              </div>
              <div className="space-y-1.5">
                {modalData.item.files.map((file, idx) => (
                  <div
                    key={`${file.storagePath || file.downloadName}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono font-semibold text-zinc-900 dark:text-white truncate">
                        {file.downloadName}
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate">
                        {formatFileSize(file.size)}
                        {file.downloadName !== file.originalName
                          ? ` · Original: ${file.originalName}`
                          : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadStoredFileWithFilename({
                          url: file.url,
                          storagePath: file.storagePath,
                          downloadName: file.downloadName,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold shrink-0"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {modalData.drawingPdfs.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  Drawing PDFs ({modalData.drawingPdfs.length})
                </div>
                <div className="space-y-1.5">
                  {modalData.drawingPdfs.map((pdf, idx) => (
                    <div
                      key={`${pdf.storagePath || pdf.url}-${idx}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B]"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                        <FileText className="w-3.5 h-3.5 text-red-500 shrink-0" />
                        <span className="truncate font-medium">{pdf.name}</span>
                      </span>
                      <SignedStorageAnchor
                        url={pdf.url}
                        storagePath={pdf.storagePath}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:border-red-500 text-[11px] font-semibold shrink-0"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Open</span>
                      </SignedStorageAnchor>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setSelectedPartEntry(null)}
                className="px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
};
