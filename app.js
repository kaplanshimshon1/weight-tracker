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
      daily: data.daily && typeof data.daily === 'object' ? data.daily : {},
      food: Array.isArray(data.food) ? data.food : [],
      activities: Array.isArray(data.activities) ? data.activities : [],
      dayRatings: data.dayRatings && typeof data.dayRatings === 'object' ? data.dayRatings : {},
      prefs: { ...defaultPrefs(), ...(data.prefs || {}) },
      deleted: data.deleted && typeof data.deleted === 'object' ? data.deleted : {},
      settingsUpdatedAt: data.settingsUpdatedAt || 0,
      prefsUpdatedAt: data.prefsUpdatedAt || 0,
    };
  } catch (e) {
    return emptyState();
  }
}

function emptyState() {
  return { settings: null, entries: [], achieved: {}, daily: {}, food: [], activities: [], dayRatings: {}, prefs: defaultPrefs(), deleted: {}, settingsUpdatedAt: 0, prefsUpdatedAt: 0 };
}

function defaultPrefs() {
  return {
    reminderDays: [0, 3],   // ראשון ורביעי (0=ראשון ... 5=שישי)
    reminderTime: '07:30',
    diaspora: false,
    trackWaist: false,
    trackWater: true,
    waterGoal: 8,
    activityGoal: 150,      // דקות פעילות בשבוע
    trackActivity: false,
    hideWeight: false,
    pinHash: null,
    theme: 'auto',          // light / dark / auto (מקומי, לא מסונכרן)
    accent: 'violet',
  };
}

// שמירה במכשיר בלבד
function saveLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}
// שמירה במכשיר + סנכרון לענן (אם מחובר)
function saveData() {
  saveLocal();
  if (typeof scheduleSync === 'function') scheduleSync();
}

let state = loadData();
// חד-פעמי: מעקב מים מופעל כברירת מחדל בעיצוב החדש
if (!state.prefs.waterOn2) { state.prefs.trackWater = true; state.prefs.waterOn2 = true; if (state.settings) state.prefsUpdatedAt = Date.now(); saveLocal(); }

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
// משקל מוחלט: מוסתר במצב "הסתר משקל"
function fmtW(n) {
  return state.prefs.hideWeight ? '•••' : fmtKg(n);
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
  if (st.hasGoal && st.lost >= 0.05 && st.remaining > 0) main = `${Math.round(st.percent)}% מהדרך ליעד שלך 🎉`;
  $('#hero-main').textContent = main;
  $('#hero-sub').textContent = sub;
  const cmp = st.lost >= 1 ? comparisonFor(st.lost) : null;
  $('#hero-compare').textContent = cmp ? `זה כמו ${cmp} שכבר לא צריך לסחוב` : '';

  // טבעת התקדמות
  const ringPct = st.hasGoal ? Math.max(0, Math.min(100, st.percent)) : Math.max(0, Math.min(100, st.lost * 10));
  const ring = $('#hero-ring');
  requestAnimationFrame(() => { ring.style.strokeDashoffset = (402.1 * (1 - ringPct / 100)).toFixed(1); });
  const big = Math.max(0, st.lost);
  countUp($('#hero-big'), big);
  $('#hero-unit').textContent = st.lost < -0.05 ? 'ק"ג מעל ההתחלה' : 'ק"ג ירדת';

  // צ'יפים
  const streak = $('#hero-streak');
  streak.classList.toggle('hidden', st.streak < 2);
  streak.innerHTML = `${ic('flame')} ${st.streak} שבועות ברצף`;
  streak.title = 'שבועות ברצף של שקילות';
  $('#hero-compare').classList.toggle('hidden', !cmp);
  const achN = ACHIEVEMENTS.filter((a) => state.achieved[a.id]).length;
  $('#ach-count-link').textContent = `${achN} מתוך ${ACHIEVEMENTS.length} הישגים`;
  $('#chart-goal-label').textContent = st.hasGoal ? (state.prefs.hideWeight ? 'יש יעד' : `יעד: ${fmtKg(s.goalWeight)}`) : '';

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
  $('#stat-current').textContent = fmtW(st.current);
  $('#stat-remaining').textContent = st.hasGoal ? fmtKg(st.remaining) : '—';
  $('#stat-week').textContent = st.weekChange != null ? `${st.weekChange > 0 ? '+' : ''}${fmtKg(st.weekChange)}` : '—';

  // רשימת נתונים
  const rows = [
    ['ימים מאז ההתחלה', `${st.days}`],
    ['מספר שקילות', `${st.entriesCount}`],
    ['קצב ממוצע', st.weeklyRate != null ? `${fmtKg(st.weeklyRate, 2)} ק"ג לשבוע` : 'יחושב אחרי שבוע'],
    ['שינוי בשבוע האחרון', st.weekChange != null ? fmtChange(st.weekChange) : '—'],
    ['שינוי בחודש האחרון', st.monthChange != null ? fmtChange(st.monthChange) : '—'],
    ['המשקל הנמוך ביותר', `${fmtW(st.lowest.weight)} (${fmtDate(st.lowest.date)})`],
  ];
  const waist = waistStats();
  if (waist) rows.push(['היקף מותניים', `${state.prefs.hideWeight ? '' : `${fmtKg(waist.last)} ס"מ `}${waist.change != null ? fmtChange(waist.change) : ''}`]);
  if (st.neededWeekly != null) rows.push(['קצב נדרש לתאריך היעד', `${fmtKg(st.neededWeekly, 2)} ק"ג לשבוע`]);
  if (st.bmi != null && !state.prefs.hideWeight) rows.push(['BMI', fmtKg(st.bmi)]);
  const hb = $('#hide-toggle');
  hb.classList.remove('hidden');
  hb.innerHTML = ic(state.prefs.hideWeight ? 'eyeOff' : 'eye');
  renderHabits();
  renderReminderBanner();
  $('#stats-list').innerHTML = rows.map(([k, v]) => `<li><span>${k}</span><b>${v}</b></li>`).join('');

  $('#legend-goal').classList.toggle('hidden', !st.hasGoal);
  renderChart(st.pts, st.hasGoal ? s.goalWeight : null, st.milestones);
}

// ספירה מונפשת של מספר
function countUp(el, to) {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  const t0 = performance.now(), dur = 900;
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmtKg(from + (to - from) * e);
    if (k < 1) requestAnimationFrame(step);
  };
  if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) el.textContent = fmtKg(to);
  else requestAnimationFrame(step);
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
    .concat(st.milestones.filter((m) => m > end && (s.startWeight - m) / total < 0.9).map((m) => ({ w: m, label: state.prefs.hideWeight ? `-${fmtKg(s.startWeight - m, 0)}` : fmtKg(m) })))
    .concat([{ w: end, label: st.hasGoal ? `🏁 ${state.prefs.hideWeight ? '' : fmtKg(end)}` : fmtW(end) }]);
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
    `<div class="journey-me" style="right:${curPos}%" title="אתה כאן">🚶</div>`;
}

