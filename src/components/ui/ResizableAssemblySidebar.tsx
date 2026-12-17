import React from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';

interface AssemblySidebarResizeHandleProps {
  isDragging: boolean;
  width: number;
  minWidth: number;
  maxWidth: number;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onDoubleClick: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
}

export const AssemblySidebarResizeHandle: React.FC<
  AssemblySidebarResizeHandleProps
> = ({
  isDragging,
  width,
  minWidth,
  maxWidth,
  onPointerDown,
  onDoubleClick,
  onKeyDown,
}) => (
  <div
    role="separator"
    tabIndex={0}
    aria-orientation="vertical"
    aria-label="Resize assembly sidebar"
    aria-valuemin={minWidth}
    aria-valuemax={maxWidth}
    aria-valuenow={width}
    title="Drag to resize sidebar · Drag far left to collapse · Double-click to reset"
    onPointerDown={onPointerDown}
    onDoubleClick={onDoubleClick}
    onKeyDown={onKeyDown}
    className="hidden lg:flex absolute -right-4 top-0 bottom-0 w-4 cursor-col-resize items-center justify-center group select-none z-20 touch-none focus:outline-none"
  >
    <div
      className={`w-[2px] h-[calc(100%-12px)] rounded-full transition-colors ${
        isDragging
          ? 'bg-red-500'
          : 'bg-transparent group-hover:bg-red-500/60 group-focus-visible:bg-red-500'
      }`}
    />
    <div
      className={`absolute w-1 h-9 rounded-full transition-all ${
        isDragging
          ? 'bg-red-500 scale-y-110'
          : 'bg-zinc-300 dark:bg-zinc-700 group-hover:bg-red-500 group-focus-visible:bg-red-500'
      }`}
    />
  </div>
);

interface CollapseSidebarButtonProps {
  onCollapse: () => void;
  className?: string;
}

export const CollapseSidebarButton: React.FC<CollapseSidebarButtonProps> = ({
  onCollapse,
  className = '',
}) => (
  <button
    type="button"
    onClick={onCollapse}
    title="Collapse assembly sidebar"
    aria-label="Collapse assembly sidebar"
    className={`hidden lg:inline-flex items-center justify-center p-1 rounded border border-zinc-200 dark:border-zinc-700 hover:border-red-500 text-zinc-500 dark:text-zinc-400 hover:text-red-500 transition-colors shrink-0 ${className}`}
  >
    <PanelLeftClose className="w-3.5 h-3.5" />
  </button>
);

interface CollapsedAssemblyRailProps {
  onExpand: () => void;
  label?: string;
  sticky?: boolean;
}

export const CollapsedAssemblyRail: React.FC<CollapsedAssemblyRailProps> = ({
  onExpand,
  label = 'Assemblies',
  sticky = true,
}) => (
  <div
    className={`hidden lg:flex flex-col items-center gap-2.5 py-2.5 px-1.5 shrink-0 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] shadow-sm ${
      sticky ? 'lg:sticky lg:top-20' : ''
    }`}
  >
    <button
      type="button"
      onClick={onExpand}
      title="Expand assembly sidebar"
      aria-label="Expand assembly sidebar"
      className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-red-500 hover:text-red-500 transition-colors"
    >
      <PanelLeftOpen className="w-4 h-4" />
    </button>
    <button
      type="button"
      onClick={onExpand}
      title="Expand assembly sidebar"
      className="py-1 px-0.5 text-[10px] font-semibold uppercase tracking-widest text-zinc-400 dark:text-zinc-500 hover:text-red-500 transition-colors [writing-mode:vertical-rl] rotate-180 select-none"
    >
      {label}
    </button>
  </div>
);
