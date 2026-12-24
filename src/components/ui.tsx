import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertOctagon, AlertTriangle, Check, CheckCircle2, Copy, Info, X } from 'lucide-react';
import { useToast } from '../store/toast';
import { ROLE_LABELS, type Role } from '../lib/types';
import { serverAssetUrl } from '../lib/api';
import { gravatarUrl } from '../lib/avatar';

export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="1" y="1" width="46" height="46" rx="12" fill="#0d1116" stroke="rgba(255,255,255,.14)" />
      <circle cx="24" cy="24" r="13.5" stroke="#35e0ff" strokeOpacity=".55" strokeWidth="1.6" strokeDasharray="4 5" />
      <circle cx="24" cy="24" r="7.5" stroke="#ff5a1f" strokeWidth="2.2" />
      <circle cx="24" cy="24" r="2.6" fill="#ff5a1f" />
      <path d="M24 3v8M24 37v8M3 24h8M37 24h8" stroke="#f3f0e8" strokeWidth="2" strokeLinecap="round" />
      <path d="M33.5 11.5l3 3-2.4 2.4" stroke="#c6ff3d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand-lockup">
      <BrandMark size={compact ? 32 : 38} />
      <div className="brand-text">
        <span className="brand-name">MANHUNT</span>
        {!compact && <span className="brand-sub">Traque urbaine</span>}
      </div>
    </div>
  );
}

export function Avatar({
  emoji, color, size = 'md', online, showPresence = false, className = '', avatarUrl, gravatarHash,
}: {
  emoji: string; color?: string; size?: 'sm' | 'md' | 'lg' | 'xl'; online?: boolean; showPresence?: boolean; className?: string;
  avatarUrl?: string | null; gravatarHash?: string | null;
}) {
  const sizeClass = size === 'md' ? '' : size;
  const uploaded = avatarUrl ? serverAssetUrl(avatarUrl) : null;
  const gravatar = gravatarHash ? gravatarUrl(gravatarHash, size === 'xl' ? 240 : size === 'lg' ? 160 : 128) : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => { setFailedSrc(null); }, [uploaded, gravatar]);
  // Priority: uploaded image (PNG/GIF/JPEG/WebP) → Gravatar (if the email has one) → basic emoji/color PFP.
  const candidates = [uploaded, gravatar].filter(Boolean) as string[];
  const src = candidates.find((c) => c !== failedSrc) || null;
  const style = color ? { borderColor: `${color}88`, background: `${color}1c`, boxShadow: `inset 0 0 18px ${color}18` } : undefined;
  const source = !src ? 'basic' : (uploaded && src === uploaded ? 'uploaded' : 'gravatar');
  return (
    <span className={`avatar ${sizeClass} ${src ? 'has-img' : ''} ${className}`} style={style} data-avatar-source={source}>
      {src ? (
        <span className="avatar-img-wrap">
          <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailedSrc(src)} />
        </span>
      ) : (
        <span aria-hidden="true">{emoji}</span>
      )}
      {showPresence && <span className={`presence ${online ? 'online' : ''}`} />}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return <span className={`role-badge ${role}`}>{ROLE_LABELS[role]}</span>;
}

export function Toggle({ checked, onChange, cyan = false, label, disabled = false }: { checked: boolean; onChange: (next: boolean) => void; cyan?: boolean; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${cyan ? 'cyan' : ''} ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    />
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}

export function Segmented<T extends string>({ options, value, onChange, tone = '', size = '', ariaLabel }: { options: SegmentedOption<T>[]; value: T; onChange: (v: T) => void; tone?: '' | 'orange' | 'cyan' | 'violet'; size?: '' | 'sm'; ariaLabel?: string }) {
  return (
    <div className={`segmented ${tone} ${size}`} role="tablist" aria-label={ariaLabel}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          disabled={opt.disabled}
          className={value === opt.value ? 'active' : ''}
          onClick={() => onChange(opt.value)}
        >
          {opt.icon}{opt.label}
        </button>
      ))}
    </div>
  );
}