/* ===== גרף (SVG, בלי ספריות חיצוניות) ===== */
let chartRange = 90;
// קו חלק (Catmull-Rom → Bezier)
function smoothPath(P) {
  if (P.length < 2) return '';
  let d = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

function renderChart(allPts, goal, milestones = []) {
  const W = 640, H = 300;
  const m = { top: 16, right: 16, bottom: 34, left: 44 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;

  const allTrend = trendSeries(allPts);
  let pts = allPts, trend = allTrend;
  if (chartRange) {
    const from = toTime(todayStr()) - chartRange * DAY;
    const keep = (p) => toTime(p.date) >= from;
    if (allPts.filter(keep).length >= 1) { pts = allPts.filter(keep); trend = allTrend.filter(keep); }
  }

  const values = pts.map((p) => p.weight);
  if (goal != null) values.push(goal);
  let minY = Math.min(...values), maxY = Math.max(...values);
  const pad = Math.max(1, (maxY - minY) * 0.1);
  minY = Math.floor(minY - pad); maxY = Math.ceil(maxY + pad);

  let t0 = toTime(pts[0].date), t1 = toTime(pts[pts.length - 1].date);
  if (t1 - t0 < DAY) t1 = t0 + 7 * DAY; // נקודה אחת: מציגים שבוע

  const x = (d) => m.left + ((toTime(d) - t0) / (t1 - t0)) * iw;
  const y = (w) => m.top + (1 - (w - minY) / (maxY - minY)) * ih;
  const xy = (arr) => arr.map((p) => [x(p.date), y(p.weight)]);

  // קווי רשת
  const step = niceStep((maxY - minY) / 5);
  let grid = '';
  for (let v = Math.ceil(minY / step) * step; v <= maxY; v += step) {
    grid += `<line class="grid" x1="${m.left}" x2="${W - m.right}" y1="${y(v)}" y2="${y(v)}"/>`;
    if (!state.prefs.hideWeight) grid += `<text x="${m.left - 6}" y="${y(v) + 4}" text-anchor="end">${+v.toFixed(1)}</text>`;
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

  const goalLine = goal != null && goal >= minY
    ? `<line x1="${m.left}" x2="${W - m.right}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--goal)" stroke-width="2" stroke-dasharray="6 4"/>`
    : '';
  const msLines = milestones
    .filter((w) => w > minY && w < maxY)
    .map((w) => `<line x1="${m.left}" x2="${W - m.right}" y1="${y(w)}" y2="${y(w)}" stroke="var(--goal)" stroke-width="1" stroke-dasharray="2 4" opacity=".5"/>`)
    .join('');

  const P = xy(pts);
  const actual = smoothPath(P);
  const area = P.length > 1 ? `${actual} L${P[P.length - 1][0].toFixed(1)},${m.top + ih} L${P[0][0].toFixed(1)},${m.top + ih} Z` : '';
  const last = P[P.length - 1];
  const dots = pts.length <= 40
    ? pts.map((p, i) => `<circle cx="${P[i][0]}" cy="${P[i][1]}" r="${p.isStart ? 4.5 : 3.5}" fill="${p.isStart ? 'var(--card)' : 'var(--p)'}" stroke="var(--p)" stroke-width="2"/>`).join('')
    : '';

  const el = $('#chart');
  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="גרף משקל">
      <defs><linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--p)" stop-opacity=".28"/><stop offset="1" stop-color="var(--p)" stop-opacity="0"/>
      </linearGradient></defs>
      <g class="axis">${grid}${xlabels}</g>
      ${msLines}${goalLine}
      ${area ? `<path d="${area}" fill="url(#chart-fill)"/>` : ''}
      ${trend.length > 1 ? `<path d="${smoothPath(xy(trend))}" fill="none" stroke="var(--p3)" stroke-width="2" stroke-dasharray="5 4"/>` : ''}
      ${P.length > 1 ? `<path d="${actual}" fill="none" stroke="var(--p)" stroke-width="3" stroke-linecap="round"/>` : ''}
      ${dots}
      <circle cx="${last[0]}" cy="${last[1]}" r="7" fill="var(--p)" stroke="var(--card)" stroke-width="3"/>
      <g id="chart-hover" style="display:none"><line y1="${m.top}" y2="${m.top + ih}" stroke="var(--muted)" stroke-dasharray="3 3"/><circle r="6" fill="var(--card)" stroke="var(--p)" stroke-width="3"/></g>
    </svg><div class="chart-tip hidden"></div>`;

  // חיווי בנגיעה / ריחוף
  const svg = el.querySelector('svg'), tip = el.querySelector('.chart-tip'), hov = el.querySelector('#chart-hover');
  const show = (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) / r.width) * W;
    let bi = 0;
    P.forEach((q, i) => { if (Math.abs(q[0] - vx) < Math.abs(P[bi][0] - vx)) bi = i; });
    const [px, py] = P[bi];
    hov.style.display = '';
    hov.querySelector('line').setAttribute('x1', px); hov.querySelector('line').setAttribute('x2', px);
    hov.querySelector('circle').setAttribute('cx', px); hov.querySelector('circle').setAttribute('cy', py);
    const p = pts[bi];
    const prev = pts[bi - 1];
    const dd = prev ? p.weight - prev.weight : 0;
    const w = state.prefs.hideWeight ? (prev ? `${dd < 0 ? '▼' : '▲'} ${fmtKg(Math.abs(dd))}` : 'התחלה') : `${fmtKg(p.weight)} ק"ג`;
    tip.textContent = `${fmtDate(p.date)} · ${w}`;
    tip.classList.remove('hidden');
    tip.style.left = `${Math.min(Math.max((px / W) * r.width, 60), r.width - 60)}px`;
    tip.style.top = `${(py / H) * r.height}px`;
  };
  const hide = () => { hov.style.display = 'none'; tip.classList.add('hidden'); };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', hide);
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
    ...(typeof journalContext === 'function' ? journalContext() : {}),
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

// קטגוריות, צבעים ומדדי התקדמות להישגים
const ACH_CATS = [
  { id: 'weight', name: 'ירידה במשקל', emoji: '⚖️', ids: ['kg1', 'kg3', 'kg5', 'kg10', 'kg15', 'kg20', 'pct5', 'pct10', 'half', 'goal'] },
  { id: 'habit', name: 'התמדה', emoji: '🔥', ids: ['first', 'days30', 'days100', 'entries10', 'entries50', 'streak4', 'streak12'] },
  { id: 'food', name: 'יומן אוכל', emoji: '🍽️', ids: ['food1', 'food7'] },
  { id: 'act', name: 'פעילות', emoji: '💪', ids: ['act1', 'act10', 'walk600', 'stairs100', 'stairs500', 'weights10', 'weekgoal'] },
];
const ACH_GOALS = {
  first: ['entries', 1], kg1: ['lost', 1], kg3: ['lost', 3], kg5: ['lost', 5], kg10: ['lost', 10], kg15: ['lost', 15], kg20: ['lost', 20],
  pct5: ['pct', 5], pct10: ['pct', 10], half: ['goalPct', 50], goal: ['goalPct', 100],
  days30: ['days', 30], days100: ['days', 100], entries10: ['entries', 10], entries50: ['entries', 50], streak4: ['streak', 4], streak12: ['streak', 12],
  food1: ['foodEntries', 1], food7: ['foodDays', 7], act1: ['activities', 1], act10: ['activities', 10],
  walk600: ['walkMinutes', 600], stairs100: ['floors', 100], stairs500: ['floors', 500], weights10: ['weightSessions', 10],
};
const ACH_UNITS = {
  lost: (n) => `${fmtKg(n)} ק"ג`, pct: (n) => `${fmtKg(n)}%`, goalPct: (n) => `${Math.ceil(n)}% מהדרך`, days: (n) => `${Math.ceil(n)} ימים`,
  entries: (n) => `${Math.ceil(n)} שקילות`, streak: (n) => `${Math.ceil(n)} שבועות`, foodEntries: (n) => `${Math.ceil(n)} רישומים`,
  foodDays: (n) => `${Math.ceil(n)} ימי תיעוד`, activities: (n) => `${Math.ceil(n)} פעילויות`, walkMinutes: (n) => `${Math.ceil(n)} דק' הליכה`,
  floors: (n) => `${Math.ceil(n)} קומות`, weightSessions: (n) => `${Math.ceil(n)} אימונים`,
};
const LEVELS = ['מתחיל', 'בדרך', 'מתמיד', 'חזק', 'אלוף', 'מקצוען', 'אגדה'];
const LEVEL_SIZE = 4;

function achProgress(a, c) {
  if (state.achieved[a.id]) return { frac: 1, left: '' };
  const g = ACH_GOALS[a.id];
  if (!g) return { frac: 0, left: '' };
  const [key, target] = g;
  const v = Math.max(0, Number(c[key]) || 0);
  return { frac: Math.min(0.99, v / target), left: `עוד ${ACH_UNITS[key](target - v)}` };
}
const achCat = (id) => ACH_CATS.find((k) => k.ids.includes(id)) || ACH_CATS[1];

function achLevel() {
  const got = ACHIEVEMENTS.filter((a) => state.achieved[a.id]).length;
  const lvl = Math.min(LEVELS.length - 1, Math.floor(got / LEVEL_SIZE));
  return { got, lvl, inLvl: got - lvl * LEVEL_SIZE, isMax: lvl === LEVELS.length - 1 };
}
function nextAchievements(c, n) {
  return ACHIEVEMENTS.filter((a) => !state.achieved[a.id] && ACH_GOALS[a.id])
    .map((a) => ({ a, ...achProgress(a, c) }))
    .filter((x) => x.frac > 0)
    .sort((x, y) => y.frac - x.frac)
    .slice(0, n);
}

// כרטיס ההישגים במסך הבית
function renderHomeAch(c) {
  const { got, lvl, inLvl, isMax } = achLevel();
  $('#ah-level').textContent = `רמה ${lvl + 1} · ${LEVELS[lvl]} · ${got}/${ACHIEVEMENTS.length}`;
  const frac = got / ACHIEVEMENTS.length;
  requestAnimationFrame(() => { $('#ah-ring').style.strokeDashoffset = (201.1 * (1 - Math.max(frac, 0.03))).toFixed(1); });
  const nx = nextAchievements(c, 1)[0];
  $('#ah-next').textContent = nx ? `הבא: ${nx.a.name} · ${nx.left}` : (isMax ? 'הגעת לרמה הגבוהה ביותר! 👑' : `עוד ${LEVEL_SIZE - inLvl} הישגים לרמה הבאה`);
  const recent = ACHIEVEMENTS.filter((a) => state.achieved[a.id])
    .map((a, i) => ({ a, d: state.achieved[a.id], i }))
    .sort((x, y) => (y.d > x.d ? 1 : y.d < x.d ? -1 : y.i - x.i))
    .slice(0, 5);
  $('#ah-medals').innerHTML = recent.length
    ? recent.map(({ a }) => `<span class="medal xs cat-${achCat(a.id).id}" title="${a.name}"><span class="emo">${a.icon}</span></span>`).join('')
    : '<small class="muted">ההישג הראשון מחכה לך 🌱</small>';
}

function renderAchievements() {
  const c = achievementContext();
  renderHomeAch(c);
  const { got, lvl, inLvl, isMax } = achLevel();
  $('#ach-level').textContent = `רמה ${lvl + 1} · ${LEVELS[lvl]}`;
  $('#ach-count').textContent = `אספת ${got} מתוך ${ACHIEVEMENTS.length} הישגים`;
  requestAnimationFrame(() => { $('#ach-level-bar').style.width = `${isMax ? 100 : (inLvl / LEVEL_SIZE) * 100}%`; });
  const toNext = LEVEL_SIZE - inLvl;
  $('#ach-level-next').textContent = inLvl === 0 && got > 0 && !isMax ? `עלית לרמה ${lvl + 1}! 🎉 עוד ${LEVEL_SIZE} הישגים לרמה ${lvl + 2} · ${LEVELS[lvl + 1]}` : isMax ? 'הגעת לרמה הגבוהה ביותר! 👑' : `עוד ${toNext === 1 ? 'הישג אחד' : `${toNext} הישגים`} לרמה ${lvl + 2} · ${LEVELS[lvl + 1]}`;
  $('#ach-cats').innerHTML = ACH_CATS.map((k) => {
    const n = k.ids.filter((id) => state.achieved[id]).length;
    return `<span class="th-cat cat-${k.id}">${k.emoji} ${n}/${k.ids.length}</span>`;
  }).join('');

  // הבא בתור: ההישגים הכי קרובים
  const next = nextAchievements(c, 3);
  $('#ach-next-card').classList.toggle('hidden', !next.length);
  $('#ach-next').innerHTML = next.map(({ a, frac, left }) => `
    <div class="next-row cat-${achCat(a.id).id}">
      <span class="medal sm"><span class="emo">${a.icon}</span></span>
      <div class="next-body">
        <div class="row-between"><b>${a.name}</b><small class="muted">${Math.round(frac * 100)}%</small></div>
        <div class="b-prog"><i style="width:${frac * 100}%"></i></div>
        <small class="muted">${left}</small>
      </div>
    </div>`).join('');

  // לוח המדליות לפי קטגוריות
  $('#ach-grid').innerHTML = ACH_CATS.map((k) => {
    const list = k.ids.map((id) => ACHIEVEMENTS.find((a) => a.id === id)).filter(Boolean);
    const n = list.filter((a) => state.achieved[a.id]).length;
    return `<section class="card ach-cat cat-${k.id}">
      <div class="cat-head"><span class="cat-emo">${k.emoji}</span><h3>${k.name}</h3><span class="cat-count">${n}/${list.length}</span></div>
      <div class="badge-grid">${list.map((a) => {
        const d = state.achieved[a.id];
        const pr = achProgress(a, c);
        return `<button type="button" class="badge ${d ? 'unlocked' : 'locked'}" data-ach="${a.id}">
          <span class="medal"><span class="emo">${a.icon}</span>${d ? '' : `<span class="lock">${ic('lock')}</span>`}</span>
          <b>${a.name}</b>
          ${d ? `<small class="b-date">${fmtDate(d)}</small>`
              : `<span class="b-prog"><i style="width:${pr.frac * 100}%"></i></span>`}
        </button>`;
      }).join('')}</div>
    </section>`;
  }).join('');

  // יעדי ביניים: מסלול
  const s = state.settings;
  const ms = computeMilestones(s);
  const lowest = Math.min(...series().map((p) => p.weight));
  const items = ms.map((w) => [w, 'יעד ביניים', false]);
  if (s.goalWeight != null && s.goalWeight < s.startWeight) items.push([s.goalWeight, 'היעד הסופי', true]);
  let nextMarked = false;
  $('#milestone-list').innerHTML = items.length
    ? items.map(([w, label, isGoal]) => {
        const done = lowest <= w + 0.001;
        const isNext = !done && !nextMarked;
        if (isNext) nextMarked = true;
        const wTxt = state.prefs.hideWeight ? `מינוס ${fmtKg(s.startWeight - w)} ק"ג` : `${fmtKg(w)} ק"ג`;
        const status = done ? 'הושג! 🎉' : `עוד ${fmtKg(lowest - w)} ק"ג`;
        return `<div class="ms-item ${done ? 'done' : ''} ${isNext ? 'next' : ''} ${isGoal ? 'goal' : ''}">
          <span class="ms-dot">${done ? ic('check') : isGoal ? '🏁' : ''}</span>
          <div class="ms-body"><b>${wTxt}</b><small>${isNext ? 'הבא בתור · ' : ''}${label}</small></div>
          <span class="ms-status">${status}</span>
        </div>`;
      }).join('')
    : '<p class="muted">לא הוגדרו יעדי ביניים. אפשר להגדיר במסך ההגדרות.</p>';
}

$('#ach-grid').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-ach]');
  if (!b) return;
  const a = ACHIEVEMENTS.find((x) => x.id === b.dataset.ach);
  const d = state.achieved[a.id];
  b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
  if (d) { confetti(); toast(`${a.icon} ${a.name}: ${a.desc}. הושג ב-${fmtDate(d)}`); }
  else {
    const pr = achProgress(a, achievementContext());
    toast(`🔒 ${a.name}: ${a.desc}${pr.left ? ` · ${pr.left}` : ''}`);
  }
});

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
      <td><b>${fmtW(p.weight)}</b></td>
      <td>${change}</td>
      <td class="col-waist">${p.waist ? fmtKg(p.waist) : ''}</td>
      <td class="note">${p.isStart ? '' : escapeHtml(p.note || '')}</td>
      <td>${actions}</td>
    </tr>`);
  }
  body.innerHTML = rows.join('');
  document.querySelectorAll('.col-waist').forEach((el) => el.classList.toggle('hidden', !state.prefs.trackWaist));
  $('#history-empty').classList.toggle('hidden', state.entries.length > 0);
}

/* ===== הגדרות ===== */
function readSettingsForm(form, errorEl) {
  const f = new FormData(form);
  const num = (k) => (f.get(k) === '' || f.get(k) == null ? null : Number(f.get(k)));
  const s = {
    name: f.has('name') ? String(f.get('name')).trim().slice(0, 20) : (state.settings && state.settings.name) || '',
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
  form.name.value = s.name || '';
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
  form.waist.value = entry && entry.waist ? entry.waist : '';
  if (!entry && !state.prefs.hideWeight) {
    const pts = series();
    if (pts.length) form.weight.value = pts[pts.length - 1].weight.toFixed(1);
  }
  $('#waist-label').classList.toggle('hidden', !state.prefs.trackWaist);
  syncDatePills();
  updateEntryDelta();
  $('#entry-modal').classList.remove('hidden');
  buzz();
}
function buzz() { try { navigator.vibrate && navigator.vibrate(10); } catch (e) {} }
function shiftDate(dateStr, n) { return new Date(toTime(dateStr) + n * DAY).toISOString().slice(0, 10); }
function syncDatePills() {
  const form = $('#entry-form');
  const d = form.date.value, t = todayStr();
  const which = d === t ? '0' : d === shiftDate(t, -1) ? '-1' : 'other';
  document.querySelectorAll('#date-pills button').forEach((b) => b.classList.toggle('on', b.dataset.day === which));
  form.date.classList.toggle('hidden', which !== 'other');
}
function updateEntryDelta() {
  const form = $('#entry-form');
  const el = $('#entry-delta');
  const w = Number(form.weight.value);
  const id = form.entryId.value, date = form.date.value || todayStr();
  const prevPts = series().filter((p) => p.id !== id && p.date <= date);
  const prev = prevPts[prevPts.length - 1];
  if (!(w >= 20 && w <= 400) || !prev) { el.classList.add('hidden'); return; }
  const d = w - prev.weight;
  const lowest = Math.min(...series().filter((p) => p.id !== id).map((p) => p.weight));
  let txt = Math.abs(d) < 0.05 ? 'כמו בשקילה הקודמת' : `${d < 0 ? '▼' : '▲'} ${fmtKg(Math.abs(d))} מהשקילה הקודמת`;
  if (w < lowest - 0.001) txt += ' · שיא חדש! 🎉';
  el.textContent = txt;
  el.classList.toggle('up', d > 0.04);
  el.classList.remove('hidden');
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
  const waist = form.waist.value === '' ? null : Number(form.waist.value);
  const errEl = $('#entry-error');

  if (!date) return (errEl.textContent = 'צריך לבחור תאריך');
  if (date > todayStr()) return (errEl.textContent = 'אי אפשר להזין שקילה בתאריך עתידי');
  if (date < state.settings.startDate) return (errEl.textContent = 'התאריך לפני תחילת הדיאטה');
  if (!(weight >= 20 && weight <= 400)) return (errEl.textContent = 'משקל צריך להיות בין 20 ל-400 ק"ג');
  if (waist != null && !(waist >= 40 && waist <= 250)) return (errEl.textContent = 'היקף מותניים צריך להיות בין 40 ל-250 ס"מ');

  // בדיקת סבירות מול השקילה הקודמת
  const prevPts = series().filter((p) => p.id !== id && p.date <= date);
  const prev = prevPts[prevPts.length - 1];
  if (prev && Math.abs(weight - prev.weight) > 3) {
    const ok = confirm(`הפרש של ${fmtKg(Math.abs(weight - prev.weight))} ק"ג מהשקילה הקודמת (${fmtW(prev.weight)}). בטוח שהמשקל נכון?`);
    if (!ok) return;
  }

  const prevLowest = Math.min(...series().map((p) => p.weight));
  const prevMilestones = computeMilestones(state.settings);
  if (id) {
    const e = state.entries.find((x) => x.id === id);
    Object.assign(e, { date, weight, note, waist, updatedAt: Date.now() });
  } else {
    state.entries.push({ id: uid(), date, weight, note, waist, updatedAt: Date.now() });
  }
  saveData();
  closeEntry();
  buzz();
  const fresh = syncAchievements();
  renderAll();

  const crossed = prevMilestones.filter((m) => prevLowest > m && weight <= m);
  if (fresh.length) {
    confetti();
    toast(`🏅 הישג חדש: ${fresh.map((a) => a.icon + ' ' + a.name).join(', ')}`);
  } else if (crossed.length) {
    confetti();
    toast(`🎯 הגעת ליעד ביניים: ${fmtW(Math.min(...crossed))} ק"ג!`);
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
const TAB_TITLES = { journal: 'יומן', progress: 'התקדמות', achievements: 'הישגים', group: 'הקבוצה שלי', settings: 'הגדרות' };
let currentTab = 'dashboard';
function greeting() {
  const h = new Date().getHours();
  const g = h >= 5 && h < 12 ? 'בוקר טוב' : h >= 12 && h < 17 ? 'צהריים טובים' : h >= 17 && h < 21 ? 'ערב טוב' : 'לילה טוב';
  const name = state.settings && state.settings.name;
  return name ? `${g}, <span class="nw">${escapeHtml(name)} 👋</span>` : `${g} 👋`;
}
function renderTitle() {
  const name = currentTab;
  if (name === 'dashboard') $('#page-title').innerHTML = greeting();
  else $('#page-title').textContent = TAB_TITLES[name];
  const sub = {
    dashboard: new Date().toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }),
    journal: 'אוכל, פעילות ותחושה',
    progress: 'מה עובד בשבילך',
    achievements: 'כל מה שהשגת עד עכשיו',
    group: 'מי מוביל השבוע? 🏁',
    settings: 'יעדים, מראה וגיבוי',
  }[name];
  $('#page-sub').textContent = sub;
}
function showTab(name) {
  currentTab = name;
  const navName = name === 'achievements' ? 'progress' : name;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === navName));
  ['dashboard', 'journal', 'progress', 'achievements', 'group', 'settings'].forEach((n) => {
    const v = $(`#tab-${n}`);
    v.classList.toggle('hidden', n !== name);
    if (n === name) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); }
  });
  renderTitle();
  if (name === 'group' && typeof fetchGroups === 'function' && isSignedIn() && Date.now() - lastGroupsFetch > 30 * 1000) fetchGroups();
  if (name === 'settings') {
    fillSettingsForm($('#settings-form'), state.settings);
    $('#settings-error').textContent = '';
    renderPrefs();
  }
  window.scrollTo(0, 0);
}

