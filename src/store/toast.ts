import { create } from 'zustand';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastState {
  toasts: ToastItem[];
  push: (message: string, tone?: ToastTone, durationMs?: number) => number;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToast = create<ToastState>((set, get) => ({
  toasts: [],
  push(message, tone = 'info', durationMs = 4200) {
    const text = String(message || '').trim();
    if (!text) return 0;
    // Collapse immediate duplicates (e.g. socket reconnect + REST error).
    const existing = get().toasts.find((t) => t.message === text && t.tone === tone);
    if (existing) return existing.id;
    const id = nextId++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message: text, tone }] }));
    window.setTimeout(() => get().dismiss(id), durationMs);
    return id;
  },
  dismiss(id) { set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })); },
}));

export const toast = (message: string, tone: ToastTone = 'info', durationMs?: number) => useToast.getState().push(message, tone, durationMs);
