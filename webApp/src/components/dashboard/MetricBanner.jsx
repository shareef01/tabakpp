import React from 'react';
import { cn } from '../../utils/utils';
import { SmokingCalculator } from '../../utils/smokingCalculator';
import { Card } from '../Common';
import { Target, Zap, Activity, Wallet, Award, TrendingUp, Sun, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';

const ICON_TONE = {
  danger: 'text-danger',
  accent: 'text-accent',
  warning: 'text-amber-400',
  success: 'text-emerald-400',
  neutral: 'text-neutral-400',
};

const VALUE_TONE = {
  danger: 'text-danger',
  accent: 'text-accent',
  warning: 'text-amber-300',
  success: 'text-emerald-400',
  neutral: 'text-white',
};

const MetricCell = ({ icon: Icon, label, value, sub, tone = 'neutral', className, title, isPrimary = false }) => {
  const iconTone = ICON_TONE[tone] || ICON_TONE.neutral;
  const valueTone = VALUE_TONE[tone] || VALUE_TONE.neutral;

  return (
    <div
      title={title}
      className={cn(
        'min-w-0 flex flex-col justify-between gap-1.5 px-4 py-3.5 sm:px-5 sm:py-4 bg-bg-card transition-colors',
        className
      )}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <Icon size={13} className={cn('shrink-0', iconTone)} strokeWidth={2.2} aria-hidden="true" />
        <span className="text-[11px] font-medium text-neutral-400 truncate">
          {label}
        </span>
      </div>
      <div className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
        <span
          className={cn(
            'font-bold tracking-[-0.02em] tabular-nums leading-tight',
            isPrimary ? 'text-2xl sm:text-[1.65rem]' : 'text-lg sm:text-xl',
            valueTone
          )}
        >
          {value}
        </span>
        {sub && (
          <span className="text-xs font-medium text-neutral-400 leading-none">
            {sub}
          </span>
        )}
      </div>
    </div>
  );
};

/**
 * MetricBanner — calm, disciplined summary strip with integrated Close Tracking Day footer.
 */
export const MetricBanner = React.memo(({ m, onEndDay, isEnding }) => {
  const { status, aboveTarget } = SmokingCalculator.getLimitStatus(m.count || 0, m.limit || 0);
  const isOver = status === 'over';
  const isAtLimit = status === 'at';
  const ratio = (m.limit || 0) > 0 ? (m.count || 0) / m.limit : (status === 'under' ? 0 : 1);
  const progress = Math.min(1, ratio);
  // The tile shows the real share (35 of 28 → 125%), so it agrees with the
  // "35 / 28 units" header; only the bar is clamped to its track.
  const quotaPct = Math.round(ratio * 100);
  const barPct = Math.round(progress * 100);
  const quotaSub = isOver ? `${aboveTarget} over target` : isAtLimit ? 'At target' : 'Usage';
  const quotaWarning = isOver || isAtLimit || progress >= 0.8;

  const gs = m.goalStatus;
  let goalText = 'No target';
  let goalTone = 'neutral';
  if (gs) {
    if (gs.status === 'over') {
      goalText = gs.overTrackers === 1 ? '1 tracker above target' : `${gs.overTrackers} trackers above target`;
      goalTone = 'danger';
    } else if (gs.status === 'at') {
      goalText = "Within today's targets";
      goalTone = 'warning';
    } else if (gs.status === 'under') {
      goalText = "Within today's targets";
      goalTone = 'success';
    }
  }

  const remainingUnits = Math.max(0, (m.limit || 0) - (m.count || 0));
  const spentDisplay = m.todayAvailable === false || m.todayUnresolved?.spent
    ? '—'
    : SmokingCalculator.formatCurrency(m.spentToday || 0);
  const spentSub = m.todayAvailable === false
    ? 'Unavailable'
    : m.todayUnresolved?.spent
      ? 'Unresolved'
      : 'Cost';

  const GoalIcon = goalTone === 'danger' ? AlertTriangle : goalTone === 'success' ? CheckCircle2 : Target;

  return (
    <Card className="overflow-hidden bg-bg-card p-0 border border-white/[0.08]" noPadding>
      {/* Header row */}
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-white/[0.02] border-b border-white/[0.07]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" aria-hidden="true" />
          <h2 className="text-xs font-semibold text-neutral-200 tracking-[-0.01em] truncate">
            Today&apos;s Overview
          </h2>
        </div>
        <span className={cn(
          'text-xs font-semibold tabular-nums shrink-0',
          isOver ? 'text-danger' : quotaWarning ? 'text-amber-400' : 'text-neutral-300'
        )}>
          {m.count || 0} / {m.limit || 0} units
        </span>
      </div>

      {/* Tier 1: Primary Tracking Metrics (mobile 2 + 1 ordering preserved) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-white/[0.07]">
        <MetricCell
          icon={Target}
          label="Remaining"
          value={remainingUnits}
          sub="Units"
          tone={isOver ? 'danger' : isAtLimit ? 'warning' : 'neutral'}
          isPrimary
          className="order-1 md:order-1"
        />

        <div
          title={
            m.goalStatus
              ? m.goalStatus.status === 'over'
                ? `${m.goalStatus.overTrackers} tracker(s) above target`
                : "Within today's targets"
              : 'No trackers with targets'
          }
          className="order-3 col-span-2 md:order-2 md:col-span-2 min-w-0 flex flex-col justify-between gap-2 px-4 py-3.5 sm:px-5 sm:py-4 bg-bg-card"
        >
          <div className="flex items-center gap-1.5">
            <Target size={13} className="shrink-0 text-neutral-400" strokeWidth={2.2} aria-hidden="true" />
            <span className="text-[11px] font-medium text-neutral-400">
              TODAY&apos;S GOAL
            </span>
          </div>
          <div className="flex items-center">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs sm:text-[13px] font-semibold border leading-snug',
                goalTone === 'success' && 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
                goalTone === 'warning' && 'bg-amber-500/10 text-amber-300 border-amber-500/25',
                goalTone === 'danger' && 'bg-danger/12 text-danger border-danger/30',
                goalTone === 'neutral' && 'bg-white/[0.04] text-neutral-300 border-white/[0.08]'
              )}
            >
              <GoalIcon size={14} strokeWidth={2.25} className="shrink-0" aria-hidden="true" />
              <span className={cn(goalTone === 'danger' && 'text-danger')}>{goalText}</span>
            </span>
          </div>
        </div>

        <MetricCell
          icon={Wallet}
          label="Spent Today"
          value={spentDisplay}
          sub={spentSub}
          tone="neutral"
          isPrimary
          className="order-2 md:order-3"
        />
      </div>

      {/* Tier 2: Consistency Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-white/[0.07] border-t border-white/[0.07]">
        <MetricCell
          icon={Zap}
          label="Goal Streak"
          value={`${m.streak || 0}`}
          sub={m.streak === 1 ? 'Day' : 'Days'}
          title="Consecutive days within target — a different measure from days tracked"
        />
        <MetricCell
          icon={TrendingUp}
          label="Log Streak"
          value={`${m.trackingStreak || 0}`}
          sub={m.trackingStreak === 1 ? 'Day' : 'Days'}
          title="Consecutive days you recorded activity — consistency, not goal success"
        />
        <MetricCell
          icon={Award}
          label="Engagement"
          value={m.rank || 'Apprentice'}
          sub={`${m.xp || 0} XP`}
          title="Reflects tracking consistency, not a medical or reduction outcome"
        />
        <MetricCell
          icon={Activity}
          label="Daily Use"
          value={`${quotaPct}%`}
          sub={quotaSub}
          tone={isOver ? 'danger' : quotaWarning ? 'warning' : 'neutral'}
        />
      </div>

      {/* Slim quota progress track */}
      <div className="px-4 sm:px-5 py-2.5 bg-black/30 border-t border-white/[0.06]">
        <div
          className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={barPct}
          aria-valuetext={`${quotaPct}% of today's target${isOver ? `, ${aboveTarget} over` : ''}`}
          aria-label="Daily use"
        >
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500 ease-out',
              isOver ? 'bg-danger' : quotaWarning ? 'bg-amber-400' : 'bg-accent'
            )}
            style={{ width: `${barPct}%` }}
          />
        </div>
      </div>

      {/* Integrated Close Tracking Day action */}
      {m.hasOpenSession && (
        <button
          type="button"
          onClick={onEndDay}
          disabled={isEnding}
          className="group w-full min-h-11 px-4 py-2.5 flex items-center justify-center gap-2 border-t border-white/[0.08] bg-white/[0.015] hover:bg-amber-500/[0.08] transition-colors duration-150 disabled:opacity-40 outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
        >
          {isEnding ? (
            <Loader2 className="animate-spin text-amber-400 shrink-0" size={15} />
          ) : (
            <Sun className="text-amber-400 group-hover:rotate-45 transition-transform duration-300 shrink-0" size={15} />
          )}
          <span className="text-xs font-semibold text-neutral-200 group-hover:text-amber-200 transition-colors">
            {isEnding ? 'Closing session…' : 'Close tracking day'}
          </span>
          <span className="hidden sm:inline text-xs text-neutral-400">
            · saves milestone, logging stays open
          </span>
        </button>
      )}
    </Card>
  );
});