function renderAll() {
  const locked = isLocked();
  $('#lock-view').classList.toggle('hidden', !locked);
  const hasSetup = !!state.settings;
  $('#setup-view').classList.toggle('hidden', hasSetup || locked);
  $('#app-view').classList.toggle('hidden', !hasSetup || locked);
  const syncCard = $('#sync-card');
  const slot = hasSetup ? $('#settings-sync-slot') : $('#setup-sync-slot');
  if (syncCard && syncCard.parentElement !== slot) slot.appendChild(syncCard);
  $('#hide-toggle').classList.toggle('hidden', !hasSetup || locked);
  $('#settings-btn').classList.toggle('hidden', !hasSetup || locked);
  if (!hasSetup || locked) { $('#page-title').textContent = locked ? 'מעקב משקל' : 'ברוך הבא 👋'; $('#page-sub').textContent = locked ? 'האפליקציה נעולה' : 'בוא נגדיר את הדרך שלך'; return; }
  renderTitle();
  syncAchievements();
  renderDashboard();
  renderAchievements();
  renderHistory();
  if (typeof renderJournal === 'function') { renderJournal(); renderProgress(); }
  if (typeof renderGroups === 'function') renderGroups();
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
  const rows = [['תאריך', 'משקל', 'שינוי', 'היקף מותניים', 'הערה']];
  const pts = series();
  pts.forEach((p, i) => {
    const change = i > 0 ? (p.weight - pts[i - 1].weight).toFixed(1) : '';
    rows.push([fmtDate(p.date), p.weight.toFixed(1), change, p.waist || '', p.isStart ? 'משקל התחלתי' : p.note || '']);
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
        .map((e) => ({ id: e.id || uid(), date: e.date, weight: e.weight, note: String(e.note || ''), waist: typeof e.waist === 'number' ? e.waist : null, updatedAt: Date.now() }));
      if (!confirm(`לשחזר גיבוי עם ${entries.length} שקילות? הנתונים הנוכחיים יוחלפו.`)) return;
      // שקילות שקיימות עכשיו ולא נמצאות בגיבוי נמחקות (גם בענן)
      const deleted = { ...state.deleted };
      const keep = new Set(entries.map((e) => e.id));
      state.entries.forEach((e) => { if (!keep.has(e.id)) deleted[e.id] = Date.now(); });
      state = {
        settings: s,
        settingsUpdatedAt: Date.now(),
        prefsUpdatedAt: Date.now(),
        deleted,
        entries,
        achieved: data.achieved && typeof data.achieved === 'object' ? data.achieved : {},
        daily: data.daily && typeof data.daily === 'object' ? data.daily : {},
        food: Array.isArray(data.food) ? data.food : [],
        activities: Array.isArray(data.activities) ? data.activities : [],
        dayRatings: data.dayRatings && typeof data.dayRatings === 'object' ? data.dayRatings : {},
        // הקוד הנוכחי נשמר (לא נדרס מהגיבוי)
        prefs: { ...defaultPrefs(), ...(data.prefs || {}), pinHash: state.prefs.pinHash },
      };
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

/* ===== שבת וחגים ===== */
const hebFmt = new Intl.DateTimeFormat('en-u-ca-hebrew', { day: 'numeric', month: 'long', timeZone: 'UTC' });
// ימים טובים (ארץ ישראל), ובחו"ל גם יום טוב שני
const YOM_TOV = { Tishri: [1, 2, 10, 15, 22], Nisan: [15, 21], Sivan: [6] };
const YOM_TOV_DIASPORA = { Tishri: [16, 23], Nisan: [16, 22], Sivan: [7] };

function holidayCheck(dateStr) {
  const parts = hebFmt.formatToParts(new Date(toTime(dateStr)));
  const day = Number(parts.find((p) => p.type === 'day').value);
  const month = parts.find((p) => p.type === 'month').value;
  if ((YOM_TOV[month] || []).includes(day)) return true;
  if (state.prefs.diaspora && (YOM_TOV_DIASPORA[month] || []).includes(day)) return true;
  return false;
}
function dayOfWeek(dateStr) {
  return new Date(toTime(dateStr)).getUTCDay(); // 0=ראשון, 6=שבת
}
function isRestDay(dateStr) {
  return dayOfWeek(dateStr) === 6 || holidayCheck(dateStr);
}

/* ===== תזכורות ===== */
const DAY_NAMES = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];

function renderReminderBanner() {
  const today = todayStr();
  const banner = $('#reminder-banner');
  let text = '';
  if (!isRestDay(today)) {
    const hasToday = state.entries.some((e) => e.date === today);
    const lastDate = state.entries.reduce((m, e) => (e.date > m ? e.date : m), state.settings.startDate);
    const gap = daysBetween(lastDate, today);
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (!hasToday && state.prefs.reminderDays.includes(dayOfWeek(today)) && hhmm >= state.prefs.reminderTime) {
      text = '⏰ היום יום שקילה! הכי מדויק לשקול בבוקר, לפני האוכל.';
    } else if (!hasToday && gap >= 10) {
      text = `⏰ עברו ${gap} ימים מאז השקילה האחרונה. מה המצב?`;
    }
  }
  $('#reminder-text').textContent = text;
  banner.classList.toggle('hidden', !text);
}

function renderPrefs() {
  const pr = state.prefs;
  $('#reminder-days').innerHTML = DAY_NAMES.map((n, i) =>
    `<button type="button" data-day="${i}" class="${pr.reminderDays.includes(i) ? 'on' : ''}" ${i === 6 ? 'disabled title="שבת"' : ''}>${n}</button>`
  ).join('');
  $('#reminder-time').value = pr.reminderTime;
  $('#diaspora').checked = pr.diaspora;
  $('#track-waist').checked = pr.trackWaist;
  $('#track-water').checked = pr.trackWater;
  $('#water-goal').value = pr.waterGoal;
  $('#water-goal-label').classList.toggle('hidden', !pr.trackWater);
  $('#activity-goal').value = pr.activityGoal;
  $('#hide-weight').checked = pr.hideWeight;
  applyTheme();
  $('#pin-status').textContent = pr.pinHash ? '✔ מוגדר קוד נעילה.' : 'לא מוגדר קוד נעילה.';
  $('#pin-set').textContent = pr.pinHash ? 'שנה קוד' : 'הגדר קוד';
  $('#pin-remove').classList.toggle('hidden', !pr.pinHash);
  $('#pin-lock').classList.toggle('hidden', !pr.pinHash);
  renderInstall();
}

function savePrefs(changes) {
  Object.assign(state.prefs, changes);
  if (Object.keys(changes).some((k) => !['pinHash', 'hideWeight', 'theme', 'accent'].includes(k))) state.prefsUpdatedAt = Date.now();
  saveData();
  renderPrefs();
  renderAll();
}

// קובץ יומן (ics) עם תזכורת חוזרת, בלי שבתות וחגים
function exportIcs() {
  const pr = state.prefs;
  const days = pr.reminderDays.filter((d) => d !== 6);
  if (!days.length) return alert('צריך לבחור לפחות יום אחד.');
  const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR'];
  const [hh, mm] = pr.reminderTime.split(':');
  const ymd = (d) => d.replace(/-/g, '');
  // היום הראשון שמתאים
  let first = todayStr();
  while (!days.includes(dayOfWeek(first))) first = new Date(toTime(first) + DAY).toISOString().slice(0, 10);
  const until = new Date(toTime(first) + 730 * DAY).toISOString().slice(0, 10);
  const exdates = [];
  for (let t = toTime(first); t <= toTime(until); t += DAY) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (days.includes(dayOfWeek(d)) && holidayCheck(d)) exdates.push(`${ymd(d)}T${hh}${mm}00`);
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//weight-tracker//HE', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:weight-reminder-${Date.now()}@weight-tracker`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${ymd(first)}T${hh}${mm}00`,
    'DURATION:PT5M',
    `RRULE:FREQ=WEEKLY;BYDAY=${days.map((d) => BYDAY[d]).join(',')};UNTIL=${ymd(until)}T235959`,
    ...exdates.map((x) => `EXDATE:${x}`),
    'SUMMARY:⚖️ זמן לשקילה',
    'DESCRIPTION:להיכנס לאפליקציית מעקב המשקל ולהזין שקילה',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:זמן לשקילה', 'TRIGGER:PT0M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'weight-reminders.ics';
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`נוצר קובץ יומן לשנתיים, בלי ${exdates.length} ימי חג. פתח אותו כדי להוסיף ליומן.`);
}

/* ===== מדדים נוספים ===== */
function todayLog() {
  return { water: 0, ...(state.daily[todayStr()] || {}) };
}
function updateToday(changes) {
  const t = todayStr();
  const cur = todayLog();
  const next = {
    ...cur,
    water: Math.max(0, Math.min(30, cur.water + (changes.water || 0))),
    u: Date.now(),
  };
  state.daily[t] = next;
  saveData();
  renderHabits();
  if (changes.water > 0 && next.water === state.prefs.waterGoal) toast('💧 הגעת ליעד המים של היום!');
}

function renderHabits() {
  const pr = state.prefs;
  $('#water-row').classList.toggle('hidden', !pr.trackWater);
  if (typeof renderTodaySummary === 'function') renderTodaySummary();
  const log = todayLog();
  $('#water-count').textContent = `${log.water} / ${pr.waterGoal} כוסות`;
  setDayRing('water', pr.trackWater ? log.water / pr.waterGoal : 0, 257.6);
  $('#ring-water').parentNode.querySelector('.dr-bg.water').style.display = pr.trackWater ? '' : 'none';
  $('#ring-water').style.display = pr.trackWater ? '' : 'none';

  // סיכום 7 הימים האחרונים
  const week = [];
  for (let i = 0; i < 7; i++) week.push(new Date(toTime(todayStr()) - i * DAY).toISOString().slice(0, 10));
  const logs = week.map((d) => state.daily[d]).filter(Boolean);
  const parts = [];
  if (pr.trackWater && logs.length) parts.push(`ממוצע מים: ${fmtKg(logs.reduce((a, l) => a + l.water, 0) / logs.length)} כוסות ביום`);

}

function setDayRing(name, frac, len) {
  const el = $(`#ring-${name}`);
  const f = Math.max(0, Math.min(1, frac || 0));
  requestAnimationFrame(() => { el.style.strokeDashoffset = (len * (1 - f)).toFixed(1); });
}

/* ===== מראה: ערכת צבעים וצבע מבטא ===== */
function applyTheme() {
  const pr = state.prefs;
  const root = document.documentElement;
  const dark = pr.theme === 'dark' || ((!pr.theme || pr.theme === 'auto') && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.accent = pr.accent || 'violet';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || (dark ? '#0c0e16' : '#f4f5fa');
  document.querySelectorAll('#theme-pick button').forEach((b) => b.classList.toggle('on', b.dataset.theme === (pr.theme || 'auto')));
  document.querySelectorAll('#accent-pick button').forEach((b) => {
    const on = b.dataset.accent === (pr.accent || 'violet');
    b.classList.toggle('on', on);
    b.innerHTML = on ? ic('check') : '';
  });
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if ((state.prefs.theme || 'auto') === 'auto') { applyTheme(); renderAll(); } });

function waistStats() {
  if (!state.prefs.trackWaist) return null;
  const w = state.entries.filter((e) => e.waist).sort((a, b) => toTime(a.date) - toTime(b.date));
  if (!w.length) return null;
  return { last: w[w.length - 1].waist, change: w.length > 1 ? w[w.length - 1].waist - w[0].waist : null };
}

/* ===== נעילה בקוד ===== */
let unlocked = false;
function hashPin(pin) {
  let h = 2166136261;
  for (const c of 'weight-tracker:' + pin) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16);
}
function isLocked() {
  return !!state.prefs.pinHash && !unlocked;
}

