'use strict';

/* ===== אחסון ===== */
const STORAGE_KEY = 'weight-tracker-v1';

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const data = JSON.parse(raw);
    return {
      settings: data.settings || null,
      entries: Array.isArray(data.entries) ? data.entries : [],
      achieved: data.achieved && typeof data.achieved === 'object' ? data.achieved : {},
    };
  } catch (e) {
    return emptyState();
  }
}

function emptyState() {
  return { settings: null, entries: [], achieved: {} };
}

function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

let state = loadData();

/* ===== עזרים ===== */
const $ = (sel) => document.querySelector(sel);
const DAY = 864e5;

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const toTime = (s) => Date.parse(s); // 'YYYY-MM-DD' → UTC, עקבי לחישובי ימים
const daysBetween = (a, b) => Math.round((toTime(b) - toTime(a)) / DAY);

function fmtDate(s) {
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
}
function fmtKg(n, digits = 1) {
  return Number(n).toLocaleString('he-IL', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
function fmtChange(n) {
  if (Math.abs(n) < 0.05) return '<span>ללא שינוי</span>';
  const cls = n < 0 ? 'down' : 'up';
  const arrow = n < 0 ? '▼' : '▲';
  return `<span class="${cls}">${arrow} ${fmtKg(Math.abs(n))}</span>`;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
}

/* ===== נתונים מחושבים ===== */

// כל נקודות המשקל לפי סדר זמן, כולל המשקל ההתחלתי
function series() {
  const s = state.settings;
  const pts = state.entries.map((e) => ({ ...e }));
  pts.push({ id: '__start', date: s.startDate, weight: s.startWeight, note: 'משקל התחלתי', isStart: true });
  pts.sort((a, b) => toTime(a.date) - toTime(b.date) || (a.isStart ? -1 : b.isStart ? 1 : 0));
  return pts;
}

// ממוצע נע: ממוצע כל השקילות ב-7 הימים שעד הנקודה (כולל)
function trendSeries(pts) {
  return pts.map((p, i) => {
    const t = toTime(p.date);
    let sum = 0, n = 0;
    for (let j = i; j >= 0 && t - toTime(pts[j].date) < 7 * DAY; j--) { sum += pts[j].weight; n++; }
    return { date: p.date, weight: sum / n };
  });
}

// המשקל האחרון שנמדד עד תאריך מסוים
function weightAtOrBefore(pts, dateTime) {
  let found = null;
  for (const p of pts) if (toTime(p.date) <= dateTime) found = p;
  return found;
}

function computeStats() {
  const s = state.settings;
  const pts = series();
  const last = pts[pts.length - 1];
  const current = last.weight;
  const lost = s.startWeight - current;
  const hasGoal = s.goalWeight != null && s.goalWeight < s.startWeight;
  const totalToLose = hasGoal ? s.startWeight - s.goalWeight : null;
  const remaining = hasGoal ? Math.max(0, current - s.goalWeight) : null;
  const percent = hasGoal ? Math.max(0, Math.min(100, (lost / totalToLose) * 100)) : null;
  const days = Math.max(0, daysBetween(s.startDate, todayStr()));
  const span = daysBetween(s.startDate, last.date);
  const weeklyRate = span >= 7 ? lost / (span / 7) : null;

  const lastT = toTime(last.date);
  const weekAgo = weightAtOrBefore(pts, lastT - 7 * DAY);
  const monthAgo = weightAtOrBefore(pts, lastT - 30 * DAY);
  const lowest = pts.reduce((m, p) => (p.weight < m.weight ? p : m), pts[0]);
  const bmi = s.height ? current / Math.pow(s.height / 100, 2) : null;

  let neededWeekly = null;
  if (hasGoal && s.goalDate && remaining > 0) {
    const daysLeft = daysBetween(todayStr(), s.goalDate);
    if (daysLeft > 0) neededWeekly = remaining / (daysLeft / 7);
  }

  const maxLost = s.startWeight - lowest.weight;
  const milestones = computeMilestones(s);

  return {
    pts, last, current, lost, maxLost, milestones, hasGoal, remaining, percent, days, weeklyRate,
    streak: computeStreak(), forecast: computeForecast(pts, hasGoal ? s.goalWeight : null),
    weekChange: weekAgo ? current - weekAgo.weight : null,
    monthChange: monthAgo ? current - monthAgo.weight : null,
    lowest, bmi, neededWeekly, entriesCount: state.entries.length,
  };
}

// יעדי ביניים: כל X ק"ג מתחת למשקל ההתחלתי, עד היעד
function milestoneStep(s) {
  return s.milestoneStep == null ? 5 : s.milestoneStep;
}
function computeMilestones(s) {
  const step = milestoneStep(s);
  const list = [];
  if (!step) return list;
  const floor = s.goalWeight != null && s.goalWeight < s.startWeight ? s.goalWeight : s.startWeight - step * 6;
  for (let k = 1; k <= 60; k++) {
    const w = +(s.startWeight - step * k).toFixed(1);
    if (w <= floor + 0.05) break;
    list.push(w);
  }
  return list;
}

// רצף: כמה שבועות (ראשון עד שבת) ברצף יש לפחות שקילה אחת
function weekIndex(dateStr) {
  return Math.floor((Math.round(toTime(dateStr) / DAY) + 4) / 7);
}
function computeStreak() {
  const weeks = new Set(state.entries.map((e) => weekIndex(e.date)));
  let w = weekIndex(todayStr());
  if (!weeks.has(w)) w--; // השבוע עוד לא נגמר
  let n = 0;
  while (weeks.has(w)) { n++; w--; }
  return n;
}

// תחזית: קו ישר (רגרסיה) על השקילות של 4 השבועות האחרונים
function computeForecast(pts, goal) {
  const lastT = toTime(pts[pts.length - 1].date);
  let sample = pts.filter((p) => lastT - toTime(p.date) <= 28 * DAY);
  if (sample.length < 3) sample = pts;
  const spanDays = (lastT - toTime(sample[0].date)) / DAY;
  if (sample.length < 2 || spanDays < 7) return { status: 'early' };
  const xs = sample.map((p) => (toTime(p.date) - lastT) / DAY);
  const ys = sample.map((p) => p.weight);
  const mx = xs.reduce((a, b) => a + b) / xs.length;
  const my = ys.reduce((a, b) => a + b) / ys.length;
  let num = 0, den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  const slope = num / den; // ק"ג ליום
  const weekly = -slope * 7;
  if (goal == null) return { status: 'nogoal', weekly };
  const fitted = my - slope * mx; // הערך על הקו בתאריך השקילה האחרונה
  if (fitted <= goal) return { status: 'reached', weekly };
  if (slope >= -0.005) return { status: 'flat', weekly };
  const daysToGoal = (fitted - goal) / -slope;
  if (daysToGoal > 3 * 365) return { status: 'far', weekly };
  const d = new Date(lastT + daysToGoal * DAY);
  return { status: 'ok', weekly, date: d.toISOString().slice(0, 10) };
}

// השוואות מוחשיות
const COMPARISONS = [
  [1, 'שקית סוכר של קילו'],
  [2, 'שתי שקיות קמח של קילו'],
  [3, 'אבטיח קטן'],
  [4.5, 'שלושה בקבוקי מים של ליטר וחצי'],
  [5, 'שק תפוחי אדמה של 5 ק"ג'],
  [9, 'שישיית בקבוקי מים גדולים'],
  [10, 'שק אורז של 10 ק"ג'],
  [15, 'מזוודה מלאה'],
  [23, 'מזוודה גדולה עד המשקל המותר בטיסה'],
  [25, 'שק מלט'],
  [40, 'שני שקי מלט מלאים'],
];
function comparisonFor(kg) {
  let found = null;
  for (const c of COMPARISONS) if (kg >= c[0]) found = c[1];
  return found;
}

const QUOTES = [
  'כל שקילה היא צעד קדימה, גם כשהמספר לא זז.',
  'לא צריך להיות מושלם, צריך להתמיד.',
  'המגמה חשובה יותר מכל יום בודד.',
  'צעד קטן כל יום מצטבר לשינוי גדול.',
  'ההחלטה הכי טובה היום: להמשיך.',
  'מה שעשית אתמול הביא אותך עד הנה. מה שתעשה היום ייקח אותך הלאה.',
  'סבלנות היא חלק מהדרך.',
  'אתה כבר לא בנקודת ההתחלה, וזה הישג.',
  'הרגלים טובים נבנים לאט, ונשארים הרבה זמן.',
  'כל ארוחה היא הזדמנות חדשה לבחור נכון.',
];

/* ===== תצוגה: לוח בקרה ===== */
function renderDashboard() {
  const s = state.settings;
  const st = computeStats();

  // כותרת ראשית
  let main, sub;
  if (st.lost >= 0.05) {
    main = `ירדת ${fmtKg(st.lost)} ק"ג! 🎉`;
    sub = st.hasGoal && st.remaining === 0
      ? 'הגעת ליעד! כל הכבוד! 🏆'
      : `${st.days} ימים בדרך. ממשיכים ככה 💪`;
  } else if (st.entriesCount === 0) {
    main = 'בהצלחה בדרך! 🌱';
    sub = 'הזן את השקילה הראשונה כדי לראות את ההתקדמות.';
  } else if (st.lost > -0.05) {
    main = 'יציב ⚖️';
    sub = 'המשקל עדיין לא זז. סבלנות, הגוף לפעמים לוקח זמן.';
  } else {
    main = `${fmtKg(-st.lost)} ק"ג מעל ההתחלה`;
    sub = 'תנודות זה טבעי. מה שחשוב זה המגמה לאורך זמן. ממשיכים! 💪';
  }
  $('#hero-main').textContent = main;
  $('#hero-sub').textContent = sub;
  const cmp = st.lost >= 1 ? comparisonFor(st.lost) : null;
  $('#hero-compare').textContent = cmp ? `זה כמו ${cmp} שכבר לא צריך לסחוב 💪` : '';
  $('#hero-streak').textContent = st.streak >= 2 ? `🔥 ${st.streak} שבועות ברצף של מעקב` : '';

  // למה התחלתי
  $('#why-card').classList.toggle('hidden', !s.why);
  $('#why-text').textContent = s.why ? `"${s.why}"` : '';

  // תחזית
  const f = st.forecast;
  const rateTxt = f.weekly != null ? ` (קצב של כ-${fmtKg(Math.abs(f.weekly), 2)} ק"ג לשבוע)` : '';
  const ftext = {
    early: 'התחזית תופיע אחרי שבוע של שקילות.',
    nogoal: (f.weekly > 0.05 ? `בחודש האחרון ירדת בקצב של כ-${fmtKg(f.weekly, 2)} ק"ג לשבוע.` : 'המגמה בחודש האחרון יציבה.') + ' כדי לראות מתי תגיע ליעד, הגדר משקל יעד בהגדרות.',
    reached: 'לפי המגמה הגעת ליעד! 🏆',
    flat: 'המגמה בשבועות האחרונים יציבה. כשהמשקל יתחיל לרדת שוב, תופיע כאן תחזית.',
    far: 'בקצב הנוכחי היעד עוד רחוק. כל ירידה קטנה תקרב את התאריך.',
    ok: `בקצב הנוכחי${rateTxt} תגיע ליעד בערך ב-<b>${f.date ? fmtDate(f.date) : ''}</b>`,
  }[f.status];
  $('#forecast-text').innerHTML = ftext;

  // משפט עידוד מתחלף (אחד ליום)
  $('#quote').textContent = QUOTES[Math.floor(toTime(todayStr()) / DAY) % QUOTES.length];

  renderJourney(s, st);

  // כרטיסים
  $('#stat-current').textContent = `${fmtKg(st.current)}`;
  $('#stat-remaining').textContent = st.hasGoal ? fmtKg(st.remaining) : '—';
  $('#stat-percent').textContent = st.hasGoal ? `${Math.round(st.percent)}%` : '—';

  // בר התקדמות
  $('#progress-card').classList.toggle('hidden', !st.hasGoal);
  if (st.hasGoal) {
    $('#progress-start').textContent = `התחלה: ${fmtKg(s.startWeight)}`;
    $('#progress-goal').textContent = `יעד: ${fmtKg(s.goalWeight)}`;
    $('#progress-bar').style.width = `${st.percent}%`;
  }

  // רשימת נתונים
  const rows = [
    ['ימים מאז ההתחלה', `${st.days}`],
    ['מספר שקילות', `${st.entriesCount}`],
    ['קצב ממוצע', st.weeklyRate != null ? `${fmtKg(st.weeklyRate, 2)} ק"ג לשבוע` : 'יחושב אחרי שבוע'],
    ['שינוי בשבוע האחרון', st.weekChange != null ? fmtChange(st.weekChange) : '—'],
    ['שינוי בחודש האחרון', st.monthChange != null ? fmtChange(st.monthChange) : '—'],
    ['המשקל הנמוך ביותר', `${fmtKg(st.lowest.weight)} (${fmtDate(st.lowest.date)})`],
  ];
  if (st.neededWeekly != null) rows.push(['קצב נדרש לתאריך היעד', `${fmtKg(st.neededWeekly, 2)} ק"ג לשבוע`]);
  if (st.bmi != null) rows.push(['BMI', fmtKg(st.bmi)]);
  $('#stats-list').innerHTML = rows.map(([k, v]) => `<li><span>${k}</span><b>${v}</b></li>`).join('');

  $('#legend-goal').classList.toggle('hidden', !st.hasGoal);
  renderChart(st.pts, st.hasGoal ? s.goalWeight : null, st.milestones);
}

/* ===== מסלול הדרך ===== */
function renderJourney(s, st) {
  const el = $('#journey');
  const end = st.hasGoal ? s.goalWeight : (st.milestones.length ? st.milestones[st.milestones.length - 1] : null);
  $('#journey-card').classList.toggle('hidden', end == null);
  if (end == null) return;
  const total = s.startWeight - end;
  const pos = (w) => Math.max(0, Math.min(100, ((s.startWeight - w) / total) * 100));
  const stops = [{ w: s.startWeight, label: 'התחלה' }]
    .concat(st.milestones.filter((m) => m > end).map((m) => ({ w: m, label: fmtKg(m) })))
    .concat([{ w: end, label: st.hasGoal ? `🏁 ${fmtKg(end)}` : fmtKg(end) }]);
  // אם יש הרבה תחנות, מציגים תוויות רק לחלק מהן
  const every = Math.ceil(stops.length / 7);
  const curPos = pos(st.current);
  el.innerHTML =
    '<div class="journey-track"></div>' +
    `<div class="journey-fill" style="width:${pos(st.lowest.weight)}%"></div>` +
    stops.map((p, i) => {
      const done = st.lowest.weight <= p.w + 0.001;
      const showLabel = i === 0 || i === stops.length - 1 || i % every === 0;
      return `<div class="station ${done ? 'done' : ''}" style="right:${pos(p.w)}%"><div class="dot"></div>${showLabel ? `<div class="lbl">${p.label}</div>` : ''}</div>`;
    }).join('') +
    `<div class="journey-me" style="right:${curPos}%" title="אתה כאן: ${fmtKg(st.current)}">🚶</div>`;
}

/* ===== גרף (SVG, בלי ספריות חיצוניות) ===== */
function renderChart(pts, goal, milestones = []) {
  const W = 640, H = 300;
  const m = { top: 16, right: 16, bottom: 34, left: 44 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;

  const trend = trendSeries(pts);
  const values = pts.map((p) => p.weight);
  if (goal != null) values.push(goal);
  let minY = Math.min(...values), maxY = Math.max(...values);
  const pad = Math.max(1, (maxY - minY) * 0.1);
  minY = Math.floor(minY - pad); maxY = Math.ceil(maxY + pad);

  let t0 = toTime(pts[0].date), t1 = toTime(pts[pts.length - 1].date);
  if (t1 - t0 < DAY) t1 = t0 + 7 * DAY; // נקודה אחת: מציגים שבוע

  const x = (d) => m.left + ((toTime(d) - t0) / (t1 - t0)) * iw;
  const y = (w) => m.top + (1 - (w - minY) / (maxY - minY)) * ih;
  const line = (arr) => arr.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.weight).toFixed(1)}`).join(' ');

  // קווי רשת
  const step = niceStep((maxY - minY) / 5);
  let grid = '';
  for (let v = Math.ceil(minY / step) * step; v <= maxY; v += step) {
    grid += `<line class="grid" x1="${m.left}" x2="${W - m.right}" y1="${y(v)}" y2="${y(v)}"/>`;
    grid += `<text x="${m.left - 6}" y="${y(v) + 4}" text-anchor="end">${+v.toFixed(1)}</text>`;
  }

  // תוויות תאריך (עד 5)
  let xlabels = '';
  const nLabels = 5;
  for (let i = 0; i < nLabels; i++) {
    const t = t0 + ((t1 - t0) * i) / (nLabels - 1);
    const d = new Date(t);
    const label = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const anchor = i === 0 ? 'start' : i === nLabels - 1 ? 'end' : 'middle';
    xlabels += `<text x="${m.left + (iw * i) / (nLabels - 1)}" y="${H - 10}" text-anchor="${anchor}">${label}</text>`;
  }

  const goalLine = goal != null
    ? `<line x1="${m.left}" x2="${W - m.right}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--goal)" stroke-width="2" stroke-dasharray="6 4"/>`
    : '';

  const msLines = milestones
    .filter((w) => w > minY && w < maxY)
    .map((w) => `<line x1="${m.left}" x2="${W - m.right}" y1="${y(w)}" y2="${y(w)}" stroke="var(--goal)" stroke-width="1" stroke-dasharray="2 4" opacity=".6"/>`)
    .join('');

  const dots = pts.map((p) =>
    `<circle cx="${x(p.date)}" cy="${y(p.weight)}" r="${p.isStart ? 5 : 4}" fill="${p.isStart ? 'var(--card)' : 'var(--primary)'}" stroke="var(--primary)" stroke-width="2"><title>${fmtDate(p.date)}: ${fmtKg(p.weight)} ק"ג</title></circle>`
  ).join('');

  $('#chart').innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="גרף משקל">
      <g class="axis">${grid}${xlabels}</g>
      ${msLines}
      ${goalLine}
      ${pts.length > 1 ? `<path d="${line(trend)}" fill="none" stroke="var(--trend)" stroke-width="2.5" opacity=".8"/>` : ''}
      ${pts.length > 1 ? `<path d="${line(pts)}" fill="none" stroke="var(--primary)" stroke-width="1.5" opacity=".5"/>` : ''}
      ${dots}
    </svg>`;
}

function niceStep(raw) {
  const steps = [0.5, 1, 2, 5, 10, 20, 50];
  return steps.find((s) => s >= raw) || 100;
}

/* ===== הישגים ===== */
const ACHIEVEMENTS = [
  { id: 'first', icon: '🌱', name: 'יצאנו לדרך', desc: 'שקילה ראשונה', test: (c) => c.entries >= 1 },
  { id: 'kg1', icon: '🥉', name: 'ק"ג ראשון', desc: 'ירדת קילו אחד', test: (c) => c.lost >= 1 },
  { id: 'kg3', icon: '👟', name: '3 ק"ג', desc: 'ירדת 3 ק"ג', test: (c) => c.lost >= 3 },
  { id: 'kg5', icon: '🥈', name: '5 ק"ג', desc: 'ירדת 5 ק"ג', test: (c) => c.lost >= 5 },
  { id: 'kg10', icon: '🥇', name: '10 ק"ג', desc: 'ירדת 10 ק"ג', test: (c) => c.lost >= 10 },
  { id: 'kg15', icon: '💎', name: '15 ק"ג', desc: 'ירדת 15 ק"ג', test: (c) => c.lost >= 15 },
  { id: 'kg20', icon: '👑', name: '20 ק"ג', desc: 'ירדת 20 ק"ג', test: (c) => c.lost >= 20 },
  { id: 'pct5', icon: '📉', name: '5% פחות', desc: '5% ממשקל ההתחלה', test: (c) => c.pct >= 5 },
  { id: 'pct10', icon: '🚀', name: '10% פחות', desc: '10% ממשקל ההתחלה', test: (c) => c.pct >= 10 },
  { id: 'half', icon: '⛰️', name: 'חצי מהדרך', desc: 'עברת חצי מהדרך ליעד', test: (c) => c.goalPct >= 50 },
  { id: 'goal', icon: '🏆', name: 'הגעת ליעד!', desc: 'הגעת למשקל היעד', test: (c) => c.goalPct >= 100 },
  { id: 'days30', icon: '📅', name: 'חודש בדרך', desc: '30 יום מאז ההתחלה', test: (c) => c.days >= 30 && c.entries >= 2 },
  { id: 'days100', icon: '💯', name: '100 ימים', desc: '100 יום מאז ההתחלה', test: (c) => c.days >= 100 && c.entries >= 2 },
  { id: 'entries10', icon: '📝', name: 'מתמיד', desc: '10 שקילות', test: (c) => c.entries >= 10 },
  { id: 'entries50', icon: '📚', name: 'מתמיד מאוד', desc: '50 שקילות', test: (c) => c.entries >= 50 },
  { id: 'streak4', icon: '🔥', name: 'חודש ברצף', desc: '4 שבועות ברצף של שקילות', test: (c) => c.streak >= 4 },
  { id: 'streak12', icon: '⚡', name: 'שלושה חודשים ברצף', desc: '12 שבועות ברצף', test: (c) => c.streak >= 12 },
];

function achievementContext() {
  const st = computeStats();
  const s = state.settings;
  return {
    entries: st.entriesCount,
    lost: st.maxLost,
    pct: (st.maxLost / s.startWeight) * 100,
    goalPct: st.hasGoal ? (st.maxLost / (s.startWeight - s.goalWeight)) * 100 : 0,
    days: st.days,
    streak: st.streak,
  };
}

// מוסיף הישגים חדשים שהושגו. הישג שהושג נשאר, גם אם המשקל עלה אחר כך.
function syncAchievements() {
  const c = achievementContext();
  const fresh = [];
  for (const a of ACHIEVEMENTS) {
    if (!state.achieved[a.id] && a.test(c)) {
      state.achieved[a.id] = todayStr();
      fresh.push(a);
    }
  }
  if (fresh.length) saveData();
  return fresh;
}

function renderAchievements() {
  const got = ACHIEVEMENTS.filter((a) => state.achieved[a.id]).length;
  $('#ach-count').textContent = `(${got} מתוך ${ACHIEVEMENTS.length})`;
  $('#ach-grid').innerHTML = ACHIEVEMENTS.map((a) => {
    const d = state.achieved[a.id];
    return `<div class="ach ${d ? 'unlocked' : 'locked'}">
      <div class="icon">${a.icon}</div>
      <div class="name">${a.name}</div>
      <div class="desc">${a.desc}</div>
      ${d ? `<div class="desc">✔ ${fmtDate(d)}</div>` : ''}
    </div>`;
  }).join('');

  const s = state.settings;
  const ms = computeMilestones(s);
  const lowest = Math.min(...series().map((p) => p.weight));
  const items = ms.map((w) => [w, `יעד ביניים`]);
  if (s.goalWeight != null && s.goalWeight < s.startWeight) items.push([s.goalWeight, '🏁 יעד סופי']);
  $('#milestone-list').innerHTML = items.length
    ? items.map(([w, label]) => {
        const done = lowest <= w + 0.001;
        return `<li><span>${done ? '✅' : '⬜'} ${label}: ${fmtKg(w)} ק"ג</span><b>${done ? 'הושג' : `עוד ${fmtKg(lowest - w)} ק"ג`}</b></li>`;
      }).join('')
    : '<li class="muted">לא הוגדרו יעדי ביניים. אפשר להגדיר במסך ההגדרות.</li>';
}

