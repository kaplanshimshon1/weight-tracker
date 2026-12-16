'use strict';

/* =====================================================================
   יומן אוכל ופעילות גופנית, תובנות והתקדמות.
   ===================================================================== */

const MEALS = [
  ['breakfast', '🌅', 'בוקר'],
  ['lunch', '☀️', 'צהריים'],
  ['dinner', '🌙', 'ערב'],
  ['snack', '🍎', 'ביניים'],
];
const FOOD_TAGS = [
  ['sweet', '🍰', 'מתוק'],
  ['fried', '🍟', 'מטוגן'],
  ['carbs', '🍞', 'פחמימות'],
  ['veg', '🥗', 'ירקות'],
  ['protein', '🍗', 'חלבון'],
  ['shabbat', '🕯️', 'סעודת שבת/חג'],
  ['event', '🎉', 'שמחה/אירוע'],
  ['out', '🍽️', 'אוכל בחוץ'],
  ['late', '🌙', 'אכילה מאוחרת'],
];
const RATINGS = { 1: ['😊', 'טוב'], 2: ['😐', 'בינוני'], 3: ['😕', 'חריגה'] };
const ACT_TYPES = {
  walk: { icon: '🚶', ic: 'walk', name: 'הליכה' },
  stairs: { icon: '🪜', ic: 'stairs', name: 'עליית מדרגות' },
  weights: { icon: '🏋️', ic: 'dumbbell', name: 'משקולות' },
  general: { icon: '🏃', ic: 'act', name: 'פעילות כללית' },
};
const DEFAULT_EXERCISES = ['לחיצת חזה', 'סקוואט', 'דדליפט', 'כפיפת מרפקים', 'לחיצת כתפיים', 'חתירה'];
const AZRIELI_FLOORS = 49;
const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

let journalDate = null;   // היום שמוצג ביומן
let selectedMeal = null;
let selectedTags = new Set();
let selectedExercise = null;

const tagInfo = (id) => FOOD_TAGS.find((t) => t[0] === id) || [id, '🏷️', id];
const addDays = (d, n) => new Date(toTime(d) + n * DAY).toISOString().slice(0, 10);
const weekStartOf = (idx) => new Date((idx * 7 - 4) * DAY).toISOString().slice(0, 10);
const round1 = (n) => Math.round(n * 10) / 10;

/* ---------- נתונים ---------- */
// דקות שנרשמו בגרסה הקודמת (+10/+30) הופכות לפעילות כללית. מזהה קבוע, כדי שלא ייווצרו כפילויות בין מכשירים.
function migrateLegacyActivity() {
  let changed = false;
  for (const [date, v] of Object.entries(state.daily || {})) {
    if (!v || !(v.activity > 0)) continue;
    const id = 'legacy-' + date;
    if (state.deleted[id] || state.activities.some((a) => a.id === id)) continue;
    state.activities.push({ id, date, type: 'general', minutes: v.activity, note: '', updatedAt: 1 });
    changed = true;
  }
  if (changed) saveLocal();
}

const foodOn = (d) => state.food.filter((f) => f.date === d);
const calOf = (f) => (Number(f.cal) > 0 ? Math.round(Number(f.cal)) : 0);
const dayCalories = (d) => foodOn(d).reduce((s, f) => s + calOf(f), 0);
const fmtCal = (n) => `${Math.round(n).toLocaleString('he-IL')} קל׳`;
const normFood = (t) => t.trim().replace(/\s+/g, ' ').toLowerCase();
// הקלוריות האחרונות שנרשמו לאותו מאכל בדיוק (כדי למלא אוטומטית)
function lastCaloriesFor(text) {
  const key = normFood(text);
  if (!key) return 0;
  let best = null;
  for (const f of state.food) if (calOf(f) && normFood(f.text) === key && (!best || (f.updatedAt || 0) > (best.updatedAt || 0))) best = f;
  return best ? calOf(best) : 0;
}
const activitiesOn = (d) => state.activities.filter((a) => a.date === d);
const ratingOn = (d) => (state.dayRatings[d] && state.dayRatings[d].r) || 0;

function activityMinutes(a) {
  return Number(a.minutes) || 0;
}
function maxWeight(a, name) {
  return Math.max(0, ...(a.exercises || []).filter((e) => e.name === name).map((e) => Number(e.weight) || 0));
}
function weekMinutes(idx) {
  return state.activities.filter((a) => weekIndex(a.date) === idx).reduce((s, a) => s + activityMinutes(a), 0);
}

function journalContext() {
  const acts = state.activities;
  const sum = (type, field) => acts.filter((a) => a.type === type).reduce((s, a) => s + (Number(a[field]) || 0), 0);
  const weeks = new Set(acts.map((a) => weekIndex(a.date)));
  return {
    foodEntries: state.food.length,
    foodDays: new Set(state.food.map((f) => f.date)).size,
    activities: acts.length,
    walkMinutes: sum('walk', 'minutes'),
    floors: sum('stairs', 'floors'),
    weightSessions: acts.filter((a) => a.type === 'weights').length,
    weekGoal: [...weeks].some((w) => weekMinutes(w) >= state.prefs.activityGoal),
  };
}