/* ===== התקנה כאפליקציה (PWA) ===== */
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  renderInstall();
});
function renderInstall() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  let help = '';
  if (standalone) help = '✔ האפליקציה מותקנת.';
  else if (location.protocol === 'file:') help = 'כדי להתקין כאפליקציה בטלפון, צריך לפתוח את האפליקציה מכתובת אינטרנט (למשל GitHub Pages). כשהיא נפתחת מקובץ במחשב, אי אפשר להתקין אותה.';
  else if (installPrompt) help = 'לחץ על הכפתור כדי להוסיף אייקון למסך הבית. האפליקציה תעבוד גם בלי אינטרנט.';
  else if (isIos) help = 'באייפון: לחץ על כפתור השיתוף ⬆️ בספארי, ואז "הוסף למסך הבית".';
  else help = 'בתפריט הדפדפן (⋮) בחר "התקן אפליקציה" או "הוסף למסך הבית".';
  $('#install-btn').classList.toggle('hidden', !installPrompt || standalone);
  $('#install-help').textContent = help;
}

/* ===== אירועים ===== */
$('#setup-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const s = readSettingsForm(ev.target, $('#setup-error'));
  if (!s) return;
  state.settings = s;
  state.settingsUpdatedAt = Date.now();
  saveData();
  renderAll();
  showTab(localStorage.getItem('weight-tracker-pending-join') ? 'group' : 'dashboard');
});

