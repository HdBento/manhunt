import { useMemo, useState } from 'react';
import { Clock, X } from 'lucide-react';
import {
  CUSTOM_EMOJIS,
  EMOJI_CATEGORIES,
  QUICK_REACTION_EMOJIS,
  isCustomEmojiShortcode,
  type CustomEmojiCategory,
  type CustomEmojiShortcode,
} from '../lib/emojis';
import { usePrefs } from '../store/prefs';
import { CustomEmoji } from './CustomEmoji';

type FilterCat = 'all' | CustomEmojiCategory;

export interface EmojiPickerProps {
  onSelect: (shortcode: CustomEmojiShortcode) => void;
  onClose?: () => void;
  recentCodes?: string[];
  compact?: boolean;
  title?: string;
  className?: string;
}

/**
 * Categorized Manhunt custom SVG emoji picker (24 icons: 4 categories × 6 icons).
 * Automatically syncs with persisted usePrefs().recentEmojis when recentCodes is omitted.
 */
export function EmojiPicker({
  onSelect,
  onClose,
  recentCodes,
  compact = false,
  title = 'Emojis Manhunt',
  className = '',
}: EmojiPickerProps) {
  const [cat, setCat] = useState<FilterCat>('all');
  const storedRecent = usePrefs((s) => s.recentEmojis);
  const pushRecentEmoji = usePrefs((s) => s.pushRecentEmoji);

  const validRecent = useMemo(() => {
    const src = recentCodes ?? storedRecent ?? [];
    return src.filter((c): c is CustomEmojiShortcode => isCustomEmojiShortcode(c)).slice(0, 6);
  }, [recentCodes, storedRecent]);

  const items = useMemo(
    () => (cat === 'all' ? CUSTOM_EMOJIS : CUSTOM_EMOJIS.filter((e) => e.category === cat)),
    [cat],
  );

  function pick(code: CustomEmojiShortcode) {
    pushRecentEmoji(code);
    onSelect(code);
  }

  if (compact) {
    const tray = validRecent.length >= 4 ? validRecent : QUICK_REACTION_EMOJIS;
    return (
      <div className={`emoji-quick-tray ${className}`} role="toolbar" aria-label="Réactions rapides" data-testid="emoji-quick-tray">
        {tray.map((code) => (
          <button
            key={code}
            type="button"
            className="emoji-tray-btn"
            onClick={() => pick(code)}
            aria-label={`Réaction ${code}`}
            data-testid={`emoji-quick-${code.replace(/:/g, '')}`}
          >
            <CustomEmoji code={code} size={24} />
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className={`emoji-picker ${className}`} role="dialog" aria-label={title} data-testid="emoji-picker">
      <div className="emoji-picker-head">
        <div className="emoji-picker-cats scroll-x" role="tablist" aria-label="Catégories d'emojis">
          <button
            type="button"
            role="tab"
            aria-selected={cat === 'all'}
            className={`emoji-cat-btn ${cat === 'all' ? 'active' : ''}`}
            onClick={() => setCat('all')}
          >
            Tous
          </button>
          {EMOJI_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={cat === c.id}
              className={`emoji-cat-btn ${cat === c.id ? 'active' : ''}`}
              onClick={() => setCat(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
        {onClose && (
          <button type="button" className="emoji-picker-close" onClick={onClose} aria-label="Fermer le sélecteur">
            <X size={15} />
          </button>
        )}
      </div>

      {validRecent.length > 0 && cat === 'all' && (
        <div className="emoji-recent-strip">
          <span className="emoji-recent-label tiny faint">
            <Clock size={11} /> Récents
          </span>
          <div className="emoji-recent-row">
            {validRecent.map((code) => (
              <button
                key={`recent-${code}`}
                type="button"
                className="emoji-cell sm"
                onClick={() => pick(code)}
                title={code}
                aria-label={`Récent ${code}`}
              >
                <CustomEmoji code={code} size={22} />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="emoji-picker-grid">
        {items.map((item) => (
          <button
            key={item.shortcode}
            type="button"
            className="emoji-cell"
            onClick={() => pick(item.shortcode)}
            title={`${item.label} (${item.shortcode})`}
            aria-label={`${item.label} ${item.shortcode}`}
            data-testid={`emoji-pick-${item.shortcode.replace(/:/g, '')}`}
          >
            <CustomEmoji code={item.shortcode} size={26} />
            <span className="emoji-cell-label">{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default EmojiPicker;