export function RangeField({
  label, value, min, max, step = 1, unit = '', onChange, disabled = false, tone = '', format, hint, scale, testId,
}: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (value: number) => void; disabled?: boolean; tone?: '' | 'cyan';
  format?: (v: number) => string; hint?: string; scale?: [string, string]; testId?: string;
}) {
  const [draft, setDraft] = useState(value);
  const draggingRef = useRef(false);
  const latestRef = useRef(value);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  useEffect(() => {
    latestRef.current = value;
    if (!draggingRef.current) setDraft(value);
  }, [value]);

  const commit = useCallback((v: number) => {
    if (v !== latestRef.current) {
      latestRef.current = v;
      changeRef.current(v);
    }
  }, []);

  useEffect(() => {
    if (draft === latestRef.current) return;
    const t = window.setTimeout(() => commit(draft), 280);
    return () => window.clearTimeout(t);
  }, [draft, commit]);

  const pct = max > min ? ((draft - min) / (max - min)) * 100 : 0;
  const shown = format ? format(draft) : `${draft}${unit ? ` ${unit}` : ''}`;

  return (
    <div className={`range-field ${tone}`}>
      <div className="range-head">
        <label className="field-label" htmlFor={testId || undefined}>{label}</label>
        <span className="range-val">{shown}</span>
      </div>
      <input
        id={testId || undefined}
        data-testid={testId || undefined}
        type="range"
        min={min}
        max={max}
        step={step}
        value={draft}
        disabled={disabled}
        style={{ ['--fill' as string]: `${pct}%` }}
        onPointerDown={() => { draggingRef.current = true; }}
        onTouchStart={() => { draggingRef.current = true; }}
        onInput={(e) => setDraft(Number((e.target as HTMLInputElement).value))}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={(e) => { draggingRef.current = false; commit(Number((e.target as HTMLInputElement).value)); }}
        onTouchEnd={(e) => { draggingRef.current = false; commit(Number((e.target as HTMLInputElement).value)); }}
        onKeyUp={(e) => { commit(Number((e.target as HTMLInputElement).value)); }}
        onBlur={(e) => { draggingRef.current = false; commit(Number(e.target.value)); }}
      />
      {scale && <div className="range-scale"><span>{scale[0]}</span><span>{scale[1]}</span></div>}
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}

export function CopyButton({ text, label, className = '', compact = false }: { text: string; label?: string; className?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const push = useToast((s) => s.push);
  async function copy(e: React.MouseEvent) {
    e.stopPropagation();
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      setCopied(true);
      push('Copié dans le presse-papiers', 'success', 1800);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      push('Copie impossible sur cet appareil', 'warning');
    }
  }
  return (
    <button type="button" className={className || `icon-btn ${compact ? '' : ''}`} onClick={copy} aria-label={label || 'Copier'} title={label || 'Copier'}>
      {copied ? <Check size={16} /> : <Copy size={16} />}
      {label && !compact && <span>{copied ? 'Copié !' : label}</span>}
    </button>
  );
}

export function Spinner({ large = false }: { large?: boolean }) {
  return <span className={`spinner ${large ? 'lg' : ''}`} role="status" aria-label="Chargement" />;
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      {icon && <span className="empty-icon">{icon}</span>}
      <strong>{title}</strong>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export function Modal({
  open, onClose, eyebrow, title, children, footer, size = '', closable = true, className = '',
}: {
  open: boolean; onClose: () => void; eyebrow?: string; title?: ReactNode; children: ReactNode;
  footer?: ReactNode; size?: '' | 'narrow' | 'wide' | 'xwide'; closable?: boolean; className?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && closable) onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, closable, onClose]);

  if (!open) return null;
  return createPortal(
    <div className={`modal-backdrop ${className}`} onMouseDown={(e) => { if (e.target === e.currentTarget && closable) onClose(); }}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : eyebrow || 'Fenêtre'}>
        {(title || closable) && (
          <div className="modal-head">
            <div className="grow">
              {eyebrow && <div className="eyebrow accent">{eyebrow}</div>}
              {title && <h3>{title}</h3>}
            </div>
            {closable && <button type="button" className="modal-close" onClick={onClose} aria-label="Fermer"><X size={18} /></button>}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

const TOAST_ICONS = {
  info: Info, success: CheckCircle2, warning: AlertTriangle, danger: AlertOctagon,
} as const;

export function ToastHost() {
  const toasts = useToast((s) => s.toasts);
  const dismiss = useToast((s) => s.dismiss);
  if (!toasts.length) return null;
  return createPortal(
    <div className="toast-host" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => {
        const Icon = TOAST_ICONS[t.tone] || Info;
        return (
          <div key={t.id} className={`toast ${t.tone}`} role="status">
            <span className="toast-icon"><Icon size={17} /></span>
            <span className="grow wrap-anywhere">{t.message}</span>
            <button type="button" className="toast-close" onClick={() => dismiss(t.id)} aria-label="Fermer"><X size={14} /></button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
