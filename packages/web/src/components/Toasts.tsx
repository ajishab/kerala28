import { useEffect } from 'preact/hooks';
import { errorCopy } from '../format';
import type { ToastItem } from '../tableStore';

export const TOAST_MS = 2500;

export interface ToastsProps {
  toasts: ToastItem[];
  onExpire(id: number): void;
}

export function Toasts({ toasts, onExpire }: ToastsProps) {
  const first = toasts[0] ?? null;
  useEffect(() => {
    if (first === null) return;
    const id = setTimeout(() => onExpire(first.id), TOAST_MS);
    return () => clearTimeout(id);
  }, [first?.id]);
  if (toasts.length === 0) return null;
  return (
    <div class="toasts" role="status">
      {toasts.map((t) => (
        <div key={t.id} class="toast">
          {t.text ?? errorCopy(t.code)}
        </div>
      ))}
    </div>
  );
}