/* ===== קונפטי ===== */
function confetti() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = $('#confetti');
  const ctx = cv.getContext('2d');
  cv.width = window.innerWidth;
  cv.height = window.innerHeight;
  const colors = ['#2e9e6b', '#5cc99a', '#3b6fd8', '#e0a020', '#e86f9a', '#8e6fe0'];
  const parts = Array.from({ length: 160 }, () => ({
    x: cv.width / 2 + (Math.random() - 0.5) * cv.width * 0.3,
    y: cv.height * 0.35,
    vx: (Math.random() - 0.5) * 14,
    vy: -Math.random() * 14 - 4,
    r: Math.random() * 6 + 4,
    a: Math.random() * Math.PI,
    va: (Math.random() - 0.5) * 0.3,
    c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  (function frame(now) {
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const p of parts) {
      p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a);
      ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2);
      ctx.restore();
    }
    if (now - start < 3000) requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, cv.width, cv.height);
  })(start);
}

/* ===== תצוגה: היסטוריה ===== */
function renderHistory() {
  const pts = series();
  const body = $('#history-body');
  const rows = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    const change = i > 0 ? fmtChange(p.weight - pts[i - 1].weight) : '';
    const actions = p.isStart
      ? '<span class="tag">התחלה</span>'
      : `<div class="actions">
           <button class="btn small" data-edit="${p.id}" title="עריכה">✏️</button>
           <button class="btn small" data-del="${p.id}" title="מחיקה">🗑️</button>
         </div>`;
    rows.push(`<tr>
      <td>${fmtDate(p.date)}</td>
      <td><b>${fmtKg(p.weight)}</b></td>
      <td>${change}</td>
      <td class="note">${p.isStart ? '' : escapeHtml(p.note || '')}</td>
      <td>${actions}</td>
    </tr>`);
  }
  body.innerHTML = rows.join('');
  $('#history-empty').classList.toggle('hidden', state.entries.length > 0);
}

