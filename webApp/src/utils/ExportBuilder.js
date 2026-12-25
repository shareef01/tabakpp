/**
 * Web-side export serialization — parity with Android ExportBuilder.kt.
 * Both formats embed the full `generatedAt` ISO-8601 stamp and the complete
 * snapshot returned by RegistryService.readCompleteExportSnapshot.
 *
 * JSON format: spec item 2 — full state, deterministic field order.
 * CSV format:  spec item 3 — full activity log (day counts + manual entries)
 *              with stamped historical economics where available.
 */

import { resolveDateFinancial, aggregateFinancials } from '../services/financialReadModel';
import { SmokingCalculator } from './smokingCalculator';

/**
 * Code-unit text order, identical to Kotlin's String.compareTo. Dates sort as
 * text, never through `new Date`, which rolls a malformed '2026-02-31' over to
 * March 3; localeCompare would order mixed-case ids differently from Android.
 */
function compareText(a, b) {
  const left = a || '';
  const right = b || '';
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Mirrors Kotlin sortLogsForExport: ascending by (logDate, id). */
const compareLogs = (a, b) => compareText(a.logDate, b.logDate) || compareText(a.id, b.id);

/**
 * Date-level canonical financial projection for an export (Task A).
 *
 * For OPTION_B / MIGRATING, each date's authoritative money comes from the
 * canonical ledger — NEVER recomputed per manual log, and never a sum of
 * `days.aggregateCredit + logs.aggregateCredit + dailyFinancials`. `saved`/`spent`
 * are `null` (unavailable) rather than a fabricated `0`; a verified zero stays
 * `0`; unresolved components are carried through.
 */
export function buildDailyFinancials(snapshot) {
  const mode = snapshot.financialMode || 'LEGACY';
  if (mode === 'LEGACY') return { mode, dates: [], summary: null };
  const byDate = Object.fromEntries((snapshot.ledgers || []).map((l) => [l.date, l]));
  const dayDates = new Set((snapshot.days || []).map((d) => d.date));
  const logDates = new Set((snapshot.logs || []).map((l) => l.logDate));
  const resolve = (date) => resolveDateFinancial({
    financialMode: mode,
    ledger: byDate[date] || null,
    hasSourceActivity: dayDates.has(date) || logDates.has(date),
  });
  const dates = [...new Set([...Object.keys(byDate), ...dayDates, ...logDates])].sort();
  const rows = dates.map((date) => {
    const r = resolve(date);
    return {
      date,
      source: r.source,
      spent: r.available ? r.canonical.spent : null,
      saved: r.available ? r.canonical.saved : null,
      baselineSaved: r.available ? r.canonical.baselineSaved : null,
      smokingUnits: r.available ? r.canonical.smokingUnits : null,
      unresolvedComponents: r.unresolved || null,
      ambiguous: !!r.ambiguous,
      conflicting: (byDate[date] && byDate[date].conflicting) || [],
      eligible: r.eligible,
      available: r.available,
    };
  });
  const summary = aggregateFinancials(dates.map(resolve));
  return { mode, dates: rows, summary };
}


/**
 * Build a deterministic JSON blob from a complete export snapshot.
 * Mirrors Android ExportBuilder.buildJson exactly.
 * @param {object} snapshot - CompleteExportSnapshot from RegistryService
 * @param {string} generatedAt - optional override ISO string (rare)
 * @returns {string} canonical JSON string
 */
export function buildJson(snapshot, generatedAt = null) {
  const ts = generatedAt || new Date().toISOString();

  const orderedConfigs = (snapshot.configs || [])
    .slice()
    .sort((a, b) => (a.order || 0) - (b.order || 0) || compareText(a.id, b.id))
    .map((c) => {
      const obj = {
        id: c.id,
        name: c.name,
        limit: c.limit,
        order: c.order,
      };
      if (c.type !== undefined) obj.type = c.type;
      if (c.pricePerUnit !== undefined) obj.pricePerUnit = c.pricePerUnit;
      if (c.isFinanciallyTracked !== undefined) obj.isFinanciallyTracked = c.isFinanciallyTracked;
      if (c.isPrimaryTracked !== undefined) obj.isPrimaryTracked = c.isPrimaryTracked;
      if (c.baseline !== undefined) obj.baseline = c.baseline;
      if (c.createdAt !== undefined) obj.createdAt = c.createdAt;
      if (c.updatedAt !== undefined) obj.updatedAt = c.updatedAt;
      return obj;
    });

  const orderedDays = (snapshot.days || [])
    .slice()
    .sort((a, b) => compareText(a.date, b.date))
    .map((d) => {
      const obj = {
        date: d.date,
        counts: d.counts || {},
      };
      if (d.trackerSnapshots !== undefined && Object.keys(d.trackerSnapshots).length > 0) {
        obj.trackerSnapshots = d.trackerSnapshots;
      }
      if (d.aggregateCredit !== undefined) obj.aggregateCredit = d.aggregateCredit;
      if (d.status !== undefined) obj.status = d.status;
      if (d.foldedIntoLifetime !== undefined) obj.foldedIntoLifetime = d.foldedIntoLifetime;
      if (d.legacyMigrationApplied !== undefined) obj.legacyMigrationApplied = d.legacyMigrationApplied;
      if (d.updatedTrackerId !== undefined) obj.updatedTrackerId = d.updatedTrackerId;
      // Internal write revision (`rev`): Android serializes its DayDocument
      // model, so include it here when set (both sides omit it when absent).
      if (d.rev !== undefined && d.rev !== null) obj.rev = d.rev;
      if (d.createdAt !== undefined) obj.createdAt = d.createdAt;
      if (d.updatedAt !== undefined) obj.updatedAt = d.updatedAt;
      if (d.closedAt !== undefined) obj.closedAt = d.closedAt;
      return obj;
    });

  const orderedLogs = (snapshot.logs || [])
    .slice()
    .sort(compareLogs)
    .map((l) => {
      const obj = {
        id: l.id,
        logDate: l.logDate,
        counts: l.counts || {},
      };
      if (l.isArchive !== undefined) obj.isArchive = l.isArchive;
      if (l.isManual !== undefined) obj.isManual = l.isManual;
      if (l.origin !== undefined) obj.origin = l.origin;
      if (l.aggregateCredit !== undefined) obj.aggregateCredit = l.aggregateCredit;
      if (l.trackerSnapshots !== undefined) obj.trackerSnapshots = l.trackerSnapshots;
      if (l.economicStatus !== undefined) obj.economicStatus = l.economicStatus;
      if (l.finalizedAt !== undefined) obj.finalizedAt = l.finalizedAt;
      if (l.clientTimestamp !== undefined) obj.clientTimestamp = l.clientTimestamp;
      return obj;
    });

  const exportDoc = {
    exportVersion: snapshot.exportVersion || 1,
    generatedAt: ts,
    application: { name: 'Tabakpp' },
    profile: snapshot.profile ? {
      name: snapshot.profile.name || '',
      deleting: snapshot.profile.deleting ?? false,
      smokingMigrationLeaseId: snapshot.profile.smokingMigrationLeaseId ?? null,
      smokingMigrationLeaseUntil: snapshot.profile.smokingMigrationLeaseUntil ?? null,
      unitPrice: snapshot.profile.unitPrice ?? 0.5,
      unitsPerPack: snapshot.profile.unitsPerPack || 20,
      pouchPrice: snapshot.profile.pouchPrice || 0.0,
      estimatedYield: snapshot.profile.estimatedYield || 0,
      // `??`, not `||`: 0 (midnight) is a valid day start, not "unset".
      dayStartHour: snapshot.profile.dayStartHour ?? 6,
      // Android serializes UserProfile.timeZone when set (omits null);
      // conditional spread keeps the same key presence and order here.
      ...(snapshot.profile.timeZone != null ? { timeZone: snapshot.profile.timeZone } : {}),
      accent: snapshot.profile.accent || '#FF5F5F',
      widgetSize: snapshot.profile.widgetSize || 'MEDIUM',
      purchaseType: snapshot.profile.purchaseType || 'PACK',
      activeCounts: snapshot.profile.activeCounts || {},
      lifetimeAggregates: snapshot.profile.lifetimeAggregates || null,
      smokingUnitsMigrated: snapshot.profile.smokingUnitsMigrated || false,
      avatar: snapshot.profile.avatar || null,
      schemaVersion: snapshot.profile.schemaVersion || 0,
      migratingLegacyCounts: snapshot.profile.migratingLegacyCounts || {},
      migratingLegacyDate: snapshot.profile.migratingLegacyDate || null,
      migratingLegacyId: snapshot.profile.migratingLegacyId ?? null,
      migratingLegacyVersion: snapshot.profile.migratingLegacyVersion ?? null,
      migratingLegacyUnitPrice: snapshot.profile.migratingLegacyUnitPrice ?? null,
      createdAt: snapshot.profile.createdAt || null,
      updatedAt: snapshot.profile.updatedAt || null,
    } : null,
    profileMeta: snapshot.profileMeta ? {
      avatar: (snapshot.profileMeta && snapshot.profileMeta.avatar) || null,
    } : null,
    configs: orderedConfigs,
    days: orderedDays,
    logs: orderedLogs,
    ...canonicalFinancialSection(snapshot),
  };

  return JSON.stringify(exportDoc, null, 2);
}

/** @returns {object} date-level canonical financial fields (or {} for LEGACY). */
function canonicalFinancialSection(snapshot) {
  const fin = buildDailyFinancials(snapshot);
  if (fin.mode === 'LEGACY') return {};
  return {
    financialMode: fin.mode,
    dailyFinancials: fin.dates,
    financialSummary: fin.summary ? { ...fin.summary, mode: fin.mode } : null,
  };
}

/**
 * Build a CSV export of historical activity.
 *
 * Mirrors Android ExportBuilder.buildCsv — one row per tracker per date.
 * Provenance is preserved via the `source` column. Historical economics use
 * stamped snapshots when available; otherwise numeric fields are blank (null).
 *
 * @param {object} snapshot - CompleteExportSnapshot
 * @param {number} _defaultUnitPrice - retained for call compatibility; historical prices never fall back
 * @returns {string} CSV string
 */
export function buildCsv(snapshot, _defaultUnitPrice = 0.5) {
  const configs = snapshot.configs || [];
  const configById = {};
  configs.forEach((c) => {
    configById[c.id] = c;
  });

  const rows = [];

  // Day documents: use stamped trackerSnapshots for historical economics (spec item 9)
  const sortedDays = (snapshot.days || []).slice().sort((a, b) =>
    compareText(a.date, b.date)
  );
  for (const day of sortedDays) {
    const counts = day.counts || {};
    const snapshots = day.trackerSnapshots || {};
    for (const [trackerId, count] of Object.entries(counts)) {
      const snap = snapshots[trackerId];
      const config = configById[trackerId];
      const countVal = count;
      const econ = computeDayEconomics(countVal, snap);
      rows.push({
        date: day.date,
        source: 'day',
        trackerId: trackerId,
        trackerName: (snap && snap.name) || (config && config.name) || null,
        count: countVal,
        target: snap?.target ?? null,
        baseline: snap?.baseline ?? null,
        unitPrice: snap?.unitPrice ?? null,
        spent: econ.spent,
        saved: econ.saved,
        status: day.status || null,
      });
    }
  }

  // Logs: manual entries and legacy archives
  const sortedLogs = (snapshot.logs || []).slice().sort(compareLogs);
  for (const log of sortedLogs) {
    const isArchive =
      log.origin === 'DAY_RESET' || (log.id || '').endsWith('_DAY');
    const source = log.origin === 'LEGACY_RECOVERY' ? 'legacy_recovery_unknown_money' : isArchive ? 'legacy_day_archive' : 'manual_entry';
    const counts = log.counts || {};
    for (const [trackerId, count] of Object.entries(counts)) {
      const config = configById[trackerId];
      const countVal = count;
      const snap = log.trackerSnapshots?.[trackerId];
      const econ = log.economicStatus === 'UNKNOWN' ? { spent: null, saved: null } : computeDayEconomics(countVal, snap);
      rows.push({
        date: log.logDate,
        source: source,
        trackerId: trackerId,
        trackerName: snap?.name ?? config?.name ?? null,
        count: countVal,
        target: snap?.target ?? null,
        baseline: snap?.baseline ?? null,
        unitPrice: log.economicStatus === 'UNKNOWN' ? null : snap?.unitPrice ?? null,
        spent: econ.spent,
        saved: econ.saved,
        status: null,
      });
    }
  }

  // Header
  const header = [
    'date',
    'source',
    'tracker_id',
    'tracker_name',
    'count',
    'target',
    'baseline',
    'unit_price',
    'spent',
    'saved',
    'status',
  ];
  const lines = [header.join(',')];

  for (const row of rows) {
    const csvRow = [
      csvField(row.date),
      csvField(row.source),
      csvField(row.trackerId),
      csvField(row.trackerName),
      csvField(row.count),
      csvIntField(row.target),
      csvIntField(row.baseline),
      csvField(row.unitPrice),
      csvField(row.spent),
      csvField(row.saved),
      csvField(row.status),
    ];
    lines.push(csvRow.join(','));
  }

  // Backward-compatible companion section: the DATE-LEVEL canonical financial
  // contribution (Task A). Appended after the activity rows so existing row
  // parsing is unchanged; a missing ledger exports `null` (blank), never a
  // fabricated zero, and unresolved components are carried explicitly.
  const fin = buildDailyFinancials(snapshot);
  if (fin.mode !== 'LEGACY') {
    lines.push('');
    lines.push('# daily_financial_summary');
    lines.push([
      'date', 'source', 'spent', 'saved', 'baseline_saved', 'smoking_units',
      'ambiguous', 'unresolved_components', 'conflicting', 'eligible',
    ].join(','));
    for (const d of fin.dates) {
      lines.push([
        csvField(d.date),
        csvField(d.source),
        csvField(d.spent),
        csvField(d.saved),
        csvField(d.baselineSaved),
        csvField(d.smokingUnits),
        csvField(d.ambiguous),
        csvField(d.unresolvedComponents ? JSON.stringify(d.unresolvedComponents) : null),
        csvField((d.conflicting || []).join('|')),
        csvField(d.eligible),
      ].join(','));
    }
  }

  return lines.join('\n');
}

/**
 * Compute spent/saved from stamped snapshot values, or null when
 * historical economics are unavailable (spec item 9: do not use current
 * config to fill historical values).
 */
function computeDayEconomics(count, snap) {
  if (!snap || snap.unitPrice == null) {
    // No stamped snapshot — cannot compute historical economics without risk
    return { spent: null, saved: null };
  }
  const price = snap.unitPrice;
  const target = snap.target;
  const actual = Math.max(0, count || 0);
  const isFinanciallyTracked = snap.isFinanciallyTracked !== undefined ? snap.isFinanciallyTracked : true;
  const spent = isFinanciallyTracked ? SmokingCalculator.roundMoney(actual * price) : null;
  const saved = isFinanciallyTracked
    ? SmokingCalculator.roundMoney(Math.max(0, (target || 0) - actual) * price)
    : null;
  return { spent, saved };
}

/**
 * Proper CSV field serializer (spec item 11):
 * - Fields containing comma, quote, CR, or LF are wrapped in double quotes
 * - Internal double-quotes are doubled
 * - Null fields become empty strings
 * - Formula-prefix neutralization for user-controlled text cells (spec item 12)
 */
function csvField(value) {
  if (value === null || value === undefined) return '';
  let s = stringValue(value);
  if (s === '') return '';
  // Formula-injection neutralization (spec item 12): prefix with single quote
  // so spreadsheet software treats it as text, not a formula.
  // Only applies to string values that originate from user input.
  // Numeric fields pass through unchanged.
  if (typeof value === 'string') {
    s = neutralizeFormula(s);
  }
  // Standard CSV escaping (spec item 11)
  if (
    s.indexOf(',') !== -1 ||
    s.indexOf('"') !== -1 ||
    s.indexOf('\n') !== -1 ||
    s.indexOf('\r') !== -1
  ) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/** Text for a CSV cell (spec item 10): numbers via plainDecimal, strings pass through. */
function stringValue(value) {
  return typeof value === 'number' ? plainDecimal(value) : String(value);
}

/**
 * Shortest decimal text of a number without an exponent, always with a fraction
 * ("3.0", "0.00065", "10000000.0"). Mirrors Kotlin ExportBuilder.plainDecimal;
 * both are pinned by the shared export fixtures.
 */
function plainDecimal(value) {
  if (!Number.isFinite(value)) return String(value);
  const [mantissa, exponent = '0'] = String(Math.abs(value)).split('e');
  const [int, fraction = ''] = mantissa.split('.');
  const digits = int + fraction;
  const point = int.length + Number(exponent);
  const split = Math.max(0, point);
  const whole = digits.slice(0, split).padEnd(split, '0').replace(/^0+/, '') || '0';
  const decimals = ('0'.repeat(Math.max(0, -point)) + digits.slice(split)).replace(/0+$/, '') || '0';
  return `${value < 0 ? '-' : ''}${whole}.${decimals}`;
}

/**
 * Format an Int value for CSV (spec item 10): integers render without decimal
 * (e.g. "20", not "20.0"), matching Kotlin's Int.toString().
 */
function csvIntField(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (s.includes('.') || s.includes('e') || s.includes('E')) {
    s = String(Math.trunc(Number(value)));
  }
  if (s === '') return '';
  if (s.length > 0 && (s[0] === '=' || s[0] === '+' || s[0] === '-' || s[0] === '@' || s[0] === '\t' || s[0] === '\r')) {
    s = "'" + s;
  }
  if (
    s.indexOf(',') !== -1 ||
    s.indexOf('"') !== -1 ||
    s.indexOf('\n') !== -1 ||
    s.indexOf('\r') !== -1
  ) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

/**
 * Neutralize formula-injection vectors by prefixing with a single quote
 * (spec item 12). Does NOT modify the stored value — only the CSV representation.
 */
function neutralizeFormula(value) {
  if (
    value.length > 0 &&
    (
      value[0] === '=' ||
      value[0] === '+' ||
      value[0] === '-' ||
      value[0] === '@' ||
      value[0] === ' ' ||
      value[0] === '\t' ||
      value[0] === '\r' ||
      value[0] === '\n' ||
      value[0] === '"'
    )
  ) {
    return "'" + value;
  }
  return value;
}
