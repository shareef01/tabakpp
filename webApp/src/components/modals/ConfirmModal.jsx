import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertCircle } from 'lucide-react';
import { Button, Card } from '../Common';
import { cn } from '../../utils/utils';
import { useDialogA11y } from '../../hooks/useDialogA11y';

export const ConfirmModal = ({ isOpen, onClose, onConfirm, title, message, confirmText = 'Confirm', danger = true }) => {
  const [busy, setBusy] = React.useState(false);
  const titleId = React.useId();
  const descId = React.useId();
  const dialogRef = useDialogA11y(isOpen, onClose, { disabled: busy });

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await Promise.resolve(onConfirm?.());
      onClose?.();
    } catch (e) {
      console.error('[ConfirmModal] onConfirm failed', e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-9999 flex items-end sm:items-center justify-center p-0 sm:p-6 isolate">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => { if (!busy) onClose(); }}
            className="absolute inset-0 bg-black/80 backdrop-blur-md"
          />

          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            initial={{ opacity: 0, scale: 0.97, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 12 }}
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            className="custom-scrollbar relative w-full max-w-[400px] z-10000 max-h-[min(92dvh,92vh)] overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-0"
          >
            <Card className={cn(
              'p-6 border-white/[0.1] overflow-hidden rounded-b-none sm:rounded-card shadow-[0_24px_64px_rgba(0,0,0,0.85)]',
              danger ? 'bg-[#140B0C] border-red-500/25' : 'bg-bg-elevated border-white/[0.1]'
            )}>
              <div className="flex flex-col items-center text-center space-y-4">
                <div className={cn(
                  'flex items-center justify-center w-12 h-12 rounded-xl border',
                  danger ? 'bg-red-500/12 text-rose-400 border-red-500/25' : 'bg-amber-400/12 text-amber-300 border-amber-400/25'
                )}>
                  <AlertCircle size={22} strokeWidth={2.25} aria-hidden="true" />
                </div>

                <div className="space-y-1.5">
                  <h3 id={titleId} className="text-lg font-bold tracking-tight text-white leading-snug">
                    {title}
                  </h3>
                  <p id={descId} className="text-sm text-neutral-300 leading-relaxed">
                    {message}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5 w-full pt-2">
                  <Button variant="secondary" onClick={onClose} disabled={busy} className="w-full">
                    Cancel
                  </Button>
                  <Button
                    variant={danger ? 'danger' : 'primary'}
                    onClick={handleConfirm}
                    disabled={busy}
                    className="w-full"
                  >
                    {confirmText}
                  </Button>
                </div>
              </div>
            </Card>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
