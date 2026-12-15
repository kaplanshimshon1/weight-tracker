'use strict';

/* =====================================================================
   סנכרון לענן (Supabase), בלי ספריות חיצוניות.
   - כניסה עם המייל: קוד של 6 ספרות או קישור שמגיע במייל.
   - הנתונים נשמרים קודם במכשיר, ואז נשלחים לענן. בלי אינטרנט הכל ממשיך לעבוד.
   - מיזוג חכם בין מכשירים: כל שקילה, מחיקה והגדרה נושאת חותמת זמן, והחדשה גוברת.
   ===================================================================== */

const CFG = window.WT_CONFIG || {};
const SB_URL = (CFG.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = CFG.SUPABASE_ANON_KEY || '';
const SESSION_KEY = 'weight-tracker-session';
const syncEnabled = !!(SB_URL && SB_KEY);

// הגדרות שעוברות בין מכשירים (הקוד והסתרת המשקל נשארים בכל מכשיר בנפרד)
const SYNCED_PREFS = ['reminderDays', 'reminderTime', 'diaspora', 'trackWaist', 'trackWater', 'waterGoal', 'trackActivity', 'activityGoal', 'nickname', 'avatar'];

let session = loadSession();
let syncStatus = 'idle'; // idle | syncing | ok | offline | error
let syncTimer = null;
let syncRunning = false;
let syncAgain = false;
let lastSyncAt = null;
let pendingEmail = '';

/* ---------- סשן ---------- */
function loadSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch (e) { return null; }
}
function storeSession(s) {
  session = s;
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}
function jwtPayload(token) {
  try {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(b64))));
  } catch (e) { return {}; }
}
function sessionFromTokens(access_token, refresh_token, expires_in, email) {
  const p = jwtPayload(access_token);
  return {
    access_token,
    refresh_token,
    expires_at: p.exp ? p.exp * 1000 : Date.now() + (Number(expires_in) || 3600) * 1000,
    user_id: p.sub,
    email: email || p.email || '',
  };
}
function isSignedIn() {
  return syncEnabled && !!(session && session.refresh_token);
}

