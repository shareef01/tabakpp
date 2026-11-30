import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { TrendingUp, TrendingDown, Minus, Wallet, Edit2, Trash2, Plus, PiggyBank, HeartPulse, Info } from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid
} from 'recharts';
import { RegistryService } from '../../services/registryService';
import { SmokingCalculator } from '../../utils/smokingCalculator';
import { Card } from '../Common';
import { cn } from '../../utils/utils';
import { formatDateDisplay } from '../../utils/formatters';
import { niceAxis } from '../../utils/chartAxis';
import { InsightsScreen } from './InsightsScreen';
import { mapFirestoreError } from '../../utils/errorHandlers';
import { UndoToast, UNDO_TOAST_MS } from '../feedback/UndoToast';
import { ConfirmModal } from '../modals/ConfirmModal';

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const LOG_PAGE_SIZE = 20;

const VELOCITY_PERIODS = [
  { days: 7, label: '7D', title: 'Last 7 days' },
  { days: 14, label: '14D', title: 'Last 14 days' },
  { days: 30, label: '30D', title: 'Last 30 days' },
  { days: 90, label: '90D', title: 'Last 90 days' },
];

const weekdayFromDateStr = (dateStr) => {
  const [y, m, d] = (dateStr || '').split('-').map(Number);
  if (!y || !m || !d) return '---';
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};

const axisLabelForPeriod = (dateStr, days) => {
  if (days <= 7) return weekdayFromDateStr(dateStr);
  const [, m, d] = (dateStr || '').split('-').map(Number);
  if (!m || !d) return '---';
  if (days <= 14) return String(d);
  return `${d}/${m}`;
};

// The totals come from SmokingCalculator.buildVelocitySeries (shared contract
// with Kotlin). A past day with no record has `val: null`, which Recharts
// draws as a gap: an unrecorded day is not a day with zero use.
export const buildVelocitySeries = (logs, today, days, activeCounts, dayDocs = []) =>
  SmokingCalculator.buildVelocitySeries(logs, dayDocs, today, days, activeCounts || {})
    .map(({ date, total }) => {
      const isNow = date === today;
      return {
        // Not 'NOW': in small bold caps it reads as the month "NOV".
        name: isNow ? 'TODAY' : axisLabelForPeriod(date, days),
        date,
        dateLabel: isNow ? 'Today' : formatDateDisplay(date),
        val: total,
        isNow,
      };
    });

/** Units for display: an unrecorded day says so instead of printing "null". */
const unitsText = (val) => (val == null ? 'No record' : `${val}`);

const VelocityTooltip = ({ active, payload }) => {
  if (!active || !payload?.[0]) return null;
  const point = payload[0].payload;
  return (
    <div className="px-3 py-2 rounded-lg bg-bg-elevated border border-white/[0.12] shadow-[0_12px_32px_rgba(0,0,0,0.75)]">
      <p className="text-[11px] font-medium text-neutral-400">
        {point.isNow ? 'Today (live)' : (point.dateLabel || point.name)}
      </p>
      {point.val == null ? (
        <p className="mt-0.5 text-sm font-semibold text-neutral-400 leading-none">No record</p>
      ) : (
        <p className="mt-0.5 text-base font-bold tabular-nums text-white leading-none">
          {point.val}
          <span className="ml-1 text-xs font-medium text-neutral-400">units</span>
        </p>
      )}
    </div>
  );
};

const originMeta = (origin) => {
  if (origin === 'LEGACY_RECOVERY') return { label: 'Recovered · money unknown', tone: 'text-neutral-300 bg-white/[0.05] border-white/[0.08]' };
  if (origin === 'DAY_RESET') return { label: 'Archived', tone: 'text-neutral-300 bg-white/[0.05] border-white/[0.08]' };
  if (origin === 'MANUAL_ENTRY') return { label: 'Manual', tone: 'text-accent bg-accent/12 border-accent/25' };
  if (origin === 'DAY_RECORD') return { label: 'Tracked', tone: 'text-neutral-300 bg-white/[0.05] border-white/[0.08]' };
  return { label: 'Entry', tone: 'text-neutral-300 bg-white/[0.05] border-white/[0.08]' };
};