/* ===== הגדרות ===== */
function readSettingsForm(form, errorEl) {
  const f = new FormData(form);
  const num = (k) => (f.get(k) === '' || f.get(k) == null ? null : Number(f.get(k)));
  const s = {
    startDate: f.get('startDate'),
    startWeight: num('startWeight'),
    goalWeight: num('goalWeight'),
    goalDate: f.get('goalDate') || null,
    height: num('height'),
    milestoneStep: f.has('milestoneStep') ? Number(f.get('milestoneStep')) : milestoneStep(state.settings || {}),
    why: f.has('why') ? String(f.get('why')).trim() : (state.settings && state.settings.why) || '',
  };
  let err = '';
  if (!s.startDate) err = 'צריך למלא תאריך התחלה';
  else if (s.startDate > todayStr()) err = 'תאריך ההתחלה לא יכול להיות בעתיד';
  else if (!(s.startWeight >= 20 && s.startWeight <= 400)) err = 'משקל התחלתי צריך להיות בין 20 ל-400 ק"ג';
  else if (s.goalWeight != null && !(s.goalWeight >= 20 && s.goalWeight < s.startWeight)) err = 'משקל היעד צריך להיות נמוך מהמשקל ההתחלתי';
  else if (s.goalDate && s.goalDate <= s.startDate) err = 'תאריך היעד צריך להיות אחרי תאריך ההתחלה';
  else if (s.height != null && !(s.height >= 100 && s.height <= 250)) err = 'גובה צריך להיות בין 100 ל-250 ס"מ';
  errorEl.textContent = err;
  return err ? null : s;
}

