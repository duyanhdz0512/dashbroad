const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');

const cats = C.prepCats(require('../src-tauri/default-config.json').categories);

test('category inference by emoji and location', () => {
  assert.strictEqual(C.inferCat('🎓 Anatomy', 'Room 1', cats).name, 'Class');
  assert.strictEqual(C.inferCat('🎓 Anatomy', '', cats).name, 'Coursework');
  assert.strictEqual(C.inferCat('🗣️ English', '', cats).name, 'English');
  assert.strictEqual(C.inferCat('🗣 English', '', cats).name, 'English'); // without FE0F
  assert.strictEqual(C.inferCat('🌿 Lunch', '', cats).progress, false);
  assert.strictEqual(C.inferCat('Meeting', '', cats).name, 'Other');
});

test('title strips leading emoji', () => {
  assert.strictEqual(C.cleanTitle('🗣️ English club'), 'English club');
  assert.strictEqual(C.cleanTitle('💼  Intern'), 'Intern');
  assert.strictEqual(C.cleanTitle('No emoji'), 'No emoji');
});

test('mondayOf and week labels', () => {
  const sun = new Date(2026, 11, 13, 23, 0);
  assert.strictEqual(C.dayKey(C.mondayOf(sun)), '2026-12-07');
  const mon = new Date(2026, 11, 7);
  assert.strictEqual(C.weekLabel(mon, new Date(2026, 11, 9)), 'This week');
  assert.strictEqual(C.weekLabel(C.addDays(mon, -7), new Date(2026, 11, 9)), 'Last week');
  assert.strictEqual(C.weekLabel(C.addDays(mon, 14), new Date(2026, 11, 9)), '21 Dec – 27 Dec');
});

test('buildIndex dedupes and sorts', () => {
  const a = { id: 'x', summary: '💼 A', start: '2026-12-07T09:00:00', end: '2026-12-07T10:00:00' };
  const b = { id: 'y', summary: '💼 B', start: '2026-12-07T07:00:00', end: '2026-12-07T08:30:00' };
  const idx = C.buildIndex([[a, b], [a]], cats);
  const day = idx.get('2026-12-07');
  assert.deepStrictEqual(day.map((e) => e.id), ['y', 'x']);
  assert.strictEqual(day[0].min, 90);
});

test('cleanDay accepts only done/skip/drop', () => {
  const d = C.cleanDay({ status: { a: 'done', b: 'skip', c: 'drop', d: 'weird' }, note: 'n' });
  assert.deepStrictEqual(d.status, { a: 'done', b: 'skip', c: 'drop' });
});

test('stats excludes Free', () => {
  const raw = [
    { id: '1', summary: '💼 W', start: '2026-12-07T07:00:00', end: '2026-12-07T09:00:00' },
    { id: '2', summary: '🌿 Free', start: '2026-12-07T09:00:00', end: '2026-12-07T10:00:00' },
    { id: '3', summary: '🧪 R', start: '2026-12-07T10:00:00', end: '2026-12-07T11:00:00' },
  ];
  const evs = C.buildIndex([raw], cats).get('2026-12-07');
  const st = C.stats(evs, (e) => (e.id === '1' ? 'done' : ''));
  assert.strictEqual(st.plan, 180);
  assert.strictEqual(st.done, 120);
  assert.strictEqual(C.pct(st.done, st.plan), 67);
});

test('missed: last 14 days, ended, not done/drop, newest first', () => {
  const now = new Date(2026, 11, 8, 12, 0);
  const mk = (id, d, h) => ({ id, summary: '💼 ' + id, start: new Date(2026, 11, d, h).toISOString(), end: new Date(2026, 11, d, h + 1).toISOString() });
  const raw = [mk('old', 24 - 30 + 0 + 0 || 1, 8), mk('a', 7, 8), mk('b', 8, 9), mk('future', 8, 13), mk('done', 8, 8), mk('drop', 7, 10), mk('skip', 7, 11)];
  raw[0] = { id: 'old', summary: '💼 old', start: new Date(2026, 10, 20, 8).toISOString(), end: new Date(2026, 10, 20, 9).toISOString() };
  const idx = C.buildIndex([raw], cats);
  const st = { done: 'done', drop: 'drop', skip: 'skip' };
  const m = C.missed(idx, (e) => st[e.id] || '', now);
  assert.deepStrictEqual(m.map((e) => e.id), ['b', 'skip', 'a']);
});

