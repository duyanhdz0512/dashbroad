// Thin wrapper over Tauri commands. Without Tauri (plain browser, tests) a mock with sample data is used.
(function (root) {
  'use strict';
  const T = root.__TAURI__;

  if (T && T.core) {
    const inv = T.core.invoke;
    root.Backend = {
      mock: false,
      authStatus: () => inv('auth_status'),
      login: () => inv('auth_login'),
      logout: () => inv('auth_logout'),
      importClient: (text) => inv('import_client_json', { text }),
      fetchEvents: (timeMin, timeMax) => inv('fetch_events', { timeMin, timeMax }),
      read: (key) => inv('store_read', { key }),
      write: (key, value) => inv('store_write', { key, value }),
      del: (key) => inv('store_delete', { key }),
      list: (prefix) => inv('store_list', { prefix }),
      config: () => inv('load_config'),
      setMode: (mode, corner) => inv('set_window_mode', { mode, corner }),
      setBadge: (rgba, size) => inv('set_badge', { rgba, size }),
      notify: (title, body) => inv('notify', { title, body }),
      autostartGet: () => inv('autostart_get'),
      autostartSet: (enabled) => inv('autostart_set', { enabled }),
      openDataFolder: () => inv('open_data_folder'),
      platform: () => inv('platform'),
      notifyPermission: () => inv('notify_permission'),
      drivePull: () => inv('drive_pull'),
      drivePush: (fileId, data) => inv('drive_push', { fileId, data }),
      updateCheck: () => inv('update_check'),
      updateInstall: () => inv('update_install'),
      appVersion: () => inv('app_version'),
      hideToTray: () => inv('hide_to_tray'),
      miniHide: (corner) => inv('mini_hide', { corner }),
      miniShow: () => inv('mini_show'),
      on: (event, cb) => T.event.listen(event, (e) => cb(e.payload)),
      setTrayTooltip: (text) => inv('set_tray_tooltip', { text }),
    };
    return;
  }

  // ---------------- mock ----------------
  const C = root.DashCore;
  const mem = JSON.parse(localStorage.getItem('mock-store') || '{}');
  const persist = () => localStorage.setItem('mock-store', JSON.stringify(mem));
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const SAMPLE = [
    ['07:00', 90, '💼 Intern block', 'Office'],
    ['09:30', 120, '🎓 Class: Anatomy', 'Room B2'],
    ['12:00', 60, '🌿 Lunch', ''],
    ['13:00', 90, '🧪 Research reading', ''],
    ['15:00', 60, '🎓 Pharmacology review', ''],
    ['16:00', 180, '🛵 Be shift', 'District 1'],
    ['19:30', 45, '🗣️ English speaking', ''],
    ['20:30', 60, '🏊 Swim', 'Pool'],
  ];
  function sampleWeek(mon) {
    const out = [];
    for (let d = 0; d < 8; d++) {
      const day = C.addDays(mon, d);
      SAMPLE.forEach(([hm, min, sum, loc], i) => {
        if ((d + i) % 5 === 4) return; // vary days a bit
        const [h, m] = hm.split(':').map(Number);
        const s = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
        out.push({
          id: 'ev' + C.dayKey(day) + '_' + i,
          summary: sum, location: loc,
          description: i === 1 ? '<b>Bring</b> notes<br>Chapter 4' : '',
          start: s.toISOString(), end: new Date(s.getTime() + min * 60000).toISOString(),
        });
      });
    }
    return out;
  }
  const DEFAULT_CFG = {
    calendars: ['primary'],
    categories: [
      { emoji: '🎓', needsLocation: true,  name: 'Class',      color: '#3B7DBF' },
      { emoji: '🎓', needsLocation: false, name: 'Coursework', color: '#7FA3CC' },
      { emoji: '🔬', name: 'Residency', color: '#C0463F' },
      { emoji: '💼', name: 'Intern',    color: '#D97B29' },
      { emoji: '🧪', name: 'Research',  color: '#7C5CC7' },
      { emoji: '🗣️', name: 'English',   color: '#3F9463' },
      { emoji: '🛵', name: 'Be shift',  color: '#1A1611' },
      { emoji: '🏊', name: 'Swim',      color: '#4E8FA8' },
      { emoji: '📋', name: 'Review',    color: '#8C8270' },
      { emoji: '🌿', name: 'Free',      color: '#8C8270', progress: false },
      { emoji: '',   name: 'Other',     color: '#8C8270' }
    ],
  };
  root.Backend = {
    mock: true,
    authStatus: async () => ({ has_client: true, signed_in: true, client_path: '(mock)' }),
    login: async () => {},
    logout: async () => {},
    importClient: async () => {},
    fetchEvents: async (tmin, tmax) => {
      await delay(200);
      if (root.MOCK_OFFLINE) throw 'NETWORK: offline';
      const s = new Date(tmin), e = new Date(tmax);
      return sampleWeek(C.mondayOf(s)).filter((x) => new Date(x.start) >= s && new Date(x.start) < e);
    },
    read: async (k) => mem[k] || null,
    write: async (k, v) => { if (root.MOCK_SAVE_FAIL) throw 'WRITE 5'; mem[k] = v; persist(); },
    del: async (k) => { delete mem[k]; persist(); },
    list: async (p) => Object.entries(mem).filter(([k]) => k.startsWith(p + '/')),
    config: async () => DEFAULT_CFG,
    setMode: async () => {},
    setBadge: async (rgba) => { root.MOCK_BADGE = rgba ? 'set' : 'clear'; },
    notify: async (t, b) => { (root.MOCK_NOTES = root.MOCK_NOTES || []).push(t + ' | ' + b); },
    autostartGet: async () => false,
    autostartSet: async (v) => v,
    openDataFolder: async () => {},
    platform: async () => new URLSearchParams(location.search).get('platform') || 'browser',
    notifyPermission: async () => true,
    drivePull: async () => {
      await delay(100);
      if (root.MOCK_OFFLINE) throw 'NETWORK: offline';
      const d = localStorage.getItem('mock-drive');
      return d ? [{ id: 'f1', data: JSON.parse(d) }] : [];
    },
    drivePush: async (id, data) => { localStorage.setItem('mock-drive', JSON.stringify(data)); return 'f1'; },
    updateCheck: async () => (new URLSearchParams(location.search).get('update') ? { version: '9.9.9', notes: 'Sample notes' } : null),
    updateInstall: async () => { root.MOCK_UPDATED = true; },
    appVersion: async () => '0.0.0-preview',
    hideToTray: async () => { root.MOCK_HIDDEN = (root.MOCK_HIDDEN || 0) + 1; },
    miniHide: async () => { root.MOCK_MINI_HIDDEN = true; },
    miniShow: async () => { root.MOCK_MINI_HIDDEN = false; },
    on: async (event, cb) => { (root.MOCK_LISTENERS = root.MOCK_LISTENERS || {})[event] = cb; },
    setTrayTooltip: async (t) => { root.MOCK_TOOLTIP = t; },
  };
})(window);
