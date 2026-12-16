'use strict';

/* =====================================================================
   קבוצות ותחרות בין חברים.
   - משתפים רק סיכום: כינוי, אימוג'י, אחוזים, דקות וספירות. לא את המשקל.
   - הטבלאות ב-Supabase מוגדרות ב-supabase/groups.sql (הרשאות RLS).
   ===================================================================== */

const GROUPS_CACHE_KEY = 'weight-tracker-groups';
const PUBLISHED_KEY = 'weight-tracker-published';
const PENDING_JOIN_KEY = 'weight-tracker-pending-join';
const AVATARS = ['😎', '🦁', '🐯', '🦊', '🐻', '🐼', '🐨', '🦅', '🐬', '🐢', '🚀', '⚡', '🔥', '🌟', '💪', '🏃', '🎯', '🍀', '🌻', '🍉'];

let groupsData = loadGroupsCache();
let groupsLoading = false;
let groupsError = '';
let lastGroupsFetch = 0;
let boardId = 'pct';
let showAddCard = false;
let editingProfile = false;

function loadGroupsCache() {
  try { return JSON.parse(localStorage.getItem(GROUPS_CACHE_KEY)) || null; } catch (e) { return null; }
}
function saveGroupsCache() {
  if (groupsData) localStorage.setItem(GROUPS_CACHE_KEY, JSON.stringify(groupsData));
  else localStorage.removeItem(GROUPS_CACHE_KEY);
}
const myGroups = () => (groupsData && groupsData.groups) || [];
const hasProfile = () => !!(state.prefs.nickname && state.prefs.nickname.trim());

function activeGroup() {
  const gs = myGroups();
  return gs.find((g) => g.id === state.prefs.activeGroup) || gs[0] || null;
}

/* ---------- המדדים שלי (מה שמשותף) ---------- */
const r1 = (n) => Math.round(n * 10) / 10;
function computeMyStats() {
  const s = state.settings;
  const st = computeStats();
  const today = todayStr();
  const wk = weekIndex(today);
  const ws = weekStartOf(wk);
  const pts = series();
  const before = pts.filter((p) => p.date < ws);
  const inWeek = pts.filter((p) => p.date >= ws);
  const base = before.length ? before[before.length - 1] : null;
  const weekPct = base && inWeek.length ? r1(((base.weight - inWeek[inWeek.length - 1].weight) / s.startWeight) * 100) : null;
  let food = 0;
  for (let d = ws; d <= today; d = addDays(d, 1)) if (foodOn(d).length) food++;
  return {
    pct: r1(((s.startWeight - st.current) / s.startWeight) * 100),
    weekPct,
    act: Math.round(weekMinutes(wk)),
    food,
    streak: st.streak,
    ach: ACHIEVEMENTS.filter((a) => state.achieved[a.id]).length,
    wk,
    d: today,
  };
}

/* ---------- ענן ---------- */
async function publishStats(force) {
  if (!isSignedIn() || !hasProfile() || !state.settings) return;
  if (!force && !myGroups().length) return;
  const row = { user_id: session.user_id, nickname: state.prefs.nickname.trim().slice(0, 24), avatar: state.prefs.avatar || '🙂', stats: computeMyStats() };
  const json = JSON.stringify(row);
  if (!force && localStorage.getItem(PUBLISHED_KEY) === json) return;
  await sbFetch('/rest/v1/member_stats?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() }),
  });
  localStorage.setItem(PUBLISHED_KEY, json);
}

