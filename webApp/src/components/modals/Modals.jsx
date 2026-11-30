import { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { LogOut, AlertCircle, CheckCircle2, X } from 'lucide-react';
import { Button, Card } from '../Common';
import { useDialogA11y } from '../../hooks/useDialogA11y';

export const LogoutModal = ({ isOpen, onClose, onConfirm }) => {
  const dialogRef = useDialogA11y(isOpen, onClose);
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-5000 flex items-end sm:items-center justify-center p-0 sm:p-6 isolate">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/80 backdrop-blur-md"
          />
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-title"
            aria-describedby="logout-desc"
            initial={{ opacity: 0, scale: 0.97, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 12 }}
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            className="relative w-full max-w-sm z-5001 max-h-[min(92dvh,92vh)] overflow-y-auto pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-0"
          >
            <Card className="p-6 text-center rounded-b-none sm:rounded-card bg-[#140B0C] border-red-500/25 shadow-[0_24px_64px_rgba(0,0,0,0.85)]" danger>
              <div className="flex flex-col items-center space-y-4">
                <div className="w-12 h-12 rounded-xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center text-rose-400">
                  <LogOut size={22} strokeWidth={2.25} aria-hidden="true" />
                </div>
                <div className="space-y-1.5">
                  <h3 id="logout-title" className="text-lg font-bold tracking-tight text-white">Sign out?</h3>
                  <p id="logout-desc" className="text-sm text-neutral-300 leading-relaxed">
                    You will need to sign in again to access your data.
                  </p>
                </div>
                <div className="grid grid-cols-2 w-full gap-2.5 pt-2">
                  <Button variant="secondary" onClick={onClose} className="w-full">
                    Cancel
                  </Button>
                  <Button variant="danger" onClick={onConfirm} className="w-full">
                    Sign out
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

/**
 * Notification Toast — auto-dismisses success alerts after 4 seconds; errors remain until dismissed.
 */
export const AlertOverlay = ({ isOpen, onClose, title, message, type = 'error' }) => {
  useEffect(() => {
    if (!isOpen || type !== 'success') return undefined;
    const id = setTimeout(() => onClose?.(), 4000);
    return () => clearTimeout(id);
  }, [isOpen, type, title, message, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed top-[max(4rem,calc(env(safe-area-inset-top)+3.75rem))] left-1/2 -translate-x-1/2 z-10000 w-full max-w-sm px-4">
          <motion.div
            role={type === 'error' ? 'alert' : 'status'}
            aria-live={type === 'error' ? 'assertive' : 'polite'}
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ duration: 0.16 }}
            className="bg-bg-elevated/95 border border-white/[0.12] rounded-xl p-3.5 shadow-[0_18px_48px_rgba(0,0,0,0.75)] flex items-center gap-3 backdrop-blur-xl"
          >
            <div className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${type === 'error' ? 'bg-rose-500/12 text-rose-400 border border-rose-500/25' : 'bg-accent/12 text-accent border border-accent/25'}`}>
              {type === 'error' ? <AlertCircle size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
            </div>
            <div className="flex-1 min-w-0">
              {title && <h4 className="text-xs font-semibold text-white leading-tight">{title}</h4>}
              <p className="mt-0.5 text-xs text-neutral-300 leading-snug line-clamp-3">{message}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Dismiss notification"
              className="min-w-11 min-h-11 -mr-1.5 flex items-center justify-center text-neutral-400 hover:text-white rounded-lg transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={16} strokeWidth={2.5} />
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