function fillSettingsForm(form, s) {
  form.startDate.value = s.startDate;
  form.startWeight.value = s.startWeight;
  form.goalWeight.value = s.goalWeight ?? '';
  form.goalDate.value = s.goalDate ?? '';
  form.height.value = s.height ?? '';
  form.milestoneStep.value = String(milestoneStep(s));
  form.why.value = s.why || '';
}

/* ===== חלון שקילה ===== */
function openEntry(entry) {
  const form = $('#entry-form');
  form.reset();
  $('#entry-error').textContent = '';
  $('#entry-title').textContent = entry ? 'עריכת שקילה' : 'שקילה חדשה';
  form.entryId.value = entry ? entry.id : '';
  form.date.value = entry ? entry.date : todayStr();
  form.weight.value = entry ? entry.weight : '';
  form.note.value = entry ? entry.note || '' : '';
  $('#entry-modal').classList.remove('hidden');
  setTimeout(() => form.weight.focus(), 50);
}
function closeEntry() {
  $('#entry-modal').classList.add('hidden');
}

function submitEntry(ev) {
  ev.preventDefault();
  const form = ev.target;
  const id = form.entryId.value;
  const date = form.date.value;
  const weight = Number(form.weight.value);
  const note = form.note.value.trim();
  const errEl = $('#entry-error');

  if (!date) return (errEl.textContent = 'צריך לבחור תאריך');
  if (date > todayStr()) return (errEl.textContent = 'אי אפשר להזין שקילה בתאריך עתידי');
  if (date < state.settings.startDate) return (errEl.textContent = 'התאריך לפני תחילת הדיאטה');
  if (!(weight >= 20 && weight <= 400)) return (errEl.textContent = 'משקל צריך להיות בין 20 ל-400 ק"ג');

  // בדיקת סבירות מול השקילה הקודמת
  const prevPts = series().filter((p) => p.id !== id && p.date <= date);
  const prev = prevPts[prevPts.length - 1];
  if (prev && Math.abs(weight - prev.weight) > 3) {
    const ok = confirm(`הפרש של ${fmtKg(Math.abs(weight - prev.weight))} ק"ג מהשקילה הקודמת (${fmtKg(prev.weight)}). בטוח שהמשקל נכון?`);
    if (!ok) return;
  }

  const prevLowest = Math.min(...series().map((p) => p.weight));
  const prevMilestones = computeMilestones(state.settings);
  if (id) {
    const e = state.entries.find((x) => x.id === id);
    Object.assign(e, { date, weight, note });
  } else {
    state.entries.push({ id: uid(), date, weight, note });
  }
  saveData();
  closeEntry();
  const fresh = syncAchievements();
  renderAll();

  const crossed = prevMilestones.filter((m) => prevLowest > m && weight <= m);
  if (fresh.length) {
    confetti();
    toast(`🏅 הישג חדש: ${fresh.map((a) => a.icon + ' ' + a.name).join(', ')}`);
  } else if (crossed.length) {
    confetti();
    toast(`🎯 הגעת ליעד ביניים: ${fmtKg(Math.min(...crossed))} ק"ג!`);
  } else if (!id) {
    if (state.settings.goalWeight != null && weight <= state.settings.goalWeight) toast('🏆 הגעת ליעד! כל הכבוד!');
    else if (weight < prevLowest) { confetti(); toast('🎉 שיא חדש! המשקל הנמוך ביותר עד עכשיו'); }
    else if (prev && weight < prev.weight) toast('👏 ירידה! ממשיכים ככה');
    else toast('נשמר ✔ תנודות זה טבעי, המגמה היא מה שחשוב');
  } else {
    toast('השקילה עודכנה ✔');
  }
}

