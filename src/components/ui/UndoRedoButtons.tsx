import React, { useEffect } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { UndoScope, useApp } from '../../context/AppContext';

interface UndoRedoButtonsProps {
  scope: UndoScope;
  className?: string;
  compact?: boolean;
}

export const UndoRedoButtons: React.FC<UndoRedoButtonsProps> = ({
  scope,
  className = '',
  compact = false,
}) => {
  const { getUndoState, performUndo, performRedo, undoBusy } = useApp();
  const { canUndo, canRedo, undoLabel, redoLabel } = getUndoState(scope);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;

      // Do not hijack text undo/redo inside inputs or open dialogs
      if (document.querySelector('[role="dialog"]')) return;
      const active = document.activeElement as HTMLElement | null;
      if (active) {
        const tag = active.tagName.toLowerCase();
        if (
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          active.isContentEditable
        ) {
          return;
        }
      }

      if (key === 'z' && !e.shiftKey) {
        if (canUndo && !undoBusy) {
          e.preventDefault();
          void performUndo(scope);
        }
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        if (canRedo && !undoBusy) {
          e.preventDefault();
          void performRedo(scope);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scope, canUndo, canRedo, undoBusy, performUndo, performRedo]);

  const btnPadding = compact ? 'px-2.5 py-1.5' : 'px-3 py-1.5';

  return (
    <div
      className={`inline-flex items-center gap-1 p-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] ${className}`}
      role="group"
      aria-label="Undo and Redo controls"
    >
      <button
        type="button"
        disabled={!canUndo || undoBusy}
        onClick={() => void performUndo(scope)}
        title={
          canUndo && undoLabel
            ? `Undo: ${undoLabel} (Ctrl+Z)`
            : 'Nothing to undo (Ctrl+Z)'
        }
        aria-label={canUndo && undoLabel ? `Undo: ${undoLabel}` : 'Undo'}
        className={`inline-flex items-center gap-1.5 ${btnPadding} rounded text-xs font-semibold transition-all whitespace-nowrap ${
          canUndo && !undoBusy
            ? 'text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.97]'
            : 'text-zinc-400 dark:text-zinc-600 cursor-not-allowed opacity-60'
        }`}
      >
        <Undo2 className="w-3.5 h-3.5" />
        <span>Undo</span>
      </button>

      <div className="w-px h-4 bg-zinc-200 dark:bg-zinc-800" />

      <button
        type="button"
        disabled={!canRedo || undoBusy}
        onClick={() => void performRedo(scope)}
        title={
          canRedo && redoLabel
            ? `Redo: ${redoLabel} (Ctrl+Y)`
            : 'Nothing to redo (Ctrl+Y)'
        }
        aria-label={canRedo && redoLabel ? `Redo: ${redoLabel}` : 'Redo'}
        className={`inline-flex items-center gap-1.5 ${btnPadding} rounded text-xs font-semibold transition-all whitespace-nowrap ${
          canRedo && !undoBusy
            ? 'text-zinc-800 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.97]'
            : 'text-zinc-400 dark:text-zinc-600 cursor-not-allowed opacity-60'
        }`}
      >
        <Redo2 className="w-3.5 h-3.5" />
        <span>Redo</span>
      </button>
    </div>
  );
};
