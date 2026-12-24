import type { ImgHTMLAttributes } from 'react';
import { useAssetUrl } from '../lib/useAssetUrl';

/** <img> that also works for server-hosted media on native apps pointing to a LAN HTTP server. */
export function ProtectedImg({ src, alt, ...rest }: { src: string | null | undefined; alt: string } & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt'>) {
  const resolved = useAssetUrl(src);
  if (!resolved) return null;
  return <img src={resolved} alt={alt} {...rest} />;
}
