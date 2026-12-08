import React, { useMemo } from 'react';
import { TrendingUp, TrendingDown, Minus, Calendar, BarChart3 } from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid
} from 'recharts';
import { SmokingCalculator } from '../../utils/smokingCalculator';
import { Card } from '../Common';
import { cn } from '../../utils/utils';
import { niceAxis } from '../../utils/chartAxis';

const RECENT_PERIOD_DAYS = 7;

const MonthTrendTooltip = ({ active, payload }) => {
  if (!active || !payload?.[0]) return null;
  const entry = payload[0].payload;
  return (
    <div className="px-3 py-2 rounded-lg bg-bg-elevated border border-white/[0.12] shadow-[0_12px_32px_rgba(0,0,0,0.75)]">
      <p className="text-[11px] font-medium text-neutral-400">
        {entry.monthLabel}
      </p>
      <p className="mt-0.5 text-base font-bold tabular-nums text-white leading-none">
        {entry.units}
        <span className="ml-1 text-xs font-medium text-neutral-400">units</span>
      </p>
      <p className="mt-1 text-[11px] text-neutral-400">
        {entry.trackedDays} {entry.trackedDays === 1 ? 'day' : 'days'} tracked
      </p>
      {entry.unknownEconomics && <p className="text-[11px] text-neutral-400">Some historical money is unknown.</p>}
      {entry.hasBaseline && (
        <p className="mt-0.5 text-[11px] text-neutral-300">
          {SmokingCalculator.formatCurrency(entry.baselineSaved)} saved vs baseline
        </p>
      )}
    </div>
  );
};

const TrendBadge = ({ trend }) => {
  if (!trend) return null;
  const isGood = trend.direction === 'down' || trend.direction === 'to_zero' || trend.direction === 'unchanged';
  const Icon = trend.direction === 'down' || trend.direction === 'to_zero'
    ? TrendingDown
    : trend.direction === 'up' || trend.direction === 'from_zero'
      ? TrendingUp
      : Minus;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border shrink-0',
        isGood
          ? 'text-emerald-300 bg-emerald-500/12 border-emerald-500/25'
          : 'text-rose-300 bg-rose-500/12 border-rose-500/25'
      )}
      aria-label={trend.direction === 'down' || trend.direction === 'to_zero'
        ? `Consumption decreased: ${trend.text}`
        : trend.direction === 'up' || trend.direction === 'from_zero'
          ? `Consumption increased: ${trend.text}`
          : `Consumption ${trend.text}`}
    >
      <Icon size={12} strokeWidth={2.5} aria-hidden="true" />
      {trend.text}
    </span>
  );
};