$('#settings-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const s = readSettingsForm(ev.target, $('#settings-error'));
  if (!s) return;
  const early = state.entries.filter((e) => e.date < s.startDate).length;
  if (early && !confirm(`יש ${early} שקילות לפני תאריך ההתחלה החדש. הן יימחקו. להמשיך?`)) return;
  state.entries.filter((e) => e.date < s.startDate).forEach((e) => (state.deleted[e.id] = Date.now()));
  state.entries = state.entries.filter((e) => e.date >= s.startDate);
  state.settings = s;
  state.settingsUpdatedAt = Date.now();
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
    if (e && confirm(`למחוק את השקילה מ-${fmtDate(e.date)} (${fmtW(e.weight)} ק"ג)?`)) {
      state.entries = state.entries.filter((x) => x.id !== e.id);
      state.deleted[e.id] = Date.now();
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
$('#reset-btn').addEventListener('click', async () => {
  if (!confirm('למחוק את כל הנתונים? אי אפשר לבטל את הפעולה.')) return;
  if (typeof isSignedIn === 'function' && isSignedIn()) {
    if (confirm('למחוק גם את הנתונים בענן?\n\nאישור = למחוק גם מהענן (מכל המכשירים)\nביטול = למחוק רק מהמכשיר הזה ולהתנתק')) {
      try { if (typeof deleteGroupData === 'function') await deleteGroupData(); await deleteCloudData(); } catch (e) { return alert('לא הצלחתי למחוק מהענן. בדוק את החיבור לאינטרנט ונסה שוב.'); }
    }
    await signOut(true);
  }
  localStorage.removeItem(STORAGE_KEY);
  state = emptyState();
  renderAll();
  toast('כל הנתונים נמחקו מהמכשיר.');
});

// תזכורות ומדדים
$('#reminder-days').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-day]');
  if (!b || b.disabled) return;
  const d = Number(b.dataset.day);
  const days = state.prefs.reminderDays.includes(d)
    ? state.prefs.reminderDays.filter((x) => x !== d)
    : [...state.prefs.reminderDays, d].sort();
  savePrefs({ reminderDays: days });
});
$('#reminder-time').addEventListener('change', (ev) => ev.target.value && savePrefs({ reminderTime: ev.target.value }));
$('#diaspora').addEventListener('change', (ev) => savePrefs({ diaspora: ev.target.checked }));
$('#ics-btn').addEventListener('click', exportIcs);
$('#track-waist').addEventListener('change', (ev) => savePrefs({ trackWaist: ev.target.checked }));
$('#track-water').addEventListener('change', (ev) => savePrefs({ trackWater: ev.target.checked }));
$('#activity-goal').addEventListener('change', (ev) => {
  const n = Math.round(Number(ev.target.value));
  if (n >= 10 && n <= 2000) savePrefs({ activityGoal: n });
  else renderPrefs();
});
$('#water-goal').addEventListener('change', (ev) => {
  const n = Math.round(Number(ev.target.value));
  if (n >= 1 && n <= 20) savePrefs({ waterGoal: n });
  else renderPrefs();
});
$('#habits-card').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.water) updateToday({ water: Number(b.dataset.water) });
});
$('#reminder-btn').addEventListener('click', () => openEntry(null));
document.querySelectorAll('[data-tab-link]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tabLink)));
$('#chart-range').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-range]');
  if (!b) return;
  chartRange = Number(b.dataset.range);
  document.querySelectorAll('#chart-range button').forEach((x) => x.classList.toggle('on', x === b));
  const st = computeStats();
  renderChart(st.pts, st.hasGoal ? state.settings.goalWeight : null, st.milestones);
});
$('#theme-pick').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-theme]');
  if (b) savePrefs({ theme: b.dataset.theme });
});
$('#accent-pick').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-accent]');
  if (b) savePrefs({ accent: b.dataset.accent });
});
$('#date-pills').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-day]');
  if (!b) return;
  const form = $('#entry-form');
  if (b.dataset.day === 'other') {
    document.querySelectorAll('#date-pills button').forEach((x) => x.classList.toggle('on', x === b));
    form.date.classList.remove('hidden');
    try { form.date.showPicker(); } catch (e) { form.date.focus(); }
    return;
  }
  form.date.value = shiftDate(todayStr(), Number(b.dataset.day));
  syncDatePills();
  updateEntryDelta();
});
$('#entry-form').date.addEventListener('change', updateEntryDelta);
$('#entry-form').weight.addEventListener('input', updateEntryDelta);
document.querySelectorAll('.step-btn').forEach((b) => b.addEventListener('click', () => {
  const inp = $('#entry-form').weight;
  const cur = Number(inp.value) || 0;
  inp.value = (Math.round((cur + Number(b.dataset.step)) * 10) / 10).toFixed(1);
  updateEntryDelta();
  buzz();
}));

