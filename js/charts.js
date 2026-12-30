// js/charts.js — pace line chart for the 99N-XP tracker.
// Chart.js comes from the local UMD bundle (window.Chart). Colours are read
// from the CSS custom properties at draw time, so the day/night toggle simply
// redraws with the new tokens. One instance at a time; destroy before redraw.
import { totalXP } from './xp.js';

const DAY = 86400000;
const MAX_POINTS = 1500;          // guard against a runaway start/deadline span
const CHART_FONT = 'Clash, system-ui, sans-serif';
const numFull = new Intl.NumberFormat('id-ID');
const num1 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });

let chart = null;

const dayNum = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY : null;
};
const dateStr = (n) => new Date(n * DAY).toISOString().slice(0, 10);

const dateFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** 'YYYY-MM-DD' -> '29 Des 2026' (long) or '29 Des' (short). */
export function fmtDateKey(key, long = false) {
  const n = dayNum(key);
  return n === null ? String(key ?? '') : (long ? dateFmt : shortFmt).format(new Date(n * DAY));
}

/**
 * Same output as fmtDateKey but pinned to WIB: the 'YYYY-MM-DD' calendar date is shown as-is,
 * never shifted to the previous day for a UTC+7 user.
 */
export function fmtDateWIB(key, long = false) {
  const n = dayNum(key);
  if (n === null) return String(key ?? '');
  const iso = new Date(n * DAY).toISOString();
  return (long ? dateFmt : shortFmt).format(new Date(`${iso.slice(0, 10)}T12:00:00+07:00`));
}

// Triplet vars ("240 186 48") need rgb(); a finished colour passes through.
const tok = (name) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (/^(rgb|hsl|#|color\()/i.test(v)) return v;
  return v.includes(' ') ? `rgb(${v})` : v;
};
const tokA = (name, a) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^\d/.test(v) ? `rgb(${v} / ${a})` : tok(name);
};

const chartTheme = () => ({
  plan: tok('--text-secondary'),
  actual: tok('--gold'),
  actualFill: tokA('--accent-gold', 0.18),
  line: tokA('--border-color', 0.5),
  tick: tok('--text-secondary'),
  tipBg: tokA('--wood', 0.96),
  tipInk: 'rgb(255 246 223)',
  tipRim: tok('--accent-gold'),
  point: tok('--bg-elevated'),
});

const compact = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  if (Math.abs(n) >= 1e6) return `${num1.format(n / 1e6)} jt`;
  if (Math.abs(n) >= 1e3) return `${Math.round(n / 1e3)} rb`;
  return String(Math.round(n));
};

/**
 * Daily series from start.since to deadline:
 *   plan   — linear cumulative plan (0 -> total plan XP at the deadline)
 *   actual — cumulative log XP, up to today (null for future days)
 * Returns null when the date span is unusable.
 */
export function buildSeries(state, today) {
  const start = dayNum(state?.start?.since);
  const dl = dayNum(state?.deadline);
  const now = dayNum(today);
  if (start === null || dl === null || now === null || dl <= start || dl - start > MAX_POINTS) return null;
  const startLevel = Math.min(500, Math.max(1, Math.floor(Number(state.start?.level) || 1)));
  const target = Math.min(500, Math.max(startLevel, Math.floor(Number(state.target) || 500)));
  const planTotal = Math.max(0, totalXP(target) - totalXP(startLevel));
  const span = dl - start;
  const log = state.log && typeof state.log === 'object' ? state.log : {};
  const labels = [], plan = [], actual = [];
  let cum = 0;
  for (let d = start; d <= dl; d++) {
    const key = dateStr(d);
    labels.push(key);
    plan.push(Math.round((planTotal * (d - start)) / span));
    if (d <= now) {
      const v = Math.floor(Number(log[key]) || 0);
      if (v > 0) cum += v;
      actual.push(cum);
    } else actual.push(null);
  }
  return { labels, plan, actual, planTotal };
}

