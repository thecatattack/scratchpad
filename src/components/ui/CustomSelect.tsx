import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface CustomSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  description?: string;
}

export interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  menuClassName?: string;
  size?: 'xs' | 'sm' | 'md';
  surface?: 'field' | 'card';
  toneClassName?: string;
  align?: 'left' | 'right';
  id?: string;
  ariaLabel?: string;
  title?: string;
  icon?: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<CustomSelectProps['size']>, string> = {
  xs: 'min-h-[34px] sm:min-h-0 px-2.5 sm:px-2 py-1.5 sm:py-1 text-[11px] rounded-md gap-1.5',
  sm: 'min-h-[40px] sm:min-h-0 px-2.5 py-2 sm:py-1.5 text-xs rounded-lg gap-2',
  md: 'min-h-[42px] sm:min-h-0 px-3 py-2.5 sm:py-2 text-sm rounded-lg gap-2',
};

const SURFACE_CLASSES: Record<NonNullable<CustomSelectProps['surface']>, string> = {
  field:
    'bg-zinc-50 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100',
  card:
    'bg-white dark:bg-[#131317] border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100',
};

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  disabled = false,
  className = '',
  menuClassName = '',
  size = 'md',
  surface = 'field',
  toneClassName,
  align = 'left',
  id,
  ariaLabel,
  title,
  icon,
}) => {
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  );

  const enabledIndices = useMemo(
    () =>
      options
        .map((opt, idx) => (!opt.disabled ? idx : -1))
        .filter((idx) => idx !== -1),
    [options]
  );

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const margin = 8;
    const gap = 6;
    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const preferredMax = 260;

    const placeAbove = spaceBelow < 160 && spaceAbove > spaceBelow;
    const availableSpace = Math.max(120, Math.min(preferredMax, (placeAbove ? spaceAbove : spaceBelow) - gap));

    const minWidth = Math.max(rect.width, 148);
    const maxAllowedWidth = viewportW - margin * 2;
    const menuWidth = Math.min(minWidth, maxAllowedWidth);

    let left = align === 'right' ? rect.right - menuWidth : rect.left;
    if (left + menuWidth > viewportW - margin) {
      left = Math.max(margin, viewportW - margin - menuWidth);
    }
    if (left < margin) {
      left = margin;
    }

    const top = placeAbove ? rect.top - gap : rect.bottom + gap;

    setCoords({
      top,
      left,
      width: menuWidth,
      maxHeight: availableSpace,
      placement: placeAbove ? 'top' : 'bottom',
    });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition, options.length]);

  useEffect(() => {
    if (!open) return;
    const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : (enabledIndices[0] ?? -1));
  }, [open, options, value, enabledIndices]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (buttonRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    const handleScrollOrResize = (e: Event) => {
      const target = e.target as Node | null;
      if (target && menuRef.current && menuRef.current.contains(target)) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open || highlightedIndex < 0 || !menuRef.current) return;
    const activeEl = menuRef.current.querySelector<HTMLElement>(
      `[data-option-index="${highlightedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightedIndex]);

  const handleSelect = (opt: CustomSelectOption) => {
    if (opt.disabled) return;
    if (opt.value !== value) {
      onChange(opt.value);
    }
    setOpen(false);
    buttonRef.current?.focus();
  };

  const moveHighlight = (direction: 1 | -1) => {
    if (enabledIndices.length === 0) return;
    const pos = enabledIndices.indexOf(highlightedIndex);
    if (pos === -1) {
      setHighlightedIndex(direction === 1 ? enabledIndices[0] : enabledIndices[enabledIndices.length - 1]);
      return;
    }
    const nextPos = (pos + direction + enabledIndices.length) % enabledIndices.length;
    setHighlightedIndex(enabledIndices[nextPos]);
  };

  const handleButtonKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        moveHighlight(e.key === 'ArrowDown' ? 1 : -1);
      }
    } else if (e.key === 'Home' && open && enabledIndices.length > 0) {
      e.preventDefault();
      setHighlightedIndex(enabledIndices[0]);
    } else if (e.key === 'End' && open && enabledIndices.length > 0) {
      e.preventDefault();
      setHighlightedIndex(enabledIndices[enabledIndices.length - 1]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (highlightedIndex >= 0 && options[highlightedIndex]) {
        handleSelect(options[highlightedIndex]);
      }
    } else if (e.key === 'Tab' && open) {
      setOpen(false);
    }
  };

  const surfaceStyles = toneClassName ?? SURFACE_CLASSES[surface];

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        title={title}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={handleButtonKeyDown}
        className={`inline-flex items-center justify-between text-left font-medium border transition-colors focus:outline-none focus:ring-2 focus:ring-red-600/35 focus:border-red-600 disabled:opacity-50 disabled:cursor-not-allowed ${SIZE_CLASSES[size]} ${surfaceStyles} ${
          open ? 'border-red-600 ring-2 ring-red-600/25' : ''
        } ${className}`}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {icon ? <span className="shrink-0 opacity-75">{icon}</span> : null}
          <span className={`truncate ${selectedOption ? '' : 'text-zinc-400 dark:text-zinc-500'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-65 transition-transform duration-150 ${
            open ? 'rotate-180 opacity-100 text-red-500 dark:text-red-400' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              minWidth: coords.width,
              maxWidth: 'min(360px, calc(100vw - 16px))',
              maxHeight: coords.maxHeight,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : undefined,
            }}
            className={`z-[90] overflow-y-auto rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131317] text-zinc-900 dark:text-zinc-100 shadow-2xl p-1 ${menuClassName}`}
          >
            {options.length === 0 ? (
              <div className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">
                No options
              </div>
            ) : (
              options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    data-option-index={idx}
                    onMouseEnter={() => {
                      if (!opt.disabled) setHighlightedIndex(idx);
                    }}
                    onClick={() => handleSelect(opt)}
                    className={`w-full min-h-[40px] sm:min-h-0 flex items-center justify-between gap-2.5 px-3 sm:px-2.5 py-2.5 sm:py-1.5 rounded-lg text-left text-xs transition-colors ${
                      opt.disabled
                        ? 'opacity-40 cursor-not-allowed text-zinc-400 dark:text-zinc-600'
                        : isSelected
                          ? 'bg-red-600/12 text-red-700 dark:text-red-300 font-semibold'
                          : isHighlighted
                            ? 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100'
                            : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/80'
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{opt.label}</span>
                      {opt.description ? (
                        <span className="block text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                          {opt.description}
                        </span>
                      ) : null}
                    </span>
                    {isSelected ? (
                      <Check className="w-3.5 h-3.5 shrink-0 text-red-600 dark:text-red-400" />
                    ) : null}
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </>
  );
};