async function fetchGroups() {
  if (!isSignedIn()) return;
  groupsLoading = true;
  try {
    const [groups, members] = await Promise.all([
      sbFetch('/rest/v1/groups?select=id,name,code,created_by,created_at&order=created_at'),
      sbFetch('/rest/v1/group_members?select=group_id,user_id,joined_at'),
    ]);
    const uids = [...new Set(members.map((m) => m.user_id))];
    const stats = uids.length
      ? await sbFetch(`/rest/v1/member_stats?select=user_id,nickname,avatar,stats,updated_at&user_id=in.(${uids.join(',')})`)
      : [];
    groupsData = {
      me: session.user_id,
      groups,
      members: groups.reduce((acc, g) => ((acc[g.id] = members.filter((m) => m.group_id === g.id).map((m) => m.user_id)), acc), {}),
      stats: stats.reduce((acc, r) => ((acc[r.user_id] = r), acc), {}),
      at: Date.now(),
    };
    groupsError = '';
    lastGroupsFetch = Date.now();
    saveGroupsCache();
  } catch (e) {
    groupsError = /relation|does not exist|schema cache|404/i.test(e.message)
      ? 'הקבוצות עוד לא הוגדרו בענן (צריך להריץ את groups.sql ב-Supabase).'
      : (!navigator.onLine || e instanceof TypeError) ? 'אין חיבור לאינטרנט. מוצגים הנתונים האחרונים שנשמרו.' : `שגיאה: ${e.message}`;
  } finally {
    groupsLoading = false;
    renderGroups();
  }
}

// נקרא אחרי כל סנכרון מוצלח
async function groupsAfterSync() {
  try { await publishStats(false); } catch (e) { /* ננסה בפעם הבאה */ }
  if (Date.now() - lastGroupsFetch > 60 * 1000) fetchGroups();
}

const GROUP_ERRORS = {
  'code not found': 'לא מצאתי קבוצה עם הקוד הזה. בדוק שהקלדת נכון.',
  'too many groups': 'אפשר להיות בעד 10 קבוצות.',
  'group full': 'הקבוצה מלאה (עד 50 חברים).',
  'name required': 'צריך לתת שם לקבוצה.',
};
const groupErrorText = (e) => GROUP_ERRORS[e.message] || (/does not exist|schema cache|404/i.test(e.message)
  ? 'הקבוצות עוד לא הוגדרו בענן (צריך להריץ את groups.sql ב-Supabase).'
  : `משהו השתבש: ${e.message}`);

async function joinGroup(code) {
  const g = await sbFetch('/rest/v1/rpc/join_group', { method: 'POST', body: JSON.stringify({ p_code: code }) });
  localStorage.removeItem(PENDING_JOIN_KEY);
  await afterGroupChange(g);
  confetti();
  toast(`🎉 הצטרפת לקבוצה "${g.name}"!`);
}
async function createGroup(name) {
  const g = await sbFetch('/rest/v1/rpc/create_group', { method: 'POST', body: JSON.stringify({ p_name: name }) });
  await afterGroupChange(g);
  toast(`✔ הקבוצה "${g.name}" נפתחה. עכשיו הזמן חברים!`);
}
async function afterGroupChange(g) {
  state.prefs.activeGroup = g.id;
  saveLocal();
  showAddCard = false;
  await publishStats(true);
  await fetchGroups();
}
async function leaveGroup(g) {
  await sbFetch(`/rest/v1/group_members?group_id=eq.${g.id}&user_id=eq.${session.user_id}`, { method: 'DELETE' });
  await fetchGroups();
  if (!myGroups().length) {
    // לא בשום קבוצה: מוחקים גם את הסיכום מהענן
    try { await sbFetch(`/rest/v1/member_stats?user_id=eq.${session.user_id}`, { method: 'DELETE' }); } catch (e) {}
    localStorage.removeItem(PUBLISHED_KEY);
  }
  toast(`יצאת מהקבוצה "${g.name}".`);
}
async function removeMember(g, uid, nick) {
  await sbFetch(`/rest/v1/group_members?group_id=eq.${g.id}&user_id=eq.${uid}`, { method: 'DELETE' });
  await fetchGroups();
  toast(`${nick} הוסר מהקבוצה.`);
}
// נקרא מ"מחק הכל" ומהתנתקות
async function deleteGroupData() {
  if (!isSignedIn()) return;
  await sbFetch(`/rest/v1/group_members?user_id=eq.${session.user_id}`, { method: 'DELETE' });
  await sbFetch(`/rest/v1/member_stats?user_id=eq.${session.user_id}`, { method: 'DELETE' });
}
function clearGroupsLocal() {
  groupsData = null;
  saveGroupsCache();
  localStorage.removeItem(PUBLISHED_KEY);
}