/* ---------- בקשות ל-Supabase ---------- */
async function sbFetch(path, opts = {}, auth = true) {
  const headers = { apikey: SB_KEY, 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (auth) {
    await ensureFreshToken();
    if (!session) throw Object.assign(new Error('signed out'), { code: 'auth' });
    headers.Authorization = `Bearer ${session.access_token}`;
  }
  const res = await fetch(SB_URL + path, { ...opts, headers });
  if (res.status === 401 && auth) throw Object.assign(new Error('unauthorized'), { code: 'auth' });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try { const j = await res.json(); msg = j.msg || j.message || j.error_description || j.error || msg; } catch (e) {}
    throw Object.assign(new Error(msg), { status: res.status });
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function ensureFreshToken() {
  if (!session) return;
  if (session.expires_at - Date.now() > 60 * 1000) return;
  const res = await fetch(`${SB_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (res.status >= 400 && res.status < 500) {
    // הכניסה פגה: צריך להיכנס שוב
    storeSession(null);
    throw Object.assign(new Error('session expired'), { code: 'auth' });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  storeSession(sessionFromTokens(j.access_token, j.refresh_token, j.expires_in, session.email));
}

/* ---------- כניסה ויציאה ---------- */
async function sendLoginEmail(email) {
  const redirect = location.origin + location.pathname;
  await sbFetch(`/auth/v1/otp?redirect_to=${encodeURIComponent(redirect)}`, {
    method: 'POST',
    body: JSON.stringify({ email, create_user: true }),
  }, false);
  pendingEmail = email;
}

async function verifyCode(email, token) {
  const j = await sbFetch('/auth/v1/verify', {
    method: 'POST',
    body: JSON.stringify({ type: 'email', email, token }),
  }, false);
  storeSession(sessionFromTokens(j.access_token, j.refresh_token, j.expires_in, (j.user && j.user.email) || email));
  pendingEmail = '';
  afterSignIn();
}

// כניסה דרך הקישור שבמייל: הטוקנים מגיעים בכתובת (#access_token=...)
function handleAuthRedirect() {
  if (!location.hash || location.hash.length < 2) return;
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('access_token') && h.get('refresh_token')) {
    storeSession(sessionFromTokens(h.get('access_token'), h.get('refresh_token'), h.get('expires_in')));
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(afterSignIn, 0);
  } else if (h.get('error_description') || h.get('error')) {
    const msg = h.get('error_description') || h.get('error');
    history.replaceState(null, '', location.pathname + location.search);
    setTimeout(() => alert(`הכניסה לא הצליחה: ${msg}\nאפשר לבקש קישור או קוד חדש מההגדרות.`), 0);
  }
}

function afterSignIn() {
  toast(`☁️ נכנסת בתור ${session.email}. מסנכרן...`);
  syncNow();
  renderSyncCard();
}

async function signOut(silent) {
  if (session) {
    try { await sbFetch('/auth/v1/logout', { method: 'POST' }); } catch (e) { /* לא חשוב */ }
  }
  storeSession(null);
  if (typeof clearGroupsLocal === 'function') { clearGroupsLocal(); renderGroups(); }
  setSyncStatus('idle');
  renderSyncCard();
  if (!silent) toast('התנתקת מהענן. הנתונים נשארו במכשיר.');
}

/* ---------- מיזוג ---------- */
function syncedPrefs(prefs) {
  const out = {};
  for (const k of SYNCED_PREFS) out[k] = prefs[k];
  return out;
}

// מה שנשלח לענן
function cloudPayload(st) {
  return {
    v: 1,
    settings: st.settings,
    settingsUpdatedAt: st.settingsUpdatedAt || 0,
    entries: st.entries,
    deleted: st.deleted || {},
    achieved: st.achieved || {},
    daily: st.daily || {},
    food: st.food || [],
    activities: st.activities || [],
    dayRatings: st.dayRatings || {},
    prefs: syncedPrefs(st.prefs || defaultPrefs()),
    prefsUpdatedAt: st.prefsUpdatedAt || 0,
  };
}

function mergeData(local, remote) {
  if (!remote) return cloudPayload(local);
  const L = cloudPayload(local);
  const R = { ...cloudPayload(emptyState()), ...remote };

  // מחיקות: לכל שקילה שנמחקה, הזמן המאוחר ביותר
  const deleted = { ...R.deleted };
  for (const [id, t] of Object.entries(L.deleted)) deleted[id] = Math.max(deleted[id] || 0, t);
  // ניקוי מחיקות ישנות משנה
  const yearAgo = Date.now() - 365 * DAY;
  for (const id of Object.keys(deleted)) if (deleted[id] < yearAgo) delete deleted[id];

  // רשימות (שקילות, אוכל, פעילויות): לפי מזהה, הגרסה האחרונה גוברת, מחיקות מסוננות
  const mergeList = (rl, ll) => {
    const byId = new Map();
    for (const e of [...(rl || []), ...(ll || [])]) {
      const cur = byId.get(e.id);
      if (!cur || (e.updatedAt || 0) >= (cur.updatedAt || 0)) byId.set(e.id, e);
    }
    return [...byId.values()].filter((e) => !(deleted[e.id] >= (e.updatedAt || 0)));
  };
  // מפות לפי תאריך (מים, דירוג יום): העדכון האחרון גובר
  const mergeByDate = (rm, lm) => {
    const out = { ...(rm || {}) };
    for (const [d, v] of Object.entries(lm || {})) if (!out[d] || (v.u || 0) >= (out[d].u || 0)) out[d] = v;
    return out;
  };
  const entries = mergeList(R.entries, L.entries);
  const food = mergeList(R.food, L.food);
  const activities = mergeList(R.activities, L.activities);
  const daily = mergeByDate(R.daily, L.daily);
  const dayRatings = mergeByDate(R.dayRatings, L.dayRatings);

  // הישגים: איחוד, התאריך המוקדם נשמר
  const achieved = { ...R.achieved };
  for (const [id, d] of Object.entries(L.achieved)) if (!achieved[id] || d < achieved[id]) achieved[id] = d;

  const localSettingsWin = !R.settings || (L.settings && L.settingsUpdatedAt >= R.settingsUpdatedAt);
  const localPrefsWin = L.prefsUpdatedAt >= R.prefsUpdatedAt;

  return {
    ...R, // שדות שגרסה זו לא מכירה נשמרים כמו שהם
    v: 1,
    food,
    activities,
    dayRatings,
    settings: localSettingsWin ? L.settings : R.settings,
    settingsUpdatedAt: localSettingsWin ? L.settingsUpdatedAt : R.settingsUpdatedAt,
    entries,
    deleted,
    achieved,
    daily,
    prefs: localPrefsWin ? L.prefs : { ...L.prefs, ...R.prefs },
    prefsUpdatedAt: localPrefsWin ? L.prefsUpdatedAt : R.prefsUpdatedAt,
  };
}

function applyMerged(m) {
  state.settings = m.settings;
  state.settingsUpdatedAt = m.settingsUpdatedAt;
  state.entries = m.entries;
  state.deleted = m.deleted;
  state.achieved = m.achieved;
  state.daily = m.daily;
  state.food = m.food;
  state.activities = m.activities;
  state.dayRatings = m.dayRatings;
  state.prefs = { ...state.prefs, ...m.prefs };
  state.prefsUpdatedAt = m.prefsUpdatedAt;
  saveLocal();
}

const stableJson = (o) => JSON.stringify(o, (k, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((a, key) => ((a[key] = v[key]), a), {}) : v);

/* ---------- סנכרון ---------- */
function scheduleSync() {
  if (!isSignedIn()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 1500);
}

async function syncNow() {
  if (!isSignedIn()) return;
  if (syncRunning) { syncAgain = true; return; }
  if (!navigator.onLine) return setSyncStatus('offline');
  syncRunning = true;
  setSyncStatus('syncing');
  try {
    const rows = await sbFetch(`/rest/v1/user_data?select=data&user_id=eq.${session.user_id}`);
    const remote = rows && rows[0] ? rows[0].data : null;
    const before = stableJson(cloudPayload(state));
    const merged = mergeData(state, remote);
    const mergedJson = stableJson(merged);
    if (mergedJson !== before) {
      applyMerged(merged);
      renderAll();
    }
    if (!remote || stableJson({ ...cloudPayload(emptyState()), ...remote }) !== mergedJson) {
      await sbFetch('/rest/v1/user_data?on_conflict=user_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: session.user_id, data: merged, updated_at: new Date().toISOString() }),
      });
    }
    lastSyncAt = new Date();
    setSyncStatus('ok');
    if (typeof groupsAfterSync === 'function') groupsAfterSync();
  } catch (e) {
    if (e.code === 'auth') {
      storeSession(null);
      setSyncStatus('idle');
      toast('☁️ צריך להיכנס שוב לחשבון כדי להמשיך לסנכרן (בהגדרות).');
    } else if (!navigator.onLine || e instanceof TypeError) {
      setSyncStatus('offline');
    } else {
      setSyncStatus('error', e.message);
    }
  } finally {
    syncRunning = false;
    renderSyncCard();
    if (syncAgain) { syncAgain = false; scheduleSync(); }
  }
}

async function deleteCloudData() {
  await sbFetch(`/rest/v1/user_data?user_id=eq.${session.user_id}`, { method: 'DELETE' });
}

/* ---------- תצוגה ---------- */
let syncError = '';
function setSyncStatus(s, err) {
  syncStatus = s;
  syncError = err || '';
  const el = document.getElementById('sync-indicator');
  if (!el) return;
  const map = {
    idle: ['', ''],
    syncing: ['refresh', 'מסנכרן...'],
    ok: ['cloud', 'מסונכרן'],
    offline: ['cloudOff', 'אין אינטרנט. הנתונים יסונכרנו כשהחיבור יחזור'],
    error: ['alert', 'שגיאה בסנכרון'],
  };
  const [icon, title] = isSignedIn() ? map[s] : ['', ''];
  el.innerHTML = icon ? ic(icon) : '';
  el.className = `ibtn ${s}`;
  el.title = title;
  el.classList.toggle('hidden', !icon);
  renderSyncCard();
}

function renderSyncCard() {
  const card = document.getElementById('sync-card');
  if (!card) return;
  const show = (id, on) => document.getElementById(id).classList.toggle('hidden', !on);
  show('sync-not-configured', !syncEnabled);
  show('sync-signed-out', syncEnabled && !isSignedIn());
  show('sync-signed-in', isSignedIn());
  show('sync-code-step', syncEnabled && !isSignedIn() && !!pendingEmail);
  if (isSignedIn()) {
    document.getElementById('sync-email').textContent = session.email || '';
    const statusText = {
      idle: '',
      syncing: '🔄 מסנכרן...',
      ok: `✔ מסונכרן${lastSyncAt ? ` (${lastSyncAt.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })})` : ''}`,
      offline: '📴 אין אינטרנט. הנתונים שמורים במכשיר ויסונכרנו כשהחיבור יחזור.',
      error: `⚠️ שגיאה בסנכרון: ${syncError}`,
    }[syncStatus];
    document.getElementById('sync-status').textContent = statusText;
  }
  if (pendingEmail) document.getElementById('sync-sent-to').textContent = pendingEmail;
}

/* ---------- אירועים ---------- */
document.getElementById('sync-email-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const email = ev.target.email.value.trim();
  const err = document.getElementById('sync-error');
  err.textContent = '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return (err.textContent = 'כתובת מייל לא תקינה');
  const btn = ev.target.querySelector('button');
  btn.disabled = true;
  try {
    await sendLoginEmail(email);
    renderSyncCard();
    toast('📧 נשלח מייל. לחץ על הקישור Sign in שבמייל.');
  } catch (e) {
    err.textContent = /rate|seconds/i.test(e.message)
      ? 'נשלחו יותר מדי מיילים. חכה כמה דקות ונסה שוב.'
      : `לא הצלחתי לשלוח מייל: ${e.message}`;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('sync-code-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const code = ev.target.code.value.replace(/\s/g, '');
  const err = document.getElementById('sync-error');
  err.textContent = '';
  if (!/^\d{6,10}$/.test(code)) return (err.textContent = 'הקוד צריך להיות ספרות בלבד');
  try {
    await verifyCode(pendingEmail, code);
    ev.target.code.value = '';
  } catch (e) {
    err.textContent = 'הקוד שגוי או שפג תוקפו. אפשר לבקש קוד חדש.';
  }
});

document.getElementById('sync-change-email').addEventListener('click', () => {
  pendingEmail = '';
  renderSyncCard();
});
document.getElementById('sync-now').addEventListener('click', syncNow);
document.getElementById('sync-logout').addEventListener('click', () => {
  if (confirm('להתנתק מהענן? הנתונים יישארו במכשיר הזה.')) signOut();
});

window.addEventListener('online', () => scheduleSync());
window.addEventListener('offline', () => isSignedIn() && setSyncStatus('offline'));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') scheduleSync();
});

/* ---------- הפעלה ---------- */
if (syncEnabled) handleAuthRedirect();
renderSyncCard();
if (isSignedIn()) syncNow();
