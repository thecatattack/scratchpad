import React, { useEffect, useState } from 'react';
import {
  Download,
  ExternalLink,
  FileText,
  Trash2,
  Upload,
} from 'lucide-react';
import { Project, StoredFileRef, Subassembly } from '../../types';
import { useApp } from '../../context/AppContext';
import {
  downloadStoredFileWithFilename,
  formatFileSize,
  uploadTeamFile,
  validateFileSize,
} from '../../supabase';
import { formatMainBomLabel } from '../../utils/bomAggregator';
import { Modal } from '../ui/Modal';
import { useSignedTeamFileUrl } from '../ui/SignedStorageMedia';

export type AssemblyDrawingsTarget =
  | { kind: 'main'; project: Project }
  | { kind: 'subassembly'; projectId: string; subassembly: Subassembly };

interface AssemblyDrawingsModalProps {
  target: AssemblyDrawingsTarget | null;
  editable: boolean;
  onClose: () => void;
}

const MAX_ASSEMBLY_PDFS = 15;

export const AssemblyDrawingsModal: React.FC<AssemblyDrawingsModalProps> = ({
  target,
  editable,
  onClose,
}) => {
  const { updateMainBomMeta, updateSubassembly, recordUndo, pushToast } =
    useApp();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [busy, setBusy] = useState(false);

  const pdfs: StoredFileRef[] = target
    ? target.kind === 'main'
      ? target.project.mainBomDrawingPdfs || []
      : target.subassembly.drawingPdfs || []
    : [];

  useEffect(() => {
    setSelectedIndex(0);
  }, [
    target?.kind,
    target?.kind === 'main' ? target.project.id : target?.subassembly.id,
  ]);

  useEffect(() => {
    if (selectedIndex >= pdfs.length && pdfs.length > 0) {
      setSelectedIndex(pdfs.length - 1);
    }
  }, [pdfs.length, selectedIndex]);

  const activePdf = pdfs[selectedIndex] || pdfs[0] || null;
  const { resolvedUrl: signedPdfUrl } = useSignedTeamFileUrl(
    activePdf?.url,
    activePdf?.storagePath
  );

  if (!target) return null;

  const projectId =
    target.kind === 'main' ? target.project.id : target.projectId;
  const titleLabel =
    target.kind === 'main'
      ? formatMainBomLabel(target.project)
      : target.subassembly.assemblyNumber
      ? `${target.subassembly.name} · ${target.subassembly.assemblyNumber}`
      : target.subassembly.name;
  const description =
    target.kind === 'main'
      ? target.project.mainBomDescription?.trim() || ''
      : target.subassembly.description?.trim() || '';

  const applyPdfListUpdate = async (
    nextList: StoredFileRef[],
    undoLabel: string
  ) => {
    const beforeList = [...pdfs];
    if (target.kind === 'main') {
      await updateMainBomMeta(projectId, {
        mainBomDrawingPdfs: nextList,
      });
      recordUndo('parts-manager', {
        label: undoLabel,
        undo: async () => {
          await updateMainBomMeta(projectId, {
            mainBomDrawingPdfs: beforeList,
            silent: true,
          });
        },
        redo: async () => {
          await updateMainBomMeta(projectId, {
            mainBomDrawingPdfs: nextList,
            silent: true,
          });
        },
      });
    } else {
      const subId = target.subassembly.id;
      await updateSubassembly(projectId, subId, {
        drawingPdfs: nextList,
      });
      recordUndo('parts-manager', {
        label: undoLabel,
        undo: async () => {
          await updateSubassembly(projectId, subId, {
            drawingPdfs: beforeList,
            silent: true,
          });
        },
        redo: async () => {
          await updateSubassembly(projectId, subId, {
            drawingPdfs: nextList,
            silent: true,
          });
        },
      });
    }
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const remainingSlots = MAX_ASSEMBLY_PDFS - pdfs.length;
    if (remainingSlots <= 0) {
      pushToast(
        'error',
        `Maximum ${MAX_ASSEMBLY_PDFS} drawing PDFs allowed per assembly.`
      );
      return;
    }

    const pdfFiles = files.filter(
      (f) =>
        f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfFiles.length === 0) {
      pushToast('error', 'Please select PDF files (.pdf).');
      return;
    }

    const batch = pdfFiles.slice(0, remainingSlots);
    if (pdfFiles.length > remainingSlots) {
      pushToast(
        'info',
        `Only ${remainingSlots} slot${
          remainingSlots === 1 ? '' : 's'
        } remaining; uploading first ${batch.length} PDF${
          batch.length === 1 ? '' : 's'
        }.`
      );
    }

    setBusy(true);
    try {
      for (const f of batch) {
        validateFileSize(f);
      }
      const folderPrefix =
        target.kind === 'main'
          ? `projects/${projectId}/main_bom`
          : `projects/${projectId}/subassemblies/${target.subassembly.id}`;
      const stamp = Date.now();
      const uploaded: StoredFileRef[] = [];
      for (let i = 0; i < batch.length; i++) {
        const f = batch[i];
        const ref = await uploadTeamFile(
          f,
          `${folderPrefix}/drawing_${stamp}_${i}_${f.name}`
        );
        uploaded.push(ref);
      }

      const nextList = [...pdfs, ...uploaded];
      await applyPdfListUpdate(
        nextList,
        `Attach ${uploaded.length} drawing PDF${
          uploaded.length === 1 ? '' : 's'
        } to "${titleLabel}"`
      );
      setSelectedIndex(pdfs.length);
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'PDF upload failed.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemovePdf = async (idx: number) => {
    const removed = pdfs[idx];
    if (!removed) return;
    setBusy(true);
    try {
      const nextList = pdfs.filter((_, i) => i !== idx);
      await applyPdfListUpdate(
        nextList,
        `Remove "${removed.name}" from "${titleLabel}"`
      );
      if (selectedIndex >= nextList.length && nextList.length > 0) {
        setSelectedIndex(nextList.length - 1);
      }
    } catch (err) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to remove PDF.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Assembly Drawing PDFs"
      subtitle={`${titleLabel} · ${pdfs.length} / ${MAX_ASSEMBLY_PDFS} PDFs`}
      maxWidth="3xl"
    >
      <div className="space-y-4">
        {description ? (
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] px-3.5 py-2.5 text-xs text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
            {description}
          </div>
        ) : null}

        {pdfs.length > 0 ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {pdfs.map((pdf, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <div
                    key={`${pdf.storagePath || pdf.url}-${idx}`}
                    className={`inline-flex items-center gap-1.5 rounded-lg border text-xs transition-colors ${
                      isSelected
                        ? 'border-red-600 bg-red-600 text-white'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] text-zinc-800 dark:text-zinc-200 hover:border-red-500/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedIndex(idx)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 font-semibold max-w-[230px]"
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{pdf.name}</span>
                      <span className="opacity-75 font-mono-tabular text-[10px] shrink-0">
                        ({formatFileSize(pdf.size)})
                      </span>
                    </button>
                    {editable ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRemovePdf(idx)}
                        title={`Remove ${pdf.name}`}
                        className={`p-1.5 pr-2 transition-colors ${
                          isSelected
                            ? 'text-white/80 hover:text-white'
                            : 'text-zinc-400 hover:text-red-500'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {activePdf ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900 dark:text-white min-w-0">
                    <FileText className="w-4 h-4 text-red-500 shrink-0" />
                    <span className="truncate">{activePdf.name}</span>
                    <span className="text-zinc-500 font-mono-tabular shrink-0">
                      ({formatFileSize(activePdf.size)})
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    <a
                      href={signedPdfUrl || undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold ${
                        signedPdfUrl ? '' : 'opacity-50 pointer-events-none'
                      }`}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open / Download PDF</span>
                    </a>
                    <button
                      type="button"
                      onClick={() =>
                        void downloadStoredFileWithFilename({
                          url: activePdf.url,
                          storagePath: activePdf.storagePath,
                          downloadName: activePdf.name,
                        }).catch((err) => {
                          pushToast(
                            'error',
                            err instanceof Error
                              ? err.message
                              : 'Failed to download PDF.'
                          );
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-red-500 font-semibold text-zinc-700 dark:text-zinc-200"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>
                {signedPdfUrl ? (
                  <iframe
                    src={signedPdfUrl}
                    title={`${titleLabel} — ${activePdf.name}`}
                    className="w-full h-[55vh] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white"
                  />
                ) : (
                  <div className="w-full h-[55vh] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#09090B] flex items-center justify-center text-xs text-zinc-500">
                    Loading PDF preview...
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-zinc-300 dark:border-zinc-800 py-8 text-center text-sm text-zinc-500">
            No drawing PDFs attached to this assembly yet.
          </div>
        )}

        {editable ? (
          <label className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-red-500 cursor-pointer text-xs font-semibold">
            <Upload className="w-4 h-4 text-red-500" />
            <span>
              {busy
                ? 'Uploading PDFs...'
                : `Attach Drawing PDFs (select 1 or more, max 50 MB each · ${
                    MAX_ASSEMBLY_PDFS - pdfs.length
                  } remaining)`}
            </span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              multiple
              disabled={busy || pdfs.length >= MAX_ASSEMBLY_PDFS}
              className="sr-only"
              onChange={(e) => {
                const files = e.target.files;
                void handleUploadFiles(files);
                e.target.value = '';
              }}
            />
          </label>
        ) : null}
      </div>
    </Modal>
  );
};