/* ---------- טבלאות דירוג ---------- */
const curWeek = () => weekIndex(todayStr());
const BOARDS = [
  { id: 'pct', emoji: '🏆', name: 'ירידה כוללת', short: 'בירידה', val: (s) => s.pct, fmt: (v) => `${fmtKg(v)}%` },
  { id: 'week', emoji: '📉', name: 'ירידה השבוע', short: 'בירידה השבוע', weekly: true, val: (s) => (s.wk === curWeek() ? s.weekPct : null), fmt: (v) => `${v > 0 ? '▼' : v < 0 ? '▲' : ''} ${fmtKg(Math.abs(v))}%` },
  { id: 'act', emoji: '🏃', name: 'פעילות השבוע', short: 'בפעילות', weekly: true, val: (s) => (s.wk === curWeek() ? s.act : 0), fmt: (v) => `${v} דק'` },
  { id: 'streak', emoji: '🔥', name: 'רצף', short: 'ברצף', val: (s) => (curWeek() - s.wk <= 1 ? s.streak : 0), fmt: (v) => `${v} שבועות` },
  { id: 'ach', emoji: '🏅', name: 'הישגים', short: 'בהישגים', val: (s) => s.ach, fmt: (v) => `${v}` },
  { id: 'food', emoji: '🍽️', name: 'תיעוד אוכל', short: 'בתיעוד אוכל', weekly: true, val: (s) => (s.wk === curWeek() ? s.food : 0), fmt: (v) => `${v}/7 ימים` },
];

// חברי הקבוצה עם הסיכום שלהם. את עצמי מחשבים מקומית, כדי שיהיה תמיד עדכני.
function groupMembers(g) {
  const ids = (groupsData.members[g.id] || []);
  return ids.map((uid) => {
    const r = groupsData.stats[uid];
    const me = uid === groupsData.me;
    if (me && hasProfile() && state.settings) {
      return { uid, me, nickname: state.prefs.nickname, avatar: state.prefs.avatar || '🙂', stats: computeMyStats(), updated: Date.now() };
    }
    if (!r) return { uid, me, nickname: me ? 'אני' : 'חבר חדש', avatar: '⏳', stats: null, updated: 0 };
    return { uid, me, nickname: r.nickname, avatar: r.avatar, stats: r.stats || {}, updated: Date.parse(r.updated_at) };
  });
}

// דירוג "תחרותי": שווים מקבלים אותו מקום (1, 1, 3)
function rankBoard(members, board) {
  const rows = members.map((m) => {
    const v = m.stats ? board.val(m.stats) : null;
    return { ...m, v: v == null || Number.isNaN(v) ? null : v };
  });
  const withVal = rows.filter((r) => r.v != null).sort((a, b) => b.v - a.v);
  withVal.forEach((r, i) => { r.rank = i && r.v === withVal[i - 1].v ? withVal[i - 1].rank : i + 1; });
  const without = rows.filter((r) => r.v == null).map((r) => ({ ...r, rank: null }));
  return withVal.concat(without);
}

// אלוף השבוע: סכום נקודות בשלוש הטבלאות השבועיות
function weeklyChampion(members) {
  if (members.length < 2) return null;
  const pts = {};
  for (const b of BOARDS.filter((x) => x.weekly)) {
    const ranked = rankBoard(members, b).filter((r) => r.rank != null && r.v > 0);
    ranked.forEach((r) => { pts[r.uid] = (pts[r.uid] || 0) + (members.length - r.rank + 1); });
  }
  const best = Object.entries(pts).sort((a, b) => b[1] - a[1]);
  if (!best.length) return null;
  if (best[1] && best[1][1] === best[0][1]) return { tie: true, members: members.filter((m) => pts[m.uid] === best[0][1]) };
  return { member: members.find((m) => m.uid === best[0][0]) };
}

function ago(t) {
  if (!t) return 'עוד לא עודכן';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 2) return 'עודכן עכשיו';
  if (m < 60) return `עודכן לפני ${m} דק'`;
  const h = Math.round(m / 60);
  if (h < 24) return `עודכן לפני ${h === 1 ? 'שעה' : `${h} שעות`}`;
  const d = Math.round(h / 24);
  return `עודכן לפני ${d === 1 ? 'יום' : `${d} ימים`}`;
}
const medalFor = (rank) => ({ 1: '🥇', 2: '🥈', 3: '🥉' }[rank] || '');
const av = (m, cls = '') => `<span class="av ${cls}">${escapeHtml(m.avatar || '🙂')}</span>`;

