import React, { useState } from 'react';
import { ExternalLink, Globe, Loader2 } from 'lucide-react';
import {
  VendorLinkCandidate,
  findVendorLinkOnWeb,
} from '../../utils/vendorLinkSearch';

interface VendorLinkInputProps {
  value: string;
  onChange: (nextUrl: string) => void;
  partName: string;
  partNumber: string;
  vendor?: string;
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

function formatHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const VendorLinkInput: React.FC<VendorLinkInputProps> = ({
  value,
  onChange,
  partName,
  partNumber,
  vendor,
  label = 'Vendor Website Link (Optional)',
  placeholder = 'https://www.andymark.com/...',
  disabled = false,
  compact = false,
  surface = 'base',
  autoFocus = false,
}) => {
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [candidates, setCandidates] = useState<VendorLinkCandidate[]>([]);

  const handleFindLink = async () => {
    if (searching || disabled) return;
    setSearching(true);
    setSearchError('');
    try {
      const result = await findVendorLinkOnWeb({
        partName,
        partNumber,
        vendor,
      });
      setCandidates(result.candidates);
      if (result.url) {
        onChange(result.url);
      } else {
        setSearchError(
          'No matching product page found. Try refining the part name or part number.'
        );
      }
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : 'Failed to search for link.'
      );
    } finally {
      setSearching(false);
    }
  };

  const trimmedValue = value.trim();
  const canSearch = Boolean(partName.trim() || partNumber.trim());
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
          onChange={(e) => {
            onChange(e.target.value);
            if (searchError) setSearchError('');
          }}
          placeholder={placeholder}
          className={`flex-1 min-w-0 ${
            compact ? 'px-3 py-2 text-xs' : 'px-3.5 py-2.5 text-sm'
          } rounded-lg border border-zinc-300 dark:border-zinc-700 ${inputBg}`}
        />
        <button
          type="button"
          disabled={disabled || searching || !canSearch}
          onClick={() => void handleFindLink()}
          title={
            canSearch
              ? 'Search the web for this part link'
              : 'Enter a part name or part number first'
          }
          className={`inline-flex items-center justify-center gap-1.5 ${
            compact ? 'px-2.5 py-2 text-xs' : 'px-3 py-2.5 text-xs'
          } rounded-lg border border-zinc-300 dark:border-zinc-700 ${inputBg} font-semibold text-zinc-700 dark:text-zinc-200 hover:border-red-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-45 disabled:cursor-not-allowed shrink-0 transition-colors`}
        >
          {searching ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-red-500" />
          ) : (
            <Globe className="w-3.5 h-3.5 text-red-500" />
          )}
          <span>{searching ? 'Searching...' : 'Find Link'}</span>
        </button>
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

      {candidates.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-medium text-zinc-500">
            Matches:
          </span>
          {candidates.map((cand) => {
            const active = trimmedValue === cand.url;
            return (
              <button
                key={cand.url}
                type="button"
                disabled={disabled}
                onClick={() => onChange(cand.url)}
                title={cand.title ? `${cand.title} — ${cand.url}` : cand.url}
                className={`max-w-[220px] truncate px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-red-600 bg-red-600/15 text-red-600 dark:text-red-400'
                    : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-red-500'
                }`}
              >
                {formatHostname(cand.url)}
                {cand.title ? ` · ${cand.title}` : ''}
              </button>
            );
          })}
        </div>
      ) : null}

      {searchError ? (
        <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
          {searchError}
        </p>
      ) : null}
    </div>
  );
};
