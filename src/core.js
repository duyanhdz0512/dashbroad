// Pure logic shared by the UI and the Node tests. No DOM access here.
(function (root) {
  'use strict';

  const MIN = 60000;
  const DAY = 86400000;
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const STATUSES = ['done', 'skip', 'drop'];

  const pad = (n) => String(n).padStart(2, '0');

  function dayKey(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function parseDay(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function addDays(d, n) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    return x;
  }
  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function mondayOf(d) {
    const s = startOfDay(d);
    const wd = (s.getDay() + 6) % 7; // Mon=0
    return addDays(s, -wd);
  }
  /** Whole calendar days from a to b (local), DST safe. */
  function dayDiff(aKey, bKey) {
    const a = parseDay(aKey), b = parseDay(bKey);
    return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY);
  }

  function fmtHM(d) {
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function fmtDur(min) {
    min = Math.max(0, Math.round(min));
    const h = Math.floor(min / 60), m = min % 60;
    if (!h) return m + 'm';
    return m ? h + 'h ' + m + 'm' : h + 'h';
  }
  function fmtHours(min) {
    const h = min / 60;
    return (Math.round(h * 10) / 10).toString().replace(/\.0$/, '') + 'h';
  }
  function fmtCountdown(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
  }
  function fmtDayShort(d) {
    return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()];
  }
  function fmtDayLong(d) {
    return WD_LONG[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()];
  }
  function fmtRange(mon) {
    const sun = addDays(mon, 6);
    return mon.getDate() + ' ' + MON[mon.getMonth()] + ' – ' + sun.getDate() + ' ' + MON[sun.getMonth()];
  }
  function weekLabel(mon, today) {
    const diff = dayDiff(dayKey(mondayOf(today)), dayKey(mon));
    if (diff === 0) return 'This week';
    if (diff === -7) return 'Last week';
    if (diff === 7) return 'Next week';
    return fmtRange(mon);
  }

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);
  }
  function stripHtml(s) {
    return String(s || '')
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h\d)>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // ---------- categories ----------
  const VS = /[︎️]/g;
  const LEADING_EMOJI = /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}‍︎️⃣]|\s)+/u;

  function prepCats(list) {
    return (list || []).map((c, i) => ({
      key: 'c' + i,
      emoji: String(c.emoji || '').replace(VS, ''),
      needsLocation: typeof c.needsLocation === 'boolean' ? c.needsLocation : null,
      name: String(c.name || 'Other'),
      color: c.color || '#8b97a5',
      colorDark: c.colorDark || c.color || '#8b97a5',
      progress: c.progress !== false,
    }));
  }
  function inferCat(summary, loc, cats) {
    const s = String(summary || '').trim().replace(VS, '');
    const hasLoc = !!String(loc || '').trim();
    let fallback = null;
    for (const c of cats) {
      if (!c.emoji) { if (!fallback) fallback = c; continue; }
      if (!s.startsWith(c.emoji)) continue;
      if (c.needsLocation !== null && c.needsLocation !== hasLoc) continue;
      return c;
    }
    return fallback || { key: 'other', emoji: '', name: 'Other', color: '#8b97a5', colorDark: '#8b97a5', progress: true };
  }
  function cleanTitle(summary) {
    const t = String(summary || '').replace(LEADING_EMOJI, '').trim();
    return t || String(summary || '').trim() || '(untitled)';
  }

  function normalize(raw, cats) {
    const start = new Date(raw.start), end = new Date(raw.end || raw.start);
    if (isNaN(start)) return null;
    const cat = inferCat(raw.summary, raw.location, cats);
    return {
      id: String(raw.id),
      title: cleanTitle(raw.summary),
      cat,
      start, end,
      loc: String(raw.location || ''),
      desc: String(raw.description || ''),
      min: Math.max(0, Math.round((end - start) / MIN)),
      day: dayKey(start),
    };
  }

  /** Merge raw lists from several weeks, dedupe by id, sort, index by day. */
  function buildIndex(rawLists, cats) {
    const byId = new Map();
    for (const list of rawLists) for (const r of list || []) if (r && r.id) byId.set(r.id, r);
    const evs = [];
    for (const r of byId.values()) { const e = normalize(r, cats); if (e) evs.push(e); }
    evs.sort((a, b) => a.start - b.start || a.end - b.end);
    const idx = new Map();
    for (const e of evs) {
      let arr = idx.get(e.day);
      if (!arr) idx.set(e.day, (arr = []));
      arr.push(e);
    }
    return idx;
  }

  // ---------- status & stats ----------
  function cleanDay(obj) {
    const out = { status: {}, note: '', updatedAt: '' };
    if (!obj || typeof obj !== 'object') return out;
    if (obj.status && typeof obj.status === 'object') {
      for (const [k, v] of Object.entries(obj.status)) if (STATUSES.includes(v)) out.status[k] = v;
    }
    if (typeof obj.note === 'string') out.note = obj.note;
    if (typeof obj.updatedAt === 'string') out.updatedAt = obj.updatedAt;
    return out;
  }

  function stats(evs, statusOf) {
    const r = { plan: 0, done: 0, cats: new Map() };
    for (const e of evs) {
      if (!e.cat.progress) continue;
      let c = r.cats.get(e.cat.key);
      if (!c) r.cats.set(e.cat.key, (c = { cat: e.cat, plan: 0, done: 0 }));
      r.plan += e.min; c.plan += e.min;
      if (statusOf(e) === 'done') { r.done += e.min; c.done += e.min; }
    }
    return r;
  }
  const pct = (done, plan) => (plan > 0 ? Math.round((done / plan) * 100) : 0);

  /** Blocks of the last 14 days (today included) that ended and are not done/drop. Newest first. */
  function missed(idx, statusOf, now) {
    const out = [];
    const todayKey = dayKey(now);
    for (let i = 0; i < 14; i++) {
      const k = dayKey(addDays(parseDay(todayKey), -i));
      for (const e of idx.get(k) || []) {
        if (!e.cat.progress || e.end > now) continue;
        const st = statusOf(e);
        if (st === 'done' || st === 'drop') continue;
        out.push(e);
      }
    }
    out.sort((a, b) => b.start - a.start);
    return out;
  }

  /** current block, next block today, and countdown target. */
  function nowInfo(evs, now) {
    let cur = null, next = null;
    for (const e of evs) {
      if (e.start <= now && now < e.end && !cur) cur = e;
      else if (e.start > now && !next) next = e;
    }
    return { cur, next };
  }

  // ---------- deadlines ----------
  const DL_TYPES = [
    ['deadline', 'Due'], ['thi', 'Exam'], ['nckh', 'Research'], ['residency', 'Residency'], ['khac', 'Other'],
  ];
  const dlTypeName = (t) => (DL_TYPES.find((x) => x[0] === t) || DL_TYPES[4])[1];
  function dlDaysLeft(dl, todayKey) { return dayDiff(todayKey, dl.date); }
  function dlLabel(dl, todayKey) {
    if (dl.done) return { big: '✓', small: 'done' };
    const n = dlDaysLeft(dl, todayKey);
    if (n < 0) return { big: String(-n) + 'd', small: 'late' };
    if (n === 0) return { big: '0', small: 'today' };
    if (n === 1) return { big: '1', small: 'tomorrow' };
    return { big: String(n), small: 'days' };
  }
  /** 'red' | 'amber' | null (null → use type colour). */
  function dlLevel(dl, todayKey) {
    if (dl.done) return null;
    const n = dlDaysLeft(dl, todayKey);
    if (n <= 2) return 'red';
    if (n <= 7) return 'amber';
    return null;
  }
  function cleanDeadline(id, o) {
    if (!o || typeof o !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(o.date || '')) return null;
    return {
      id,
      title: String(o.title || '').slice(0, 200),
      date: o.date,
      time: /^\d{2}:\d{2}$/.test(o.time || '') ? o.time : '',
      type: DL_TYPES.some((t) => t[0] === o.type) ? o.type : 'khac',
      done: !!o.done,
      createdAt: String(o.createdAt || ''),
      updatedAt: String(o.updatedAt || ''),
    };
  }
  function sortDeadlines(list) {
    return list.slice().sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
  }

  // ---------- sync (Drive) ----------
  /** JSON with sorted keys, so equal documents give equal strings. */
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
  /** a wins over b when its stamp is newer; equal stamps are broken by content so every device picks the same. */
  function wins(aStamp, a, bStamp, b) {
    if (aStamp !== bStamp) return aStamp > bStamp;
    return canon(a) > canon(b);
  }
  /**
   * Merge several sync documents { v, days, deadlines, tomb }.
   * Days: whole day record, newest updatedAt wins. Deadlines: per id, newest updatedAt (or createdAt) wins.
   * Deleted deadlines leave a tombstone (id -> ISO time) that beats older copies; tombstones expire after 90 days.
   */
  function mergeSync(docs, nowMs) {
    const out = { v: 1, days: {}, deadlines: {}, tomb: {} };
    const stamp = (d) => d.updatedAt || d.createdAt || '';
    for (const doc of docs) {
      if (!doc || typeof doc !== 'object') continue;
      for (const [k, raw] of Object.entries(doc.days || {})) {
        if (!DAY_RE.test(k)) continue;
        const d = cleanDay(raw), cur = out.days[k];
        if (!cur || wins(d.updatedAt, d, cur.updatedAt, cur)) out.days[k] = d;
      }
      for (const [id, raw] of Object.entries(doc.deadlines || {})) {
        if (!ID_RE.test(id)) continue;
        const d = cleanDeadline(id, raw);
        if (!d) continue;
        delete d.id;
        const cur = out.deadlines[id];
        if (!cur || wins(stamp(d), d, stamp(cur), cur)) out.deadlines[id] = d;
      }
      for (const [id, t] of Object.entries(doc.tomb || {})) {
        if (ID_RE.test(id) && typeof t === 'string' && (!out.tomb[id] || t > out.tomb[id])) out.tomb[id] = t;
      }
    }
    const cutoff = new Date((nowMs || Date.now()) - 90 * DAY).toISOString();
    for (const [id, t] of Object.entries(out.tomb)) {
      const d = out.deadlines[id];
      if (d && stamp(d) <= t) delete out.deadlines[id];
      if (t < cutoff && !d) delete out.tomb[id];
    }
    return out;
  }

  const api = {
    MIN, DAY, STATUSES, DL_TYPES, pad, dayKey, parseDay, addDays, startOfDay, mondayOf, dayDiff,
    fmtHM, fmtDur, fmtHours, fmtCountdown, fmtDayShort, fmtDayLong, fmtRange, weekLabel,
    esc, stripHtml, prepCats, inferCat, cleanTitle, normalize, buildIndex, cleanDay, stats, pct,
    missed, nowInfo, canon, mergeSync, dlTypeName, dlDaysLeft, dlLabel, dlLevel, cleanDeadline, sortDeadlines,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DashCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