/* ---------- תצוגה ---------- */
function renderGroups() {
  if (!state.settings) return;
  renderGroupHome();
  renderGroupPage();
}

function renderGroupHome() {
  const g = isSignedIn() && groupsData ? activeGroup() : null;
  $('#group-home').classList.toggle('hidden', !g);
  $('#group-promo').classList.toggle('hidden', !!g);
  if (!g) return;
  const members = groupMembers(g);
  $('#gh-title').innerHTML = `${ic('users')} ${escapeHtml(g.name)} <small class="muted">· ${members.length} חברים</small>`;
  const show = ['pct', 'act', 'week'].map((id) => BOARDS.find((b) => b.id === id));
  $('#gh-ranks').innerHTML = show.map((b) => {
    const me = rankBoard(members, b).find((r) => r.me);
    const rank = me && me.rank;
    return `<span class="gh-pill ${rank === 1 ? 'first' : ''}">
      <span class="gh-rank">${rank ? `${medalFor(rank) || '#'}${medalFor(rank) ? '' : rank}` : '—'}</span>
      <span class="gh-lbl">${rank ? `מקום ${rank}/${members.length}` : 'אין נתונים'}</span>
      <span class="gh-cat">${b.emoji} ${b.short.replace(/^ב/, '')}</span>
    </span>`;
  }).join('');
  const ch = weeklyChampion(members);
  $('#gh-champ').innerHTML = ch && ch.member ? `👑 אלוף השבוע: <b>${escapeHtml(ch.member.nickname)}</b>${ch.member.me ? ' (זה אתה!)' : ''}` : (members.length < 2 ? 'הזמן חברים כדי להתחיל להתחרות 🚀' : '');
}

