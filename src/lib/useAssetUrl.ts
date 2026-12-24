import { useEffect, useState } from 'react';
import { getServerUrl, isNativeApp, serverAssetUrl } from './api';

/**
 * True when an image/media URL would be mixed content inside a native Capacitor WebView
 * (page served from https://localhost or capacitor://localhost, API on a LAN http:// server).
 * Android WebView allows fetch() to http:// but blocks <img src="http://...">; we therefore fetch
 * the bytes in JS and display them through a blob: URL.
 */
export function needsBlobProxy(url: string | null | undefined): boolean {
  if (!url) return false;
  return isNativeApp() && /^http:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(url);
}

/**
 * Resolves a server-relative or absolute asset URL for use in <img>/<video>.
 * On web/HTTPS it returns the URL directly; on native + HTTP API it returns a blob: URL.
 * Returns null while loading or if the fetch failed.
 */
export function useAssetUrl(rawUrl: string | null | undefined): string | null {
  const resolved = rawUrl ? serverAssetUrl(rawUrl) : null;
  const proxy = needsBlobProxy(resolved);
  const [state, setState] = useState<{ forUrl: string | null; src: string | null }>({ forUrl: null, src: null });

  useEffect(() => {
    if (!resolved || !proxy) return;
    let alive = true;
    let objUrl: string | null = null;
    fetch(resolved)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((blob) => {
        if (!alive) return;
        objUrl = URL.createObjectURL(blob);
        setState({ forUrl: resolved, src: objUrl });
      })
      .catch(() => { if (alive) setState({ forUrl: resolved, src: null }); });
    return () => {
      alive = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [resolved, proxy]);

  if (!resolved) return null;
  if (!proxy) return resolved;
  return state.forUrl === resolved ? state.src : null;
}

export { getServerUrl };