ACHIEVEMENTS.push(
  { id: 'food1', icon: '🍽️', name: 'התחלתי יומן', desc: 'רשמת מה אכלת', test: (c) => c.foodEntries >= 1 },
  { id: 'food7', icon: '📓', name: '7 ימי תיעוד', desc: 'תיעדת אוכל ב-7 ימים', test: (c) => c.foodDays >= 7 },
  { id: 'act1', icon: '👟', name: 'פעילות ראשונה', desc: 'רשמת פעילות גופנית', test: (c) => c.activities >= 1 },
  { id: 'act10', icon: '🏃', name: '10 פעילויות', desc: '10 פעילויות גופניות', test: (c) => c.activities >= 10 },
  { id: 'walk600', icon: '🚶', name: '10 שעות הליכה', desc: 'סך הכל 10 שעות הליכה', test: (c) => c.walkMinutes >= 600 },
  { id: 'stairs100', icon: '🪜', name: '100 קומות', desc: 'עלית 100 קומות', test: (c) => c.floors >= 100 },
  { id: 'stairs500', icon: '🏙️', name: '500 קומות', desc: 'עלית 500 קומות', test: (c) => c.floors >= 500 },
  { id: 'weights10', icon: '🏋️', name: '10 אימוני כוח', desc: '10 אימונים עם משקולות', test: (c) => c.weightSessions >= 10 },
  { id: 'weekgoal', icon: '🎯', name: 'יעד שבועי', desc: 'הגעת ליעד הפעילות השבועי', test: (c) => c.weekGoal },
);

function celebrateNewAchievements() {
  const fresh = syncAchievements();
  if (fresh.length) {
    confetti();
    toast(`🏅 הישג חדש: ${fresh.map((a) => a.icon + ' ' + a.name).join(', ')}`);
  }
  return fresh.length > 0;
}

/* ---------- כרטיס "היום" בבית ---------- */
function renderTodaySummary() {
  const t = todayStr();
  const nFood = foodOn(t).length;
  const calT = dayCalories(t);
  $('#today-food').textContent = nFood ? `${nFood} ${nFood === 1 ? 'פריט' : 'פריטים'}${calT ? ` · ${fmtCal(calT)}` : ' היום'}` : 'מה אכלתי היום?';
  const acts = activitiesOn(t);
  const mins = acts.reduce((s, a) => s + activityMinutes(a), 0);
  const r = ratingOn(t);
  $('#today-rating').textContent = r ? RATINGS[r][0] : '';
  const goal = state.prefs.activityGoal;
  // טבעות היום: ארוחות עיקריות, מים (ב-renderHabits), פעילות מול היעד היומי
  const mains = new Set(foodOn(t).map((f) => f.meal).filter((m) => m !== 'snack'));
  setDayRing('food', nFood ? Math.max(mains.size, 1) / 3 : 0, 351.9);
  setDayRing('act', mins / Math.max(1, Math.round(goal / 7)), 163.4);
  const wm = weekMinutes(weekIndex(t));
  $('#today-activity').textContent = `${mins ? `היום ${mins} דק'` : 'היום: עוד לא'} · שבוע ${wm}/${goal}${wm >= goal ? ' ✔' : ''}`;
}

/* ---------- יומן ---------- */
function dayTitle(d) {
  const t = todayStr();
  if (d === t) return 'היום';
  if (d === addDays(t, -1)) return 'אתמול';
  return `יום ${WEEKDAYS[dayOfWeek(d)]}`;
}

function defaultMeal() {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 21 ? 'dinner' : 'snack';
}

