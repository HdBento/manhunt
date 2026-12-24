/**
 * Gravatar URL using the SHA-256 hash stored server-side.
 * `d=mp` (mystery person) makes Gravatar return a clean basic default picture when the email has no Gravatar,
 * so there is no 404 flicker; if Gravatar is unreachable, the Avatar component still falls back to emoji/color.
 */
export function gravatarUrl(hash: string, size = 160): string {
  return `https://www.gravatar.com/avatar/${hash}?s=${size}&d=mp&rating=g`;
}

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_ACCEPT = 'image/png,image/gif,image/jpeg,image/webp';

export function isSupportedAvatarType(file: File): boolean {
  return ['image/png', 'image/gif', 'image/jpeg', 'image/webp'].includes(file.type)
    || /\.(png|gif|jpe?g|webp)$/i.test(file.name);
}