/* ===== ניווט ===== */
function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  ['dashboard', 'achievements', 'history', 'settings'].forEach((n) => $(`#tab-${n}`).classList.toggle('hidden', n !== name));
  if (name === 'settings') {
    fillSettingsForm($('#settings-form'), state.settings);
    $('#settings-error').textContent = '';
  }
  window.scrollTo(0, 0);
}

function renderAll() {
  const hasSetup = !!state.settings;
  $('#setup-view').classList.toggle('hidden', hasSetup);
  $('#app-view').classList.toggle('hidden', !hasSetup);
  if (!hasSetup) return;
  syncAchievements();
  renderDashboard();
  renderAchievements();
  renderHistory();
}

/* ===== גיבוי ===== */
function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `weight-backup-${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function exportCsv() {
  const rows = [['תאריך', 'משקל', 'שינוי', 'הערה']];
  const pts = series();
  pts.forEach((p, i) => {
    const change = i > 0 ? (p.weight - pts[i - 1].weight).toFixed(1) : '';
    rows.push([fmtDate(p.date), p.weight.toFixed(1), change, p.isStart ? 'משקל התחלתי' : p.note || '']);
  });
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `weight-${todayStr()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const s = data.settings;
      if (!s || !s.startDate || typeof s.startWeight !== 'number' || !Array.isArray(data.entries)) throw new Error();
      const entries = data.entries
        .filter((e) => e && typeof e.date === 'string' && typeof e.weight === 'number')
        .map((e) => ({ id: e.id || uid(), date: e.date, weight: e.weight, note: String(e.note || '') }));
      if (!confirm(`לשחזר גיבוי עם ${entries.length} שקילות? הנתונים הנוכחיים יוחלפו.`)) return;
      state = { settings: s, entries, achieved: data.achieved && typeof data.achieved === 'object' ? data.achieved : {} };
      saveData();
      renderAll();
      showTab('dashboard');
      toast('הגיבוי שוחזר ✔');
    } catch (e) {
      alert('הקובץ לא תקין או שאינו גיבוי של האפליקציה.');
    }
  };
  reader.readAsText(file);
}