function renderJournal() {
  if (!journalDate) journalDate = todayStr();
  if (!selectedMeal) selectedMeal = defaultMeal();
  const d = journalDate;
  $('#day-title').textContent = dayTitle(d);
  $('#day-sub').textContent = `יום ${WEEKDAYS[dayOfWeek(d)]} · ${fmtDate(d)}${isRestDay(d) ? ' · 🕯️' : ''}`;
  $('#day-next').disabled = d >= todayStr();
  $('#day-prev').disabled = !!state.settings && d <= state.settings.startDate;

  // דירוג
  const r = ratingOn(d);
  document.querySelectorAll('[data-rate]').forEach((b) => b.classList.toggle('on', Number(b.dataset.rate) === r));

  // רשימת אוכל לפי ארוחות
  const items = foodOn(d);
  const calTotal = items.reduce((s, f) => s + calOf(f), 0);
  $('#food-count').innerHTML = calTotal
    ? `סה״כ <b class="cal-total">${fmtCal(calTotal)}</b>`
    : (items.length ? `${items.length} ${items.length === 1 ? 'פריט' : 'פריטים'}` : '');
  $('#food-list').innerHTML = items.length
    ? MEALS.map(([id, , name]) => {
        const list = items.filter((f) => f.meal === id);
        if (!list.length) return '';
        return `<div class="meal-group"><div class="meal-title">${name}</div>${list.map((f) => `
          <div class="food-item">
            <span>${escapeHtml(f.text)}${calOf(f) ? ` <span class="cal">(${fmtCal(calOf(f))})</span>` : ''}</span>
            <button class="del-x" data-del-food="${f.id}" aria-label="מחיקה">${ic('x')}</button>
          </div>`).join('')}</div>`;
      }).join('')
    : '<p class="food-empty">עוד לא נרשם כלום ביום הזה.</p>';

  $('#meal-pick').innerHTML = MEALS.map(([id, , name]) =>
    `<button type="button" class="${id === selectedMeal ? 'on' : ''}" data-meal="${id}">${name}</button>`).join('');
  $('#tag-pick').innerHTML = FOOD_TAGS.map(([id, , name]) =>
    `<button type="button" class="chip small ${selectedTags.has(id) ? 'on' : ''}" data-tag="${id}">${name}</button>`).join('');
  $('#tags-toggle').classList.toggle('has', selectedTags.size > 0);

  // פעילויות
  const acts = activitiesOn(d);
  $('#activity-list').innerHTML = acts.length
    ? acts.map((a) => `
      <div class="act-item">
        <span class="act-icon">${ic(ACT_TYPES[a.type].ic)}</span>
        <div class="act-body"><b>${ACT_TYPES[a.type].name}</b><span class="muted small-text">${escapeHtml(activitySummary(a))}</span></div>
        <div class="actions">
          <button class="btn small" data-edit-act="${a.id}" title="עריכה">✏️</button>
          <button class="btn small" data-del-act="${a.id}" title="מחיקה">🗑️</button>
        </div>
      </div>`).join('')
    : '<p class="muted small-text">עוד לא נרשמה פעילות ביום הזה.</p>';

  renderExerciseList();
}