export const InsightsScreen = React.memo(({
  logs = [], dayDocs = [], m, today, unitPrice = 0.5, _canonical = null, ledgers = []
}) => {
  const insightData = useMemo(
    () => SmokingCalculator.aggregateMonthlyData(
      logs, dayDocs, today, m.activeCounts || {}, unitPrice, 6, ledgers
    ),
    [logs, dayDocs, today, m.activeCounts, unitPrice, ledgers]
  );

  const recentTrend = useMemo(() => {
    const result = SmokingCalculator.recentWindowTrend(logs, dayDocs, today, RECENT_PERIOD_DAYS);
    if (!result) {
      return { currentAvg: null, previousAvg: null, trend: null, label: 'More tracking data is needed for a comparison.' };
    }
    return { ...result, label: result.trend.text };
  }, [logs, dayDocs, today]);

  const monthlyChartData = useMemo(() => {
    return [...insightData.completedMonths].reverse().map((month) => ({
      monthKey: month.month,
      monthLabel: month.label,
      units: month.units,
      trackedDays: month.trackedDays,
      avgUnitsPerTrackedDay: month.avgUnitsPerTrackedDay,
      hasBaseline: month.hasBaseline,
      unknownEconomics: month.unknownEconomics,
      baselineSaved: month.baselineSaved,
      isCurrentMonth: month.isCurrentMonth,
    }));
  }, [insightData.completedMonths]);

  const monthlyAxis = useMemo(
    () => niceAxis(Math.max(0, ...monthlyChartData.map((d) => d.units || 0))),
    [monthlyChartData]
  );

  const prefersReducedMotion = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const hasAnyHistory = (logs || []).length > 0 || (dayDocs || []).length > 0;

  if (!hasAnyHistory) {
    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-0.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Insights</span>
          <h2 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-white leading-tight">
            History insights
          </h2>
        </div>
        <Card className="p-8 bg-bg-card">
          <div className="flex flex-col items-center gap-3 text-center">
            <BarChart3 size={36} strokeWidth={1.5} className="text-neutral-500" aria-hidden="true" />
            <h3 className="text-base font-semibold text-white">No insights yet</h3>
            <p className="text-sm text-neutral-400 max-w-sm leading-relaxed">
              Insights become more useful as you build history. Your consumption,
              spending, and reduction data will appear here as it accumulates.
            </p>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Insights</span>
        <h2 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-white leading-tight">
          History insights
        </h2>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Recent trend card */}
        <Card className="p-5 bg-bg-card flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Recent trend</span>
              <h3 className="text-lg font-bold tracking-[-0.015em] text-white leading-tight">
                Last {RECENT_PERIOD_DAYS} days
              </h3>
              <span className="text-xs text-neutral-400">Before today, vs the {RECENT_PERIOD_DAYS} days before</span>
            </div>
            <TrendBadge trend={recentTrend.trend} />
          </div>

          {!recentTrend.trend && (
            <p className="text-xs text-neutral-400 leading-relaxed">
              {recentTrend.label}
            </p>
          )}

          {recentTrend.currentAvg != null && (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2 pt-3 border-t border-white/[0.07] text-sm">
              <div className="flex items-baseline gap-1.5">
                <span className="text-xs text-neutral-400">Current avg:</span>
                <span className="font-bold text-white tabular-nums">
                  {recentTrend.currentAvg.toFixed(1)} units/day
                </span>
              </div>
              {recentTrend.previousAvg != null && (
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs text-neutral-400">Previous avg:</span>
                  <span className="font-bold text-white tabular-nums">
                    {recentTrend.previousAvg.toFixed(1)} units/day
                  </span>
                </div>
              )}
            </div>
          )}
        </Card>

        {/* Current month MTD */}
        {insightData.currentMonthMtd && (
          <Card className="p-5 bg-bg-card flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Month to date</span>
                <h3 className="text-lg font-bold tracking-[-0.015em] text-white leading-tight">
                  {insightData.currentMonthMtd.label}
                </h3>
                {insightData.currentMonthMtd.unknownEconomics && (
                  <p className="text-xs text-neutral-400">Some historical money is unknown.</p>
                )}
              </div>
              {insightData.currentMonthMtd.hasBaseline && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white/[0.06] text-neutral-300 border border-white/[0.1]">
                  Baseline active
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-white/[0.07]">
              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-neutral-400">Units</span>
                <span className="text-xl font-bold tabular-nums text-white">{insightData.currentMonthMtd.units}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-neutral-400">Tracked days</span>
                <span className="text-xl font-bold tabular-nums text-white">{insightData.currentMonthMtd.trackedDays}</span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-neutral-400">Avg/day</span>
                <span className="text-xl font-bold tabular-nums text-white">
                  {insightData.currentMonthMtd.avgUnitsPerTrackedDay.toFixed(1)}
                </span>
              </div>
              {insightData.currentMonthMtd.hasBaseline && (
                <div className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-medium text-neutral-400">Saved</span>
                  <span className="text-xl font-bold tabular-nums text-white">
                    {SmokingCalculator.formatCurrency(insightData.currentMonthMtd.baselineSaved)}
                  </span>
                </div>
              )}
            </div>

            <p className="text-[11px] text-neutral-400">
              Month to date — not directly comparable to previous full months.
            </p>
          </Card>
        )}
      </div>

      {/* Monthly history chart */}
      {monthlyChartData.length > 0 && (
        <Card className="p-5 sm:p-6 overflow-hidden bg-bg-card">
          <div className="flex items-end justify-between gap-4 mb-4">
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">Monthly history</span>
              <h3 className="text-lg sm:text-xl font-bold tracking-[-0.015em] text-white leading-tight">
                Consumption over time
              </h3>
            </div>
            <span className="text-xs font-medium text-neutral-400">
              Units
            </span>
          </div>

          <div className="h-44 sm:h-52 w-full">
            <p className="sr-only">
              Monthly consumption chart: {monthlyChartData.map((d) => `${d.monthLabel}: ${d.units} units`).join('; ')}
            </p>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyChartData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id="insightBar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.75} />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.2} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                <XAxis
                  dataKey="monthLabel"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#A1A1AA', fontSize: 11, fontWeight: 500 }}
                  dy={8}
                />
                <YAxis
                  width={40}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#A1A1AA', fontSize: 11, fontWeight: 500 }}
                  allowDecimals={false}
                  {...monthlyAxis}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  content={<MonthTrendTooltip />}
                />
                <Bar
                  type="monotone"
                  dataKey="units"
                  fill="url(#insightBar)"
                  radius={[6, 6, 0, 0]}
                  animationDuration={prefersReducedMotion ? 0 : 350}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 pt-3 border-t border-white/[0.07] divide-y divide-white/[0.05]">
            {insightData.completedMonths.map((month) => (
              <div
                key={month.month}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
                  <Calendar size={14} className="text-neutral-400 shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-white text-sm tabular-nums">{month.label}</span>
                  <span className="text-xs text-neutral-400">
                    {month.trackedDays} {month.trackedDays === 1 ? 'day' : 'days'}
                  </span>
                  {month.unknownEconomics && (
                    <span className="text-xs text-neutral-400">· some money unknown</span>
                  )}
                </div>
                <div className="flex items-baseline gap-3 text-right shrink-0">
                  <span className="text-base font-bold text-white tabular-nums">
                    {month.units} <span className="text-xs font-medium text-neutral-400">units</span>
                  </span>
                  {month.hasBaseline && (
                    // Labelled, and not in the accent (red by default): an
                    // unlabelled red amount read as money spent, not saved.
                    <span className="text-xs font-semibold text-neutral-300 tabular-nums">
                      {SmokingCalculator.formatCurrency(month.baselineSaved)}{' '}
                      <span className="font-medium text-neutral-400">saved</span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {monthlyChartData.length === 0 && insightData.currentMonthMtd && (
        <Card className="p-5 bg-bg-card">
          <p className="text-xs text-neutral-400 leading-relaxed">
            Only the current month is in progress. Complete months will appear here as tracking continues.
          </p>
        </Card>
      )}
    </div>
  );
});
