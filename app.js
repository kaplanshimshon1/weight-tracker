'use strict';

/* ===== אחסון ===== */
const STORAGE_KEY = 'weight-tracker-v1';

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { settings: null, entries: [] };
    const data = JSON.parse(raw);
    return { settings: data.settings || null, entries: Array.isArray(data.entries) ? data.entries : [] };
  } catch (e) {
    return { settings: null, entries: [] };
  }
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

  return {
    pts, last, current, lost, hasGoal, remaining, percent, days, weeklyRate,
    weekChange: weekAgo ? current - weekAgo.weight : null,
    monthChange: monthAgo ? current - monthAgo.weight : null,
    lowest, bmi, neededWeekly, entriesCount: state.entries.length,
  };
}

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
  renderChart(st.pts, st.hasGoal ? s.goalWeight : null);
}

/* ===== גרף (SVG, בלי ספריות חיצוניות) ===== */
function renderChart(pts, goal) {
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

  const dots = pts.map((p) =>
    `<circle cx="${x(p.date)}" cy="${y(p.weight)}" r="${p.isStart ? 5 : 4}" fill="${p.isStart ? 'var(--card)' : 'var(--primary)'}" stroke="var(--primary)" stroke-width="2"><title>${fmtDate(p.date)}: ${fmtKg(p.weight)} ק"ג</title></circle>`
  ).join('');

  $('#chart').innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="גרף משקל">
      <g class="axis">${grid}${xlabels}</g>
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
  if (id) {
    const e = state.entries.find((x) => x.id === id);
    Object.assign(e, { date, weight, note });
  } else {
    state.entries.push({ id: uid(), date, weight, note });
  }
  saveData();
  closeEntry();
  renderAll();

  if (!id) {
    if (state.settings.goalWeight != null && weight <= state.settings.goalWeight) toast('🏆 הגעת ליעד! כל הכבוד!');
    else if (weight < prevLowest) toast('🎉 שיא חדש! המשקל הנמוך ביותר עד עכשיו');
    else if (prev && weight < prev.weight) toast('👏 ירידה! ממשיכים ככה');
    else toast('נשמר ✔ תנודות זה טבעי, המגמה היא מה שחשוב');
  } else {
    toast('השקילה עודכנה ✔');
  }
}

/* ===== ניווט ===== */
function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  ['dashboard', 'history', 'settings'].forEach((n) => $(`#tab-${n}`).classList.toggle('hidden', n !== name));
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
  renderDashboard();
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
      state = { settings: s, entries };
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
$('#import-file').addEventListener('change', (ev) => {
  if (ev.target.files[0]) importData(ev.target.files[0]);
  ev.target.value = '';
});
$('#reset-btn').addEventListener('click', () => {
  if (confirm('למחוק את כל הנתונים? אי אפשר לבטל את הפעולה.')) {
    localStorage.removeItem(STORAGE_KEY);
    state = { settings: null, entries: [] };
    renderAll();
  }
});

/* ===== הפעלה ===== */
$('#setup-form').startDate.value = todayStr();
renderAll();
