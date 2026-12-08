import React, { useCallback } from 'react';
import { motion } from 'framer-motion';
import { Plus, Minus, Loader2 } from 'lucide-react';
import { cn } from '../../utils/utils';
import { SmokingCalculator } from '../../utils/smokingCalculator';
import { CigaretteGauge } from '../gauges/Gauges';
import { UI } from '../Common';

/**
 * Three-state visual language for limit status (item 5):
 * "at target" (amber) is visually distinct from "over target" (red).
 */
const TONE = {
  under: {
    card: 'bg-bg-card border-white/[0.08] hover:border-white/[0.14]',
    count: 'text-white',
    label: 'text-neutral-400',
    bar: 'bg-accent',
    dec: 'bg-white/[0.05] border-white/[0.09] text-neutral-200 hover:text-white hover:bg-white/[0.1]',
    inc: 'bg-accent hover:brightness-110',
  },
  at: {
    card: 'bg-amber-950/15 border-amber-500/30',
    count: 'text-amber-300',
    label: 'text-amber-300',
    bar: 'bg-amber-400',
    dec: 'bg-amber-500/12 border-amber-500/25 text-amber-200 hover:bg-amber-500/20',
    inc: 'bg-amber-500 text-black hover:bg-amber-400',
  },
  over: {
    card: 'bg-red-950/20 border-red-500/30',
    count: 'text-rose-400',
    label: 'text-rose-400',
    bar: 'bg-danger',
    dec: 'bg-red-500/12 border-red-500/25 text-rose-300 hover:bg-red-500/20',
    inc: 'bg-danger text-white hover:brightness-110',
  },
};

export const TrackerCard = React.memo(({ config, count = 0, onInc, onDec, index = 0, globalSize = 'MEDIUM', isPending = false }) => {
  const limit = Math.max(0, config?.limit ?? 1);
  const baseline = config?.baseline;
  const { status, aboveTarget, belowTarget } = SmokingCalculator.getLimitStatus(count, limit);
  const progress = limit > 0 ? Math.min(1, count / limit) : (status === 'under' ? 0 : 1);
  const reduction = SmokingCalculator.getReduction(count, baseline);
  const density = UI.DENSITY[globalSize] || UI.DENSITY.MEDIUM;
  const tone = TONE[status] || TONE.under;

  const incAction = useCallback(() => onInc?.(config?.id), [onInc, config?.id]);
  const decAction = useCallback(() => onDec?.(config?.id), [onDec, config?.id]);

  const statusLabel = status === 'over'
    ? `${aboveTarget} above target`
    : status === 'at'
      ? 'Limit reached'
      : `${belowTarget} left`;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.03, 0.18), duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
      className={cn(UI.CARD, 'relative flex flex-col group overflow-hidden select-none', density.pad, tone.card)}
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {`${config?.name || 'Counter'}: ${count} of ${limit}, ${statusLabel}`}
      </span>

      <div className={cn('flex flex-col w-full', density.stack)}>
        <div className="w-full flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white tracking-[-0.01em] truncate">
            {config?.name || 'Tracker'}
          </h2>
          <div className="shrink-0 flex items-center gap-1.5">
            {isPending && (
              <Loader2 size={13} className="animate-spin text-accent" strokeWidth={2.5} aria-label="Syncing…" title="Syncing with cloud" />
            )}
            <span className="text-xs font-medium text-neutral-300 px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] tabular-nums">
              {limit}/day
            </span>
          </div>
        </div>

        <div className="w-full flex justify-center py-0.5">
          <div className={cn('w-full', density.gaugeMax)}>
            <CigaretteGauge
              count={count}
              limit={limit}
              type={config?.type}
              size={density.gauge}
              isLimitReached={status !== 'under'}
            />
          </div>
        </div>

        <div className={cn('w-full flex items-center justify-center', density.controlGap)}>
          <button
            type="button"
            onClick={decAction}
            aria-label={`Decrease ${config?.name || 'counter'}`}
            className={cn(
              'rounded-full flex items-center justify-center transition-all duration-100 active:scale-92 border box-border aspect-square shrink-0 touch-manipulation outline-hidden',
              'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg-card',
              density.btn,
              tone.dec,
              count <= 0 && 'opacity-45'
            )}
          >
            <Minus size={density.icon} strokeWidth={2.5} />
          </button>

          <div className="flex flex-col items-center justify-center px-1 min-w-[4.75rem] sm:min-w-[5.25rem] gap-1.5">
            <span className={cn('font-extrabold tabular-nums leading-none tracking-[-0.03em] transition-colors duration-150', density.count, tone.count)}>
              {count}
            </span>
            <div className="flex items-center gap-1.5">
              <span className={cn('text-xs font-medium leading-none whitespace-nowrap', tone.label)}>
                {statusLabel}
              </span>
              <div className="w-8 h-[3px] rounded-full bg-white/[0.1] overflow-hidden shrink-0">
                <div
                  className={cn('h-full rounded-full transition-all duration-200', tone.bar)}
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </div>
            </div>
            {reduction && (
              <span className="text-[11px] font-medium text-neutral-400 leading-none whitespace-nowrap">
                {reduction.avoided} under baseline
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={incAction}
            aria-label={`Increase ${config?.name || 'counter'}`}
            className={cn(
              'rounded-full flex items-center justify-center transition-all duration-100 active:scale-94 box-border aspect-square shrink-0 touch-manipulation outline-hidden',
              'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg-card',
              density.btn,
              tone.inc,
              status === 'under' ? 'text-black' : status === 'at' ? 'text-black' : 'text-white'
            )}
          >
            <Plus size={density.icon} strokeWidth={2.75} />
          </button>
        </div>
      </div>
    </motion.div>
  );
});