function renderGroupPage() {
  const signed = isSignedIn();
  const gs = myGroups();
  const pendingCode = localStorage.getItem(PENDING_JOIN_KEY) || '';
  const needProfile = signed && (!hasProfile() || editingProfile);
  const showAdd = signed && hasProfile() && !editingProfile && (!gs.length || showAddCard);
  const showMain = signed && hasProfile() && !editingProfile && !showAdd && !!activeGroup();

  $('#grp-need-login').classList.toggle('hidden', signed);
  $('#grp-profile').classList.toggle('hidden', !needProfile);
  $('#grp-add').classList.toggle('hidden', !showAdd);
  $('#grp-main').classList.toggle('hidden', !showMain);
  if (!signed) return;

  if (needProfile) renderProfileForm();
  if (showAdd) {
    const inp = $('#grp-join-form').code;
    if (pendingCode && !inp.value) inp.value = pendingCode;
    $('#grp-add-cancel').classList.toggle('hidden', !gs.length);
    if (groupsError && !gs.length) $('#grp-add-error').textContent = groupsError;
  }
  if (!showMain) return;

  const g = activeGroup();
  const members = groupMembers(g);
  const isOwner = g.created_by === groupsData.me;

  $('#grp-tabs').innerHTML = gs.map((x) =>
    `<button type="button" class="chip ${x.id === g.id ? 'on' : ''}" data-group="${x.id}">${escapeHtml(x.name)}</button>`
  ).join('') + '<button type="button" class="chip add-chip" data-group="add">＋ קבוצה</button>';

  $('#grp-name').textContent = g.name;
  $('#grp-sub').textContent = `${members.length} ${members.length === 1 ? 'חבר' : 'חברים'} · קוד: ${fmtCode(g.code)}`;
  const ch = weeklyChampion(members);
  const champ = $('#grp-champ');
  champ.classList.toggle('hidden', !ch);
  if (ch) {
    champ.innerHTML = ch.member
      ? `${av(ch.member, 'crowned')}<span><small>אלוף השבוע</small><b>${escapeHtml(ch.member.nickname)}${ch.member.me ? ' (אתה!)' : ''}</b></span><span class="crown">👑</span>`
      : `<span class="crown">🤝</span><span><small>אלוף השבוע</small><b>תיקו בין ${ch.members.map((m) => escapeHtml(m.nickname)).join(' ו')}</b></span>`;
  }

  $('#board-pick').innerHTML = BOARDS.map((b) =>
    `<button type="button" class="chip ${b.id === boardId ? 'on' : ''}" data-board="${b.id}">${b.emoji} ${b.name}</button>`
  ).join('');

  const board = BOARDS.find((b) => b.id === boardId);
  const ranked = rankBoard(members, board);
  const top = ranked.filter((r) => r.rank != null && r.rank <= 3).slice(0, 3);
  // פודיום: 2 - 1 - 3
  const order = [top[1], top[0], top[2]];
  $('#podium').innerHTML = top.length && members.length > 1
    ? order.map((r, i) => r ? `<div class="pod pod-${[2, 1, 3][i]} ${r.me ? 'me' : ''}">
        ${av(r, 'pod-av')}
        <b class="pod-name">${escapeHtml(r.nickname)}</b>
        <span class="pod-val">${board.fmt(r.v)}</span>
        <div class="pod-step"><span>${medalFor(r.rank)}</span></div>
      </div>` : '<div class="pod pod-empty"></div>').join('')
    : '';
  const max = Math.max(...ranked.map((r) => (r.v != null ? Math.abs(r.v) : 0)), 0.0001);
  $('#board-list').innerHTML = ranked.map((r) => `
    <div class="b-row ${r.me ? 'me' : ''}">
      <span class="b-rank">${r.rank ? (medalFor(r.rank) || r.rank) : '–'}</span>
      ${av(r)}
      <span class="b-main">
        <span class="row-between"><b>${escapeHtml(r.nickname)}${r.me ? ' <small class="me-tag">אני</small>' : ''}</b><b class="b-val">${r.v != null ? board.fmt(r.v) : '—'}</b></span>
        <span class="b-bar"><i style="width:${r.v != null && r.v > 0 ? Math.max(4, (r.v / max) * 100) : 0}%"></i></span>
        ${r.me ? '' : `<small class="muted">${ago(r.updated)}</small>`}
      </span>
      ${isOwner && !r.me ? `<button type="button" class="icon-btn" data-remove="${r.uid}" title="הסר מהקבוצה">${ic('x')}</button>` : ''}
    </div>`).join('');
  $('#board-note').textContent = members.length < 2
    ? 'אתה לבד כאן בינתיים. לחץ על "הזמן חברים" ושלח להם את הקישור 🙂'
    : board.weekly ? 'מתאפס בכל יום ראשון.' : (board.id === 'pct' ? 'אחוז מהמשקל ההתחלתי של כל אחד, כדי שהתחרות תהיה הוגנת.' : '');

  $('#me-avatar').textContent = state.prefs.avatar || '🙂';
  $('#me-nick').textContent = state.prefs.nickname;
  $('#grp-updated').textContent = groupsError || (groupsData.at ? `הטבלה ${ago(groupsData.at).replace('עודכן', 'עודכנה')}` : '');
}

function renderProfileForm() {
  const f = $('#grp-profile-form');
  if (!f.nickname.value) f.nickname.value = state.prefs.nickname || (state.settings && state.settings.name) || '';
  const cur = f.dataset.avatar || state.prefs.avatar || AVATARS[0];
  f.dataset.avatar = cur;
  $('#avatar-pick').innerHTML = AVATARS.map((a) => `<button type="button" class="${a === cur ? 'on' : ''}" data-avatar="${a}">${a}</button>`).join('');
  $('#grp-profile-cancel').classList.toggle('hidden', !hasProfile());
}

const fmtCode = (c) => (c && c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c || '');