// פרטיות
$('#hide-weight').addEventListener('change', (ev) => savePrefs({ hideWeight: ev.target.checked }));
$('#hide-toggle').addEventListener('click', () => {
  state.prefs.hideWeight = !state.prefs.hideWeight;
  saveData();
  renderAll();
});
$('#pin-set').addEventListener('click', () => {
  const pin = prompt('בחר קוד של 4 עד 8 ספרות:');
  if (pin == null) return;
  if (!/^\d{4,8}$/.test(pin)) return alert('הקוד צריך להיות 4 עד 8 ספרות.');
  if (prompt('הקלד את הקוד שוב לאישור:') !== pin) return alert('הקודים לא תואמים. הקוד לא נשמר.');
  unlocked = true;
  savePrefs({ pinHash: hashPin(pin) });
  toast('🔒 הקוד נשמר. מעכשיו האפליקציה תבקש אותו בכל פתיחה.');
});
$('#pin-remove').addEventListener('click', () => {
  if (confirm('להסיר את קוד הנעילה?')) savePrefs({ pinHash: null });
});
$('#pin-lock').addEventListener('click', () => {
  unlocked = false;
  renderAll();
});
$('#lock-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const input = ev.target.pin;
  if (hashPin(input.value) === state.prefs.pinHash) {
    unlocked = true;
    input.value = '';
    $('#lock-error').textContent = '';
    renderAll();
  } else {
    $('#lock-error').textContent = 'קוד שגוי';
    input.value = '';
    input.focus();
  }
});
$('#forgot-pin').addEventListener('click', () => {
  alert('אין דרך לשחזר את הקוד. האפשרות היחידה היא למחוק את הנתונים מהמכשיר ולהתחיל מחדש. אם הנתונים מסונכרנים לענן, אפשר להחזיר אותם אחר כך: נכנסים שוב עם המייל. אפשר גם לשחזר מקובץ גיבוי.');
  if (confirm('למחוק את כל הנתונים ולהתחיל מחדש?') && confirm('בטוח? אי אפשר לבטל את הפעולה.')) {
    localStorage.removeItem(STORAGE_KEY);
    // גם יוצאים מהחשבון: כדי לקבל את הנתונים מהענן צריך להיכנס שוב עם המייל
    if (typeof signOut === 'function') signOut(true);
    state = emptyState();
    unlocked = false;
    renderAll();
  }
});
$('#install-btn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  renderInstall();
});

// רענון התזכורת כשחוזרים לאפליקציה
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.settings && !isLocked()) {
    renderReminderBanner();
    renderHabits();
  }
});

$('#sync-indicator').addEventListener('click', () => showTab('settings'));
$('#settings-btn').addEventListener('click', () => showTab('settings'));
