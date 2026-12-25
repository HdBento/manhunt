import { Fragment, type ReactNode } from 'react';
import {
  CUSTOM_EMOJIS,
  CUSTOM_EMOJI_MAP,
  CUSTOM_EMOJI_SHORTCODES,
  isCustomEmojiShortcode,
  isJumboEmojiMessage,
  parseEmojiTokens,
  type CustomEmojiShortcode,
} from '../lib/emojis';

export { CUSTOM_EMOJI_SHORTCODES, CUSTOM_EMOJIS };
export type { CustomEmojiShortcode };

export function hasCustomEmoji(code: string): code is CustomEmojiShortcode {
  return isCustomEmojiShortcode(code);
}

/**
 * Bespoke crisp multi-tone SVG artwork for all 24 Manhunt tactical emojis.
 * Designed on a 32x32 grid with bold outlines so every icon reads cleanly
 * at 18px inline in chat, 28px in picker, and 52px floating over maps.
 */
function renderEmojiPaths(code: CustomEmojiShortcode): ReactNode {
  switch (code) {
    case ':hunter:':
      return (
        <>
          <path d="M5 14C5 7.5 10 4 16 4s11 3.5 11 10v6.5c0 4-4.5 7.5-11 7.5S5 24.5 5 20.5V14Z" fill="#18202c" stroke="#ff682e" strokeWidth="2.2" />
          <path d="M7.5 14.5h17l-2 5.5H9.5l-2-5.5Z" fill="#ff682e" />
          <circle cx="16" cy="17.2" r="2.6" fill="#0b0f17" />
          <circle cx="16" cy="17.2" r="1.2" fill="#ffe4d6" />
          <path d="M16 11v2.2M16 21v2.2M10.5 17.2h2M19.5 17.2h2" stroke="#ffe4d6" strokeWidth="1.4" strokeLinecap="round" />
        </>
      );
    case ':hider:':
      return (
        <>
          <path d="M16 3.5C9.5 3.5 5 9.5 4.5 18.5L3.5 27c4.2 1.8 8.4 2.5 12.5 2.5s8.3-.7 12.5-2.5l-1-8.5C27 9.5 22.5 3.5 16 3.5Z" fill="#102130" stroke="#3ce2ff" strokeWidth="2.1" strokeLinejoin="round" />
          <path d="M9.5 15.5C9.5 11.5 12.2 8.8 16 8.8s6.5 2.7 6.5 6.7c0 3.4-2.4 6.5-6.5 6.5s-6.5-3.1-6.5-6.5Z" fill="#060c14" />
          <ellipse cx="13.1" cy="15.2" rx="2.1" ry="1.3" fill="#3ce2ff" />
          <ellipse cx="18.9" cy="15.2" rx="2.1" ry="1.3" fill="#3ce2ff" />
          <circle cx="13.1" cy="15.2" r="0.65" fill="#eaffff" />
          <circle cx="18.9" cy="15.2" r="0.65" fill="#eaffff" />
        </>
      );
    case ':ghost:':
      return (
        <>
          <path d="M7 15a9 9 0 0 1 18 0v12l-3.6-2.8L18 27l-2-2.2L14 27l-3.4-2.8L7 27V15Z" fill="#231c42" stroke="#b892ff" strokeWidth="2" strokeLinejoin="round" />
          <path d="M9.5 15a6.5 6.5 0 0 1 13 0v7.8l-2.2-1.5-2.3 1.7-2-1.6-2 1.6-2.3-1.7-2.2 1.5V15Z" fill="#b892ff" fillOpacity="0.28" />
          <circle cx="13" cy="14.2" r="1.9" fill="#3ce2ff" />
          <circle cx="19" cy="14.2" r="1.9" fill="#3ce2ff" />
          <path d="M4 11h3M25 18h3M4.5 19h2" stroke="#3ce2ff" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.8" />
        </>
      );
    case ':shield:':
      return (
        <>
          <path d="M16 3.5 27 7.8v7.6c0 6.8-4.6 11.4-11 13.6C9.6 26.8 5 22.2 5 15.4V7.8L16 3.5Z" fill="#0d2630" stroke="#3ce2ff" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M16 7.5 23.2 10.3v5c0 4.5-3 7.6-7.2 9.2-4.2-1.6-7.2-4.7-7.2-9.2v-5L16 7.5Z" fill="#22d3ee" fillOpacity="0.28" stroke="#34d399" strokeWidth="1.5" />
          <path d="M12.5 16.2 15 18.7 20.2 13.2" stroke="#eaffff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case ':decoy:':
      return (
        <>
          <ellipse cx="16" cy="26.2" rx="11" ry="3.2" fill="#3ce2ff" fillOpacity="0.2" stroke="#3ce2ff" strokeWidth="1.6" strokeDasharray="3 2.5" />
          <circle cx="16" cy="9.5" r="4" fill="#ffc83d" stroke="#18202c" strokeWidth="1.4" />
          <path d="M9.5 23.2c0-4.4 2.8-7.4 6.5-7.4s6.5 3 6.5 7.4" fill="#ffc83d" fillOpacity="0.32" stroke="#ffc83d" strokeWidth="2" strokeLinecap="round" />
          <path d="M11 18.5h10M12 21.5h8" stroke="#3ce2ff" strokeWidth="1.4" strokeLinecap="round" />
        </>
      );
    case ':tracker:':
      return (
        <>
          <circle cx="16" cy="16" r="12" fill="#191214" stroke="#ff682e" strokeWidth="2" strokeDasharray="7 4" />
          <circle cx="16" cy="16" r="6.8" stroke="#ff475a" strokeOpacity="0.7" strokeWidth="1.5" />
          <path d="M16 5.5 21.8 22.8 16 18.8 10.2 22.8 16 5.5Z" fill="#ff682e" stroke="#fff2eb" strokeWidth="1.3" strokeLinejoin="round" />
        </>
      );
    case ':radar:':
      return (
        <>
          <circle cx="16" cy="16" r="12.5" fill="#08131d" stroke="#3ce2ff" strokeWidth="2" />
          <circle cx="16" cy="16" r="7.5" stroke="#3ce2ff" strokeOpacity="0.35" strokeWidth="1.2" />
          <path d="M16 16 16 4.2A11.8 11.8 0 0 1 26.8 11.2Z" fill="#3ce2ff" fillOpacity="0.38" />
          <line x1="16" y1="16" x2="26.8" y2="11.2" stroke="#eaffff" strokeWidth="2" strokeLinecap="round" />
          <circle cx="21.2" cy="11.2" r="2.2" fill="#ff682e" />
          <circle cx="16" cy="16" r="2" fill="#eaffff" />
        </>
      );
    case ':heartbeat:':
      return (
        <>
          <path d="M16 27.5S4.5 20.6 4.5 12.2C4.5 8.1 7.6 5.2 11.2 5.2c2.2 0 4 1.1 4.8 2.8.8-1.7 2.6-2.8 4.8-2.8 3.6 0 6.7 2.9 6.7 7 0 8.4-11.5 15.3-11.5 15.3Z" fill="#ff475a" stroke="#7f1020" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M6.8 15.5h4.4l2.1-4.8 2.8 9.2 2.4-6.4 1.6 2h5.1" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case ':chest:':
      return (
        <>
          <rect x="4" y="10" width="24" height="17" rx="3.5" fill="#7c3d0c" stroke="#ffd04d" strokeWidth="2.1" />
          <path d="M4 15.5h24" stroke="#ffd04d" strokeWidth="2.2" />
          <path d="M10 10V7.5c0-1.4 1.1-2.5 2.5-2.5h7c1.4 0 2.5 1.1 2.5 2.5V10" stroke="#ffd04d" strokeWidth="2" />
          <rect x="13" y="13" width="6" height="5.5" rx="1.4" fill="#ffd04d" stroke="#3b1d04" strokeWidth="1.2" />
          <path d="M7.5 10l2-5M24.5 10l-2-5M16 4V2.2" stroke="#ffe799" strokeWidth="1.5" strokeLinecap="round" />
        </>
      );
    case ':coin:':
      return (
        <>
          <polygon points="16,3 27,9.5 27,22.5 16,29 5,22.5 5,9.5" fill="#f59e0b" stroke="#ffe58f" strokeWidth="2" strokeLinejoin="round" />
          <polygon points="16,6.8 23.5,11.2 23.5,20.8 16,25.2 8.5,20.8 8.5,11.2" fill="#ffd04d" />
          <circle cx="16" cy="16" r="4" stroke="#78350f" strokeWidth="1.9" />
          <path d="M16 9.8v2.4M16 19.8v2.4M9.8 16h2.4M19.8 16h2.4" stroke="#78350f" strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    case ':zone:':
      return (
        <>
          <circle cx="16" cy="16" r="12.5" fill="#ff475a" fillOpacity="0.16" stroke="#ff475a" strokeWidth="2.1" strokeDasharray="5 3" />
          <circle cx="16" cy="16" r="6.8" fill="#22d3ee" fillOpacity="0.22" stroke="#22d3ee" strokeWidth="2" />
          <path d="M16 3.5v4.5m0 0-2-2m2 2 2-2M16 28.5V24m0 0-2 2m2-2 2 2M3.5 16H8m0 0-2-2m2 2-2 2M28.5 16H24m0 0 2-2m-2 2 2 2" stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case ':run:':
      return (
        <>
          <circle cx="21" cy="7.2" r="3" fill="#3ce2ff" />
          <path d="M12.5 14.5l4.2-3 4.5 2.5 3.6-1.5M17 12l-2.6 6.2 5.4 2.8-1.6 6.5M14.4 18.2l-5.2 4.3-2.7-1.2" stroke="#3ce2ff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M3.5 11.5h5.5M2.5 16h5M4.5 20.5h3.5" stroke="#ff682e" strokeWidth="2" strokeLinecap="round" />
        </>
      );
    case ':stealth:':
      return (
        <>
          <circle cx="16" cy="15.5" r="11.5" fill="#182232" stroke="#94a3b8" strokeWidth="2" />
          <path d="M9.5 13c1.2-1.4 3.2-1.4 4.4 0M18.1 13c1.2-1.4 3.2-1.4 4.4 0" stroke="#3ce2ff" strokeWidth="2.2" strokeLinecap="round" />
          <rect x="14.1" y="15.5" width="3.8" height="12" rx="1.9" fill="#3ce2ff" stroke="#0c1522" strokeWidth="1.2" />
          <path d="M11 21.2h2M19 21.2h2" stroke="#f4f6fa" strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    case ':caught:':
      return (
        <>
          <path d="M16 3l3.2 5.5L25.5 7l-1.5 6.3L29.5 16l-5.5 2.7 1.5 6.3-6.3-1.5L16 29l-3.2-5.5L6.5 25l1.5-6.3L2.5 16l5.5-2.7L6.5 7l6.3 1.5L16 3Z" fill="#ff475a" stroke="#ffd04d" strokeWidth="1.6" strokeLinejoin="round" />
          <circle cx="16" cy="16" r="5" fill="#14070a" stroke="#ffffff" strokeWidth="2" />
          <path d="M13.5 13.5l5 5M18.5 13.5l-5 5" stroke="#ffd04d" strokeWidth="2.1" strokeLinecap="round" />
        </>
      );
    case ':siren:':
      return (
        <>
          <path d="M16 3v3.2M6.2 7l2.4 2.2M25.8 7l-2.4 2.2M3.5 15.5h3.2M28.5 15.5h-3.2" stroke="#ffd04d" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M9 22v-6.5a7 7 0 0 1 14 0V22H9Z" fill="#ff475a" stroke="#fff0f2" strokeWidth="1.8" />
          <path d="M13.5 13.5a3.5 3.5 0 0 1 4.2-1.4" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
          <rect x="6" y="22" width="20" height="5.5" rx="2.2" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.8" />
        </>
      );
    case ':skull:':
      return (
        <>
          <path d="M16 4C9.8 4 5.5 8.2 5.5 14.2c0 3.6 1.7 6.3 4 7.8v3.5c0 1.4 1.1 2.5 2.5 2.5h8c1.4 0 2.5-1.1 2.5-2.5V22c2.3-1.5 4-4.2 4-7.8C26.5 8.2 22.2 4 16 4Z" fill="#eef2f7" stroke="#18202c" strokeWidth="2" />
          <circle cx="11.8" cy="14.8" r="2.7" fill="#111620" />
          <circle cx="20.2" cy="14.8" r="3" fill="#ff682e" />
          <circle cx="20.2" cy="14.8" r="1.2" fill="#111620" />
          <path d="M14.8 19.6h2.4l-1.2-2.2-1.2 2.2ZM13 24.5v3M16 24.5v3M19 24.5v3" stroke="#18202c" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
    case ':crown:':
      return (
        <>
          <path d="M4 23.5 6.5 9.5l5.5 5.5 4-8.5 4 8.5 5.5-5.5 2.5 14H4Z" fill="#8b5cf6" stroke="#ffd04d" strokeWidth="2.1" strokeLinejoin="round" />
          <rect x="4.5" y="23.5" width="23" height="4" rx="1.5" fill="#ffd04d" />
          <circle cx="16" cy="18" r="2.4" fill="#3ce2ff" stroke="#ffffff" strokeWidth="1.1" />
        </>
      );
    case ':eye:':
      return (
        <>
          <path d="M3 16c3.5-6.2 8.2-9 13-9s9.5 2.8 13 9c-3.5 6.2-8.2 9-13 9s-9.5-2.8-13-9Z" fill="#0d1826" stroke="#3ce2ff" strokeWidth="2.2" strokeLinejoin="round" />
          <circle cx="16" cy="16" r="5.5" fill="#3ce2ff" fillOpacity="0.24" stroke="#3ce2ff" strokeWidth="2" />
          <circle cx="16" cy="16" r="2.4" fill="#ff682e" />
          <circle cx="14.7" cy="14.7" r="1" fill="#ffffff" />
        </>
      );
    case ':boom:':
      return (
        <>
          <path d="M16 2.5 19.5 9.5 27.5 6.5 24 13.8 30 17.5 22.8 20 25 27.8 17.8 24 14.5 30 12 22.8 4.2 24.8 8.2 17.5 2.5 12.8 10.2 11.2 10 3.8 15 9.5Z" fill="#ff682e" stroke="#ffd04d" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M16 9.5 18.4 13.6 22.8 13.8 19.5 17 20.6 21.5 16 19.2 11.4 21.5 12.5 17 9.2 13.8 13.6 13.6Z" fill="#fff2b2" />
        </>
      );
    case ':smoke:':
      return (
        <>
          <circle cx="12" cy="13.5" r="6" fill="#cbd5e1" stroke="#475569" strokeWidth="1.6" />
          <circle cx="20" cy="12" r="5.5" fill="#e2e8f0" stroke="#475569" strokeWidth="1.6" />
          <circle cx="16.5" cy="8.5" r="5" fill="#f1f5f9" stroke="#3ce2ff" strokeWidth="1.5" />
          <circle cx="17.5" cy="16" r="5" fill="#94a3b8" />
          <rect x="11.5" y="19.5" width="9" height="9" rx="2.2" fill="#334155" stroke="#3ce2ff" strokeWidth="1.8" />
          <path d="M14 23.5h4" stroke="#ff682e" strokeWidth="2" strokeLinecap="round" />
        </>
      );
    case ':squad:':
      return (
        <>
          <circle cx="9.2" cy="12" r="3.4" fill="#3ce2ff" />
          <circle cx="22.8" cy="12" r="3.4" fill="#3ce2ff" />
          <circle cx="16" cy="9.5" r="4.2" fill="#b8ff3b" stroke="#0c1a04" strokeWidth="1.4" />
          <path d="M4.2 24c0-3.6 2.2-6 5-6s4.8 2 5 5.2M17.8 23.2c.2-3.2 2.2-5.2 5-5.2s5 2.4 5 6" stroke="#3ce2ff" strokeWidth="2.3" strokeLinecap="round" />
          <path d="M9.5 26.5c0-4.4 2.8-7.4 6.5-7.4s6.5 3 6.5 7.4" fill="#b8ff3b" fillOpacity="0.28" stroke="#b8ff3b" strokeWidth="2.4" strokeLinecap="round" />
        </>
      );
    case ':sos:':
      return (
        <>
          <polygon points="10.2,3.5 21.8,3.5 28.5,10.2 28.5,21.8 21.8,28.5 10.2,28.5 3.5,21.8 3.5,10.2" fill="#dc2626" stroke="#fecaca" strokeWidth="2" strokeLinejoin="round" />
          <path d="M11 13.3c-.4-.6-1.1-.9-1.9-.9-1 0-1.7.5-1.7 1.3 0 .8.6 1.2 1.8 1.5 1.3.3 2.1.9 2.1 2.2 0 1.3-1 2.2-2.5 2.2-1.1 0-2-.4-2.6-1.2" stroke="#ffffff" strokeWidth="1.9" strokeLinecap="round" />
          <ellipse cx="16" cy="16" rx="2.5" ry="3.5" stroke="#ffffff" strokeWidth="1.9" />
          <path d="M25.6 13.3c-.4-.6-1.1-.9-1.9-.9-1 0-1.7.5-1.7 1.3 0 .8.6 1.2 1.8 1.5 1.3.3 2.1.9 2.1 2.2 0 1.3-1 2.2-2.5 2.2-1.1 0-2-.4-2.6-1.2" stroke="#ffffff" strokeWidth="1.9" strokeLinecap="round" />
        </>
      );
    case ':trophy:':
      return (
        <>
          <path d="M9 6h14v7.5a7 7 0 0 1-14 0V6Z" fill="#ffd04d" stroke="#b45309" strokeWidth="1.9" strokeLinejoin="round" />
          <path d="M9 8.5H5.2c0 4 1.6 6.5 4.2 6.8M23 8.5h3.8c0 4-1.6 6.5-4.2 6.8" stroke="#ffd04d" strokeWidth="2" strokeLinecap="round" />
          <path d="M16 20.5V25M11 27.5h10l-1.5-2.5h-7L11 27.5Z" fill="#ff682e" stroke="#b45309" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M13.5 10.2h5" stroke="#fff7d6" strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    case ':gg:':
      return (
        <>
          <rect x="2.5" y="6.5" width="27" height="19" rx="5.5" fill="#101826" stroke="#3ce2ff" strokeWidth="2" />
          <path d="M14.2 13.2a3.8 3.8 0 1 0 .2 5.4v-2.4h-2.5" stroke="#3ce2ff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M24.2 13.2a3.8 3.8 0 1 0 .2 5.4v-2.4h-2.5" stroke="#ff682e" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
  }
}

export interface CustomEmojiProps {
  code: string;
  size?: number;
  className?: string;
  title?: string;
}

export function CustomEmoji({ code, size = 20, className = '', title }: CustomEmojiProps) {
  if (!isCustomEmojiShortcode(code)) {
    return (
      <span className={`custom-emoji-fallback ${className}`} style={{ fontSize: Math.round(size * 0.9) }}>
        {code}
      </span>
    );
  }
  const meta = CUSTOM_EMOJI_MAP[code];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      role="img"
      aria-label={title || meta.label}
      data-emoji-code={code}
      className={`custom-emoji ${className}`}
    >
      <title>{title || meta.label}</title>
      {renderEmojiPaths(code)}
    </svg>
  );
}

/**
 * Safely renders text containing :shortcode: custom Manhunt emojis as inline React SVGs.
 * Messages containing only 1..3 custom emojis scale automatically to jumbo reaction size.
 */
export function EmojiText({
  text,
  size = 19,
  jumboSize = 34,
  className = '',
}: {
  text: string;
  size?: number;
  jumboSize?: number;
  className?: string;
}) {
  const tokens = parseEmojiTokens(text);
  const jumbo = isJumboEmojiMessage(text);
  const px = jumbo ? jumboSize : size;

  return (
    <span className={`emoji-text ${jumbo ? 'jumbo' : ''} ${className}`}>
      {tokens.map((tok, idx) =>
        tok.type === 'emoji' ? (
          <CustomEmoji key={idx} code={tok.value} size={px} className="inline-emoji" />
        ) : (
          <Fragment key={idx}>{tok.value}</Fragment>
        ),
      )}
    </span>
  );
}

export default CustomEmoji;
