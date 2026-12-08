// Daily Dashboard UI. Plain JS, no framework.
(function () {
  'use strict';
  const C = window.DashCore;
  const B = window.Backend;
  const $ = (id) => document.getElementById(id);
  const esc = C.esc;
  const LS = window.localStorage;

  // ---------------------------------------------------------------- state
  const S = {
    cats: [],
    weeks: {},            // monKey -> { at: ms, raw: [] }
    idx: new Map(),       // day -> Ev[]
    days: {},             // day -> {status, note, updatedAt}
    deadlines: [],
    selDay: C.dayKey(new Date()),
    weekMon: C.mondayOf(new Date()),
    tab: LS.getItem('dash-tab') || 'missed',
    mode: LS.getItem('dash-mode') || 'normal',
    autoHide: LS.getItem('dash-autohide') == null ? 5 : +LS.getItem('dash-autohide'),  // seconds before the widget hides itself; 0 = never
    miniHidden: false,
    corner: LS.getItem('dash-corner') || 'br',
    reminders: LS.getItem('dash-rem') === '1',
    status: { text: '', err: false, action: '' },
    lastOk: 0,
    openDesc: new Set(),
    missedAll: false,
    showDone: false,
    confirmDel: null,
    menuOpen: false,
    auth: { has_client: true, signed_in: true },
    autostart: false,
    noteState: '',
    tomb: {},             // deleted deadline id -> ISO time (for sync)
    sync: { at: 0, err: '' },
    mobile: false,
    update: null,         // { version, notes } when a newer release exists (desktop)
    version: '',
  };
  const now = () => new Date();
  const todayKey = () => C.dayKey(now());
  const monKey = (d) => C.dayKey(d);

  // ---------------------------------------------------------------- cache
  function lsGet(k, def) {
    try { const v = LS.getItem(k); return v == null ? def : JSON.parse(v); } catch (_) { return def; }
  }
  function lsSet(k, v) {
    try { LS.setItem(k, JSON.stringify(v)); } catch (_) { pruneCache(); }
  }
  function pruneCache() {
    // Keep the 12 most recent weeks of events.
    const keys = Object.keys(LS).filter((k) => k.startsWith('dash-ev-')).sort();
    keys.slice(0, Math.max(0, keys.length - 12)).forEach((k) => LS.removeItem(k));
    const nt = Object.keys(LS).filter((k) => k.startsWith('dash-nt-')).sort();
    nt.slice(0, Math.max(0, nt.length - 3)).forEach((k) => LS.removeItem(k));
  }
  function loadCache() {
    const cfg = lsGet('dash-cfg', null);
    S.cats = C.prepCats(cfg ? cfg.categories : []);
    for (const k of Object.keys(LS)) {
      if (k.startsWith('dash-ev-')) { const w = lsGet(k); if (w && w.raw) S.weeks[k.slice(8)] = w; }
      else if (k.startsWith('dash-tk-')) S.days[k.slice(8)] = C.cleanDay(lsGet(k));
    }
    S.deadlines = (lsGet('dash-dl', []) || []).map((d) => C.cleanDeadline(d.id, d)).filter(Boolean);
    S.tomb = lsGet('dash-tomb', {}) || {};
    S.sync.at = +(LS.getItem('dash-sync-at') || 0);
    rebuildIndex();
    const at = Math.max(0, ...Object.values(S.weeks).map((w) => w.at || 0));
    if (at) setStatus('Saved copy ' + C.fmtHM(new Date(at)) + ' · updating…');
    else setStatus('Loading…');
  }
  function rebuildIndex() {
    S.idx = C.buildIndex(Object.values(S.weeks).map((w) => w.raw), S.cats);
  }

  // ---------------------------------------------------------------- persistence (write queue)
  const queue = new Map(); // key -> value | null (delete)
  let flushTimer = 0, saveErr = '';
  function enqueue(key, value) {
    queue.set(key, value);
    if (!flushTimer) flushTimer = setTimeout(flush, 0);
  }
  async function flush() {
    flushTimer = 0;
    for (const [key, value] of Array.from(queue)) {
      try {
        if (value === null) await B.del(key); else await B.write(key, value);
        if (queue.get(key) === value) queue.delete(key);
        saveErr = '';
      } catch (e) {
        saveErr = 'Could not save (' + String(e).split(' ').slice(0, 2).join(' ') + ')';
        flushTimer = setTimeout(flush, 30000);
        break;
      }
    }
    if (saveErr) setStatus(saveErr, true);
    else if (S.status.text.startsWith('Could not save')) setStatus(okStatus());
  }

  function dayObj(day) {
    return S.days[day] || (S.days[day] = { status: {}, note: '', updatedAt: '' });
  }
  function saveDay(day) {
    const d = dayObj(day);
    d.updatedAt = new Date().toISOString();
    lsSet('dash-tk-' + day, d);
    enqueue('days/' + day, d);
    scheduleSync();
  }
  const statusOf = (e) => (S.days[e.day] && S.days[e.day].status[e.id]) || '';

  function setEvStatus(ev, val, toggle) {
    const d = dayObj(ev.day);
    if (toggle && d.status[ev.id] === val) delete d.status[ev.id];
    else d.status[ev.id] = val;
    saveDay(ev.day);
    renderNow(); // instant feedback
  }
  function saveDeadlines() {
    lsSet('dash-dl', S.deadlines);
  }
  function touchDeadline(d) {
    d.updatedAt = new Date().toISOString();
    saveDeadlines(); enqueue('deadlines/' + d.id, stripId(d)); scheduleSync();
  }

  // ---------------------------------------------------------------- Drive sync
  // One JSON file in the user's Drive appDataFolder. Merge rules live in core.js (mergeSync).
  let syncing = false, syncTimer = 0;
  function scheduleSync(ms) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, ms == null ? 4000 : ms);
  }
  function localDoc() {
    const deadlines = {};
    for (const d of S.deadlines) deadlines[d.id] = stripId(d);
    const days = {};
    for (const [k, v] of Object.entries(S.days)) if (v.updatedAt) days[k] = v;
    return { v: 1, days, deadlines, tomb: S.tomb };
  }
  function applyMerged(m) {
    let changed = false;
    for (const [k, v] of Object.entries(m.days)) {
      const cur = S.days[k];
      if (cur && C.canon(cur) === C.canon(v)) continue;
      S.days[k] = v; lsSet('dash-tk-' + k, v); enqueue('days/' + k, v); changed = true;
      if (k === noteDay && !noteTimer && $('noteTa') && document.activeElement !== $('noteTa')) $('noteTa').value = v.note || '';
    }
    const next = [];
    for (const [id, v] of Object.entries(m.deadlines)) {
      const d = C.cleanDeadline(id, v); if (!d) continue;
      const cur = S.deadlines.find((x) => x.id === id);
      if (!cur || C.canon(stripId(cur)) !== C.canon(stripId(d))) { enqueue('deadlines/' + id, stripId(d)); changed = true; }
      next.push(d);
    }
    for (const d of S.deadlines) if (!m.deadlines[d.id]) { enqueue('deadlines/' + d.id, null); changed = true; }
    S.deadlines = next; saveDeadlines();
    if (C.canon(S.tomb) !== C.canon(m.tomb)) { S.tomb = m.tomb; lsSet('dash-tomb', S.tomb); enqueue('meta/tomb', S.tomb); }
    if (changed) render();
  }
  async function syncNow() {
    clearTimeout(syncTimer); syncTimer = 0;
    if (syncing || !S.auth.has_client || !S.auth.signed_in) return;
    syncing = true;
    try {
      commitNote();
      const remotes = await B.drivePull();
      const merged = C.mergeSync([localDoc()].concat(remotes.map((r) => r.data)), Date.now());
      applyMerged(merged);
      const target = remotes[0];
      if (!target || remotes.length > 1 || C.canon(target.data) !== C.canon(merged)) {
        await B.drivePush(target ? target.id : null, merged);
      }
      S.sync = { at: Date.now(), err: '' };
      LS.setItem('dash-sync-at', String(S.sync.at));
      if (S.status.text.startsWith('Sync')) setStatus(okStatus());
    } catch (e) {
      e = String(e);
      S.sync.err = e;
      if (e.includes('NEED_SCOPE')) setStatus('Sync needs Drive permission – sign in again', true, 'reconnect');
      else if (e.includes('NEED_AUTH')) handleFetchError(e);
      // Network errors: stay quiet, retry on the next timer.
    }
    syncing = false;
    render();
  }

  // ---------------------------------------------------------------- data loading
  function weekRange(mon) {
    const isCur = monKey(mon) === monKey(C.mondayOf(now()));
    return [mon, C.addDays(mon, isCur ? 8 : 7)];
  }
  const inflight = new Map();
  function fetchWeek(mon) {
    const k = monKey(mon);
    if (inflight.has(k)) return inflight.get(k);
    const [a, b] = weekRange(mon);
    const p = B.fetchEvents(a.toISOString(), b.toISOString())
      .then((raw) => {
        S.weeks[k] = { at: Date.now(), raw: raw.map(slim) };
        lsSet('dash-ev-' + k, S.weeks[k]);
        rebuildIndex();
        S.lastOk = Date.now();
        setStatus(okStatus());
        render();
      })
      .catch((e) => handleFetchError(String(e)))
      .finally(() => inflight.delete(k));
    inflight.set(k, p);
    return p;
  }
  function slim(r) {
    return { id: r.id, summary: r.summary || '', location: r.location || '', description: (r.description || '').slice(0, 4000), start: r.start, end: r.end };
  }
  function okStatus() {
    const at = S.lastOk || Math.max(0, ...Object.values(S.weeks).map((w) => w.at || 0)) || Date.now();
    return 'Updated ' + C.fmtHM(new Date(at));
  }
  function handleFetchError(e) {
    if (e.includes('NEED_AUTH')) {
      S.auth.signed_in = false;
      setStatus('Google Calendar needs to reconnect', true, 'reconnect');
    } else if (e.includes('NO_CLIENT')) {
      S.auth.has_client = false;
      showSetup();
    } else {
      const at = Math.max(0, ...Object.values(S.weeks).map((w) => w.at || 0));
      setStatus('Calendar unavailable' + (at ? ' – showing ' + C.fmtHM(new Date(at)) : '') , true);
    }
  }

  /** Weeks needed: viewed week ± 1, plus every week touching the last 14 days (Missed tab). */
  function neededWeeks() {
    const set = new Map();
    const add = (d) => set.set(monKey(d), d);
    add(S.weekMon); add(C.addDays(S.weekMon, -7)); add(C.addDays(S.weekMon, 7));
    const t = C.mondayOf(now());
    for (let m = C.mondayOf(C.addDays(now(), -13)); m <= t; m = C.addDays(m, 7)) add(m);
    return Array.from(set.values());
  }
  function refreshDue(force) {
    if (!S.auth.has_client || !S.auth.signed_in) return Promise.resolve();
    const curK = monKey(C.mondayOf(now()));
    const viewK = monKey(S.weekMon);
    const jobs = [];
    // Viewed and current week first so the screen updates as soon as possible.
    const order = neededWeeks().sort((a, b) => rank(monKey(a)) - rank(monKey(b)));
    function rank(k) { return k === viewK ? 0 : k === curK ? 1 : 2; }
    for (const m of order) {
      const k = monKey(m), w = S.weeks[k];
      const maxAge = k === curK ? 5 * 60000 : 15 * 60000;
      if (force || !w || Date.now() - w.at > maxAge) jobs.push(fetchWeek(m));
    }
    return Promise.all(jobs);
  }

  async function loadStore() {
    try {
      const cfg = await B.config();
      lsSet('dash-cfg', cfg);
      S.cats = C.prepCats(cfg.categories);
      rebuildIndex();
    } catch (_) { /* keep cached */ }
    try {
      for (const [key, val] of await B.list('days')) {
        const day = key.slice(5), disk = C.cleanDay(val), mem = S.days[day];
        // Newer write wins; pending local edits are kept.
        if (!mem || (disk.updatedAt || '') >= (mem.updatedAt || '')) { S.days[day] = disk; lsSet('dash-tk-' + day, disk); }
        else enqueue('days/' + day, mem);
      }
      const dls = [];
      for (const [key, val] of await B.list('deadlines')) {
        const d = C.cleanDeadline(key.slice(10), val); if (d) dls.push(d);
      }
      S.deadlines = dls; saveDeadlines();
      const tomb = await B.read('meta/tomb').catch(() => null);
      if (tomb && typeof tomb === 'object') { S.tomb = Object.assign({}, tomb, S.tomb); lsSet('dash-tomb', S.tomb); }
    } catch (e) {
      setStatus('Could not read saved data (' + String(e).slice(0, 30) + ')', true);
    }
    render();
  }

  // ---------------------------------------------------------------- status line
  function setStatus(text, err, action) {
    S.status = { text, err: !!err, action: action || '' };
    const el = $('status');
    if (!el) return;
    el.textContent = text;
    el.className = 'status' + (err ? ' err' : '');
    renderStatusAction();
  }

  function renderStatusAction() {
    let h = '';
    if (S.status.action === 'reconnect') h = '<button class="btn small primary" data-act="login">Reconnect</button>';
    else if (S.update) h = `<button class="btn small primary" data-act="update" title="A new version is ready">Update ${esc(S.update.version)}</button>`;
    setHTML($('statusAction'), h);
  }

  // ---------------------------------------------------------------- auto-update (desktop)
  async function checkUpdate() {
    if (S.mobile) return;
    try {
      const u = await B.updateCheck();
      S.update = u || null;
      renderStatusAction();
    } catch (_) { /* no release yet or offline: try again later */ }
  }
  function showUpdateDialog() {
    const m = $('modal');
    m.hidden = false;
    m.innerHTML = `<div class="confirm-card" role="dialog" aria-modal="true">
      <h2>Update to ${esc(S.update.version)}?</h2>
      <p>${esc(S.update.notes || 'A new version of Daily Dashboard is available.')}</p>
      <p class="mute" style="font-size:13px;text-align:center">The app closes, installs the update and opens again. Your ticks, notes and sign-in are kept.</p>
      <div class="confirm-actions">
        <button class="btn" data-act="modal-close">Later</button>
        <button class="btn primary" data-act="update-install">Install &amp; restart</button>
      </div></div>`;
  }
  async function installUpdate() {
    $('modal').hidden = true;
    commitNote();
    await flush();
    setStatus('Downloading update ' + S.update.version + '…');
    try { await B.updateInstall(); } catch (e) { setStatus('Update failed: ' + String(e).slice(0, 80), true); }
  }

  // ---------------------------------------------------------------- render helpers
  function setHTML(el, html) {
    if (el && el._h !== html) { el.innerHTML = html; el._h = html; }
  }
  let rafId = 0;
  function render() {
    if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; renderAll(); });
  }
  function renderNow() {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    renderAll();
  }
  const colorOf = (cat) => cat.color;  // single light (beige) theme
  const dayEvs = (k) => S.idx.get(k) || [];
  let lastCurId = null, lastScrollKey = '';

  function renderAll() {
    const t0 = performance.now();
    document.body.classList.toggle('mini', S.mode === 'mini');
    if (S.mode === 'mini') { renderMini(); tick(); updateBadge(); return; }
    renderTop(); renderNowPane(); renderSchedule(); renderTabs(); renderMenu();
    tick(); updateBadge();
    window.__lastRenderMs = performance.now() - t0;
  }

  // ---------------------------------------------------------------- top bar
  function renderTop() {
    const sel = C.parseDay(S.selDay), tk = todayKey();
    const evs = dayEvs(S.selDay);
    const plan = evs.filter((e) => e.cat.progress).reduce((s, e) => s + e.min, 0);
    $('title').textContent = (S.selDay === tk ? 'Today · ' : '') + C.fmtDayLong(sel);
    $('subtitle').textContent = evs.length + ' blocks · ' + C.fmtHours(plan) + ' scheduled';
    const wl = $('weeklabel');
    wl.textContent = C.weekLabel(S.weekMon, now());
    wl.classList.toggle('other', monKey(S.weekMon) !== monKey(C.mondayOf(now())));
    let h = '';
    for (let i = 0; i < 7; i++) {
      const d = C.addDays(S.weekMon, i), k = C.dayKey(d);
      const st = C.stats(dayEvs(k), statusOf);
      const dl = S.deadlines.some((x) => !x.done && x.date === k);
      h += `<button class="day${k === S.selDay ? ' sel' : ''}${k === tk ? ' today' : ''}" data-act="day" data-day="${k}">` +
        `<b>${C.fmtDayShort(d).split(' ')[0]}</b>${d.getDate()} ${C.fmtDayShort(d).split(' ')[2]}` +
        (dl ? '<span class="dot" title="Deadline"></span>' : '') +
        `<div class="bar"><i style="width:${C.pct(st.done, st.plan)}%"></i></div></button>`;
    }
    setHTML($('days'), h);
    $('miniBtn').title = S.autoHide ? `Small widget in the corner; hides itself after ${S.autoHide} s` : 'Small always-on-top widget';
    const rb = $('remBtn');
    rb.textContent = S.reminders ? 'Reminders on' : 'Turn on reminders';
    rb.classList.toggle('on', S.reminders);
  }

  // ---------------------------------------------------------------- now pane
  function renderNowPane() {
    const n = now(), tk = todayKey();
    const evs = dayEvs(tk);
    const { cur, next } = C.nowInfo(evs, n);
    const color = cur ? colorOf(cur.cat) : 'var(--now)';
    let h = `<div class="label">Now</div>
      <div class="ring-wrap"><svg viewBox="0 0 120 120">
        <circle class="ring-bg" cx="60" cy="60" r="52" fill="none" stroke-width="9"/>
        <circle class="ring-fg" id="ringFg" cx="60" cy="60" r="52" fill="none" stroke-width="9" pathLength="100" stroke="${esc(color)}" stroke-dasharray="0 100"/>
      </svg><div class="ring-mid"><div class="cd" id="cd">--:--</div><div class="cd-sub" id="cdSub"></div></div></div>`;
    if (cur) {
      h += `<div><div class="cur-name">${esc(cur.title)}</div>
        <div class="cur-meta">${esc(cur.cat.name)} · ${C.fmtHM(cur.start)}–${C.fmtHM(cur.end)}${cur.loc ? ' · ' + esc(cur.loc) : ''}</div></div>`;
    } else {
      h += `<div><div class="cur-name">${next ? 'Free right now' : 'Nothing left today'}</div></div>`;
    }
    if (next) {
      h += `<div class="box"><div class="label">Up next</div>
        <div style="font-weight:600">${esc(next.title)}</div>
        <div class="cur-meta">${C.fmtHM(next.start)} · <span id="nextIn"></span></div></div>`;
    }
    const st = C.stats(evs, statusOf), p = C.pct(st.done, st.plan);
    h += `<div class="box"><div class="label">Today's progress</div>
      <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="prog-big">${C.fmtHours(st.done)} / ${C.fmtHours(st.plan)}</span><span class="mute">${p}%</span></div>
      <div class="bar"><i style="width:${p}%"></i></div>`;
    for (const c of st.cats.values()) {
      h += `<div class="catrow"><span>${esc(c.cat.name)}</span><div class="bar"><i style="width:${C.pct(c.done, c.plan)}%;background:${esc(colorOf(c.cat))}"></i></div><span>${C.fmtHours(c.done)}/${C.fmtHours(c.plan)}</span></div>`;
    }
    h += '</div>';
    setHTML($('nowPane'), h);
    lastCurId = cur ? cur.id : null;
  }

  // ---------------------------------------------------------------- schedule
  function renderSchedule() {
    const n = now(), evs = dayEvs(S.selDay), isToday = S.selDay === todayKey();
    const counted = evs.filter((e) => e.cat.progress);
    const doneN = counted.filter((e) => statusOf(e) === 'done').length;
    $('schedCount').textContent = counted.length ? doneN + '/' + counted.length + ' done' : '';
    if (!evs.length) {
      setHTML($('schedList'), `<div class="empty">${Object.keys(S.weeks).length ? 'No blocks on this day.' : 'Loading calendar…'}</div>`);
      return;
    }
    let h = '', nowPlaced = !isToday, prevEnd = null;
    const nowLine = `<div class="nowline" id="nowLine">${C.fmtHM(n)}</div>`;
    for (const e of evs) {
      if (prevEnd && e.start - prevEnd >= 30 * 60000) {
        if (!nowPlaced && n < e.start && n >= prevEnd) { h += nowLine; nowPlaced = true; }
        h += `<div class="gap">free ${C.fmtDur((e.start - prevEnd) / 60000)}</div>`;
      }
      if (!nowPlaced && n < e.start) { h += nowLine; nowPlaced = true; }
      const st = statusOf(e);
      const isCur = isToday && e.start <= n && n < e.end;
      const overdue = !st && e.cat.progress && e.end <= n;
      const cls = ['row', st, isCur ? 'cur' : '', overdue ? 'overdue' : ''].filter(Boolean).join(' ');
      h += `<div class="${cls}" style="--c:${esc(colorOf(e.cat))}" data-ev="${esc(e.id)}"${isCur ? ' id="curRow"' : ''}>
        <div class="t"><b>${C.fmtHM(e.start)}</b><small>${C.fmtHM(e.end)}</small></div>
        <div class="rail"></div>
        <div class="body"><div class="name" data-act="desc" data-id="${esc(e.id)}" tabindex="0">${esc(e.title)}</div>
          <div class="meta">${esc(e.cat.name)} · ${C.fmtDur(e.min)}${e.loc ? ' · ' + esc(e.loc) : ''}</div></div>
        <div class="acts">${e.cat.progress ? `
          <button class="tg d${st === 'done' ? ' on' : ''}" data-act="st" data-v="done" data-id="${esc(e.id)}" data-day="${e.day}" title="Done" aria-pressed="${st === 'done'}">✓</button>
          <button class="tg s${st === 'skip' ? ' on' : ''}" data-act="st" data-v="skip" data-id="${esc(e.id)}" data-day="${e.day}" title="Skip" aria-pressed="${st === 'skip'}">–</button>` : ''}</div>
        ${S.openDesc.has(e.id) ? `<div class="desc">${esc(C.stripHtml(e.desc) || 'No description.')}</div>` : ''}
      </div>`;
      prevEnd = prevEnd && prevEnd > e.end ? prevEnd : e.end;
    }
    if (!nowPlaced) h += nowLine;
    setHTML($('schedList'), h);
    const sk = S.selDay + '|' + Object.keys(S.weeks).length;
    if (sk !== lastScrollKey) { lastScrollKey = sk; scrollToNow(); }
  }
  function scrollToNow() {
    const list = $('schedList');
    const target = $('curRow') || $('nowLine');
    if (!target) { list.scrollTop = 0; return; }
    list.scrollTop = Math.max(0, target.offsetTop - list.offsetTop - 80);
  }

  // ---------------------------------------------------------------- tabs
  const TABS = [['missed', 'Missed'], ['deadlines', 'Deadlines'], ['week', 'Week'], ['notes', 'Notes']];
  function renderTabs() {
    const n = now(), tk = todayKey();
    const miss = C.missed(S.idx, statusOf, n);
    const openDl = S.deadlines.filter((d) => !d.done);
    const dlHot = openDl.some((d) => C.dlDaysLeft(d, tk) <= 2);
    const badges = { missed: [miss.length, miss.length > 0], deadlines: [openDl.length, dlHot] };
    let tb = '';
    for (const [k, label] of TABS) {
      const b = badges[k];
      tb += `<button class="tab${S.tab === k ? ' sel' : ''}" data-act="tab" data-tab="${k}">${label}${b ? `<span class="badge${b[1] ? ' hot' : ''}">${b[0]}</span>` : ''}</button>`;
    }
    setHTML($('tabbar'), tb);
    const body = $('tabBody');
    if (S.tab === 'missed') setHTML(body, tabMissed(miss));
    else if (S.tab === 'deadlines') setHTML(body, tabDeadlines(tk));
    else if (S.tab === 'week') setHTML(body, tabWeek(tk));
    else renderNotes(body);
  }

  function tabMissed(miss) {
    if (!miss.length) return '<div class="empty">Nothing missed in the last 14 days.</div>';
    const total = miss.reduce((s, e) => s + e.min, 0);
    const shown = S.missedAll ? miss : miss.slice(0, 8);
    let h = `<p class="mute" style="margin:0 0 10px">${miss.length} block${miss.length > 1 ? 's' : ''} · ${C.fmtHours(total)} past their time and not done</p>`;
    for (const e of shown) {
      const st = statusOf(e);
      h += `<div class="card mrow" style="--c:${esc(colorOf(e.cat))}"><div class="sw"></div>
        <div style="min-width:0"><div style="font-weight:600;overflow-wrap:anywhere">${esc(e.title)}</div>
        <div class="meta mute" style="font-size:13px">${C.fmtDayShort(e.start)} · ${C.fmtHM(e.start)} · ${esc(e.cat.name)} · ${C.fmtDur(e.min)}${st === 'skip' ? ' · skipped' : ''}</div></div>
        <div class="acts"><button class="btn small" data-act="mk" data-v="done" data-id="${esc(e.id)}" data-day="${e.day}">✓ Made up</button>
        <button class="btn small" data-act="mk" data-v="drop" data-id="${esc(e.id)}" data-day="${e.day}">Drop</button></div></div>`;
    }
    if (miss.length > 8) h += `<button class="btn small" data-act="missed-all">${S.missedAll ? 'Show less' : 'Show all (' + miss.length + ')'}</button>`;
    return h;
  }

  function dlColor(d, tk) {
    const lv = C.dlLevel(d, tk);
    if (lv === 'red') return 'var(--red)';
    if (lv === 'amber') return 'var(--amber)';
    const cat = S.cats.find((c) => c.name === C.dlTypeName(d.type));
    return cat ? colorOf(cat) : 'var(--now)';
  }
  function tabDeadlines(tk) {
    const list = C.sortDeadlines(S.deadlines).filter((d) => S.showDone || !d.done);
    let h = '';
    if (!list.length) h += '<div class="empty" style="padding:16px">No deadlines.</div>';
    for (const d of list) {
      const lb = C.dlLabel(d, tk);
      h += `<div class="card dl${d.done ? ' done' : ''}" style="--c:${dlColor(d, tk)}">
        <div class="big">${esc(lb.big)}<small>${esc(lb.small)}</small></div>
        <div style="min-width:0"><div style="font-weight:600;overflow-wrap:anywhere">${esc(d.title)}</div>
        <div class="mute" style="font-size:13px">${esc(C.dlTypeName(d.type))} · ${C.fmtDayShort(C.parseDay(d.date))}${d.time ? ' · ' + esc(d.time) : ''}</div></div>
        <div class="acts"><button class="btn small" data-act="dl-done" data-id="${esc(d.id)}">${d.done ? 'Reopen' : 'Done'}</button>
        <button class="btn small danger" data-act="dl-del" data-id="${esc(d.id)}">${S.confirmDel === d.id ? 'Sure?' : 'Delete'}</button></div></div>`;
    }
    const nDone = S.deadlines.filter((d) => d.done).length;
    if (nDone) h += `<button class="btn small" data-act="dl-showdone" style="margin-bottom:12px">${S.showDone ? 'Hide completed' : 'Show completed (' + nDone + ')'}</button>`;
    h += `<div class="card"><div class="label" style="margin-bottom:8px">Add deadline</div>
      <form class="add" id="dlForm" autocomplete="off">
        <input class="wide" name="title" placeholder="Title" maxlength="200" required>
        <input type="date" name="date" required value="${S.selDay}">
        <input type="time" name="time">
        <select name="type">${C.DL_TYPES.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
        <button class="btn primary" type="submit">Add</button>
      </form></div>`;
    return h;
  }

  function tabWeek(tk) {
    const cols = [], all = [];
    for (let i = 0; i < 7; i++) {
      const d = C.addDays(S.weekMon, i), k = C.dayKey(d);
      const evs = dayEvs(k); all.push(...evs);
      const st = C.stats(evs, statusOf);
      cols.push({ d, k, plan: st.plan, done: st.done });
    }
    const st = C.stats(all, statusOf);
    const max = Math.max(1, ...cols.map((c) => c.plan));
    let h = `<div class="box"><div class="label">${esc(C.weekLabel(S.weekMon, now()))}</div>
      <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="prog-big">${C.fmtHours(st.done)} / ${C.fmtHours(st.plan)}</span><span class="mute">${C.pct(st.done, st.plan)}%</span></div>
      <div class="chart">${cols.map((c) => `<div class="col" title="${C.fmtHours(c.done)} / ${C.fmtHours(c.plan)}"><div class="plan" style="height:${(c.plan / max) * 100}%"></div><div class="done" style="height:${(c.done / max) * 100}%"></div></div>`).join('')}</div>
      <div class="chart-l">${cols.map((c) => `<span class="${c.k === tk ? 'today' : ''}">${C.fmtDayShort(c.d).split(' ')[0]}</span>`).join('')}</div></div>
      <div class="box" style="margin-top:10px"><div class="label">By category</div>`;
    for (const c of st.cats.values()) {
      h += `<div class="catrow"><span>${esc(c.cat.name)}</span><div class="bar"><i style="width:${C.pct(c.done, c.plan)}%;background:${esc(colorOf(c.cat))}"></i></div><span>${C.fmtHours(c.done)}/${C.fmtHours(c.plan)}</span></div>`;
    }
    if (!st.cats.size) h += '<div class="mute" style="font-size:13px">No blocks this week.</div>';
    return h + '</div>';
  }

  // Notes: textarea is created once per day so typing never re-renders it.
  let noteTimer = 0, noteDay = '';
  function renderNotes(body) {
    const ta = $('noteTa');
    const html = `<div class="label" style="margin-bottom:8px">Note · ${esc(C.fmtDayLong(C.parseDay(S.selDay)))}</div><textarea id="noteTa" placeholder="Write anything about this day…"></textarea><div class="mute" style="font-size:12px;margin-top:6px" id="noteSt"></div>`;
    if (!ta || noteDay !== S.selDay) {
      commitNote();
      body.innerHTML = html; body._h = html;
      noteDay = S.selDay;
      $('noteTa').value = (S.days[S.selDay] || {}).note || '';
      $('noteSt').textContent = '';
    }
  }
  function commitNote() {
    if (!noteTimer) return;
    clearTimeout(noteTimer); noteTimer = 0;
    const ta = $('noteTa'); if (!ta || !noteDay) return;
    dayObj(noteDay).note = ta.value; saveDay(noteDay);
  }
  document.addEventListener('input', (ev) => {
    if (ev.target.id !== 'noteTa') return;
    $('noteSt').textContent = 'Typing…';
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      noteTimer = 0;
      dayObj(noteDay).note = ev.target.value; saveDay(noteDay);
      const st = $('noteSt'); if (st) st.textContent = 'Saved ' + C.fmtHM(now());
    }, 1200);
  });

  // ---------------------------------------------------------------- menu & setup
  function renderMenu() {
    const m = $('menu');
    m.hidden = !S.menuOpen;
    if (!S.menuOpen) return;
    setHTML(m, `
      ${S.mobile ? '' : `<button class="btn" data-act="autostart" role="switch" aria-checked="${S.autostart}">Start with Windows <span class="toggle${S.autostart ? ' on' : ''}"></span></button>`}
      <button class="btn" data-act="sync">Sync now${S.sync.at ? ` <span class="mute">· last ${C.fmtHM(new Date(S.sync.at))}</span>` : ''}</button>
      ${S.sync.err && !S.sync.err.startsWith('NETWORK') ? `<div class="red" style="font-size:12px">Sync: ${esc(S.sync.err.slice(0, 80))}</div>` : ''}
      <button class="btn" data-act="login">${S.auth.signed_in ? 'Reconnect Google Calendar' : 'Sign in to Google Calendar'}</button>
      ${S.auth.signed_in ? '<button class="btn" data-act="logout">Sign out</button>' : ''}
      <button class="btn" data-act="setup">Google client setup…</button>
      ${S.mobile ? '' : `<button class="btn" data-act="autohide" title="Click to change">Widget hides after <b>${S.autoHide ? S.autoHide + ' s' : 'never'}</b></button>`}
      ${S.mobile ? '' : '<button class="btn" data-act="folder">Open data folder (config.json)</button>'}
      ${S.mobile ? '' : `<button class="btn" data-act="update-check">Check for updates${S.version ? ` <span class="mute">· v${esc(S.version)}</span>` : ''}</button>`}
      ${B.mock ? '<div class="mute" style="font-size:12px">Preview mode: sample data</div>' : ''}`);
  }
  function showSetup() {
    const el = $('setup');
    el.hidden = false;
    el.innerHTML = `<div class="setup-card">
      <h2>Connect Google Calendar</h2>
      <p class="mute">Daily Dashboard reads your calendar with your own Google OAuth client (read-only). One-time setup:</p>
      <ol>
        <li>Open <b>console.cloud.google.com</b>, create a project, enable <b>Google Calendar API</b> and <b>Google Drive API</b>.</li>
        <li>OAuth consent screen: External, add scopes <code>calendar.readonly</code> and <code>drive.appdata</code>, then <b>Publish app</b> (in Testing mode Google expires your sign-in every 7 days).</li>
        <li>Credentials → Create credentials → OAuth client ID → <b>Desktop app</b> → Download JSON.</li>
        <li>Choose that JSON file below, then Sign in.</li>
      </ol>
      <div class="row2">
        <label class="btn">Choose client JSON…<input type="file" accept=".json,application/json" id="clientFile" hidden></label>
        <button class="btn primary" data-act="login" ${S.auth.has_client ? '' : 'disabled'}>Sign in with Google</button>
        <button class="btn" data-act="setup-close">Close</button>
      </div>
      <p class="mute" id="setupMsg" style="font-size:13px">${S.auth.has_client ? 'Client file found.' : 'No client file yet.'}</p>
    </div>`;
  }
  document.addEventListener('change', async (ev) => {
    if (ev.target.id !== 'clientFile' || !ev.target.files[0]) return;
    const text = await ev.target.files[0].text();
    try {
      await B.importClient(text);
      S.auth.has_client = true;
      showSetup();
      $('setupMsg').textContent = 'Client saved. Now sign in.';
    } catch (e) { $('setupMsg').textContent = 'Not a valid client file: ' + e; }
  });

  async function doLogin() {
    if (!S.auth.has_client) { showSetup(); return; }
    setStatus('Waiting for Google sign-in in your browser…');
    try {
      await B.login();
      S.auth.signed_in = true;
      $('setup').hidden = true;
      setStatus('Signed in · loading…');
      await refreshDue(true);
      syncNow();
    } catch (e) {
      setStatus('Sign-in failed: ' + String(e).slice(0, 80), true, 'reconnect');
    }
    render();
  }

  // ---------------------------------------------------------------- mini widget
  function nextDeadline(tk) {
    return C.sortDeadlines(S.deadlines.filter((d) => !d.done && C.dlDaysLeft(d, tk) >= 0 && C.dlDaysLeft(d, tk) <= 7))[0] || null;
  }
  function timesUp(evs, n) {
    // Latest block that ended in the last 30 minutes and is not marked.
    let hit = null;
    for (const e of evs) if (e.cat.progress && !statusOf(e) && e.end <= n && n - e.end < 30 * 60000) hit = e;
    return hit;
  }
  let lastUpId = '';
  function renderMini() {
    const n = now(), tk = todayKey(), evs = dayEvs(tk);
    const { cur, next } = C.nowInfo(evs, n);
    document.body.classList.toggle('collapsed', S.miniHidden);
    if (S.miniHidden) {
      const up0 = timesUp(evs, n);
      if (up0 && up0.id !== lastUpId) { lastUpId = up0.id; setTimeout(() => peekMini(10000), 0); }
      const m = $('mini');
      m.classList.toggle('alert', !!up0);
      setHTML(m, `<div class="peek" title="Daily Dashboard"><i id="miniTab" style="background:${esc(cur ? colorOf(cur.cat) : 'var(--now)')}"></i></div>`);
      lastCurId = cur ? cur.id : null;
      return;
    }
    const dl = nextDeadline(tk);
    let right;
    if (dl) {
      const left = C.dlDaysLeft(dl, tk);
      right = `<span class="right ${C.dlLevel(dl, tk) || ''}">Due: ${esc(dl.title)} · ${left === 0 ? 'today' : left === 1 ? '1 day' : left + ' days'}</span>`;
    } else {
      const st = C.stats(evs, statusOf);
      right = `<span class="right">Today ${C.fmtHours(st.done)} / ${C.fmtHours(st.plan)}</span>`;
    }
    const up = timesUp(evs, n);
    if (up) lastUpId = up.id;
    const color = cur ? colorOf(cur.cat) : 'var(--now)';
    let l5;
    if (up) {
      l5 = `<span class="nx alert" data-tauri-drag-region>Time's up: "${esc(up.title)}" – done?</span><span class="mb">
        <button class="btn" data-act="st" data-v="done" data-id="${esc(up.id)}" data-day="${up.day}">Mark done</button>
        <button class="btn" data-act="st" data-v="skip" data-id="${esc(up.id)}" data-day="${up.day}">Skip</button>
        <button class="btn" data-act="expand" title="Expand">⤢</button></span>`;
    } else {
      l5 = `<span class="nx" data-tauri-drag-region>${next ? `Next: ${esc(next.title)} · ${C.fmtHM(next.start)} (<span id="miniIn"></span>)` : 'No more blocks today'}</span><span class="mb">
        ${cur && cur.cat.progress ? `<button class="btn" data-act="st" data-v="done" data-id="${esc(cur.id)}" data-day="${cur.day}">${statusOf(cur) === 'done' ? '✓ Done' : 'Done'}</button>` : ''}
        <button class="btn" data-act="corner" title="Move to next corner">Corner</button>
        <button class="btn" data-act="expand" title="Expand">Expand</button></span>`;
    }
    const h = `<div class="l1" data-tauri-drag-region><span class="clock" id="miniClock" data-tauri-drag-region>${C.fmtHM(n)}</span>${right}</div>
      <div class="name" data-tauri-drag-region>${cur ? esc(cur.title) : 'Free right now'}</div>
      <div class="meta" data-tauri-drag-region id="miniMeta"></div>
      <div class="bar" data-tauri-drag-region><i id="miniBar" style="width:0%;background:${esc(color)}"></i></div>
      <div class="l5">${l5}</div>`;
    const m = $('mini');
    m.classList.toggle('alert', !!up);
    setHTML(m, h);
    lastCurId = cur ? cur.id : null;
  }

  async function setMode(mode) {
    if (mode === 'mini') commitNote();
    S.mode = mode; LS.setItem('dash-mode', mode);
    S.miniHidden = false; clearTimeout(hideTimer);
    document.body.classList.remove('collapsed');
    renderNow();
    try { await B.setMode(mode, S.corner); } catch (e) { setStatus('Window: ' + e, true); }
    if (mode === 'normal') { lastScrollKey = ''; renderNow(); }
    else scheduleMiniHide();
  }

  // ---------------------------------------------------------------- widget auto-hide
  // The widget collapses after S.autoHide seconds (unless the mouse is on it) into a thin tab on the
  // screen edge. Pushing the mouse against that edge (hovering the tab) slides it back out — no click.
  // Reminders, "Time's up", the tray icon and the global hotkey also bring it back.
  let hideTimer = 0, dwellTimer = 0, miniHover = false;
  function scheduleMiniHide(extraMs) {
    clearTimeout(hideTimer);
    if (S.mode !== 'mini' || !S.autoHide || miniHover || S.miniHidden) return;
    hideTimer = setTimeout(() => {
      if (S.mode !== 'mini' || miniHover) return;
      collapseMini();
    }, S.autoHide * 1000 + (extraMs || 0));
  }
  function collapseMini() {
    clearTimeout(hideTimer);
    S.miniHidden = true;
    renderNow();
    B.miniCollapse(true, S.corner).catch(() => {});
  }
  function peekMini(extraMs) {
    if (S.mode !== 'mini') return;
    if (S.miniHidden) { S.miniHidden = false; B.miniCollapse(false, S.corner).catch(() => {}); }
    renderNow();
    scheduleMiniHide(extraMs);
  }
  // Hover comes from two sources: DOM events and the Rust cursor watcher ("mini-hover"), because on
  // Windows mouseleave does not fire reliably on this non-focusable always-on-top window.
  const LEAVE_HIDE_MS = 1500;   // after the mouse leaves, collapse again quickly
  function miniEnter() {
    if (miniHover) return;
    miniHover = true; clearTimeout(hideTimer);
    // Short dwell so brushing past the screen edge does not pop it open.
    if (S.miniHidden) dwellTimer = setTimeout(() => { if (miniHover) peekMini(); }, 150);
  }
  function miniLeave() {
    if (!miniHover) return;
    miniHover = false; clearTimeout(dwellTimer);
    if (S.mode !== 'mini' || S.miniHidden || !S.autoHide) return;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (S.mode === 'mini' && !miniHover) collapseMini(); }, Math.min(LEAVE_HIDE_MS, S.autoHide * 1000));
  }
  $('mini').addEventListener('mouseenter', miniEnter);
  $('mini').addEventListener('mouseleave', miniLeave);

  // ---------------------------------------------------------------- per-second tick (text only)
  let lastMinute = -1, lastSig = '';
  function tick() {
    const n = now(), tk = todayKey(), evs = dayEvs(tk);
    const { cur, next } = C.nowInfo(evs, n);
    // Structural change (block boundary, new minute, day rollover) → full re-render.
    const sig = (cur ? cur.id : '-') + '|' + (next ? next.id : '-') + '|' + tk;
    const minute = n.getMinutes();
    if (lastMinute !== -1 && (sig !== lastSig || minute !== lastMinute)) render();
    lastSig = sig; lastMinute = minute;
    let secs = 0, frac = 0, sub = '';
    if (cur) {
      secs = (cur.end - n) / 1000;
      frac = (n - cur.start) / (cur.end - cur.start);
      sub = 'left · until ' + C.fmtHM(cur.end);
    } else if (next) {
      secs = (next.start - n) / 1000;
      const prevEnd = evs.filter((e) => e.end <= n).reduce((m, e) => (e.end > m ? e.end : m), C.startOfDay(n));
      frac = (n - prevEnd) / Math.max(1, next.start - prevEnd);
      sub = 'until next block';
    } else sub = 'nothing left today';
    const cdText = cur || next ? C.fmtCountdown(secs) : '--:--';
    const p = Math.max(0, Math.min(100, frac * 100));
    if (S.mode === 'mini') {
      const clock = $('miniClock'); if (clock) clock.textContent = C.fmtHM(n);
      const meta = $('miniMeta');
      if (meta) meta.textContent = cur ? `${cur.cat.name} · ${cdText} left (until ${C.fmtHM(cur.end)})` : next ? `Free · ${cdText} until next` : 'Nothing left today';
      const bar = $('miniBar'); if (bar) bar.style.width = (cur ? p : 0).toFixed(1) + '%';
      const tab = $('miniTab'); if (tab) tab.style.height = (cur ? 100 - p : 100).toFixed(1) + '%';
      const mi = $('miniIn'); if (mi && next) mi.textContent = 'in ' + C.fmtDur(Math.ceil((next.start - n) / 60000));
      return;
    }
    const cd = $('cd'); if (cd) cd.textContent = cdText;
    const cs = $('cdSub'); if (cs) cs.textContent = sub;
    const ring = $('ringFg'); if (ring) ring.setAttribute('stroke-dasharray', p.toFixed(2) + ' 100');
    const ni = $('nextIn'); if (ni && next) ni.textContent = '(in ' + C.fmtDur(Math.ceil((next.start - n) / 60000)) + ')';
  }
  let tickTimer = 0;
  function startTicking() {
    if (tickTimer) return;
    tick();
    tickTimer = setInterval(tick, 1000);
  }
  function stopTicking() { clearInterval(tickTimer); tickTimer = 0; }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopTicking(); commitNote(); if (syncTimer) syncNow(); }
    else { renderNow(); startTicking(); refreshDue(false); if (Date.now() - S.sync.at > 60000) syncNow(); }
  });

  // ---------------------------------------------------------------- reminders
  function checkReminders() {
    if (!S.reminders) return;
    const n = now(), tk = todayKey();
    const key = 'dash-nt-' + tk;
    const sent = new Set(lsGet(key, []));
    let count = 0;
    for (const e of dayEvs(tk)) {
      if (count >= 2) break;
      if (!e.cat.progress) continue;
      const pre = e.id + ':pre', end = e.id + ':end';
      if (!sent.has(pre) && n >= e.start - 5 * 60000 && n < e.start) {
        sent.add(pre); count++;
        B.notify('In 5 min: ' + e.title, `${C.fmtHM(e.start)}–${C.fmtHM(e.end)}${e.loc ? ', ' + e.loc : ''}`).catch(() => {});
      }
      if (count >= 2) break;
      if (!sent.has(end) && !statusOf(e) && n >= e.end && n - e.end < 10 * 60000) {
        sent.add(end); count++;
        B.notify("Time's up: " + e.title, 'Done? Tap ✓ in the app.').catch(() => {});
      }
    }
    if (count) { lsSet(key, Array.from(sent)); peekMini(10000); }
  }

  // ---------------------------------------------------------------- taskbar badge
  let lastBadge = -1;
  function updateBadge() {
    const n = now();
    const count = dayEvs(todayKey()).filter((e) => e.cat.progress && !statusOf(e) && e.end > n).length;
    if (count === lastBadge) return;
    lastBadge = count;
    B.setTrayTooltip(count ? `Daily Dashboard · ${count} block${count > 1 ? 's' : ''} left today` : 'Daily Dashboard').catch(() => {});
    if (!count) { B.setBadge(null, 32).catch(() => {}); return; }
    const cv = $('badgeCanvas'), g = cv.getContext('2d');
    g.clearRect(0, 0, 32, 32);
    g.fillStyle = '#e6261f'; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold ' + (count > 9 ? 15 : 20) + 'px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(count > 9 ? '9+' : String(count), 16, 17);
    const data = Array.from(g.getImageData(0, 0, 32, 32).data);
    B.setBadge(data, 32).catch(() => {});
  }

  // ---------------------------------------------------------------- actions
  function findEv(day, id) { return dayEvs(day).find((e) => e.id === id); }
  function selectDay(k) {
    S.selDay = k;
    const mon = C.mondayOf(C.parseDay(k));
    if (monKey(mon) !== monKey(S.weekMon)) S.weekMon = mon;
    S.confirmDel = null;
    renderNow();
    refreshDue(false);
  }
  function shiftWeek(n) {
    const tk = todayKey();
    S.weekMon = n === 0 ? C.mondayOf(now()) : C.addDays(S.weekMon, n * 7);
    // Keep the same weekday; jump to today when returning to the current week.
    const curMon = C.mondayOf(now());
    if (monKey(S.weekMon) === monKey(curMon)) S.selDay = tk;
    else {
      const wd = (C.parseDay(S.selDay).getDay() + 6) % 7;
      S.selDay = C.dayKey(C.addDays(S.weekMon, wd));
    }
    renderNow();
    refreshDue(false);
  }

  const ACTIONS = {
    'week-prev': () => shiftWeek(-1),
    'week-next': () => shiftWeek(1),
    'week-now': () => shiftWeek(0),
    day: (el) => selectDay(el.dataset.day),
    refresh: () => { setStatus('Updating…'); refreshDue(true); syncNow(); },
    sync: () => { S.menuOpen = false; syncNow(); },
    reminders: async () => {
      S.reminders = !S.reminders;
      if (S.reminders) {
        const ok = await B.notifyPermission().catch(() => false);
        if (!ok) { S.reminders = false; setStatus('Notifications are blocked for this app', true); render(); return; }
      }
      LS.setItem('dash-rem', S.reminders ? '1' : '0');
      if (S.reminders) B.notify('Reminders on', 'You will be notified 5 minutes before each block.').catch((e) => setStatus('Notifications: ' + e, true));
      render();
    },
    mini: () => { if (!S.mobile) setMode('mini'); },
    autohide: () => {
      const steps = [3, 5, 10, 30, 0];
      S.autoHide = steps[(steps.indexOf(S.autoHide) + 1) % steps.length];
      LS.setItem('dash-autohide', String(S.autoHide));
      render();
    },
    expand: () => setMode('normal'),
    corner: async () => {
      const order = ['br', 'bl', 'tl', 'tr'];
      S.corner = order[(order.indexOf(S.corner) + 1) % 4];
      LS.setItem('dash-corner', S.corner);
      try { await B.setMode('mini', S.corner); } catch (_) {}
      scheduleMiniHide();
    },
    menu: () => { S.menuOpen = !S.menuOpen; if (S.menuOpen) B.autostartGet().then((v) => { S.autostart = v; render(); }).catch(() => {}); render(); },
    autostart: async () => {
      try { S.autostart = await B.autostartSet(!S.autostart); } catch (e) { setStatus('Autostart: ' + e, true); }
      render();
    },
    login: () => { S.menuOpen = false; doLogin(); },
    logout: async () => { S.menuOpen = false; await B.logout(); S.auth.signed_in = false; setStatus('Signed out', true, 'reconnect'); render(); },
    setup: () => { S.menuOpen = false; render(); showSetup(); },
    'setup-close': () => { $('setup').hidden = true; },
    folder: () => { S.menuOpen = false; B.openDataFolder().catch(() => {}); render(); },
    tab: (el) => {
      if (S.tab !== el.dataset.tab) commitNote();
      S.tab = el.dataset.tab; LS.setItem('dash-tab', S.tab); S.confirmDel = null; renderNow();
    },
    desc: (el) => {
      const id = el.dataset.id;
      if (S.openDesc.has(id)) S.openDesc.delete(id); else S.openDesc.add(id);
      renderNow();
    },
    st: (el) => { const e = findEv(el.dataset.day, el.dataset.id); if (e) setEvStatus(e, el.dataset.v, true); },
    mk: (el) => { const e = findEv(el.dataset.day, el.dataset.id); if (e) setEvStatus(e, el.dataset.v, false); },
    update: () => { if (S.update) showUpdateDialog(); },
    'update-install': () => installUpdate(),
    'update-check': async () => {
      S.menuOpen = false; render();
      setStatus('Checking for updates…');
      await checkUpdate();
      setStatus(S.update ? 'Update ' + S.update.version + ' available' : 'Daily Dashboard is up to date');
    },
    'modal-close': () => { $('modal').hidden = true; },
    'missed-all': () => { S.missedAll = !S.missedAll; renderNow(); },
    'dl-showdone': () => { S.showDone = !S.showDone; renderNow(); },
    'dl-done': (el) => {
      const d = S.deadlines.find((x) => x.id === el.dataset.id); if (!d) return;
      d.done = !d.done; touchDeadline(d); renderNow();
    },
    'dl-del': (el) => {
      const id = el.dataset.id;
      if (S.confirmDel !== id) { S.confirmDel = id; renderNow(); return; }
      S.confirmDel = null;
      S.deadlines = S.deadlines.filter((x) => x.id !== id);
      S.tomb[id] = new Date().toISOString(); lsSet('dash-tomb', S.tomb); enqueue('meta/tomb', S.tomb);
      saveDeadlines(); enqueue('deadlines/' + id, null); scheduleSync(); renderNow();
    },
  };
  function stripId(d) { const { id, ...rest } = d; return rest; }

  document.addEventListener('submit', (ev) => {
    if (ev.target.id !== 'dlForm') return;
    ev.preventDefault();
    const f = new FormData(ev.target);
    const title = String(f.get('title') || '').trim();
    if (!title) return;
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const d = C.cleanDeadline(id, { title, date: f.get('date'), time: f.get('time'), type: f.get('type'), done: false, createdAt: new Date().toISOString() });
    if (!d) return;
    S.deadlines.push(d); touchDeadline(d);
    ev.target.reset();
    renderNow();
  });

  // pointerdown for mouse/touch (instant), click kept for keyboard; ignore the click that follows a pointerdown.
  let lastPointer = 0;
  function dispatch(ev) {
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) return false;
    const fn = ACTIONS[el.dataset.act];
    if (!fn) return false;
    if (S.menuOpen && el.dataset.act !== 'menu' && !el.closest('#menu')) S.menuOpen = false;
    fn(el, ev);
    return true;
  }
  document.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    // Touch: a pointerdown may be the start of a scroll, so taps go through 'click' instead.
    if (ev.pointerType === 'touch') return;
    const el = ev.target.closest('[data-act]');
    if (!el) {
      if (S.menuOpen && !ev.target.closest('#menu')) { S.menuOpen = false; render(); }
      return;
    }
    if (el.tagName === 'LABEL') return; // native file input
    lastPointer = Date.now();
    ev.preventDefault();
    dispatch(ev);
  });
  document.addEventListener('click', (ev) => {
    if (Date.now() - lastPointer < 700) { if (ev.target.closest('[data-act]')) ev.preventDefault(); return; }
    if (ev.target.closest('[data-act]')) { ev.preventDefault(); dispatch(ev); }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.dataset && ev.target.dataset.act === 'desc') dispatch(ev);
    if (ev.target.matches && ev.target.matches('input,textarea,select')) return;
    if (ev.key === 'ArrowLeft' && !ev.altKey) selectDay(C.dayKey(C.addDays(C.parseDay(S.selDay), -1)));
    if (ev.key === 'ArrowRight' && !ev.altKey) selectDay(C.dayKey(C.addDays(C.parseDay(S.selDay), 1)));
    if (ev.key === 'Escape') { S.menuOpen = false; $('setup').hidden = true; $('modal').hidden = true; render(); }
  });

  // ---------------------------------------------------------------- boot
  const t0 = performance.now();
  loadCache();
  renderNow();
  window.__firstPaintMs = performance.now() - t0;
  startTicking();
  if (S.mode === 'mini') B.setMode('mini', S.corner).then(() => scheduleMiniHide()).catch(() => {});
  if (B.on) {
    B.on('minimize-requested', () => setMode('mini'));      // minimise button → widget, which then hides itself
    B.on('tray-click', () => { if (S.mode === 'mini') peekMini(); });
    B.on('mini-hover', (inside) => { if (S.mode === 'mini') (inside ? miniEnter : miniLeave)(); });
    B.on('hotkey', () => {                                       // global hotkey: toggle the widget
      if (S.mode !== 'mini') setMode('mini');
      else if (S.miniHidden) peekMini();
      else collapseMini();
    });
    B.on('tray-open', () => { if (S.mode === 'mini') setMode('normal'); });
  }

  (async function boot() {
    try {
      const os = await B.platform();
      S.mobile = os === 'android' || os === 'ios';
      document.body.classList.toggle('mobile', S.mobile);
      if (S.mobile && S.mode === 'mini') { S.mode = 'normal'; LS.setItem('dash-mode', 'normal'); renderNow(); }
    } catch (_) {}
    await loadStore();
    try { S.auth = await B.authStatus(); } catch (_) {}
    if (!S.auth.has_client) { setStatus('Google Calendar not set up', true); showSetup(); }
    else if (!S.auth.signed_in) setStatus('Google Calendar needs to reconnect', true, 'reconnect');
    else await refreshDue(false).then(() => { if (!S.status.err) setStatus(okStatus()); });
    syncNow();
    setInterval(syncNow, 3 * 60000);
    if (!S.mobile) {
      B.appVersion().then((v) => { S.version = v; }).catch(() => {});
      setTimeout(checkUpdate, 15000);
      setInterval(checkUpdate, 6 * 3600000);
    }
    // Enable start-with-Windows once, on first run.
    if (!S.mobile && !LS.getItem('dash-autostart-init')) {
      LS.setItem('dash-autostart-init', '1');
      B.autostartSet(true).then((v) => { S.autostart = v; }).catch(() => {});
    }
    setInterval(() => refreshDue(false), 60000);
    setInterval(checkReminders, 10000);
    checkReminders();
  })();
  window.__dash = { S, render, renderNow, refreshDue };
})();
