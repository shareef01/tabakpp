import { useEffect, useState, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Undo2, Loader2 } from 'lucide-react';
import { cn } from '../../utils/utils';

export const UNDO_TOAST_MS = 5000;

/**
 * Undo snackbar — clean countdown strip, message + detail, dedicated Undo action.
 * Sits cleanly above the mobile tab bar on small viewports and near the bottom on desktop.
 */
export const UndoToast = ({
  open,
  toastKey,
  message,
  detail,
  undoLabel = 'Undo',
  duration = UNDO_TOAST_MS,
  onUndo,
  onDismiss,
  className,
}) => {
  const [busy, setBusy] = useState(false);

  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (!open) {
      setBusy(false);
      return undefined;
    }
    const id = setTimeout(() => onDismissRef.current?.(), duration);
    return () => clearTimeout(id);
  }, [open, toastKey, duration]);

  const handleUndo = useCallback(async () => {
    if (busy || !onUndo) return;
    setBusy(true);
    try {
      await onUndo();
    } catch {
      setBusy(false);
    }
  }, [busy, onUndo]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key={toastKey || 'undo-toast'}
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 18, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          className={cn(
            'fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-6 left-1/2 z-4000 -translate-x-1/2',
            'w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl',
            'bg-bg-elevated/95 border border-white/[0.12] shadow-[0_18px_48px_rgba(0,0,0,0.75)]',
            'backdrop-blur-xl',
            className
          )}
        >
          <div className="absolute inset-x-0 top-0 h-[2px] bg-white/[0.06]">
            <motion.div
              key={`bar-${toastKey}`}
              className="h-full origin-left bg-accent"
              initial={{ scaleX: 1 }}
              animate={{ scaleX: 0 }}
              transition={{ duration: duration / 1000, ease: 'linear' }}
            />
          </div>

          <div className="flex items-center gap-3 px-3.5 py-2.5 pt-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/12 border border-accent/25">
              <Undo2 size={15} className="text-accent" strokeWidth={2.25} aria-hidden />
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-white leading-snug truncate">
                {message}
              </p>
              {detail ? (
                <p className="mt-0.5 text-[11px] text-neutral-400 truncate">
                  {detail}
                </p>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleUndo}
              disabled={busy}
              className={cn(
                'shrink-0 min-h-11 h-11 px-3.5 rounded-lg text-xs font-semibold',
                'bg-white text-black hover:bg-neutral-200 active:scale-[0.97]',
                'transition-all duration-150 touch-manipulation outline-hidden focus-visible:ring-2 focus-visible:ring-accent',
                'disabled:opacity-50 disabled:pointer-events-none',
                'inline-flex items-center justify-center gap-1.5 min-w-[4.25rem]'
              )}
            >
              {busy ? (
                <Loader2 size={14} className="animate-spin" strokeWidth={2.5} aria-hidden />
              ) : (
                undoLabel
              )}
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
