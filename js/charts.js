// js/charts.js — Chart.js helpers for the 99N-XP tracker.
// Chart.js comes from the local UMD bundle (window.Chart). Colours are read
// from the CSS custom properties at draw time, so the day/night toggle simply
// redraws with the new tokens. One instance at a time; destroy before redraw.

const DAY = 86400000;
const CHART_FONT = 'Clash, system-ui, sans-serif';
const numFull = new Intl.NumberFormat('id-ID');
const num1 = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });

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