/* ===== אירועים ===== */
$('#setup-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const s = readSettingsForm(ev.target, $('#setup-error'));
  if (!s) return;
  state.settings = s;
  saveData();
  renderAll();
  showTab('dashboard');
});

$('#settings-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const s = readSettingsForm(ev.target, $('#settings-error'));
  if (!s) return;
  const early = state.entries.filter((e) => e.date < s.startDate).length;
  if (early && !confirm(`יש ${early} שקילות לפני תאריך ההתחלה החדש. הן יימחקו. להמשיך?`)) return;
  state.entries = state.entries.filter((e) => e.date >= s.startDate);
  state.settings = s;
  saveData();
  renderAll();
  toast('ההגדרות נשמרו ✔');
});

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
$('#open-entry').addEventListener('click', () => openEntry(null));
$('#entry-cancel').addEventListener('click', closeEntry);
$('#entry-modal').addEventListener('click', (ev) => { if (ev.target.id === 'entry-modal') closeEntry(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeEntry(); });
$('#entry-form').addEventListener('submit', submitEntry);

$('#history-body').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button');
  if (!btn) return;
  if (btn.dataset.edit) {
    openEntry(state.entries.find((e) => e.id === btn.dataset.edit));
  } else if (btn.dataset.del) {
    const e = state.entries.find((x) => x.id === btn.dataset.del);
    if (e && confirm(`למחוק את השקילה מ-${fmtDate(e.date)} (${fmtKg(e.weight)} ק"ג)?`)) {
      state.entries = state.entries.filter((x) => x.id !== e.id);
      saveData();
      renderAll();
    }
  }
});

$('#export-btn').addEventListener('click', exportData);
$('#csv-btn').addEventListener('click', exportCsv);
$('#import-file').addEventListener('change', (ev) => {
  if (ev.target.files[0]) importData(ev.target.files[0]);
  ev.target.value = '';
});
$('#reset-btn').addEventListener('click', () => {
  if (confirm('למחוק את כל הנתונים? אי אפשר לבטל את הפעולה.')) {
    localStorage.removeItem(STORAGE_KEY);
    state = emptyState();
    renderAll();
  }
});

/* ===== הפעלה ===== */
$('#setup-form').startDate.value = todayStr();
renderAll();