const STAT_TONES = {
  neutral: 'text-neutral-400',
  accent: 'text-accent',
  rose: 'text-rose-400',
};

const StatTile = ({ icon: Icon, value, label, hint, tone = 'neutral' }) => (
  <div className="flex flex-col justify-between gap-3 p-4 rounded-xl bg-bg-card border border-white/[0.08] hover:border-white/[0.13] transition-colors">
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-medium text-neutral-400 leading-snug">
        {label}
      </span>
      <Icon
        size={15}
        strokeWidth={2}
        className={cn('shrink-0', STAT_TONES[tone] || STAT_TONES.neutral)}
        aria-hidden="true"
      />
    </div>
    <div className="flex flex-col gap-1 min-w-0">
      <span className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-white tabular-nums leading-tight">
        {value}
      </span>
      {hint && (
        <span className="text-[11px] font-medium text-neutral-400 leading-snug">
          {hint}
        </span>
      )}
    </div>
  </div>
);

const dayRecordAsLogLike = (day) => ({
  id: `day:${day.date}`,
  logDate: day.date,
  counts: day.counts || {},
  origin: 'DAY_RECORD',
  trackerSnapshots: day.trackerSnapshots || {},
  aggregateCredit: day.aggregateCredit,
  __dayDoc: true,
});

const breakdownForLog = (log, configNameById) => {
  const entries = Object.entries(log.counts ?? {}).filter(([, v]) => (v || 0) > 0);
  if (entries.length === 0) return null;
  const snapshots = log.trackerSnapshots || {};
  return entries
    .slice(0, 3)
    .map(([id, v]) => `${snapshots[id]?.name || configNameById[id] || 'Counter'} ${v}`)
    .join(' · ') + (entries.length > 3 ? ` +${entries.length - 3}` : '');
};

