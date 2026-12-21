import React from 'react';
import { ExternalLink } from 'lucide-react';

interface VendorLinkInputProps {
  value: string;
  onChange: (nextUrl: string) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  surface?: 'base' | 'card';
  autoFocus?: boolean;
}

function normalizeDisplayHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export const VendorLinkInput: React.FC<VendorLinkInputProps> = ({
  value,
  onChange,
  label = 'Vendor Website Link (Optional)',
  placeholder = 'https://www.andymark.com/...',
  disabled = false,
  compact = false,
  surface = 'base',
  autoFocus = false,
}) => {
  const trimmedValue = value.trim();
  const inputBg =
    surface === 'card'
      ? 'bg-white dark:bg-[#131317]'
      : 'bg-white dark:bg-[#09090B]';

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
      {label ? (
        <label className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300">
          {label}
        </label>
      ) : null}
      <div className="flex items-stretch gap-1.5">
        <input
          type="url"
          autoFocus={autoFocus}
          maxLength={1000}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`flex-1 min-w-0 ${
            compact ? 'px-3 py-2 text-xs' : 'px-3.5 py-2.5 text-sm'
          } rounded-lg border border-zinc-300 dark:border-zinc-700 ${inputBg}`}
        />
        {trimmedValue ? (
          <a
            href={normalizeDisplayHref(trimmedValue)}
            target="_blank"
            rel="noopener noreferrer"
            title="Open link in new tab"
            className={`inline-flex items-center justify-center ${
              compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
            } rounded-lg border border-zinc-300 dark:border-zinc-700 ${inputBg} text-zinc-600 dark:text-zinc-300 hover:border-red-500 hover:text-red-500 shrink-0 transition-colors`}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        ) : null}
      </div>
    </div>
  );
};
