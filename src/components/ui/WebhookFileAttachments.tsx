import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, Link2 } from 'lucide-react';
import { StoredFileRef } from '../../types';
import { formatFileSize } from '../../supabase';
import {
  PartFileAttachmentSelection,
  classifyPartAttachedFiles,
  collectWebhookAttachmentsForEntries,
  getStoredFileKey,
} from '../../utils/discordWebhook';

interface WebhookFileAttachmentsProps {
  partName: string;
  totalQuantity: number;
  attachedFiles: StoredFileRef[];
  selection: PartFileAttachmentSelection;
  onChange: (next: PartFileAttachmentSelection) => void;
  disabled?: boolean;
  nested?: boolean;
}

export const WebhookFileAttachments: React.FC<WebhookFileAttachmentsProps> = ({
  partName,
  totalQuantity,
  attachedFiles,
  selection,
  onChange,
  disabled = false,
  nested = false,
}) => {
  const [manualCollapsed, setManualCollapsed] = useState(false);

  const classified = useMemo(
    () => classifyPartAttachedFiles(attachedFiles),
    [attachedFiles]
  );

  const preview = useMemo(
    () =>
      collectWebhookAttachmentsForEntries([
        {
          partName,
          totalQty: totalQuantity,
          files: attachedFiles,
          selection,
        },
      ]),
    [partName, totalQuantity, attachedFiles, selection]
  );

  if (attachedFiles.length === 0) return null;

  const isExpanded = selection.enabled && !manualCollapsed;

  const toggleEnabled = (checked: boolean) => {
    setManualCollapsed(false);
    onChange({
      ...selection,
      enabled: checked,
    });
  };

  const toggleOtherFile = (fileKey: string) => {
    const exists = selection.otherFileKeys.includes(fileKey);
    const nextOtherKeys = exists
      ? selection.otherFileKeys.filter((k) => k !== fileKey)
      : [...selection.otherFileKeys, fileKey];
    onChange({
      ...selection,
      otherFileKeys: nextOtherKeys,
    });
  };

  return (
    <div
      className={`rounded-xl border border-zinc-200 dark:border-zinc-800 ${
        nested
          ? 'bg-zinc-50/80 dark:bg-[#09090B]/80 p-2.5'
          : 'bg-zinc-50 dark:bg-[#09090B] p-3'
      } space-y-2`}
    >
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 cursor-pointer select-none min-w-0">
          <input
            type="checkbox"
            checked={selection.enabled}
            disabled={disabled}
            onChange={(e) => toggleEnabled(e.target.checked)}
            className="rounded border-zinc-400 text-red-600 focus:ring-red-500 disabled:opacity-50"
          />
          <Link2 className="w-3.5 h-3.5 text-red-500 shrink-0" />
          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {nested
              ? 'Include Files for This Part'
              : 'Include File Download Link in Webhook'}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-[10px] font-mono-tabular font-semibold text-zinc-700 dark:text-zinc-300 shrink-0">
            {selection.enabled
              ? `${preview.totalSelectedCount}/${attachedFiles.length}`
              : 'No link'}
          </span>
        </label>

        {selection.enabled ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => setManualCollapsed((c) => !c)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors disabled:opacity-40"
            title={isExpanded ? 'Collapse file options' : 'Expand file options'}
          >
            <span>{isExpanded ? 'Hide' : 'Options'}</span>
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
        ) : null}
      </div>

      {isExpanded ? (
        <div className="space-y-2.5 pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label
              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs select-none ${
                classified.stlFiles.length > 0
                  ? 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] cursor-pointer'
                  : 'border-zinc-200/60 dark:border-zinc-800/60 bg-zinc-100/60 dark:bg-[#09090B] opacity-55 cursor-not-allowed'
              }`}
            >
              <span className="flex items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200">
                <input
                  type="checkbox"
                  checked={selection.attachStl}
                  disabled={disabled || classified.stlFiles.length === 0}
                  onChange={(e) =>
                    onChange({ ...selection, attachStl: e.target.checked })
                  }
                  className="rounded border-zinc-400 text-red-600 focus:ring-red-500 disabled:opacity-50"
                />
                <span>Attach .STL files</span>
              </span>
              <span className="font-mono-tabular text-[11px] text-zinc-500">
                ({classified.stlFiles.length})
              </span>
            </label>

            <label
              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs select-none ${
                classified.dxfFiles.length > 0
                  ? 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] cursor-pointer'
                  : 'border-zinc-200/60 dark:border-zinc-800/60 bg-zinc-100/60 dark:bg-[#09090B] opacity-55 cursor-not-allowed'
              }`}
            >
              <span className="flex items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200">
                <input
                  type="checkbox"
                  checked={selection.attachDxf}
                  disabled={disabled || classified.dxfFiles.length === 0}
                  onChange={(e) =>
                    onChange({ ...selection, attachDxf: e.target.checked })
                  }
                  className="rounded border-zinc-400 text-red-600 focus:ring-red-500 disabled:opacity-50"
                />
                <span>Attach .DXF files</span>
              </span>
              <span className="font-mono-tabular text-[11px] text-zinc-500">
                ({classified.dxfFiles.length})
              </span>
            </label>
          </div>

          {classified.otherFiles.length > 0 ? (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Other Attached Files
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto pr-0.5">
                {classified.otherFiles.map((file) => {
                  const key = getStoredFileKey(file);
                  const checked = selection.otherFileKeys.includes(key);
                  return (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-xs cursor-pointer select-none"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => toggleOtherFile(key)}
                          className="rounded border-zinc-400 text-red-600 focus:ring-red-500 shrink-0"
                        />
                        <FileCode2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                        <span className="truncate text-zinc-800 dark:text-zinc-200">
                          {file.name}
                        </span>
                      </span>
                      <span className="font-mono-tabular text-[10px] text-zinc-500 shrink-0">
                        {formatFileSize(file.size)}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}

          <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={selection.renameFiles}
              disabled={disabled}
              onChange={(e) =>
                onChange({ ...selection, renameFiles: e.target.checked })
              }
              className="rounded border-zinc-400 text-red-600 focus:ring-red-500"
            />
            <span>
              Rename files to{' '}
              <code className="px-1 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-[11px] font-mono">
                partName(QTY).ext
              </code>{' '}
              <span className="text-zinc-500">
                (QTY = {Math.max(0, Math.floor(totalQuantity))}; adds A, B, C
                for multiples)
              </span>
            </span>
          </label>

          {preview.files.length > 0 ? (
            <div className="px-2.5 py-1.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white/70 dark:bg-[#131317]/70 space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Download Link Filenames ({preview.files.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {preview.files.map((att, idx) => (
                  <span
                    key={`${att.downloadName}-${idx}`}
                    className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-[11px] font-mono text-zinc-800 dark:text-zinc-200 truncate max-w-full"
                  >
                    {att.downloadName}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-zinc-500">
              No files selected — no download link will be added for this part.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
};