function activitySummary(a) {
  const p = [];
  if (a.type === 'walk') {
    p.push(`${a.minutes} דק'`);
    if (a.km) p.push(`${fmtKg(a.km)} ק"מ`);
    if (a.steps) p.push(`${Number(a.steps).toLocaleString('he-IL')} צעדים`);
  } else if (a.type === 'stairs') {
    p.push(`${a.floors} קומות`);
    if (a.minutes) p.push(`${a.minutes} דק'`);
  } else if (a.type === 'weights') {
    (a.exercises || []).forEach((e) => p.push(`${e.name} ${e.sets}×${e.reps}${e.weight ? ` · ${fmtKg(e.weight)} ק"ג` : ''}`));
    if (a.minutes) p.push(`${a.minutes} דק'`);
  } else {
    p.push(`${a.minutes} דק'`);
  }
  if (a.note) p.push(a.note);
  return p.join(' · ');
}

function exerciseNames() {
  const count = new Map();
  for (const a of state.activities) for (const e of a.exercises || []) count.set(e.name, (count.get(e.name) || 0) + 1);
  const used = [...count.entries()].sort((x, y) => y[1] - x[1]).map((x) => x[0]);
  return [...new Set([...used, ...DEFAULT_EXERCISES])];
}
function renderExerciseList() {
  $('#exercise-list').innerHTML = exerciseNames().map((n) => `<option value="${escapeHtml(n)}">`).join('');
}

function goToJournal(section) {
  journalDate = todayStr();
  showTab('journal');
  renderJournal();
  if (section === 'food') setTimeout(() => $('#food-form').text.focus(), 50);
  if (section === 'activity') $('#activity-card').scrollIntoView({ behavior: 'smooth' });
}

/* ---------- חלון פעילות ---------- */
function exRow(e = {}) {
  return `<div class="ex-row">
    <input type="text" list="exercise-list" class="ex-name" placeholder="תרגיל" value="${escapeHtml(e.name || '')}">
    <input type="number" class="ex-sets" min="1" max="20" inputmode="numeric" placeholder="סטים" value="${e.sets || ''}">
    <input type="number" class="ex-reps" min="1" max="100" inputmode="numeric" placeholder="חזרות" value="${e.reps || ''}">
    <input type="number" class="ex-weight" min="0" max="500" step="0.5" inputmode="decimal" placeholder='ק"ג' value="${e.weight || ''}">
    <button type="button" class="icon-btn ex-del" title="הסר">✕</button>
  </div>`;
}

function openActivity(type, act) {
  const f = $('#act-form');
  f.reset();
  $('#act-error').textContent = '';
  f.actId.value = act ? act.id : '';
  f.type.value = type;
  f.date.value = act ? act.date : journalDate || todayStr();
  $('#act-title').textContent = `${ACT_TYPES[type].icon} ${act ? 'עריכת ' : ''}${ACT_TYPES[type].name}`;
  document.querySelectorAll('.act-fields').forEach((el) => el.classList.toggle('hidden', el.dataset.for !== type));
  if (type === 'walk' && act) { f.walkMinutes.value = act.minutes || ''; f.km.value = act.km || ''; f.steps.value = act.steps || ''; }
  if (type === 'stairs' && act) { f.floors.value = act.floors || ''; f.stairsMinutes.value = act.minutes || ''; }
  if (type === 'general' && act) f.generalMinutes.value = act.minutes || '';
  if (type === 'weights') {
    // באימון חדש ממלאים את התרגילים מהאימון הקודם, כדי שיהיה קל להתקדם
    let rows = act ? act.exercises : null;
    if (!rows) {
      const last = state.activities.filter((a) => a.type === 'weights').sort((a, b) => toTime(b.date) - toTime(a.date))[0];
      rows = last ? last.exercises : [{}];
    }
    $('#ex-rows').innerHTML = rows.map(exRow).join('');
    if (act) f.weightsMinutes.value = act.minutes || '';
  }
  if (act) f.note.value = act.note || '';
  $('#act-modal').classList.remove('hidden');
}
function closeActivity() {
  $('#act-modal').classList.add('hidden');
}

function submitActivity(ev) {
  ev.preventDefault();
  const f = ev.target;
  const type = f.type.value;
  const id = f.actId.value;
  const date = f.date.value;
  const err = $('#act-error');
  const num = (v) => (v === '' ? null : Number(v));
  if (!date) return (err.textContent = 'צריך לבחור תאריך');
  if (date > todayStr()) return (err.textContent = 'אי אפשר לרשום פעילות בתאריך עתידי');

  const a = { id: id || uid(), date, type, note: f.note.value.trim(), updatedAt: Date.now() };
  if (type === 'walk') {
    a.minutes = num(f.walkMinutes.value);
    if (!(a.minutes >= 1 && a.minutes <= 600)) return (err.textContent = 'כמה דקות הלכת? (1 עד 600)');
    a.km = num(f.km.value);
    a.steps = num(f.steps.value);
  } else if (type === 'stairs') {
    a.floors = num(f.floors.value);
    if (!(a.floors >= 1 && a.floors <= 1000)) return (err.textContent = 'כמה קומות עלית? (1 עד 1000)');
    a.minutes = num(f.stairsMinutes.value);
  } else if (type === 'general') {
    a.minutes = num(f.generalMinutes.value);
    if (!(a.minutes >= 1 && a.minutes <= 600)) return (err.textContent = 'כמה דקות? (1 עד 600)');
  } else {
    a.exercises = [...document.querySelectorAll('#ex-rows .ex-row')].map((r) => ({
      name: r.querySelector('.ex-name').value.trim(),
      sets: num(r.querySelector('.ex-sets').value),
      reps: num(r.querySelector('.ex-reps').value),
      weight: num(r.querySelector('.ex-weight').value) || 0,
    })).filter((e) => e.name);
    if (!a.exercises.length) return (err.textContent = 'צריך לפחות תרגיל אחד');
    if (a.exercises.some((e) => !(e.sets >= 1) || !(e.reps >= 1))) return (err.textContent = 'לכל תרגיל צריך סטים וחזרות');
    a.minutes = num(f.weightsMinutes.value);
  }

  // שיאים אישיים (לפני השמירה)
  const prs = type === 'weights'
    ? a.exercises.filter((e) => {
        const prev = Math.max(0, ...state.activities.filter((x) => x.id !== a.id && x.type === 'weights').map((x) => maxWeight(x, e.name)));
        return prev > 0 && e.weight > prev;
      })
    : [];

  if (id) state.activities = state.activities.map((x) => (x.id === id ? a : x));
  else state.activities.push(a);
  saveData();
  closeActivity();
  const gotAch = celebrateNewAchievements();
  renderAll();
  if (prs.length) {
    confetti();
    toast(`🏆 שיא אישי חדש! ${prs.map((e) => `${e.name}: ${fmtKg(e.weight)} ק"ג`).join(', ')}`);
  } else if (!gotAch) {
    toast(id ? 'הפעילות עודכנה ✔' : `💪 כל הכבוד! ${ACT_TYPES[type].name} נרשמה`);
  }
}

/* ---------- סיכום שבועי ---------- */
function renderWeeks() {
  const pts = series();
  const cur = weekIndex(todayStr());
  const first = weekIndex(state.settings.startDate);
  const rows = [];
  for (let w = cur; w >= Math.max(first, cur - 7); w--) {
    const start = weekStartOf(w);
    const end = addDays(start, 6);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const before = weightAtOrBefore(pts, toTime(start) - DAY);
    const last = weightAtOrBefore(pts, toTime(end));
    const change = before && last && last.date >= start ? last.weight - before.weight : null;
    const counts = [1, 2, 3].map((r) => days.filter((d) => ratingOn(d) === r).length);
    const food = counts.some(Boolean) ? counts.map((c, i) => (c ? `${RATINGS[i + 1][0]}${c}` : '')).filter(Boolean).join(' ') : '—';
    const mins = weekMinutes(w);
    const strength = state.activities.filter((a) => a.type === 'weights' && weekIndex(a.date) === w).length;
    const label = w === cur ? 'השבוע' : fmtDate(start).slice(0, 5);
    rows.push(`<tr>
      <td>${label}</td>
      <td>${change == null ? '—' : fmtChange(change)}</td>
      <td>${food}</td>
      <td>${mins ? `${mins} דק'` : '—'}${strength ? ` · 🏋️${strength}` : ''}${mins >= state.prefs.activityGoal ? ' 🎯' : ''}</td>
    </tr>`);
  }
  $('#weeks-body').innerHTML = rows.join('');
}

/* ---------- תובנות אוכל ---------- */
// לכל יום: קצב שינוי המשקל (ק"ג ליום) בתקופה שבין השקילה שלפניו לשקילה שאחריו
function dailyRates() {
  const pts = series();
  const rates = {};
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = daysBetween(a.date, b.date);
    if (n < 1 || n > 14) continue;
    const rate = (b.weight - a.weight) / n;
    for (let k = 0; k < n; k++) rates[addDays(a.date, k)] = rate;
  }
  return rates;
}
const avg = (arr) => arr.reduce((s, x) => s + x, 0) / arr.length;
const weekly = (kgPerDay) => kgPerDay * 7;

function renderFoodInsights() {
  const rates = dailyRates();
  const out = [];

  // דירוג ימים
  const groups = { 1: [], 2: [], 3: [] };
  for (const [d, v] of Object.entries(state.dayRatings)) if (v.r && rates[d] != null) groups[v.r].push(rates[d]);
  const filled = Object.values(groups).filter((g) => g.length >= 2).length;
  if (filled >= 2) {
    const all = Object.entries(groups).filter(([, g]) => g.length >= 2).map(([r, g]) => [r, weekly(avg(g)), g.length]);
    const maxAbs = Math.max(...all.map((x) => Math.abs(x[1])), 0.1);
    out.push('<h4>לפי דירוג היום</h4>');
    out.push(all.map(([r, v, n]) => insightBar(`${RATINGS[r][0]} ימים ${r === '1' ? 'טובים' : r === '2' ? 'בינוניים' : 'של חריגה'}`, v, maxAbs, `${n} ימים`)).join(''));
  } else {
    const rated = Object.values(state.dayRatings).filter((v) => v.r).length;
    out.push(`<p class="muted small-text">📊 כדי לראות איך סוג היום משפיע, דרג ביומן כל יום (טוב / בינוני / חריגה) ושקול לפחות פעם בשבוע. עד עכשיו דורגו ${rated} ימים.</p>`);
  }

  // תגיות
  const foodDays = [...new Set(state.food.map((f) => f.date))].filter((d) => rates[d] != null);
  const tagRows = [];
  for (const [id, icon, name] of FOOD_TAGS) {
    const withT = foodDays.filter((d) => foodOn(d).some((f) => (f.tags || []).includes(id)));
    const without = foodDays.filter((d) => !withT.includes(d));
    if (withT.length < 3 || without.length < 3) continue;
    tagRows.push([`${icon} ${name}`, weekly(avg(withT.map((d) => rates[d])) - avg(without.map((d) => rates[d]))), withT.length]);
  }
  if (tagRows.length) {
    tagRows.sort((a, b) => b[1] - a[1]);
    const maxAbs = Math.max(...tagRows.map((x) => Math.abs(x[1])), 0.1);
    out.push('<h4>השפעת סוגי אוכל</h4><p class="muted small-text">ההפרש בקצב הירידה, בימים עם התגית לעומת ימים בלעדיה. אדום = מאט, סגול = עוזר.</p>');
    out.push(tagRows.map(([label, v, n]) => insightBar(label, v, maxAbs, `${n} ימים`, true)).join(''));
  } else if (state.food.length) {
    out.push('<p class="muted small-text">🏷️ כשתסמן תגיות (מתוק, מטוגן...) לפחות ב־3 ימים, יופיע כאן איך כל אחת משפיעה.</p>');
  }
  // קלוריות: 7 הימים האחרונים
  const today = todayStr();
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const cals = last7.map((d) => ({ d, v: dayCalories(d) }));
  const logged = cals.filter((c) => c.v > 0);
  let calChart = false;
  if (logged.length) {
    const avgCal = logged.reduce((s, c) => s + c.v, 0) / logged.length;
    out.push(`<h4>קלוריות</h4><p class="small-text">ממוצע יומי: <b>${fmtCal(avgCal)}</b> <span class="muted">(${logged.length} ${logged.length === 1 ? 'יום' : 'ימים'} עם קלוריות, בשבוע האחרון)</span></p><div id="cal-chart" class="chart"></div>`);
    calChart = true;
  }
  $('#food-insights').innerHTML = out.join('');
  if (calChart) {
    barChart($('#cal-chart'), cals.map((c) => ({ label: c.d === today ? 'היום' : DAY_NAMES[dayOfWeek(c.d)] + "'", value: c.v, current: c.d === today })), 'קל׳');
  }
}

// פס אופקי: ירוק לירידה, אדום לעלייה
function insightBar(label, value, maxAbs, sub, isDiff) {
  const pct = Math.min(100, (Math.abs(value) / maxAbs) * 100);
  const good = value < 0;
  const txt = isDiff
    ? (Math.abs(value) < 0.05 ? 'בלי השפעה ברורה' : good ? `עוזר: ${fmtKg(Math.abs(value), 2)} ק"ג לשבוע` : `מאט: ${fmtKg(value, 2)} ק"ג לשבוע`)
    : (value < 0 ? `ירידה של ${fmtKg(-value, 2)} ק"ג לשבוע` : `עלייה של ${fmtKg(value, 2)} ק"ג לשבוע`);
  return `<div class="ibar">
    <div class="ibar-head"><span>${label}</span><span class="muted small-text">${sub}</span></div>
    <div class="ibar-track"><div class="ibar-fill ${good ? 'good' : 'bad'}" style="width:${pct}%"></div></div>
    <div class="small-text ${good ? 'down' : 'bad-text'}">${txt}</div>
  </div>`;
}

function renderFoodSearch() {
  const q = $('#food-search').value.trim().toLowerCase();
  const el = $('#food-search-results');
  if (q.length < 2) { el.innerHTML = ''; return; }
  const pts = series();
  const days = [...new Set(state.food.filter((f) => f.text.toLowerCase().includes(q)).map((f) => f.date))].sort().reverse();
  if (!days.length) { el.innerHTML = '<p class="muted small-text">לא נמצאו ימים עם המאכל הזה.</p>'; return; }
  const changes = [];
  const rows = days.slice(0, 20).map((d) => {
    const before = weightAtOrBefore(pts, toTime(d));
    const after = pts.find((p) => p.date > d && daysBetween(d, p.date) <= 4);
    const ch = before && after ? after.weight - before.weight : null;
    if (ch != null) changes.push(ch);
    const texts = foodOn(d).filter((f) => f.text.toLowerCase().includes(q)).map((f) => escapeHtml(f.text)).join(', ');
    return `<li><span>${fmtDate(d)} · <span class="muted">${texts}</span></span><b>${ch == null ? '<span class="muted small-text">אין שקילה אחרי</span>' : fmtChange(ch)}</b></li>`;
  });
  const summary = changes.length
    ? `<p class="small-text">ב־${days.length} ימים. בממוצע, בשקילה שאחרי: ${fmtChange(avg(changes))} ק"ג</p>`
    : `<p class="small-text">ב־${days.length} ימים.</p>`;
  el.innerHTML = summary + `<ul class="stats-list">${rows.join('')}</ul>`;
}

/* ---------- גרפים ---------- */
function barChart(el, items, unit, goal) {
  const W = 640, H = 220, m = { top: 20, right: 10, bottom: 30, left: 10 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const max = Math.max(1, goal || 0, ...items.map((i) => i.value));
  const bw = iw / items.length;
  const y = (v) => m.top + ih - (v / max) * ih;
  const bars = items.map((it, i) => {
    const x = m.left + i * bw + bw * 0.15, w = bw * 0.7;
    return `<rect x="${x}" y="${y(it.value)}" width="${w}" height="${Math.max(0, m.top + ih - y(it.value))}" rx="4" fill="var(--primary)" opacity="${it.current ? 1 : 0.7}"><title>${it.label}: ${it.value} ${unit}</title></rect>
      ${it.value ? `<text x="${x + w / 2}" y="${y(it.value) - 5}" text-anchor="middle">${it.value}</text>` : ''}
      <text x="${x + w / 2}" y="${H - 10}" text-anchor="middle">${it.label}</text>`;
  }).join('');
  const goalLine = goal ? `<line x1="${m.left}" x2="${W - m.right}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--goal)" stroke-width="2" stroke-dasharray="6 4"/>` : '';
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="axis">${goalLine}${bars}</svg>`;
}

function lineChart(el, pts, unit) {
  const W = 640, H = 220, m = { top: 20, right: 20, bottom: 30, left: 44 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const vals = pts.map((p) => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(2, (hi - lo) * 0.15);
  lo = Math.max(0, Math.floor(lo - pad)); hi = Math.ceil(hi + pad);
  const t0 = toTime(pts[0].date), t1 = Math.max(toTime(pts[pts.length - 1].date), t0 + 7 * DAY);
  const x = (d) => m.left + ((toTime(d) - t0) / (t1 - t0)) * iw;
  const y = (v) => m.top + (1 - (v - lo) / (hi - lo)) * ih;
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const best = Math.max(...vals);
  const dots = pts.map((p) => `<circle cx="${x(p.date)}" cy="${y(p.value)}" r="${p.value === best ? 6 : 4}" fill="${p.value === best ? 'var(--goal)' : 'var(--primary)'}"><title>${fmtDate(p.date)}: ${fmtKg(p.value)} ${unit}</title></circle>`).join('');
  const ticks = [lo, (lo + hi) / 2, hi].map((v) => `<text x="${m.left - 6}" y="${y(v) + 4}" text-anchor="end">${round1(v)}</text><line class="grid" x1="${m.left}" x2="${W - m.right}" y1="${y(v)}" y2="${y(v)}"/>`).join('');
  const dl = (d) => fmtDate(d).slice(0, 5);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}"><g class="axis">${ticks}
    <text x="${m.left}" y="${H - 8}">${dl(pts[0].date)}</text>
    <text x="${W - m.right}" y="${H - 8}" text-anchor="end">${dl(pts[pts.length - 1].date)}</text></g>
    <path d="${path}" fill="none" stroke="var(--primary)" stroke-width="2.5"/>${dots}</svg>`;
}

function weeklySeries(type, field) {
  const cur = weekIndex(todayStr());
  return Array.from({ length: 8 }, (_, i) => {
    const w = cur - 7 + i;
    const value = state.activities.filter((a) => a.type === type && weekIndex(a.date) === w).reduce((s, a) => s + (Number(a[field]) || 0), 0);
    return { label: w === cur ? 'השבוע' : fmtDate(weekStartOf(w)).slice(0, 5), value: round1(value), current: w === cur };
  });
}

const emptyMsg = (what) => `<p class="muted small-text">עוד אין נתונים. הוסף ${what} ביומן 📓</p>`;
const li = (k, v) => `<li><span>${k}</span><b>${v}</b></li>`;

function renderActivityProgress() {
  // הליכה
  const walks = state.activities.filter((a) => a.type === 'walk');
  if (walks.length) {
    barChart($('#walk-chart'), weeklySeries('walk', 'minutes'), 'דק\'');
    const mins = walks.reduce((s, a) => s + (a.minutes || 0), 0);
    const km = walks.reduce((s, a) => s + (a.km || 0), 0);
    const longest = walks.reduce((m, a) => ((a.minutes || 0) > (m.minutes || 0) ? a : m), walks[0]);
    $('#walk-stats').innerHTML = li('סך הכל', `${fmtKg(mins / 60)} שעות · ${walks.length} הליכות`)
      + (km ? li('מרחק', `${fmtKg(km)} ק"מ`) : '')
      + li('ההליכה הארוכה ביותר', `${longest.minutes} דק' (${fmtDate(longest.date)})`);
  } else {
    $('#walk-chart').innerHTML = emptyMsg('הליכה');
    $('#walk-stats').innerHTML = '';
  }

  // מדרגות
  const stairs = state.activities.filter((a) => a.type === 'stairs');
  if (stairs.length) {
    barChart($('#stairs-chart'), weeklySeries('stairs', 'floors'), 'קומות');
    const floors = stairs.reduce((s, a) => s + (a.floors || 0), 0);
    const byDay = {};
    stairs.forEach((a) => (byDay[a.date] = (byDay[a.date] || 0) + a.floors));
    const best = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
    $('#stairs-stats').innerHTML = li('סך הכל', `${floors} קומות`)
      + li('🏙️ כמו לטפס על מגדל עזריאלי', `${fmtKg(floors / AZRIELI_FLOORS)} פעמים`)
      + li('היום הכי טוב', `${best[1]} קומות (${fmtDate(best[0])})`);
  } else {
    $('#stairs-chart').innerHTML = emptyMsg('עליית מדרגות');
    $('#stairs-stats').innerHTML = '';
  }

  // משקולות
  const sessions = state.activities.filter((a) => a.type === 'weights').sort((a, b) => toTime(a.date) - toTime(b.date));
  const names = exerciseNames().filter((n) => sessions.some((s) => maxWeight(s, n) > 0 || (s.exercises || []).some((e) => e.name === n)));
  const pick = $('#exercise-pick');
  pick.classList.toggle('hidden', !names.length);
  if (!names.length) {
    $('#weights-chart').innerHTML = emptyMsg('אימון משקולות');
    $('#weights-prs').innerHTML = '';
    return;
  }
  if (!names.includes(selectedExercise)) selectedExercise = names[0];
  pick.innerHTML = names.map((n) => `<option ${n === selectedExercise ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('');
  const pts = sessions.filter((s) => maxWeight(s, selectedExercise) > 0).map((s) => ({ date: s.date, value: maxWeight(s, selectedExercise) }));
  if (pts.length) lineChart($('#weights-chart'), pts, 'ק"ג');
  else $('#weights-chart').innerHTML = '<p class="muted small-text">בתרגיל הזה לא נרשם משקל (למשל תרגיל עם משקל גוף).</p>';

  $('#weights-prs').innerHTML = names.map((n) => {
    let best = null;
    for (const s of sessions) for (const e of s.exercises || []) {
      if (e.name !== n) continue;
      if (!best || (e.weight || 0) > (best.weight || 0) || ((e.weight || 0) === (best.weight || 0) && e.reps > best.reps)) best = { ...e, date: s.date };
    }
    return li(escapeHtml(n), best.weight ? `${fmtKg(best.weight)} ק"ג × ${best.reps} (${fmtDate(best.date)})` : `${best.reps} חזרות (${fmtDate(best.date)})`);
  }).join('');
}

function renderProgress() {
  if (!state.settings) return;
  renderWeeks();
  renderFoodInsights();
  renderFoodSearch();
  renderActivityProgress();
}

/* ---------- אירועים ---------- */
$('#day-prev').addEventListener('click', () => { journalDate = addDays(journalDate, -1); renderJournal(); });
$('#day-next').addEventListener('click', () => { if (journalDate < todayStr()) { journalDate = addDays(journalDate, 1); renderJournal(); } });

document.querySelector('.rating-btns').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-rate]');
  if (!b) return;
  const r = Number(b.dataset.rate);
  state.dayRatings[journalDate] = { r: ratingOn(journalDate) === r ? 0 : r, u: Date.now() };
  saveData();
  renderJournal();
  renderProgress();
});

$('#meal-pick').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-meal]');
  if (b) { selectedMeal = b.dataset.meal; renderJournal(); }
});
$('#tag-pick').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-tag]');
  if (!b) return;
  const t = b.dataset.tag;
  selectedTags.has(t) ? selectedTags.delete(t) : selectedTags.add(t);
  b.classList.toggle('on', selectedTags.has(t));
  $('#tags-toggle').classList.toggle('has', selectedTags.size > 0);
});
// מילוי קלוריות אוטומטי כשכותבים מאכל שכבר נרשם עם קלוריות
let calTouched = false;
$('#food-form').cal.addEventListener('input', () => { calTouched = true; $('#food-form').cal.classList.remove('auto'); });
$('#food-form').text.addEventListener('input', (ev) => {
  if (calTouched) return;
  const c = lastCaloriesFor(ev.target.value);
  const inp = $('#food-form').cal;
  inp.value = c || '';
  inp.classList.toggle('auto', !!c);
});
$('#tags-toggle').addEventListener('click', () => $('#tag-pick').classList.toggle('hidden'));