test('deadline levels and labels', () => {
  const t = '2026-12-08';
  const d = (date, done) => ({ date, done: !!done });
  assert.strictEqual(C.dlLevel(d('2026-12-10'), t), 'red');
  assert.strictEqual(C.dlLevel(d('2026-12-11'), t), 'amber');
  assert.strictEqual(C.dlLevel(d('2026-12-15'), t), 'amber');
  assert.strictEqual(C.dlLevel(d('2026-12-16'), t), null);
  assert.strictEqual(C.dlLevel(d('2026-12-05'), t), 'red');
  assert.deepStrictEqual(C.dlLabel(d('2026-12-05'), t), { big: '3d', small: 'late' });
  assert.deepStrictEqual(C.dlLabel(d('2026-12-08'), t), { big: '0', small: 'today' });
  assert.deepStrictEqual(C.dlLabel(d('2026-12-09'), t), { big: '1', small: 'tomorrow' });
  assert.deepStrictEqual(C.dlLabel(d('2026-12-09', true), t), { big: '✓', small: 'done' });
});

test('escape and strip html', () => {
  assert.strictEqual(C.esc('<img src=x onerror="a">'), '&lt;img src=x onerror=&quot;a&quot;&gt;');
  assert.strictEqual(C.stripHtml('<b>Hi</b><br>there &amp; you'), 'Hi\nthere & you');
});

test('countdown formats', () => {
  assert.strictEqual(C.fmtCountdown(1453), '24:13');
  assert.strictEqual(C.fmtCountdown(3725), '1:02:05');
  assert.strictEqual(C.fmtDur(90), '1h 30m');
  assert.strictEqual(C.fmtHours(270), '4.5h');
});

test('mergeSync: newest day wins, both devices converge', () => {
  const pc = { days: { '2026-12-08': { status: { a: 'done' }, note: 'pc', updatedAt: '2026-12-08T08:00:00.000Z' } } };
  const phone = { days: { '2026-12-08': { status: { b: 'skip' }, note: 'phone', updatedAt: '2026-12-08T09:00:00.000Z' }, '2026-12-07': { status: { c: 'done' }, note: '', updatedAt: '2026-12-07T20:00:00.000Z' } } };
  const m1 = C.mergeSync([pc, phone]), m2 = C.mergeSync([phone, pc]);
  assert.strictEqual(m1.days['2026-12-08'].note, 'phone');
  assert.strictEqual(m1.days['2026-12-07'].status.c, 'done');
  assert.strictEqual(C.canon(m1), C.canon(m2));
});

test('mergeSync: equal stamps resolve the same on every device', () => {
  const t = '2026-12-08T08:00:00.000Z';
  const a = { days: { '2026-12-08': { status: { a: 'done' }, note: '', updatedAt: t } } };
  const b = { days: { '2026-12-08': { status: { b: 'done' }, note: '', updatedAt: t } } };
  assert.strictEqual(C.canon(C.mergeSync([a, b])), C.canon(C.mergeSync([b, a])));
});

test('mergeSync: deadline tombstones beat older copies, newer edits survive', () => {
  const now = Date.parse('2026-12-08T10:00:00Z');
  const dl = (u, extra) => Object.assign({ title: 'X', date: '2026-12-10', time: '', type: 'thi', done: false, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: u }, extra);
  const pc = { deadlines: { d1: dl('2026-12-05T00:00:00.000Z'), d2: dl('2026-12-05T00:00:00.000Z') }, tomb: {} };
  const phone = { deadlines: { d2: dl('2026-12-08T09:00:00.000Z', { done: true }) }, tomb: { d1: '2026-12-07T00:00:00.000Z', d2: '2026-12-06T00:00:00.000Z' } };
  const m = C.mergeSync([pc, phone], now);
  assert.ok(!m.deadlines.d1, 'deleted on phone');
  assert.strictEqual(m.deadlines.d2.done, true, 'edited after tombstone');
  const old = C.mergeSync([{ tomb: { z: '2026-01-01T00:00:00.000Z' } }], now);
  assert.deepStrictEqual(old.tomb, {});
});

test('mergeSync ignores junk', () => {
  const m = C.mergeSync([null, { days: { '../x': {}, '2026-12-08': { status: { a: 'bad' } } }, deadlines: { 'a b': {} } }]);
  assert.deepStrictEqual(Object.keys(m.days), ['2026-12-08']);
  assert.deepStrictEqual(m.days['2026-12-08'].status, {});
  assert.deepStrictEqual(m.deadlines, {});
});
