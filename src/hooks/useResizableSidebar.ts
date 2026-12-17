import React, { useCallback, useEffect, useRef, useState } from 'react';

const WIDTH_STORAGE_KEY = 'ca451_assembly_sidebar_width';
const COLLAPSED_STORAGE_KEY = 'ca451_assembly_sidebar_collapsed';
const SYNC_EVENT_NAME = 'ca451:assembly-sidebar-sync';

export const ASSEMBLY_SIDEBAR_DEFAULT_WIDTH = 288;
export const ASSEMBLY_SIDEBAR_MIN_WIDTH = 210;
export const ASSEMBLY_SIDEBAR_MAX_WIDTH = 540;
const COLLAPSE_DRAG_THRESHOLD = 140;

function readStoredWidth(): number {
  try {
    const raw = localStorage.getItem(WIDTH_STORAGE_KEY);
    if (!raw) return ASSEMBLY_SIDEBAR_DEFAULT_WIDTH;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return ASSEMBLY_SIDEBAR_DEFAULT_WIDTH;
    return Math.min(
      ASSEMBLY_SIDEBAR_MAX_WIDTH,
      Math.max(ASSEMBLY_SIDEBAR_MIN_WIDTH, Math.round(parsed))
    );
  } catch {
    return ASSEMBLY_SIDEBAR_DEFAULT_WIDTH;
  }
}

function readStoredCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeStoredWidth(width: number): void {
  try {
    localStorage.setItem(WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function writeStoredCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? 'true' : 'false');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function broadcastSidebarState(width: number, collapsed: boolean): void {
  window.dispatchEvent(
    new CustomEvent(SYNC_EVENT_NAME, { detail: { width, collapsed } })
  );
}

export interface ResizableSidebarControls {
  width: number;
  collapsed: boolean;
  isDragging: boolean;
  minWidth: number;
  maxWidth: number;
  startResize: (e: React.PointerEvent<HTMLElement>) => void;
  resetWidth: () => void;
  collapse: () => void;
  expand: () => void;
  toggleCollapsed: () => void;
  handleResizeKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
}

export function useResizableSidebar(): ResizableSidebarControls {
  const [width, setWidth] = useState<number>(() => readStoredWidth());
  const [collapsed, setCollapsed] = useState<boolean>(() =>
    readStoredCollapsed()
  );
  const [isDragging, setIsDragging] = useState(false);

  const widthRef = useRef(width);
  const collapsedRef = useRef(collapsed);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  useEffect(() => {
    collapsedRef.current = collapsed;
  }, [collapsed]);

  useEffect(() => {
    const onSync = (event: Event) => {
      const custom = event as CustomEvent<{
        width?: number;
        collapsed?: boolean;
      }>;
      if (typeof custom.detail?.width === 'number') {
        setWidth(custom.detail.width);
      }
      if (typeof custom.detail?.collapsed === 'boolean') {
        setCollapsed(custom.detail.collapsed);
      }
    };
    window.addEventListener(SYNC_EVENT_NAME, onSync);
    return () => {
      window.removeEventListener(SYNC_EVENT_NAME, onSync);
    };
  }, []);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const commitWidth = useCallback((nextWidth: number) => {
    const clamped = Math.min(
      ASSEMBLY_SIDEBAR_MAX_WIDTH,
      Math.max(ASSEMBLY_SIDEBAR_MIN_WIDTH, Math.round(nextWidth))
    );
    widthRef.current = clamped;
    setWidth(clamped);
    writeStoredWidth(clamped);
    broadcastSidebarState(clamped, collapsedRef.current);
  }, []);

  const collapse = useCallback(() => {
    collapsedRef.current = true;
    setCollapsed(true);
    writeStoredCollapsed(true);
    broadcastSidebarState(widthRef.current, true);
  }, []);

  const expand = useCallback(() => {
    collapsedRef.current = false;
    setCollapsed(false);
    writeStoredCollapsed(false);
    broadcastSidebarState(widthRef.current, false);
  }, []);

  const toggleCollapsed = useCallback(() => {
    if (collapsedRef.current) {
      expand();
    } else {
      collapse();
    }
  }, [collapse, expand]);

  const resetWidth = useCallback(() => {
    commitWidth(ASSEMBLY_SIDEBAR_DEFAULT_WIDTH);
  }, [commitWidth]);

  const startResize = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();

      cleanupDragRef.current?.();

      const startX = e.clientX;
      const startWidth = widthRef.current;
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;

      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      setIsDragging(true);

      let finished = false;

      const finishDrag = () => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        setIsDragging(false);
        cleanupDragRef.current = null;
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const rawWidth = startWidth + (moveEvent.clientX - startX);
        if (rawWidth < COLLAPSE_DRAG_THRESHOLD) {
          // Preserve last usable expanded width before snapping collapsed
          collapse();
          finishDrag();
          return;
        }
        commitWidth(rawWidth);
      };

      cleanupDragRef.current = finishDrag;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
    },
    [collapse, commitWidth]
  );

  const handleResizeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        commitWidth(widthRef.current - 16);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        commitWidth(widthRef.current + 16);
      } else if (e.key === 'Home') {
        e.preventDefault();
        resetWidth();
      }
    },
    [commitWidth, resetWidth]
  );

  return {
    width,
    collapsed,
    isDragging,
    minWidth: ASSEMBLY_SIDEBAR_MIN_WIDTH,
    maxWidth: ASSEMBLY_SIDEBAR_MAX_WIDTH,
    startResize,
    resetWidth,
    collapse,
    expand,
    toggleCollapsed,
    handleResizeKeyDown,
  };
}