$('#food-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const text = ev.target.text.value.trim();
  if (!text) return ev.target.text.focus();
  const calRaw = ev.target.cal.value.trim();
  const cal = calRaw === '' ? 0 : Math.round(Number(calRaw));
  if (calRaw !== '' && !(cal >= 0 && cal <= 5000)) { toast('קלוריות: מספר בין 0 ל-5000'); return ev.target.cal.focus(); }
  const item = { id: uid(), date: journalDate, meal: selectedMeal, text, tags: [...selectedTags], updatedAt: Date.now() };
  if (cal > 0) item.cal = cal;
  state.food.push(item);
  ev.target.text.value = '';
  ev.target.cal.value = '';
  ev.target.cal.classList.remove('auto');
  calTouched = false;
  selectedTags = new Set();
  $('#tag-pick').classList.add('hidden');
  saveData();
  const gotAch = celebrateNewAchievements();
  renderAll();
  if (!gotAch) toast('נרשם ✔');
  ev.target.text.focus();
});

$('#food-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-del-food]');
  if (!b) return;
  const id = b.dataset.delFood;
  state.food = state.food.filter((f) => f.id !== id);
  state.deleted[id] = Date.now();
  saveData();
  renderAll();
});

document.querySelector('.act-add').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-add-act]');
  if (b) openActivity(b.dataset.addAct, null);
});
$('#activity-list').addEventListener('click', (ev) => {
  const ed = ev.target.closest('[data-edit-act]');
  const del = ev.target.closest('[data-del-act]');
  if (ed) {
    const a = state.activities.find((x) => x.id === ed.dataset.editAct);
    if (a) openActivity(a.type, a);
  } else if (del) {
    const a = state.activities.find((x) => x.id === del.dataset.delAct);
    if (a && confirm(`למחוק את הפעילות (${ACT_TYPES[a.type].name})?`)) {
      state.activities = state.activities.filter((x) => x.id !== a.id);
      state.deleted[a.id] = Date.now();
      saveData();
      renderAll();
    }
  }
});

$('#act-form').addEventListener('submit', submitActivity);
$('#act-cancel').addEventListener('click', closeActivity);
$('#act-modal').addEventListener('click', (ev) => { if (ev.target.id === 'act-modal') closeActivity(); });
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') closeActivity(); });
$('#ex-add').addEventListener('click', () => $('#ex-rows').insertAdjacentHTML('beforeend', exRow()));
$('#ex-rows').addEventListener('click', (ev) => {
  const b = ev.target.closest('.ex-del');
  if (b && document.querySelectorAll('#ex-rows .ex-row').length > 1) b.closest('.ex-row').remove();
});

$('#food-search').addEventListener('input', renderFoodSearch);
$('#exercise-pick').addEventListener('change', (ev) => { selectedExercise = ev.target.value; renderActivityProgress(); });

$('#habits-card').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-go]');
  if (b) goToJournal(b.dataset.go);
});