export const HistoryScreen = React.memo(({
  logs, dayDocs = [], configs = [], m, onEdit, onAddEntry, userId, today, unitPrice = 0.5,
  onDeleteLog, onRestoreLog, historyIsTruncated = false, historyUpdate = null, canonical = null, ledgers = []
}) => {
  const [undo, setUndo] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [hiddenLogIds, setHiddenLogIds] = useState(() => new Set());
  const [actionError, setActionError] = useState(null);
  const [velocityDays, setVelocityDays] = useState(7);
  const [olderLogs, setOlderLogs] = useState([]);
  const [olderDays, setOlderDays] = useState([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderCursor, setOlderCursor] = useState(null);
  const [olderExhausted, setOlderExhausted] = useState(false);
  const [olderDayCursor, setOlderDayCursor] = useState(null);
  const [daysExhausted, setDaysExhausted] = useState(false);
  const [shownLogCount, setShownLogCount] = useState(LOG_PAGE_SIZE);
  const activeUser = useRef(userId);
  const previousHead = useRef({ uid: userId, days: [], logs: [] });
  activeUser.current = userId;

  useEffect(() => {
    setOlderLogs([]); setOlderDays([]); setOlderCursor(null); setOlderDayCursor(null);
    setOlderExhausted(false); setDaysExhausted(false); setLoadingOlder(false);
  }, [userId]);

  useEffect(() => {
    const previous = previousHead.current;
    if (previous.uid === userId) {
      const oldestDay = dayDocs.at(-1)?.date;
      const oldestLog = logs?.at(-1);
      if (dayDocs.length >= 400 && oldestDay) {
        const evicted = previous.days.filter((d) => d.date < oldestDay);
        if (evicted.length) setOlderDays((prev) => [...new Map([...evicted, ...prev].map((d) => [d.date, d])).values()]);
      }
      if (logs?.length >= 1200 && oldestLog) {
        const evicted = previous.logs.filter((l) => l.logDate < oldestLog.logDate
          || (l.logDate === oldestLog.logDate && l.id < oldestLog.id));
        if (evicted.length) setOlderLogs((prev) => [...new Map([...evicted, ...prev].map((l) => [l.id, l])).values()]);
      }
    }
    previousHead.current = { uid: userId, days: dayDocs, logs: logs || [] };
  }, [userId, dayDocs, logs]);

  useEffect(() => {
    if (historyUpdate?.uid !== userId || !historyUpdate.record) return;
    const record = historyUpdate.record;
    if (historyUpdate.kind === 'day') setOlderDays((prev) => [...new Map([...prev, record].map((d) => [d.date, d])).values()]);
    else setOlderLogs((prev) => [...new Map([...prev, record].map((l) => [l.id, l])).values()]);
  }, [historyUpdate, userId]);

  const completeDays = useMemo(() => [...new Map([...olderDays, ...dayDocs].map((d) => [d.date, d])).values()], [olderDays, dayDocs]);
  const completeLogs = useMemo(() => [...new Map([...olderLogs, ...(logs ?? [])].map((l) => [l.id, l])).values()], [olderLogs, logs]);
  const configNameById = useMemo(
    () => Object.fromEntries((configs || []).map((c) => [c.id, c.name])),
    [configs]
  );

  const velocityPeriod = VELOCITY_PERIODS.find((p) => p.days === velocityDays) || VELOCITY_PERIODS[0];
  const hasAnyBaseline = (configs || []).some((c) => c.baseline != null);
  const [subView, setSubView] = useState('history');
  const [showTable, setShowTable] = useState(false);

  const handleDelete = async (snapshot) => {
    if (!snapshot || !userId) return;
    setHiddenLogIds((ids) => new Set(ids).add(snapshot.id));
    setActionError(null);
    try {
      if (onDeleteLog) await onDeleteLog(snapshot.id);
      else await RegistryService.deleteLog(userId, snapshot.id, unitPrice);
      setUndo({ log: snapshot, key: `${snapshot.id}-${Date.now()}` });
    } catch (err) {
      console.error(err);
      setHiddenLogIds((ids) => {
        const next = new Set(ids);
        next.delete(snapshot.id);
        return next;
      });
      setActionError(mapFirestoreError(err, 'Could not delete entry.'));
    }
  };

  const requestDelete = (snapshot) => {
    if (!snapshot || !userId) return;
    setPendingDelete(snapshot);
  };

  const handleUndo = useCallback(async () => {
    if (!undo?.log || !userId) return;
    const log = undo.log;
    const key = undo.key;
    setUndo(null);
    setActionError(null);
    try {
      if (onRestoreLog) await onRestoreLog(log);
      else await RegistryService.restoreLog(userId, log, unitPrice);
      setHiddenLogIds((ids) => {
        const next = new Set(ids);
        next.delete(log.id);
        return next;
      });
    } catch (err) {
      console.error(err);
      if (err?.message?.includes('NO_RESTORATION_EVIDENCE') || err?.code === 'not-found') {
        setActionError('Cannot restore entry: no server deletion record exists to verify provenance. Please add it as a new historical entry if desired.');
        return;
      }
      setActionError(mapFirestoreError(err, 'Could not restore entry.'));
      setUndo({ log, key: key || `${log.id}-retry` });
      throw err;
    }
  }, [undo, userId, unitPrice, onRestoreLog]);

  const handleLoadOlder = useCallback(async () => {
    if (!userId || loadingOlder || (olderExhausted && daysExhausted)) return;
    setLoadingOlder(true);
    setActionError(null);
    try {
      const liveLast = (logs && logs.length) ? logs[logs.length - 1] : null;
      const [logPage, dayPage] = await Promise.all([
        olderExhausted ? null : RegistryService.fetchOlderLogs(userId, {
          cursorLogDate: olderCursor?.date ?? liveLast?.logDate,
          cursorLogId: olderCursor?.id ?? liveLast?.id,
        }),
        daysExhausted ? null : RegistryService.fetchOlderDays(userId, {
          cursorDate: olderDayCursor ?? dayDocs.at(-1)?.date,
        }),
      ]);
      if (activeUser.current !== userId) return;
      let added = 0;
      if (logPage) {
        const { items, hasMore, nextCursor, nextCursorDocId } = logPage;
        const seen = new Set((olderLogs || []).map((l) => l.id));
        (logs || []).forEach((l) => seen.add(l.id));
        const fresh = items.filter((l) => !seen.has(l.id));
        added = fresh.length;
        setOlderLogs((prev) => [...new Map([...prev, ...fresh].map((l) => [l.id, l])).values()]);
        setOlderCursor({ date: nextCursor, id: nextCursorDocId });
        if (!hasMore || added === 0) setOlderExhausted(true);
      }
      if (dayPage) {
        setOlderDays((prev) => [...new Map([...prev, ...dayPage.items].map((d) => [d.date, d])).values()]);
        setOlderDayCursor(dayPage.nextCursor);
        if (!dayPage.hasMore) setDaysExhausted(true);
      }
    } catch (err) {
      console.error(err);
      if (activeUser.current === userId) setActionError(mapFirestoreError(err, 'Could not load older entries.'));
    } finally {
      if (activeUser.current === userId) setLoadingOlder(false);
    }
  }, [userId, loadingOlder, olderExhausted, olderCursor, olderLogs, logs, daysExhausted, olderDayCursor, dayDocs]);

  const chartData = useMemo(
    () => buildVelocitySeries(completeLogs, today, velocityPeriod.days, m.activeCounts, completeDays),
    [completeLogs, m.activeCounts, today, velocityPeriod.days, completeDays]
  );
  const velocityAxis = useMemo(
    () => niceAxis(Math.max(0, ...chartData.map((d) => d.val || 0))),
    [chartData]
  );

  const velocityStats = useMemo(() => {
    const prior = chartData.filter((p) => !p.isNow);
    const nowVal = chartData[chartData.length - 1]?.val ?? 0;
    const prevVal = prior.length ? prior[prior.length - 1].val : null;
    const peak = chartData.reduce((max, p) => Math.max(max, p.val || 0), 0);
    const delta = prevVal == null ? null : nowVal - prevVal;
    return { nowVal, prevVal, peak, delta };
  }, [chartData]);

  const closedDayRows = useMemo(
    () => completeDays.filter((d) => d.status === 'closed').map(dayRecordAsLogLike),
    [completeDays]
  );
  const allRows = useMemo(() => {
    const combined = [...(logs ?? []), ...olderLogs, ...closedDayRows];
    combined.sort((a, b) => (a.logDate < b.logDate ? 1 : a.logDate > b.logDate ? -1 : 0));
    return combined;
  }, [logs, olderLogs, closedDayRows]);
  const visibleLogs = useMemo(() => allRows.filter((log) => !hiddenLogIds.has(log.id)), [allRows, hiddenLogIds]);
  const shownLogs = visibleLogs.slice(0, shownLogCount);
  const hiddenLogCount = visibleLogs.length - shownLogs.length;

  const TrendIcon = velocityStats.delta == null || velocityStats.delta === 0
    ? Minus
    : velocityStats.delta > 0
      ? TrendingUp
      : TrendingDown;

  const prefersReducedMotion = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return (
    <div className="space-y-5">
      {/* Sub-view switcher */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div
          role="group"
          aria-label="History sub-view"
          className="inline-flex p-1 rounded-xl bg-bg-card border border-white/[0.08] gap-0.5"
        >
          <button
            type="button"
            aria-pressed={subView === 'history'}
            onClick={() => setSubView('history')}
            className={cn(
              'min-h-9 h-9 px-4 rounded-lg text-xs font-semibold transition-colors touch-manipulation outline-hidden focus-visible:ring-2 focus-visible:ring-accent',
              subView === 'history'
                ? 'bg-white text-black'
                : 'text-neutral-400 hover:text-white hover:bg-white/[0.05]'
            )}
          >
            History
          </button>
          <button
            type="button"
            aria-pressed={subView === 'insights'}
            onClick={() => setSubView('insights')}
            className={cn(
              'min-h-9 h-9 px-4 rounded-lg text-xs font-semibold transition-colors touch-manipulation outline-hidden focus-visible:ring-2 focus-visible:ring-accent',
              subView === 'insights'
                ? 'bg-white text-black'
                : 'text-neutral-400 hover:text-white hover:bg-white/[0.05]'
            )}
          >
            Insights
          </button>
        </div>

        {onAddEntry && subView === 'history' && (
          <button
            type="button"
            onClick={onAddEntry}
            className="inline-flex items-center gap-1.5 min-h-11 h-11 px-4 rounded-[10px] bg-accent text-black text-xs font-semibold hover:brightness-110 active:scale-[0.98] transition-all outline-hidden focus-visible:ring-2 focus-visible:ring-accent touch-manipulation"
            title="Add manual entry"
          >
            <Plus size={15} strokeWidth={2.75} />
            Add entry
          </button>
        )}
      </div>

      {subView === 'insights' ? (
        <InsightsScreen
          logs={completeLogs}
          dayDocs={completeDays}
          configs={configs}
          m={m}
          today={today}
          unitPrice={unitPrice}
          canonical={canonical}
          ledgers={ledgers}
        />
      ) : (
        <React.Fragment>
          {/* Daily Usage Trend Chart */}
          <Card className="p-5 sm:p-6 overflow-hidden bg-bg-card">
            <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                  Usage trend
                </span>
                <h2 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-white leading-tight">
                  {velocityPeriod.title}
                </h2>
              </div>

              <div className="flex flex-col items-end gap-0.5 shrink-0">
                <span className="text-[11px] font-medium text-neutral-400">Today</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl sm:text-3xl font-bold tabular-nums text-white leading-none">
                    {velocityStats.nowVal}
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 text-xs font-semibold tabular-nums',
                      velocityStats.delta == null || velocityStats.delta === 0
                        ? 'text-neutral-400'
                        : velocityStats.delta > 0
                          ? 'text-rose-400'
                          : 'text-emerald-400'
                    )}
                  >
                    <TrendIcon size={12} strokeWidth={2.5} aria-hidden="true" />
                    {velocityStats.delta == null
                      ? '—'
                      : `${velocityStats.delta > 0 ? '+' : ''}${velocityStats.delta} vs yesterday`}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
              <div
                role="group"
                aria-label="Usage trend period"
                className="inline-flex p-1 rounded-xl bg-bg-elevated border border-white/[0.08] gap-0.5"
              >
                {VELOCITY_PERIODS.map((period) => {
                  const selected = period.days === velocityDays;
                  return (
                    <button
                      key={period.days}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setVelocityDays(period.days)}
                      className={cn(
                        'min-h-9 h-9 min-w-[2.75rem] px-3 rounded-lg text-xs font-semibold transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-accent touch-manipulation',
                        selected
                          ? 'bg-white text-black'
                          : 'text-neutral-400 hover:text-white hover:bg-white/[0.05]'
                      )}
                    >
                      {period.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowTable((v) => !v)}
                aria-expanded={showTable}
                aria-controls="usage-trend-table"
                className="min-h-11 px-2 text-xs font-medium text-neutral-400 hover:text-white underline underline-offset-4 outline-hidden focus-visible:ring-2 focus-visible:ring-accent rounded-md touch-manipulation"
              >
                {showTable ? 'Hide data table' : 'View as table'}
              </button>
            </div>

            {showTable && (
              <div id="usage-trend-table" className="mb-4 overflow-x-auto rounded-xl border border-white/[0.08] bg-bg-elevated p-3 max-h-48 overflow-y-auto custom-scrollbar">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">Usage data for {velocityPeriod.title}</caption>
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] font-semibold text-neutral-400">
                      <th scope="col" className="py-2 px-3">Date</th>
                      <th scope="col" className="py-2 px-3 text-right">Units</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {chartData.map((point) => (
                      <tr key={point.date} className="hover:bg-white/[0.02]">
                        <td className="py-1.5 px-3 font-medium text-neutral-300">
                          {point.isNow ? 'Today (live)' : point.dateLabel}
                        </td>
                        <td className={cn(
                          'py-1.5 px-3 text-right tabular-nums',
                          point.val == null ? 'font-medium text-neutral-400' : 'font-semibold text-white'
                        )}>
                          {unitsText(point.val)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="h-44 sm:h-52 w-full">
              <p className="sr-only">
                {velocityPeriod.title}: today {velocityStats.nowVal} units, peak {velocityStats.peak} units.
                Data: {chartData.map((point) => `${point.dateLabel}: ${unitsText(point.val)}`).join('; ')}.
              </p>
              {chartData.every((p) => (p.val || 0) === 0) ? (
                <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-white/[0.08]">
                  <span className="text-xs font-medium text-neutral-400">
                    No usage yet — log a session
                  </span>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart key={velocityPeriod.days} data={chartData} margin={{ top: 8, right: 28, left: -10, bottom: 0 }}>
                    <defs>
                      <linearGradient id="velocityFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.24} />
                        <stop offset="75%" stopColor="var(--accent)" stopOpacity={0.03} />
                        <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                      dataKey="name"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#A1A1AA', fontSize: velocityPeriod.days > 30 ? 10 : 11, fontWeight: 500 }}
                      dy={8}
                      interval={velocityPeriod.days <= 7 ? 0 : velocityPeriod.days <= 14 ? 1 : 'preserveStartEnd'}
                      minTickGap={velocityPeriod.days > 30 ? 12 : 4}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: '#A1A1AA', fontSize: 11, fontWeight: 500 }}
                      allowDecimals={false}
                      {...velocityAxis}
                    />
                    <Tooltip
                      cursor={{ stroke: 'rgba(255,255,255,0.14)', strokeWidth: 1, strokeDasharray: '4 4' }}
                      content={<VelocityTooltip />}
                    />
                    <Area
                      type="monotone"
                      dataKey="val"
                      stroke="var(--accent)"
                      strokeWidth={2.25}
                      fill="url(#velocityFill)"
                      activeDot={{ r: 5, strokeWidth: 2, stroke: '#0E0E11', fill: '#fff' }}
                      dot={(props) => {
                        const { cx, cy, payload, index } = props;
                        if (cx == null || cy == null) return null;
                        const isNow = payload?.isNow;
                        return (
                          <circle
                            key={`dot-${index}`}
                            cx={cx}
                            cy={cy}
                            r={isNow ? 4.5 : 3}
                            fill={isNow ? '#fff' : 'var(--accent)'}
                            stroke="#0E0E11"
                            strokeWidth={2}
                          />
                        );
                      }}
                      animationDuration={prefersReducedMotion ? 0 : 350}
                      animationEasing="ease-out"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>

            {velocityStats.peak > 0 && (
              <div className="mt-4 pt-3.5 border-t border-white/[0.07] flex items-center justify-between gap-4">
                <span className="text-xs font-medium text-neutral-400">
                  Peak in window
                </span>
                <span className="text-xs font-semibold text-neutral-200 tabular-nums">
                  {velocityStats.peak} units
                </span>
              </div>
            )}
          </Card>

          {historyIsTruncated && (
            <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-950/35 px-4 py-3 text-xs text-amber-200 leading-relaxed">
              Showing the most recent 1,200 live-synced entries. Use &ldquo;Load older entries&rdquo; below for anything further back — trend and streak views may not reflect entries beyond that window; lifetime totals remain authoritative.
            </div>
          )}

          {/* Bottom 2-Column Layout */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: At a glance */}
            <section className="lg:col-span-5 space-y-3" aria-label="At a glance">
              <div className="flex items-center justify-between gap-3 px-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                  At a glance
                </span>
                <span className="text-[11px] font-medium text-neutral-400">
                  Live
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <StatTile
                  icon={TrendingUp}
                  value={m.streak || 0}
                  label="Goal Streak"
                  hint="Within target"
                  tone="accent"
                />
                <StatTile
                  icon={Wallet}
                  value={m.todayAvailable === false || m.todayUnresolved?.spent ? '—' : SmokingCalculator.formatCurrency(m.spentToday ?? 0)}
                  label="Spent"
                  hint={m.todayAvailable === false ? 'Unavailable' : m.todayUnresolved?.spent ? 'Unresolved' : 'Today'}
                  tone="rose"
                />
                {hasAnyBaseline || m.hasBaseline ? (
                  <StatTile
                    icon={PiggyBank}
                    value={SmokingCalculator.formatCurrency(m.baselineSavedLifetime ?? 0)}
                    label="Saved"
                    hint={m.financialComplete === false ? 'Partial · vs. baseline' : 'vs. baseline'}
                    tone="accent"
                  />
                ) : (
                  <div className="flex flex-col justify-between gap-2.5 p-4 rounded-xl bg-bg-card border border-white/[0.08]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-neutral-400">Saved</span>
                      <PiggyBank size={15} strokeWidth={2} className="shrink-0 text-neutral-500" aria-hidden="true" />
                    </div>
                    <span className="text-xs text-neutral-400 leading-snug">
                      Set a baseline on a tracker to calculate reduction.
                    </span>
                  </div>
                )}
                <StatTile
                  icon={HeartPulse}
                  value={SmokingCalculator.formatLifeMinutes(m.recovered ?? 0)}
                  label="Est. Recovered"
                  hint={`Pop. est. · lost ${SmokingCalculator.formatLifeMinutes(m.lifeLost ?? 0)}`}
                  tone="neutral"
                />
              </div>
              <p className="flex items-start gap-2 px-0.5 pt-1 text-[11px] leading-relaxed text-neutral-400">
                <Info size={13} className="shrink-0 mt-0.5 text-neutral-400" strokeWidth={2} aria-hidden="true" />
                <span>
                  &ldquo;Est. Recovered&rdquo;/&ldquo;lost&rdquo; are population-level life-expectancy
                  estimates (≈11 min per unit, from published smoking-mortality
                  research), not a measurement of you personally.
                </span>
              </p>
            </section>

            {/* Right: Session log */}
            <Card className="lg:col-span-7 p-4 sm:p-5 bg-bg-card">
              <div className="flex items-center justify-between gap-4 mb-4">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-neutral-400">
                    Session log
                  </span>
                  <h3 className="text-lg font-bold tracking-[-0.015em] text-white leading-tight">
                    {visibleLogs.length} {visibleLogs.length === 1 ? 'entry' : 'entries'}
                  </h3>
                </div>
              </div>

              <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] overflow-hidden bg-bg-elevated/40">
                {visibleLogs.length > 0 ? shownLogs.map((log) => {
                  const units = Object.values(log.counts ?? {}).reduce((a, b) => a + (b || 0), 0);
                  const isToday = log.logDate === today;
                  const origin = originMeta(log.origin);
                  const isDayDoc = !!log.__dayDoc;
                  const detailLine = breakdownForLog(log, configNameById);
                  return (
                    <div
                      key={log.id}
                      className={cn(
                        'flex items-center gap-3 px-3.5 py-3 sm:px-4 group transition-colors duration-150',
                        isToday ? 'bg-accent/[0.05]' : 'hover:bg-white/[0.03]'
                      )}
                    >
                      <div className="flex flex-col gap-1 min-w-0 flex-1">
                        <span className="text-[13px] font-semibold text-white truncate">
                          {isToday ? 'Today' : formatDateDisplay(log.logDate)}
                        </span>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                          <span
                            title={origin.label}
                            className={cn(
                              'min-w-0 truncate inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium border leading-none',
                              origin.tone
                            )}
                          >
                            <span className="truncate">{origin.label}</span>
                          </span>
                          {isToday && (
                            <span className="shrink-0 text-[11px] font-medium text-neutral-400">
                              Open day
                            </span>
                          )}
                          {detailLine && (
                            <span className="text-xs text-neutral-400 leading-snug truncate">
                              {detailLine}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-end shrink-0">
                        <span className="text-base font-bold tabular-nums text-white leading-tight">{units}</span>
                        <span className="text-[11px] text-neutral-400 leading-none">units</span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onEdit(log)}
                          aria-label={`Edit entry for ${isToday ? 'today' : formatDateDisplay(log.logDate)}`}
                          className="flex items-center justify-center min-w-11 min-h-11 w-11 h-11 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.08] outline-hidden focus-visible:ring-2 focus-visible:ring-accent transition-colors touch-manipulation"
                        >
                          <Edit2 size={15} strokeWidth={2.2} />
                        </button>
                        {!isDayDoc && (
                          <button
                            type="button"
                            onClick={() => requestDelete(log)}
                            aria-label={`Delete entry for ${isToday ? 'today' : formatDateDisplay(log.logDate)}`}
                            className="flex items-center justify-center min-w-11 min-h-11 w-11 h-11 rounded-lg text-neutral-400 hover:text-rose-400 hover:bg-rose-500/12 outline-hidden focus-visible:ring-2 focus-visible:ring-accent transition-colors touch-manipulation"
                          >
                            <Trash2 size={15} strokeWidth={2.2} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }) : (
                  <div className="py-12 px-6 text-center">
                    <p className="text-sm font-semibold text-neutral-200">Your tracked days will appear here</p>
                    <p className="mt-1 text-xs text-neutral-400">
                      Track a day or add a manual entry.
                    </p>
                    {onAddEntry && (
                      <button
                        type="button"
                        onClick={onAddEntry}
                        className="mt-4 inline-flex items-center gap-1.5 min-h-11 h-11 px-4 rounded-[10px] bg-white/[0.07] border border-white/[0.1] text-white text-xs font-semibold hover:bg-white/[0.11] transition-colors touch-manipulation"
                      >
                        <Plus size={14} strokeWidth={2.5} />
                        Add entry
                      </button>
                    )}
                  </div>
                )}
              </div>

              {hiddenLogCount > 0 ? (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShownLogCount((n) => n + LOG_PAGE_SIZE)}
                    className="inline-flex items-center gap-2 min-h-11 h-11 px-4 rounded-[10px] bg-white/[0.05] border border-white/[0.08] text-neutral-200 text-xs font-semibold hover:bg-white/[0.09] hover:text-white transition-colors touch-manipulation"
                  >
                    Show {Math.min(LOG_PAGE_SIZE, hiddenLogCount)} more
                  </button>
                </div>
              ) : userId && !(olderExhausted && daysExhausted) && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={() => { setShownLogCount(visibleLogs.length + LOG_PAGE_SIZE); handleLoadOlder(); }}
                    disabled={loadingOlder}
                    className="inline-flex items-center gap-2 min-h-11 h-11 px-4 rounded-[10px] bg-white/[0.05] border border-white/[0.08] text-neutral-200 text-xs font-semibold hover:bg-white/[0.09] hover:text-white transition-colors disabled:opacity-50 touch-manipulation"
                  >
                    {loadingOlder ? 'Loading…' : 'Load older entries'}
                  </button>
                </div>
              )}
            </Card>
          </div>
        </React.Fragment>
      )}

      {actionError && (
        <div
          role="alert"
          className="fixed top-18 left-1/2 z-4000 -translate-x-1/2 w-[min(26rem,calc(100vw-2rem))] flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-red-950/95 border border-red-500/35 shadow-[0_16px_40px_rgba(0,0,0,0.8)]"
        >
          <span className="text-xs font-medium text-rose-200 leading-snug">{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss history error"
            className="min-h-11 px-2 text-xs font-semibold text-white underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <UndoToast
        open={!!undo}
        toastKey={undo?.key || 'history-undo'}
        message="Entry deleted"
        detail={undo?.log?.logDate ? formatDateDisplay(undo.log.logDate) : 'You can restore it'}
        duration={UNDO_TOAST_MS}
        onUndo={handleUndo}
        onDismiss={() => setUndo(null)}
      />
      <ConfirmModal
        isOpen={!!pendingDelete}
        onClose={() => setPendingDelete(null)}
        onConfirm={async () => {
          const snapshot = pendingDelete;
          setPendingDelete(null);
          if (snapshot) await handleDelete(snapshot);
        }}
        title="Delete entry?"
        message="This removes the session from history and adjusts lifetime totals. You can undo briefly afterward."
        confirmText="Delete"
      />
    </div>
  );
});