export function destroyPaceChart() {
  if (chart) { chart.destroy(); chart = null; }
}

let playerHistoryChart = null;

export function destroyPlayerHistoryChart() {
  if (playerHistoryChart) { playerHistoryChart.destroy(); playerHistoryChart = null; }
}

export const HISTORY_METRICS = {
  expLevel: { label: 'Level', axis: 'Level' },
  trophies: { label: 'Piala', axis: 'Piala' },
  donations: { label: 'Donasi', axis: 'Donasi' },
  warStars: { label: 'War Stars', axis: 'War Stars' },
  clanCapitalContributions: { label: 'Kontribusi Ibu Kota', axis: 'Kontribusi' },
};

export function buildPlayerHistorySeries(rows, metric = 'expLevel') {
  if (!Array.isArray(rows) || !HISTORY_METRICS[metric]) return null;
  const byDate = new Map();
  for (const row of rows) {
    const key = String(row?.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    const value = Number(row[metric]);
    if (!Number.isFinite(value)) continue;
    byDate.set(key, value);
  }
  const labels = [...byDate.keys()].sort();
  return { labels, values: labels.map((key) => byDate.get(key)), metric };
}

export function drawPlayerHistoryChart(canvas, series, metric = series?.metric) {
  destroyPlayerHistoryChart();
  const Ctor = globalThis.Chart;
  if (!canvas || !series || !HISTORY_METRICS[metric] || typeof Ctor !== 'function') return false;
  const meta = HISTORY_METRICS[metric];
  const number = new Intl.NumberFormat('id-ID');
  playerHistoryChart = new Ctor(canvas, {
    type: 'line',
    data: { labels: series.labels, datasets: [{
      label: meta.label, data: series.values, borderColor: tok('--gold'), backgroundColor: tokA('--accent-gold', 0.18),
      borderWidth: 2, pointRadius: 3, pointHoverRadius: 5, pointBackgroundColor: tok('--gold'),
      pointBorderColor: tok('--panel'), tension: 0.15, fill: true,
    }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      animation: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 250 },
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: {
        backgroundColor: tok('--panel'), borderColor: tok('--border-strong'), borderWidth: 1,
        titleColor: tok('--text-primary'), bodyColor: tok('--text-primary'),
        callbacks: { title: (items) => items?.length ? fmtDateWIB(series.labels[items[0].dataIndex], true) : '', label: (item) => `${meta.label}: ${number.format(item.parsed.y)}` },
      } },
      scales: {
        x: { grid: { color: tokA('--border', 0.3) }, ticks: { color: tok('--text-secondary'), maxTicksLimit: 7, maxRotation: 0, callback(value) { return fmtDateKey(this.getLabelForValue(value)); } } },
        y: { beginAtZero: metric !== 'expLevel', grid: { color: tokA('--border', 0.3) }, ticks: { color: tok('--text-secondary'), maxTicksLimit: 6, callback: (v) => number.format(v) }, title: { display: true, text: meta.axis, color: tok('--text-secondary') } },
      },
    },
  });
  return playerHistoryChart;
}

