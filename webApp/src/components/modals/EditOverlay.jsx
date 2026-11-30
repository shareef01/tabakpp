import { useState, useMemo } from 'react';
import { motion } from 'framer-motion';
import { X, Plus, Minus, Check } from 'lucide-react';
import { UI, Button } from '../Common';
import { cn } from '../../utils/utils';
import { formatDateDisplay } from '../../utils/formatters';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { mapFirestoreError } from '../../utils/errorHandlers';

export const EditOverlay = ({ log, configs, onClose, onSave }) => {
  const resolvedConfigs = useMemo(() => {
    const historical = Object.entries(log.trackerSnapshots || {});
    if (historical.length) {
      return historical.map(([id, snapshot]) => ({
        id,
        name: snapshot.name,
        type: snapshot.type,
        limit: snapshot.target,
        pricePerUnit: snapshot.unitPrice,
        baseline: snapshot.baseline,
        isFinanciallyTracked: snapshot.isFinanciallyTracked,
        isPrimaryTracked: snapshot.isPrimaryTracked,
      }));
    }
    return configs || [];
  }, [log.trackerSnapshots, configs]);

  const keyboardInset = useKeyboardInset();
  const [counts, setCounts] = useState(log.counts || {});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useDialogA11y(true, onClose, { disabled: saving });

  const handleApply = async () => {
    if (!log?.id || saving || resolvedConfigs.length === 0) return;
    setSaving(true);
    setError('');
    try {
      const configIds = new Set(resolvedConfigs.map((c) => c.id));
      const merged = { ...(log.counts || {}) };
      Object.entries(counts).forEach(([id, value]) => {
        if (configIds.has(id)) merged[id] = Math.max(0, value || 0);
      });
      await onSave(log.id, merged);
      onClose();
    } catch (e) {
      console.error('[SYS] History override failed', e);
      setError(mapFirestoreError(e, 'Could not save changes. Check your connection and try again.'));
    } finally {
      setSaving(false);
    }
  };

  const adjust = (id, delta) => {
    setCounts((prev) => ({
      ...prev,
      [id]: Math.max(0, (prev[id] || 0) + delta)
    }));
  };

  return (
    <div className="fixed inset-0 z-5000 flex items-end sm:items-center justify-center p-0 sm:p-6 isolate">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={() => { if (!saving) onClose(); }}
        className="absolute inset-0 bg-black/80 backdrop-blur-md"
      />

      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 12 }}
        transition={{ duration: 0.16 }}
        className={cn(
          UI.CARD,
          'custom-scrollbar w-full max-w-[460px] p-5 sm:p-6 relative overflow-hidden overflow-y-auto max-h-[min(92dvh,92vh)] z-5001 bg-bg-elevated border-white/[0.1] rounded-b-none sm:rounded-card shadow-[0_24px_64px_rgba(0,0,0,0.85)]'
        )}
        style={{ paddingBottom: `max(1.5rem, env(safe-area-inset-bottom), ${Math.max(keyboardInset, 20)}px)` }}
        role="dialog"
        aria-modal="true"
        aria-label="Edit past day"
      >
        <div className="flex justify-between items-start mb-5">
          <div className="space-y-0.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Edit session</h3>
            <span className="text-lg font-bold tracking-tight text-white block leading-tight">
              {formatDateDisplay(log.logDate)}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history editor"
            className="min-w-11 min-h-11 w-11 h-11 -mr-1.5 -mt-1.5 rounded-lg flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/[0.07] outline-hidden focus-visible:ring-2 focus-visible:ring-accent transition-colors touch-manipulation"
          >
            <X size={18} strokeWidth={2.25} />
          </button>
        </div>

        <div className="space-y-2.5 max-h-[min(45vh,45dvh)] overflow-y-auto pr-1 custom-scrollbar">
          {resolvedConfigs.length > 0 ? resolvedConfigs.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-3 p-3.5 bg-bg-card border border-white/[0.08] rounded-xl">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-sm font-semibold text-white truncate">{c.name}</span>
                <span className="text-xs text-neutral-400">
                  {c.type ? (c.type === 'CIGARETTE' ? 'Cigarette' : c.type === 'RYO_ROLL' ? 'RYO' : 'Custom') : 'Counter'}
                </span>
              </div>
              <div className="flex items-center gap-2 bg-bg-elevated p-1 rounded-lg border border-white/[0.08] shrink-0">
                <button
                  type="button"
                  onClick={() => adjust(c.id, -1)}
                  aria-label={`Decrease ${c.name}`}
                  className="min-w-10 min-h-10 w-10 h-10 rounded-md bg-white/[0.05] flex items-center justify-center text-neutral-300 hover:text-white hover:bg-white/[0.1] outline-hidden focus-visible:ring-2 focus-visible:ring-accent transition-colors active:scale-95 touch-manipulation"
                >
                  <Minus size={15} strokeWidth={2.5} />
                </button>
                <span className="text-base font-bold tabular-nums text-white w-9 text-center">
                  {counts[c.id] || 0}
                </span>
                <button
                  type="button"
                  onClick={() => adjust(c.id, 1)}
                  aria-label={`Increase ${c.name}`}
                  className="min-w-10 min-h-10 w-10 h-10 rounded-md bg-accent text-black flex items-center justify-center outline-hidden focus-visible:ring-2 focus-visible:ring-accent transition-all hover:brightness-110 active:scale-95 touch-manipulation"
                >
                  <Plus size={15} strokeWidth={2.75} />
                </button>
              </div>
            </div>
          )) : (
            <p className="py-6 text-center text-xs text-neutral-400">No counters available to edit.</p>
          )}
        </div>

        <div className="mt-5 space-y-3">
          {error ? (
            <p role="alert" className="text-xs font-medium text-rose-400 text-center leading-relaxed">
              {error}
            </p>
          ) : null}
          <Button
            onClick={handleApply}
            disabled={saving || resolvedConfigs.length === 0}
            className="w-full"
          >
            <Check size={16} strokeWidth={2.5} />
            {saving ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </motion.div>
    </div>
  );
};