async function inviteFriends() {
  const g = activeGroup();
  if (!g) return;
  const url = `${location.origin}${location.pathname}?join=${g.code}`;
  const text = `בוא להצטרף לקבוצה "${g.name}" באפליקציית מעקב המשקל שלי! 💪\nקוד הצטרפות: ${fmtCode(g.code)}`;
  if (navigator.share) {
    try { await navigator.share({ title: 'הזמנה לקבוצה', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('📋 ההזמנה הועתקה. הדבק אותה בוואטסאפ.'); }
  catch (e) { prompt('העתק את הקישור ושלח לחברים:', url); }
}

/* ---------- אירועים ---------- */
$('#grp-go-login').addEventListener('click', () => {
  showTab('settings');
  setTimeout(() => $('#sync-card').scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
});
$('#avatar-pick').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-avatar]');
  if (!b) return;
  $('#grp-profile-form').dataset.avatar = b.dataset.avatar;
  renderProfileForm();
});
$('#grp-profile-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const nick = f.nickname.value.trim();
  const err = $('#grp-profile-error');
  err.textContent = '';
  if (!nick) return (err.textContent = 'צריך לבחור כינוי');
  editingProfile = false;
  savePrefs({ nickname: nick.slice(0, 24), avatar: f.dataset.avatar || AVATARS[0] });
  try { await publishStats(myGroups().length > 0); } catch (e) { /* יתעדכן בסנכרון הבא */ }
  renderGroups();
});
$('#grp-profile-cancel').addEventListener('click', () => { editingProfile = false; renderGroups(); });
$('#grp-edit-profile').addEventListener('click', () => {
  editingProfile = true;
  const f = $('#grp-profile-form');
  f.nickname.value = state.prefs.nickname || '';
  f.dataset.avatar = state.prefs.avatar || AVATARS[0];
  renderGroups();
});

async function runGroupAction(btn, fn) {
  const err = $('#grp-add-error');
  err.textContent = '';
  btn.disabled = true;
  try { await fn(); } catch (e) { err.textContent = groupErrorText(e); } finally { btn.disabled = false; renderGroups(); }
}
$('#grp-join-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const code = ev.target.code.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (code.length < 6) return ($('#grp-add-error').textContent = 'הקוד צריך להיות 8 תווים, למשל ABCD-EFGH');
  runGroupAction(ev.target.querySelector('button'), async () => { await joinGroup(code); ev.target.code.value = ''; });
});
$('#grp-create-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = ev.target.name.value.trim();
  if (!name) return ($('#grp-add-error').textContent = 'צריך לתת שם לקבוצה');
  runGroupAction(ev.target.querySelector('button'), async () => { await createGroup(name); ev.target.name.value = ''; });
});
$('#grp-add-cancel').addEventListener('click', () => { showAddCard = false; $('#grp-add-error').textContent = ''; renderGroups(); });

$('#grp-tabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-group]');
  if (!b) return;
  if (b.dataset.group === 'add') { showAddCard = true; renderGroups(); window.scrollTo(0, 0); return; }
  state.prefs.activeGroup = b.dataset.group;
  saveLocal();
  renderGroups();
});
$('#board-pick').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-board]');
  if (!b) return;
  boardId = b.dataset.board;
  renderGroupPage();
});
$('#board-list').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-remove]');
  if (!b) return;
  const g = activeGroup();
  const m = groupMembers(g).find((x) => x.uid === b.dataset.remove);
  if (!confirm(`להסיר את ${m.nickname} מהקבוצה?`)) return;
  try { await removeMember(g, m.uid, m.nickname); } catch (e) { toast(groupErrorText(e)); }
});
$('#grp-invite').addEventListener('click', inviteFriends);
$('#grp-refresh').addEventListener('click', async () => {
  try { await publishStats(true); } catch (e) {}
  await fetchGroups();
  toast(groupsError || '✔ הטבלה עודכנה');
});
$('#grp-leave').addEventListener('click', async () => {
  const g = activeGroup();
  if (!g || !confirm(`לצאת מהקבוצה "${g.name}"? החברים כבר לא יראו את הנתונים שלך.`)) return;
  try { await leaveGroup(g); } catch (e) { toast(groupErrorText(e)); }
});

/* ---------- הפעלה ---------- */
// קישור הזמנה: ...?join=ABCDEFGH
(function handleJoinLink() {
  const p = new URLSearchParams(location.search);
  const code = (p.get('join') || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!code) return;
  localStorage.setItem(PENDING_JOIN_KEY, code);
  p.delete('join');
  history.replaceState(null, '', location.pathname + (p.toString() ? `?${p}` : '') + location.hash);
  setTimeout(() => {
    if (!state.settings || isLocked()) return;
    showTab('group');
    toast('👋 קיבלת הזמנה לקבוצה!');
  }, 300);
})();
if (groupsData && isSignedIn() && groupsData.me !== session.user_id) clearGroupsLocal();
