/** Gravatar URL using the SHA-256 hash stored server-side. `d=404` lets the UI fall back to the basic PFP. */
export function gravatarUrl(hash: string, size = 160): string {
  return `https://www.gravatar.com/avatar/${hash}?s=${size}&d=404&rating=g`;
}

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_ACCEPT = 'image/png,image/gif,image/jpeg,image/webp';

export function isSupportedAvatarType(file: File): boolean {
  return ['image/png', 'image/gif', 'image/jpeg', 'image/webp'].includes(file.type)
    || /\.(png|gif|jpe?g|webp)$/i.test(file.name);
}
