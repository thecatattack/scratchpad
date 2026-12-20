import React, { useEffect, useState } from 'react';
import { extractTeamStoragePath, resolveTeamFileUrl } from '../../supabase';

export function useSignedTeamFileUrl(
  url?: string | null,
  storagePath?: string | null
): { resolvedUrl: string; loading: boolean } {
  const cleanUrl = (url || '').trim();
  const cleanPath = (storagePath || '').trim();
  const needsSigning = Boolean(
    cleanUrl &&
      !cleanUrl.startsWith('blob:') &&
      !cleanUrl.startsWith('data:') &&
      (Boolean(extractTeamStoragePath(cleanPath)) ||
        Boolean(extractTeamStoragePath(cleanUrl)))
  );

  const [resolvedUrl, setResolvedUrl] = useState<string>(() =>
    needsSigning ? '' : cleanUrl
  );
  const [loading, setLoading] = useState<boolean>(needsSigning);

  useEffect(() => {
    let cancelled = false;
    if (!cleanUrl && !cleanPath) {
      setResolvedUrl('');
      setLoading(false);
      return;
    }
    if (!needsSigning) {
      setResolvedUrl(cleanUrl);
      setLoading(false);
      return;
    }
    setLoading(true);
    void resolveTeamFileUrl(cleanUrl, {
      ...(cleanPath ? { storagePath: cleanPath } : {}),
    }).then((signed) => {
      if (cancelled) return;
      setResolvedUrl(signed);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [cleanUrl, cleanPath, needsSigning]);

  return { resolvedUrl, loading };
}

interface TeamStorageImageProps
  extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  storagePath?: string | null;
  fallback?: React.ReactNode;
}

export const TeamStorageImage: React.FC<TeamStorageImageProps> = ({
  src,
  storagePath,
  fallback = null,
  alt = '',
  ...imgProps
}) => {
  const { resolvedUrl, loading } = useSignedTeamFileUrl(src, storagePath);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
  }, [resolvedUrl]);

  if (!src && !storagePath) {
    return <>{fallback}</>;
  }
  if (loading || !resolvedUrl || loadFailed) {
    return <>{fallback}</>;
  }

  return (
    <img
      {...imgProps}
      src={resolvedUrl}
      alt={alt}
      referrerPolicy={imgProps.referrerPolicy ?? 'no-referrer'}
      onError={(e) => {
        setLoadFailed(true);
        imgProps.onError?.(e);
      }}
    />
  );
};