/** Draw (or redraw) the pace chart on `canvas`. False when Chart.js is absent. */
export function drawPaceChart(canvas, series) {
  destroyPaceChart();
  const Ctor = globalThis.Chart;
  if (!canvas || !series || typeof Ctor !== 'function') return false;
  const th = chartTheme();
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tickFont = { family: CHART_FONT, size: 11 };
  const tipFont = { family: CHART_FONT, size: 12 };

  chart = new Ctor(canvas, {
    type: 'line',
    data: {
      labels: series.labels,
      datasets: [
        {
          label: 'Rencana', data: series.plan, borderColor: th.plan, borderWidth: 2, borderDash: [6, 4],
          pointRadius: 0, pointHoverRadius: 0, pointHitRadius: 10, tension: 0, fill: false,
        },
        {
          label: 'Aktual', data: series.actual, borderColor: th.actual, backgroundColor: th.actualFill,
          borderWidth: 2, pointRadius: 2, pointHoverRadius: 5, pointBackgroundColor: th.actual,
          pointBorderColor: th.point, tension: 0, fill: false, spanGaps: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: reduced ? false : { duration: 300 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top', align: 'end',
          labels: { color: th.tick, boxWidth: 14, boxHeight: 2, font: { ...tickFont, weight: 'bold' }, padding: 12 },
        },
        tooltip: {
          backgroundColor: th.tipBg, borderColor: th.tipRim, borderWidth: 1, cornerRadius: 10, padding: 10,
          titleColor: th.tipInk, bodyColor: th.tipInk, usePointStyle: true, boxPadding: 4,
          titleFont: { ...tipFont, weight: 'bold' }, bodyFont: tipFont,
          callbacks: {
            title: (items) => (items && items.length ? fmtDateKey(series.labels[items[0].dataIndex], true) : ''),
            label: (item) => `${item.dataset.label}: ${item.parsed.y == null ? '—' : `${numFull.format(Math.round(item.parsed.y))} XP`}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: th.line, drawTicks: false },
          border: { color: th.line },
          ticks: {
            color: th.tick, maxTicksLimit: 8, maxRotation: 0, autoSkip: true, font: tickFont,
            callback: function (value) { return fmtDateKey(this.getLabelForValue(value), false); },
          },
        },
        y: {
          beginAtZero: true,
          grid: { color: th.line, drawTicks: false },
          border: { color: th.line },
          ticks: { color: th.tick, maxTicksLimit: 6, font: tickFont, callback: (v) => compact(v) },
        },
      },
    },
  });
  return true;
}

// ---------- Sumber XP: daily donation-XP log ----------

let donationChart = null;

export function destroyDonationChart() {
  if (donationChart) { donationChart.destroy(); donationChart = null; }
}

/**
 * Bar chart of the XP earned per day from Clan XP refreshes (donation rule).
 * `entries` = [{ date: 'YYYY-MM-DD', xp }] ascending.
 */
export function drawDonationChart(canvas, entries) {
  destroyDonationChart();
  const Ctor = globalThis.Chart;
  if (!canvas || typeof Ctor !== 'function') return false;
  const th = chartTheme();
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tickFont = { family: CHART_FONT, size: 11 };
  const rows = (entries || []).slice(-30);
  donationChart = new Ctor(canvas, {
    type: 'bar',
    data: {
      labels: rows.map((e) => e.date),
      datasets: [{
        label: 'XP dari donasi', data: rows.map((e) => e.xp),
        backgroundColor: th.actualFill, borderColor: th.actual, borderWidth: 2, borderRadius: 6,
      }],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: reduced ? false : { duration: 250 },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: th.tipBg, borderColor: th.tipRim, borderWidth: 1, cornerRadius: 10, padding: 10,
          titleColor: th.tipInk, bodyColor: th.tipInk,
          titleFont: { ...tickFont, weight: 'bold' }, bodyFont: { ...tickFont, size: 12 },
          callbacks: {
            title: (items) => (items?.length ? fmtDateKey(rows[items[0].dataIndex].date, true) : ''),
            label: (item) => `+${numFull.format(Math.round(item.parsed.y))} XP dari donasi`,
          },
        },
      },
      scales: {
        x: { grid: { display: false }, border: { color: th.line }, ticks: { color: th.tick, maxTicksLimit: 8, autoSkip: true, font: tickFont, callback: function (v) { return fmtDateKey(this.getLabelForValue(v), false); } } },
        y: { beginAtZero: true, grid: { color: th.line }, border: { color: th.line }, ticks: { color: th.tick, maxTicksLimit: 5, font: tickFont, callback: compact } },
      },
    },
  });
  return true;
}
