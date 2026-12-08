/* Konsol WA Bot · Bidang Aptika
   Dashboard mandiri yang disajikan oleh server wa-bot. Memakai endpoint /api/wa/* yang sama
   dengan halaman WA Bot di Aptika Tools, sehingga data (MySQL & file JSON) tetap satu sumber. */
(() => {
  'use strict';

  const TOKEN_KEY = 'wabot_console_token';
  const USER_KEY = 'wabot_console_user';

  const state = {
    user: null,
    status: null,
    groups: [],
    chat: [],
    pollTimer: null,
    view: 'ringkasan',
    renderSeq: 0,
  };

  const VIEWS = {
    ringkasan: { title: 'Ringkasan', sub: 'Keadaan bot dan aktivitas pesan terbaru.', render: renderRingkasan },
    koneksi: { title: 'Koneksi', sub: 'Tautkan nomor bot dan atur perilakunya di grup.', render: renderKoneksi },
    log: { title: 'Riwayat agenda', sub: 'Catatan perubahan agenda dari WhatsApp dan konsol.', render: renderLog },
    kirim: { title: 'Kirim pesan', sub: 'Kirim pengumuman ke grup atau nomor pegawai.', render: renderKirim },
    agenda: { title: 'Agenda & siaran', sub: 'Agenda harian bidang dan siaran otomatis pagi hari.', render: renderAgenda },
    uji: { title: 'Uji percakapan', sub: 'Coba jawaban bot tanpa membuka WhatsApp.', render: renderUji },
    otomatis: { title: 'Jawaban otomatis', sub: 'Balasan tetap untuk kata kunci tertentu.', render: renderOtomatis },
    ai: { title: 'Smart AI', sub: 'Jawaban cerdas berbasis data Aptika Tools.', render: renderAi },
    akses: { title: 'Nomor akses', sub: 'Nomor WhatsApp yang boleh menambah, mengubah, dan menghapus agenda lewat bot.', render: renderAkses },
  };

  const STATUS_TEXT = {
    connected: { pill: 'Terhubung', title: 'Bot aktif dan terhubung', lead: 'Bot membalas pesan pribadi dan grup sesuai pengaturan, serta mengirim siaran agenda sesuai jadwal.' },
    qr: { pill: 'Menunggu scan QR', title: 'Nomor bot belum ditautkan', lead: 'Pindai kode QR dari aplikasi WhatsApp di ponsel bot agar bot bisa mulai bekerja.' },
    disconnected: { pill: 'Terputus', title: 'Bot sedang terputus', lead: 'Server bot mencoba menyambung ulang. Jika tidak kembali dalam beberapa menit, buka halaman Koneksi.' },
  };

  // ── Utilities ──────────────────────────────────────────────────────────
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(n) {
    return Number(n || 0).toLocaleString('id-ID');
  }

  function initials(name) {
    return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  }

  function fmtDate(value, withTime = false) {
    if (!value) return '–';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    const opts = { day: 'numeric', month: 'short', year: 'numeric' };
    if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleString('id-ID', opts);
  }

  function todayIso() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function toast(message, type = 'ok') {
    const el = document.createElement('div');
    el.className = `toast${type === 'error' ? ' error' : ''}`;
    el.textContent = message;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    const sessionToken = localStorage.getItem(TOKEN_KEY);
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
    const res = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      throw new Error(data.error || data.message || `Permintaan gagal (${res.status}).`);
    }
    return data;
  }
  const wa = (path, opts) => api(`/api/wa${path}`, opts);

  async function withBusy(button, fn) {
    if (!button) return fn();
    const label = button.innerHTML;
    button.disabled = true;
    try {
      return await fn();
    } finally {
      button.disabled = false;
      button.innerHTML = label;
    }
  }

  function confirmAction(message) {
    return window.confirm(message);
  }

  // ── Auth ───────────────────────────────────────────────────────────────
  function showLogin() {
    stopPolling();
    $('#app').hidden = true;
    $('#login-screen').hidden = false;
    $('#login-form input[name="email"]').focus();
  }

  function showApp() {
    $('#login-screen').hidden = true;
    $('#app').hidden = false;
    $('#me-name').textContent = state.user?.name || 'Admin';
    $('#me-email').textContent = state.user?.email || '';
    $('#me-initials').textContent = initials(state.user?.name);
    startPolling();
    route();
  }

  async function restoreSession() {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return showLogin();
    try {
      const res = await fetch('/api/dashboard/me', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error('expired');
      const data = await res.json();
      state.user = data.user;
      localStorage.setItem(USER_KEY, JSON.stringify(data.user));
      showApp();
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      showLogin();
    }
  }

  $('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const errorEl = $('#login-error');
    errorEl.hidden = true;
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) {
      errorEl.textContent = 'Isi email dan kata sandi.';
      errorEl.hidden = false;
      return;
    }
    const btn = $('#login-submit');
    btn.disabled = true;
    btn.textContent = 'Memeriksa…';
    try {
      const data = await api('/api/dashboard/login', { method: 'POST', body: { email, password } });
      localStorage.setItem(TOKEN_KEY, data.token);
      localStorage.setItem(USER_KEY, JSON.stringify(data.user));
      state.user = data.user;
      form.reset();
      showApp();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Masuk';
    }
  });

  $('#logout-btn').addEventListener('click', () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    state.user = null;
    showLogin();
  });

  $('#menu-btn').addEventListener('click', () => $('#app').classList.toggle('nav-open'));
  $('#sidebar').addEventListener('click', (e) => {
    if (e.target.closest('a')) $('#app').classList.remove('nav-open');
  });

  // ── Status polling ─────────────────────────────────────────────────────
  async function refreshStatus() {
    try {
      state.status = await wa('/status');
    } catch {
      state.status = { status: 'disconnected', logs: [], unreachable: true };
    }
    paintPill();
    // Perbarui bagian yang bergantung pada status tanpa merender ulang seluruh halaman.
    if (state.view === 'ringkasan') paintRingkasanLive();
    if (state.view === 'koneksi') paintKoneksiLive();
  }

  function startPolling() {
    stopPolling();
    refreshStatus();
    state.pollTimer = setInterval(refreshStatus, 5000);
  }

  function stopPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  function statusKey() {
    const s = state.status?.status;
    return STATUS_TEXT[s] ? s : 'disconnected';
  }

  function paintPill() {
    const pill = $('#conn-pill');
    const key = statusKey();
    pill.className = `conn-pill ${key}`;
    pill.querySelector('span').textContent = state.status?.unreachable ? 'Server bot tidak merespons' : STATUS_TEXT[key].pill;
  }

  async function loadGroups() {
    try {
      const data = await wa('/groups');
      state.groups = data.groups || [];
    } catch {
      state.groups = [];
    }
    return state.groups;
  }

  // Halaman yang masih memuat data tidak boleh menimpa halaman yang dibuka sesudahnya.
  const isStale = (token) => token !== undefined && token !== state.renderSeq;

  // ── Router ─────────────────────────────────────────────────────────────
  function route() {
    const key = (location.hash || '#ringkasan').slice(1);
    const view = VIEWS[key] ? key : 'ringkasan';
    state.view = view;
    $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
    $('#view-title').textContent = VIEWS[view].title;
    $('#view-sub').textContent = VIEWS[view].sub;
    document.title = `${VIEWS[view].title} · Konsol WA Bot`;
    const viewEl = $('#view');
    const token = ++state.renderSeq;
    viewEl.innerHTML = '<div class="empty">Memuat…</div>';
    // Lapisan pengaman kedua: halaman dari klik sebelumnya tidak bisa lagi menulis ke layar,
    // walaupun datanya baru datang setelah pengguna pindah menu.
    const root = new Proxy(viewEl, {
      set(target, prop, value) {
        if (!isStale(token)) target[prop] = value;
        return true;
      },
      get(target, prop) {
        const value = target[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    Promise.resolve()
      .then(() => VIEWS[view].render(root, token))
      .catch((err) => {
        if (isStale(token)) return;
        viewEl.innerHTML = `<div class="card empty"><strong>Halaman gagal dimuat</strong>${esc(err.message)}</div>`;
      });
  }
  window.addEventListener('hashchange', () => {
    if (!$('#app').hidden) route();
  });

  // ── Shared fragments ───────────────────────────────────────────────────
  function bubbleHtml(log) {
    const dir = log.direction === 'OUT' ? 'out' : 'in';
    const who = dir === 'out' ? `Bot → ${log.target || ''}` : (log.sender || 'Pengirim');
    return `<div class="bubble ${dir}"><span class="bubble-meta">${esc(who)}</span>${esc(log.text)}<time>${esc(log.time || '')}</time></div>`;
  }

  function streamHtml(logs) {
    if (!logs || logs.length === 0) {
      return '<div class="empty"><strong>Belum ada pesan</strong>Pesan masuk dan balasan bot akan muncul di sini selama server berjalan.</div>';
    }
    return logs.slice(0, 30).reverse().map(bubbleHtml).join('');
  }

  function agendaTime(a) {
    if (a.start_time) return `${a.start_time}${a.end_time ? `<span>s.d. ${esc(a.end_time)}</span>` : ''}`;
    return esc(a.waktu || '–');
  }

  function cleanLabel(text, prefix) {
    return String(text || '').replace(new RegExp(`^${prefix}\\s*:\\s*`, 'i'), '');
  }

  // ── View: Ringkasan ────────────────────────────────────────────────────
  async function renderRingkasan(root, token) {
    const [stats, agendaData] = await Promise.all([
      wa('/system-stats').catch(() => null),
      wa(`/agendas?date=${todayIso()}`).catch(() => ({ agendas: [] })),
    ]);
    if (isStale(token)) return;
    const c = stats?.counts || {};
    const todays = (agendaData.agendas || []).filter((a) => !a.date || a.date === todayIso());

    root.innerHTML = `
      <section class="hero" id="hero"></section>

      <section class="grid grid-4" id="stat-tiles"></section>

      <section class="grid grid-main">
        <div class="card">
          <div class="card-head">
            <div>
              <h2>Pesan terbaru</h2>
              <p>30 pesan terakhir yang diterima dan dikirim bot.</p>
            </div>
            <a class="btn btn-sm" href="#uji">Uji percakapan</a>
          </div>
          <div class="stream" id="live-stream" style="margin-top:18px"></div>
        </div>

        <div class="grid" style="gap:20px">
          <div class="card">
            <div class="card-head">
              <div>
                <h2>Agenda hari ini</h2>
                <p>${esc(new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
              </div>
              <a class="btn btn-sm" href="#agenda">Kelola</a>
            </div>
            <div class="card-body">
              ${todays.length === 0
                ? '<div class="empty"><strong>Tidak ada agenda</strong>Tambahkan dari halaman Agenda atau lewat /tambahagenda di WhatsApp.</div>'
                : `<div class="agenda-list">${todays.slice(0, 5).map((a) => `
                    <div class="agenda-item" style="grid-template-columns:72px minmax(0,1fr)">
                      <div class="agenda-time">${agendaTime(a)}</div>
                      <div><h3>${esc(a.kegiatan || a.title)}</h3><p>${esc(cleanLabel(a.lokasi || a.location, 'Lokasi'))}</p></div>
                    </div>`).join('')}</div>`}
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <div>
                <h2>Data yang dibaca bot</h2>
                <p>Angka dari Aptika Tools yang dipakai untuk menjawab pertanyaan.</p>
              </div>
            </div>
            <div class="card-body">
              ${stats ? `<div class="kv">
                <div>Pegawai <strong>${fmtNum(c.pegawaiTotal)}</strong></div>
                <div>Aset TI <strong>${fmtNum(c.asetTotal)}</strong></div>
                <div>Tugas tim <strong>${fmtNum(c.tugasTotal)}</strong></div>
                <div>Magang aktif <strong>${fmtNum(c.magangAktif)}</strong></div>
                <div>Nota dinas <strong>${fmtNum(c.notaDinasTotal)}</strong></div>
                <div>Perjalanan dinas <strong>${fmtNum(c.spdTotal)}</strong></div>
                <div>Permohonan TI <strong>${fmtNum(c.perubahanItTotal)}</strong></div>
                <div>Laporan pentest <strong>${fmtNum(c.pentestTotal)}</strong></div>
              </div>` : '<div class="empty">Data Aptika Tools belum dapat dibaca.</div>'}
            </div>
          </div>
        </div>
      </section>`;
    paintRingkasanLive();
  }

  function paintRingkasanLive() {
    const hero = $('#hero');
    if (!hero || !state.status) return;
    const s = state.status;
    const key = statusKey();
    const text = STATUS_TEXT[key];
    const cfg = s.scheduleConfig || {};
    const user = s.user;
    const number = user?.id ? `+${String(user.id).split(':')[0].split('@')[0]}` : null;

    hero.innerHTML = `
      <div>
        <span class="hero-state ${key}"><i></i>${esc(s.unreachable ? 'Server bot tidak merespons' : text.pill)}</span>
        <h2>${esc(text.title)}</h2>
        <p class="lead">${esc(text.lead)}</p>
        <div class="hero-facts">
          <div>Nomor bot<strong>${esc(number || 'Belum ditautkan')}</strong></div>
          <div>Smart AI<strong>${s.aiEnabled ? `Aktif, gaya ${esc(s.aiTone || 'formal')}` : 'Nonaktif'}</strong></div>
          <div>Siaran agenda<strong>${cfg.autoBroadcastEnabled ? `Setiap hari ${esc(cfg.cronTime || '07:00')} WIB` : 'Dimatikan'}</strong></div>
          <div>Siaran terakhir<strong>${cfg.lastBroadcastAt ? esc(fmtDate(cfg.lastBroadcastAt, true)) : 'Belum pernah'}</strong></div>
        </div>
      </div>
      <div>
        ${key === 'connected'
          ? '<a class="btn" href="#kirim">Kirim pengumuman</a>'
          : '<a class="btn btn-gold" href="#koneksi">Tautkan nomor bot</a>'}
      </div>`;

    const tiles = $('#stat-tiles');
    const logs = s.logs || [];
    const incoming = logs.filter((l) => l.direction === 'IN').length;
    const modeLabel = { on: 'Aktif', silent: 'Diam', off: 'Mati' }[cfg.groupBotMode] || 'Aktif';
    tiles.innerHTML = `
      <div class="card stat"><span class="stat-label">Agenda tersimpan</span><span class="stat-value">${fmtNum(s.counts?.agendas)}</span><span class="stat-hint">Sumber: tabel jadwal</span></div>
      <div class="card stat"><span class="stat-label">Jawaban otomatis</span><span class="stat-value">${fmtNum(s.counts?.automations)}</span><span class="stat-hint">Kata kunci aktif</span></div>
      <div class="card stat"><span class="stat-label">Pesan sesi ini</span><span class="stat-value">${fmtNum(logs.length)}</span><span class="stat-hint">${fmtNum(incoming)} masuk, ${fmtNum(logs.length - incoming)} keluar</span></div>
      <div class="card stat"><span class="stat-label">Mode di grup</span><span class="stat-value">${esc(modeLabel)}</span><span class="stat-hint${cfg.groupBotMode === 'on' || !cfg.groupBotMode ? ' good' : ''}">${cfg.groupBotMode === 'off' ? 'Bot tidak membalas di grup' : cfg.groupBotMode === 'silent' ? 'Hanya membalas bila disebut' : 'Membalas perintah di grup'}</span></div>`;

    const stream = $('#live-stream');
    const nextHtml = streamHtml(logs);
    if (stream.dataset.sig !== String(logs[0]?.id ?? 'none')) {
      stream.innerHTML = nextHtml;
      stream.dataset.sig = String(logs[0]?.id ?? 'none');
      stream.scrollTop = stream.scrollHeight;
    }
  }

  // ── View: Koneksi ──────────────────────────────────────────────────────
  async function renderKoneksi(root, token) {
    const cfg = state.status?.scheduleConfig || (await wa('/schedule-config').then((d) => d.scheduleConfig).catch(() => ({})));
    if (isStale(token)) return;
    const mode = cfg.groupBotMode || 'on';
    root.innerHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2>Tautan nomor bot</h2>
            <p>Bot memakai sesi WhatsApp Web dari satu nomor dinas.</p>
          </div>
          <button type="button" class="btn btn-danger btn-sm" id="logout-session">Putuskan sesi</button>
        </div>
        <div class="card-body" id="conn-body"></div>
      </section>

      <section class="card">
        <div class="card-head">
          <div>
            <h2>Perilaku di grup</h2>
            <p>Pesan pribadi selalu dibalas. Pilih bagaimana bot bersikap di grup WhatsApp.</p>
          </div>
        </div>
        <div class="card-body">
          <form id="mode-form" class="options">
            ${[
              ['on', 'Aktif', 'Bot membalas perintah dan pertanyaan di semua grup.'],
              ['silent', 'Diam', 'Bot hanya membalas jika disebut (@mention) atau pesannya dibalas.'],
              ['off', 'Mati', 'Bot tidak membalas apa pun di grup. Siaran agenda tetap berjalan.'],
            ].map(([value, label, desc]) => `
              <label class="option">
                <input type="radio" name="mode" value="${value}" ${mode === value ? 'checked' : ''} />
                <div><strong>${label}</strong><span>${desc}</span></div>
              </label>`).join('')}
          </form>
        </div>
      </section>`;

    paintKoneksiLive(true);

    $('#mode-form').addEventListener('change', async (e) => {
      try {
        await wa('/group-mode', { method: 'POST', body: { mode: e.target.value } });
        toast('Perilaku bot di grup disimpan.');
        refreshStatus();
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    $('#logout-session').addEventListener('click', async (e) => {
      if (!confirmAction('Putuskan sesi WhatsApp bot? Bot berhenti bekerja sampai QR baru dipindai.')) return;
      await withBusy(e.currentTarget, async () => {
        try {
          const data = await wa('/logout', { method: 'POST' });
          toast(data.message || 'Sesi diputus. QR baru sedang disiapkan.');
          setTimeout(refreshStatus, 1500);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  function paintKoneksiLive(force = false) {
    const body = $('#conn-body');
    if (!body || !state.status) return;
    const s = state.status;
    const key = statusKey();
    const sig = `${key}:${s.qr ? s.qr.length : 0}:${s.user?.id || ''}`;
    if (!force && body.dataset.sig === sig) return;
    body.dataset.sig = sig;

    if (key === 'connected') {
      const number = s.user?.id ? `+${String(s.user.id).split(':')[0].split('@')[0]}` : '–';
      body.innerHTML = `
        <div class="kv" style="grid-template-columns:repeat(3,minmax(0,1fr))">
          <div>Status <strong><span class="badge good">Terhubung</span></strong></div>
          <div>Nomor <strong>${esc(number)}</strong></div>
          <div>Nama profil <strong>${esc(s.user?.name || '–')}</strong></div>
        </div>`;
    } else if (key === 'qr' && s.qr) {
      body.innerHTML = `
        <div class="qr-box">
          <img src="${esc(s.qr)}" alt="Kode QR untuk menautkan WhatsApp bot" />
          <div>
            <span class="badge warn">Menunggu pemindaian</span>
            <h3 style="font-size:20px;margin-top:12px">Pindai dengan ponsel nomor bot</h3>
            <ol class="steps">
              <li>Buka WhatsApp di ponsel nomor dinas bot.</li>
              <li>Ketuk <strong>Perangkat tertaut</strong>, lalu <strong>Tautkan perangkat</strong>.</li>
              <li>Arahkan kamera ke kode QR ini.</li>
            </ol>
            <p class="muted" style="margin-top:14px;font-size:13.5px">Kode diperbarui otomatis setiap beberapa detik. Halaman ini ikut menyegarkan diri.</p>
          </div>
        </div>`;
    } else {
      body.innerHTML = `
        <div class="empty">
          <strong>${s.unreachable ? 'Server bot tidak merespons' : 'Sedang menyambung ulang…'}</strong>
          ${s.unreachable ? 'Pastikan proses wa-bot (node index.js) berjalan di server.' : 'Kode QR akan tampil di sini bila diperlukan.'}
        </div>`;
    }
  }

  // ── View: Kirim pesan ──────────────────────────────────────────────────
  async function renderKirim(root, token) {
    await loadGroups();
    if (isStale(token)) return;
    const connected = statusKey() === 'connected';
    root.innerHTML = `
      ${connected ? '' : `<div class="card card-pad" style="border-color:#EBD58A;background:var(--gold-soft)">
        <strong>Bot belum terhubung.</strong> Pesan baru bisa dikirim setelah nomor bot ditautkan di halaman <a href="#koneksi">Koneksi</a>.
      </div>`}
      <section class="grid grid-main">
        <form class="card" id="send-form">
          <div class="card-head">
            <div>
              <h2>Tulis pesan</h2>
              <p>Pesan dikirim satu per satu dengan jeda aman agar nomor bot tidak ditandai spam.</p>
            </div>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:18px">
            <div class="tabs" role="tablist">
              <button type="button" class="active" data-tab="grup">Ke grup</button>
              <button type="button" data-tab="nomor">Ke nomor</button>
            </div>

            <div data-pane="grup">
              <div class="field">
                <span>Grup tujuan</span>
                <input type="search" id="group-search" placeholder="Cari nama grup" ${state.groups.length ? '' : 'disabled'} />
              </div>
              <div class="pick-list" id="group-list" style="margin-top:10px"></div>
            </div>

            <div data-pane="nomor" hidden>
              <label class="field">
                <span>Nomor tujuan</span>
                <textarea name="numbers" rows="3" placeholder="0812xxxxxxx, 0857xxxxxxx"></textarea>
                <small>Pisahkan dengan koma atau baris baru. Awalan 0 otomatis diubah menjadi 62.</small>
              </label>
            </div>

            <label class="field">
              <span>Isi pesan</span>
              <textarea name="message" rows="7" placeholder="Yth. Bapak/Ibu, …" required></textarea>
              <small>Format WhatsApp berlaku: *tebal*, _miring_, ~coret~.</small>
            </label>
            <div class="form-actions">
              <span class="muted" id="send-count" style="margin-right:auto;align-self:center;font-size:14px"></span>
              <button type="submit" class="btn btn-primary" ${connected ? '' : 'disabled'}>Kirim pesan</button>
            </div>
          </div>
        </form>

        <div class="card">
          <div class="card-head"><div><h2>Templat cepat</h2><p>Klik untuk menyalin ke isi pesan.</p></div></div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:10px" id="templates"></div>
        </div>
      </section>`;

    const templates = [
      ['Pengingat apel', 'Yth. Bapak/Ibu pegawai Bidang Aptika,\n\nMengingatkan apel pagi hari ini pukul 07.30 WIB di halaman kantor. Mohon hadir tepat waktu.\n\nTerima kasih.'],
      ['Pemeliharaan sistem', 'Pemberitahuan: layanan *[nama aplikasi]* akan menjalani pemeliharaan pada *[tanggal], pukul [jam] WIB*. Layanan dapat tidak tersedia sementara.\n\nMohon maaf atas ketidaknyamanannya.'],
      ['Undangan rapat', 'Yth. Bapak/Ibu,\n\nDengan hormat kami mengundang dalam rapat *[agenda]*\nHari/tanggal: [tanggal]\nWaktu: [jam] WIB\nTempat: [lokasi]\n\nAtas perhatiannya kami ucapkan terima kasih.'],
    ];
    $('#templates').innerHTML = templates.map(([title, body], i) => `
      <button type="button" class="option" data-tpl="${i}" style="text-align:left;display:block">
        <strong>${esc(title)}</strong><span style="display:block;white-space:pre-line;margin-top:4px">${esc(body.slice(0, 110))}…</span>
      </button>`).join('');
    $('#templates').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tpl]');
      if (!btn) return;
      const ta = $('#send-form textarea[name="message"]');
      ta.value = templates[Number(btn.dataset.tpl)][1];
      ta.focus();
    });

    let tab = 'grup';
    const selected = new Set();
    const paintGroups = () => {
      const q = ($('#group-search').value || '').toLowerCase();
      const list = state.groups.filter((g) => g.subject.toLowerCase().includes(q));
      $('#group-list').innerHTML = state.groups.length === 0
        ? `<div class="empty"><strong>Daftar grup kosong</strong>${connected ? 'Nomor bot belum bergabung ke grup mana pun.' : 'Grup tampil setelah bot terhubung.'}</div>`
        : list.length === 0
          ? '<div class="empty">Tidak ada grup yang cocok.</div>'
          : list.map((g) => `
              <label>
                <input type="checkbox" value="${esc(g.id)}" ${selected.has(g.id) ? 'checked' : ''} />
                <span>${esc(g.subject)}</span>
                ${g.size ? `<span class="size">${fmtNum(g.size)} anggota</span>` : ''}
              </label>`).join('');
      paintCount();
    };
    const numbersFrom = (text) => text.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
    const paintCount = () => {
      const n = tab === 'grup' ? selected.size : numbersFrom($('#send-form textarea[name="numbers"]').value).length;
      $('#send-count').textContent = n ? `${n} tujuan dipilih` : '';
    };

    paintGroups();
    $('#group-search').addEventListener('input', paintGroups);
    $('#group-list').addEventListener('change', (e) => {
      if (e.target.checked) selected.add(e.target.value);
      else selected.delete(e.target.value);
      paintCount();
    });
    $('#send-form textarea[name="numbers"]').addEventListener('input', paintCount);
    $$('#send-form .tabs button').forEach((b) => b.addEventListener('click', () => {
      tab = b.dataset.tab;
      $$('#send-form .tabs button').forEach((x) => x.classList.toggle('active', x === b));
      $$('#send-form [data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
      paintCount();
    }));

    $('#send-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const message = form.message.value.trim();
      const targets = tab === 'grup' ? Array.from(selected) : numbersFrom(form.numbers.value);
      if (targets.length === 0) return toast('Pilih minimal satu tujuan.', 'error');
      if (!message) return toast('Isi pesan masih kosong.', 'error');
      if (targets.length > 1 && !confirmAction(`Kirim pesan ini ke ${targets.length} tujuan?`)) return;
      await withBusy(form.querySelector('button[type="submit"]'), async () => {
        try {
          const data = await wa('/send', { method: 'POST', body: { targets, message } });
          toast(data.message || 'Pesan terkirim.');
          form.message.value = '';
          refreshStatus();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // ── View: Agenda & siaran ──────────────────────────────────────────────
  async function renderAgenda(root, token) {
    const [data] = await Promise.all([wa('/agendas'), loadGroups()]);
    if (isStale(token)) return;
    const agendas = data.agendas || [];
    const cfg = data.scheduleConfig || {};
    const connected = statusKey() === 'connected';
    const savedTargets = new Set(cfg.targetGroupJids?.length ? cfg.targetGroupJids : cfg.targetGroupJid ? [cfg.targetGroupJid] : []);

    root.innerHTML = `
      <section class="grid grid-main">
        <div class="card">
          <div class="card-head">
            <div>
              <h2>Daftar agenda</h2>
              <p>${fmtNum(agendas.length)} agenda tersimpan. Data yang sama dipakai perintah /jadwal di WhatsApp.</p>
            </div>
          </div>
          <div class="card-body">
            ${agendas.length === 0
              ? '<div class="empty"><strong>Belum ada agenda</strong>Tambahkan lewat formulir di samping.</div>'
              : `<div class="agenda-list">${agendas.map((a) => `
                  <div class="agenda-item">
                    <div class="agenda-time">${esc(a.date ? fmtDate(a.date) : '–')}<span>${esc(a.start_time || '')}${a.end_time ? ` – ${esc(a.end_time)}` : ''}</span></div>
                    <div>
                      <h3>${esc(a.kegiatan || a.title)}</h3>
                      <p>${esc(cleanLabel(a.lokasi || a.location, 'Lokasi') || 'Lokasi belum diisi')}${a.peserta ? ` · ${esc(a.peserta)}` : ''}</p>
                      <p style="margin-top:6px"><span class="badge ${a.status === 'Terkirim' ? 'good' : 'info'}">${esc(a.status || 'Terjadwal')}</span> <span class="muted" style="font-size:12.5px">oleh ${esc(a.sender || '–')}</span></p>
                    </div>
                    <button type="button" class="icon-btn" title="Hapus agenda" aria-label="Hapus agenda ${esc(a.kegiatan || a.title)}" data-del="${esc(a.id)}">
                      <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                    </button>
                  </div>`).join('')}</div>`}
          </div>
        </div>

        <div class="grid" style="gap:20px">
          <form class="card" id="agenda-form">
            <div class="card-head"><div><h2>Tambah agenda</h2><p>Masuk ke siaran pagi pada tanggalnya.</p></div></div>
            <div class="card-body">
              <div class="form-grid">
                <label class="field span-2"><span>Nama kegiatan</span><input type="text" name="kegiatan" required placeholder="Rapat koordinasi SPBE" /></label>
                <label class="field span-2"><span>Tanggal</span><input type="date" name="date" value="${todayIso()}" required /></label>
                <label class="field"><span>Mulai</span><input type="time" name="start_time" value="09:00" /></label>
                <label class="field"><span>Selesai</span><input type="time" name="end_time" value="10:00" /></label>
                <label class="field span-2"><span>Lokasi</span><input type="text" name="lokasi" placeholder="Ruang rapat Bidang Aptika Lt. 2" /></label>
                <label class="field span-2"><span>Peserta</span><input type="text" name="peserta" placeholder="Tim layanan dan tim interoperabilitas" /></label>
              </div>
              <div class="form-actions" style="margin-top:18px"><button type="submit" class="btn btn-primary">Simpan agenda</button></div>
            </div>
          </form>

          <form class="card" id="cron-form">
            <div class="card-head"><div><h2>Siaran otomatis</h2><p>Bot mengirim rekap agenda ke grup setiap pagi.</p></div></div>
            <div class="card-body" style="display:flex;flex-direction:column;gap:16px">
              <label class="switch"><input type="checkbox" name="autoBroadcastEnabled" ${cfg.autoBroadcastEnabled ? 'checked' : ''} /><span class="track"></span>Kirim rekap agenda setiap hari</label>
              <label class="field"><span>Jam kirim (WIB)</span><input type="time" name="cronTime" value="${esc(cfg.cronTime || '07:00')}" /></label>
              <label class="switch"><input type="checkbox" name="includeSystemSummary" ${cfg.includeSystemSummary ? 'checked' : ''} /><span class="track"></span>Sertakan ringkasan data Aptika Tools</label>
              <p class="muted" style="font-size:13.5px">Terakhir terkirim: ${cfg.lastBroadcastAt ? esc(fmtDate(cfg.lastBroadcastAt, true)) : 'belum pernah'}.</p>
              <div class="form-actions">
                <button type="button" class="btn" id="trigger-now" ${connected ? '' : 'disabled'}>Kirim sekarang</button>
                <button type="submit" class="btn btn-primary">Simpan pengaturan</button>
              </div>
            </div>
          </form>
        </div>
      </section>

      <section class="grid grid-2">
        <div class="card">
          <div class="card-head"><div><h2>Pratinjau pesan siaran</h2><p>Begini rekap agenda tampil di grup.</p></div></div>
          <div class="card-body"><pre class="preview">${esc(data.preview || 'Belum ada agenda untuk dipratinjau.')}</pre></div>
        </div>
        <form class="card" id="broadcast-form">
          <div class="card-head"><div><h2>Grup penerima siaran</h2><p>Pilihan ini juga dipakai siaran otomatis berikutnya.</p></div></div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:14px">
            <div class="pick-list">
              ${state.groups.length === 0
                ? `<div class="empty"><strong>Daftar grup kosong</strong>${connected ? 'Nomor bot belum bergabung ke grup.' : 'Grup tampil setelah bot terhubung.'}${savedTargets.size ? `<br/>Tujuan tersimpan saat ini: ${esc(cfg.targetGroupName || Array.from(savedTargets).join(', '))}` : ''}</div>`
                : state.groups.map((g) => `
                    <label><input type="checkbox" value="${esc(g.id)}" ${savedTargets.has(g.id) ? 'checked' : ''} /><span>${esc(g.subject)}</span>${g.size ? `<span class="size">${fmtNum(g.size)} anggota</span>` : ''}</label>`).join('')}
            </div>
            <div class="form-actions"><button type="submit" class="btn btn-primary" ${connected && agendas.length ? '' : 'disabled'}>Kirim agenda ke grup</button></div>
          </div>
        </form>
      </section>`;

    root.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirmAction('Hapus agenda ini? Penghapusan tercatat di Riwayat agenda dan masih bisa dipulihkan.')) return;
      try {
        await wa(`/agendas/${encodeURIComponent(btn.dataset.del)}`, { method: 'DELETE', body: { actorName: state.user?.name || 'Admin konsol' } });
        toast('Agenda dihapus.');
        route();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));

    $('#agenda-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const body = {
        kegiatan: f.kegiatan.value.trim(),
        date: f.date.value,
        start_time: f.start_time.value,
        end_time: f.end_time.value,
        lokasi: f.lokasi.value.trim(),
        peserta: f.peserta.value.trim(),
        sender: state.user?.name || 'Admin konsol',
        source: 'Konsol WA Bot',
      };
      if (!body.kegiatan) return toast('Nama kegiatan wajib diisi.', 'error');
      await withBusy(f.querySelector('button[type="submit"]'), async () => {
        try {
          await wa('/agendas', { method: 'POST', body });
          toast('Agenda disimpan.');
          route();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    $('#cron-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      await withBusy(f.querySelector('button[type="submit"]'), async () => {
        try {
          await wa('/schedule-config', {
            method: 'POST',
            body: {
              autoBroadcastEnabled: f.autoBroadcastEnabled.checked,
              cronTime: f.cronTime.value || '07:00',
              includeSystemSummary: f.includeSystemSummary.checked,
            },
          });
          toast('Pengaturan siaran disimpan.');
          refreshStatus();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    $('#trigger-now').addEventListener('click', async (e) => {
      if (!confirmAction('Kirim rekap agenda ke grup penerima sekarang?')) return;
      await withBusy(e.currentTarget, async () => {
        try {
          await wa('/schedule-trigger', { method: 'POST' });
          toast('Rekap agenda dikirim.');
          route();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    $('#broadcast-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const targets = $$('#broadcast-form input[type="checkbox"]:checked').map((i) => i.value);
      if (targets.length === 0) return toast('Pilih minimal satu grup.', 'error');
      await withBusy(e.currentTarget.querySelector('button[type="submit"]'), async () => {
        try {
          const res = await wa('/agendas/broadcast', { method: 'POST', body: { targets } });
          toast(res.message || 'Agenda dikirim.');
          route();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // ── View: Uji percakapan ───────────────────────────────────────────────
  function renderUji(root) {
    const prompts = ['menu', 'agenda hari ini', '/jadwal list', 'ringkasan sistem', 'info magang', 'daftar aset', 'jam kerja'];
    root.innerHTML = `
      <section class="card chat">
        <div class="card-head" style="padding-bottom:16px;border-bottom:1px solid var(--line)">
          <div>
            <h2>Percakapan uji</h2>
            <p>Pesan diproses persis seperti pesan WhatsApp sungguhan, tetapi balasannya hanya tampil di sini.</p>
          </div>
          <button type="button" class="btn btn-sm" id="chat-clear">Bersihkan</button>
        </div>
        <div class="chips">${prompts.map((p) => `<button type="button" class="chip" data-prompt="${esc(p)}">${esc(p)}</button>`).join('')}</div>
        <div class="stream" id="chat-stream"></div>
        <form class="chat-input" id="chat-form">
          <input type="text" name="text" placeholder="Tulis pesan, misalnya: agenda besok" autocomplete="off" />
          <button type="submit" class="btn btn-primary">Kirim</button>
        </form>
      </section>`;

    const stream = $('#chat-stream');
    const paint = () => {
      stream.innerHTML = state.chat.length === 0
        ? '<div class="empty"><strong>Mulai percakapan</strong>Pilih salah satu contoh di atas atau ketik pesan sendiri.</div>'
        : state.chat.map((m) => `<div class="bubble ${m.dir}${m.typing ? ' typing' : ''}"><span class="bubble-meta">${m.dir === 'out' ? 'Bot' : esc(state.user?.name || 'Anda')}</span>${esc(m.text)}<time>${esc(m.time)}</time></div>`).join('');
      stream.scrollTop = stream.scrollHeight;
    };
    paint();

    const send = async (text) => {
      const clean = text.trim();
      if (!clean) return;
      const time = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      state.chat.push({ dir: 'in', text: clean, time });
      const pending = { dir: 'out', text: 'Bot sedang mengetik…', time: '', typing: true };
      state.chat.push(pending);
      paint();
      try {
        const data = await wa('/web-chat', {
          method: 'POST',
          body: { text: clean, pushName: state.user?.name || 'Admin konsol', sender: 'web-dashboard@aptika' },
        });
        Object.assign(pending, { text: data.reply || '(tanpa balasan)', typing: false, time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) });
      } catch (err) {
        Object.assign(pending, { text: `Gagal: ${err.message}`, typing: false });
      }
      paint();
    };

    $('#chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = e.currentTarget.text;
      send(input.value);
      input.value = '';
      input.focus();
    });
    root.querySelector('.chips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-prompt]');
      if (chip) send(chip.dataset.prompt);
    });
    $('#chat-clear').addEventListener('click', () => {
      state.chat = [];
      paint();
    });
    $('#chat-form input').focus();
  }

  // ── View: Jawaban otomatis ─────────────────────────────────────────────
  async function renderOtomatis(root, token) {
    const { automations = [] } = await wa('/automations');
    if (isStale(token)) return;
    root.innerHTML = `
      <section class="grid grid-main">
        <div class="card">
          <div class="card-head">
            <div>
              <h2>Daftar jawaban</h2>
              <p>Jika pesan mengandung kata kunci, bot langsung membalas dengan teks ini sebelum memakai AI.</p>
            </div>
          </div>
          <div class="card-body">
            ${automations.length === 0
              ? '<div class="empty"><strong>Belum ada jawaban otomatis</strong>Tambahkan kata kunci pertama di samping.</div>'
              : automations.map((a) => `
                  <div class="rule">
                    <div><code>${esc(a.keyword)}</code></div>
                    <p>${esc(a.reply)}</p>
                    <button type="button" class="icon-btn" title="Hapus" aria-label="Hapus jawaban ${esc(a.keyword)}" data-del="${esc(a.id)}">
                      <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                    </button>
                  </div>`).join('')}
          </div>
        </div>
        <form class="card" id="auto-form">
          <div class="card-head"><div><h2>Tambah jawaban</h2><p>Kata kunci tidak membedakan huruf besar dan kecil.</p></div></div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:16px">
            <label class="field"><span>Kata kunci</span><input type="text" name="keyword" placeholder="jam kerja" required /></label>
            <label class="field"><span>Balasan bot</span><textarea name="reply" rows="6" placeholder="Jam operasional Bidang Aptika adalah …" required></textarea></label>
            <div class="form-actions"><button type="submit" class="btn btn-primary">Simpan jawaban</button></div>
          </div>
        </form>
      </section>`;

    root.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirmAction('Hapus jawaban otomatis ini?')) return;
      try {
        await wa(`/automations/${encodeURIComponent(btn.dataset.del)}`, { method: 'DELETE' });
        toast('Jawaban dihapus.');
        route();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));

    $('#auto-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const keyword = f.keyword.value.trim();
      const reply = f.reply.value.trim();
      if (!keyword || !reply) return toast('Kata kunci dan balasan wajib diisi.', 'error');
      await withBusy(f.querySelector('button[type="submit"]'), async () => {
        try {
          await wa('/automations', { method: 'POST', body: { keyword, reply } });
          toast('Jawaban otomatis disimpan.');
          route();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // ── View: Nomor akses ──────────────────────────────────────────────────
  async function renderAkses(root, token) {
    const { numbers = [] } = await wa('/authorized-numbers');
    if (isStale(token)) return;
    const roleLabel = { admin: 'Admin', koordinator: 'Koordinator' };
    root.innerHTML = `
      <section class="grid grid-main">
        <div class="card">
          <div class="card-head">
            <div>
              <h2>Daftar nomor</h2>
              <p>${fmtNum(numbers.length)} nomor terdaftar. Nomor lain tetap bisa bertanya ke bot, tetapi tidak bisa mengubah agenda.</p>
            </div>
          </div>
          <div class="card-body" style="padding:18px 0 6px">
            ${numbers.length === 0
              ? '<div class="empty"><strong>Belum ada nomor</strong>Tambahkan nomor pertama di samping.</div>'
              : `<div class="table-wrap"><table>
                  <thead><tr><th>Nama</th><th>Nomor</th><th>Peran</th><th>Status</th><th></th></tr></thead>
                  <tbody>${numbers.map((n) => `<tr>
                    <td>${esc(n.name)}</td>
                    <td style="white-space:nowrap">${esc(n.phone)}</td>
                    <td>
                      <select data-role="${esc(n.id)}" aria-label="Peran ${esc(n.name)}" style="min-width:140px">
                        ${Object.entries(roleLabel).map(([v, l]) => `<option value="${v}"${n.role === v ? ' selected' : ''}>${l}</option>`).join('')}
                      </select>
                    </td>
                    <td><span class="badge ${n.isActive ? 'good' : ''}">${n.isActive ? 'Aktif' : 'Nonaktif'}</span></td>
                    <td style="text-align:right;white-space:nowrap">
                      <button type="button" class="btn btn-sm" data-toggle="${esc(n.id)}" data-active="${n.isActive ? '1' : '0'}">${n.isActive ? 'Nonaktifkan' : 'Aktifkan'}</button>
                      <button type="button" class="btn btn-sm btn-danger" data-del="${esc(n.id)}" data-label="${esc(`${n.name} (${n.phone})`)}">Hapus</button>
                    </td>
                  </tr>`).join('')}</tbody>
                </table></div>`}
          </div>
        </div>
        <form class="card" id="akses-form">
          <div class="card-head"><div><h2>Tambah nomor</h2><p>Nomor langsung bisa dipakai tanpa memulai ulang bot.</p></div></div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:16px">
            <label class="field"><span>Nama</span><input type="text" name="name" maxlength="120" placeholder="Budi Santoso" required /></label>
            <label class="field">
              <span>Nomor WhatsApp</span>
              <input type="text" name="phone" inputmode="tel" placeholder="081234567890" required />
              <small>Awalan 0 atau +62 otomatis diubah menjadi 62.</small>
            </label>
            <label class="field">
              <span>Peran</span>
              <select name="role">
                <option value="koordinator">Koordinator: tambah, ubah, hapus agenda</option>
                <option value="admin">Admin: seperti koordinator, plus atur mode bot di grup</option>
              </select>
            </label>
            <div class="form-actions"><button type="submit" class="btn btn-primary">Simpan nomor</button></div>
          </div>
        </form>
      </section>`;

    const update = async (id, body, message) => {
      try {
        await wa(`/authorized-numbers/${encodeURIComponent(id)}`, { method: 'PATCH', body });
        toast(message);
        route();
      } catch (err) {
        toast(err.message, 'error');
        route();
      }
    };

    root.querySelectorAll('[data-role]').forEach((sel) => sel.addEventListener('change', () =>
      update(sel.dataset.role, { role: sel.value }, 'Peran nomor diperbarui.')));

    root.querySelectorAll('[data-toggle]').forEach((btn) => btn.addEventListener('click', () => {
      const activate = btn.dataset.active !== '1';
      withBusy(btn, () => update(btn.dataset.toggle, { isActive: activate }, activate ? 'Nomor diaktifkan.' : 'Nomor dinonaktifkan.'));
    }));

    root.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirmAction(`Hapus ${btn.dataset.label} dari daftar nomor akses? Nomor ini tidak bisa lagi mengubah agenda lewat bot.`)) return;
      await withBusy(btn, async () => {
        try {
          await wa(`/authorized-numbers/${encodeURIComponent(btn.dataset.del)}`, { method: 'DELETE' });
          toast('Nomor dihapus.');
          route();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }));

    $('#akses-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const name = f.name.value.trim();
      const phone = f.phone.value.trim();
      if (!name || !phone) return toast('Nama dan nomor wajib diisi.', 'error');
      await withBusy(f.querySelector('button[type="submit"]'), async () => {
        try {
          const { number } = await wa('/authorized-numbers', { method: 'POST', body: { name, phone, role: f.role.value } });
          toast(`Nomor ${number.phone} ditambahkan.`);
          route();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // ── View: Smart AI ─────────────────────────────────────────────────────
  async function renderAi(root, token) {
    const s = state.status || (await wa('/status'));
    if (isStale(token)) return;
    root.innerHTML = `
      <section class="grid grid-2">
        <form class="card" id="ai-form">
          <div class="card-head"><div><h2>Pengaturan jawaban AI</h2><p>Dipakai bila pesan tidak cocok dengan perintah atau jawaban otomatis.</p></div></div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:20px">
            <label class="switch"><input type="checkbox" name="enabled" ${s.aiEnabled ? 'checked' : ''} /><span class="track"></span>Aktifkan Smart AI</label>
            <div class="field">
              <span>Gaya bahasa</span>
              <div class="options">
                <label class="option"><input type="radio" name="tone" value="formal" ${s.aiTone !== 'ramah' ? 'checked' : ''} /><div><strong>Formal</strong><span>Bahasa kedinasan, cocok untuk grup dengan pimpinan.</span></div></label>
                <label class="option"><input type="radio" name="tone" value="ramah" ${s.aiTone === 'ramah' ? 'checked' : ''} /><div><strong>Ramah</strong><span>Lebih santai dan akrab untuk grup tim internal.</span></div></label>
              </div>
            </div>
            <div class="form-actions"><button type="submit" class="btn btn-primary">Simpan pengaturan</button></div>
          </div>
        </form>
        <div class="card">
          <div class="card-head"><div><h2>Cara bot memilih jawaban</h2><p>Urutan yang dipakai setiap kali pesan masuk.</p></div></div>
          <div class="card-body">
            <ol class="steps" style="margin-top:0;gap:12px">
              <li><strong>Perintah</strong>, seperti /tambahagenda, /jadwal, atau menu.</li>
              <li><strong>Jawaban otomatis</strong> yang kata kuncinya cocok.</li>
              <li><strong>Smart AI</strong> menyusun jawaban dari data Aptika Tools (pegawai, aset, magang, surat, agenda).</li>
            </ol>
            <div class="kv" style="grid-template-columns:1fr;margin-top:18px">
              <div>Mesin AI <strong style="font-size:14px;font-family:var(--font-body)">${esc(s.aiEngine || '–')}</strong></div>
            </div>
          </div>
        </div>
      </section>`;

    $('#ai-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      await withBusy(f.querySelector('button[type="submit"]'), async () => {
        try {
          await wa('/ai-config', { method: 'POST', body: { enabled: f.enabled.checked, tone: f.tone.value } });
          toast('Pengaturan Smart AI disimpan.');
          refreshStatus();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  }

  // ── View: Riwayat agenda ───────────────────────────────────────────────
  async function renderLog(root, token) {
    const { activityLogs = [] } = await wa('/activity-logs?limit=150');
    if (isStale(token)) return;
    const actionBadge = {
      create: ['Ditambah', 'good'],
      update: ['Diubah', 'info'],
      delete: ['Dihapus', 'bad'],
      restore: ['Dipulihkan', 'warn'],
    };
    root.innerHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2>Catatan perubahan</h2>
            <p>${fmtNum(activityLogs.length)} catatan terbaru. Agenda yang dihapus dapat dipulihkan dari sini.</p>
          </div>
          <button type="button" class="btn btn-sm" id="log-refresh">Muat ulang</button>
        </div>
        <div class="card-body" style="padding:18px 0 6px">
          ${activityLogs.length === 0
            ? '<div class="empty"><strong>Belum ada catatan</strong>Setiap agenda yang ditambah, diubah, atau dihapus akan tercatat di sini.</div>'
            : `<div class="table-wrap"><table>
                <thead><tr><th>Waktu</th><th>Tindakan</th><th>Agenda</th><th>Oleh</th><th></th></tr></thead>
                <tbody>${activityLogs.map((log) => {
                  const [label, tone] = actionBadge[log.action] || [log.action, ''];
                  const item = log.after_data || log.before_data || {};
                  const canRestore = log.action === 'delete' && !log.restored_at;
                  return `<tr>
                    <td style="white-space:nowrap">${esc(fmtDate(log.created_at, true))}</td>
                    <td><span class="badge ${tone}">${esc(label)}</span>${log.restored_at ? '<span class="sub">Sudah dipulihkan</span>' : ''}</td>
                    <td>${esc(item.title || item.kegiatan || `Agenda #${log.schedule_id}`)}<span class="sub">${esc(item.date ? fmtDate(item.date) : '')}</span></td>
                    <td>${esc(log.actor_name || '–')}<span class="sub">${esc(log.source || '')}</span></td>
                    <td style="text-align:right;white-space:nowrap">
                      ${canRestore ? `<button type="button" class="btn btn-sm" data-restore="${esc(log.id)}">Pulihkan</button>` : ''}
                      <button type="button" class="btn btn-sm btn-danger" data-remove="${esc(log.id)}">Hapus catatan</button>
                    </td>
                  </tr>`;
                }).join('')}</tbody>
              </table></div>`}
        </div>
      </section>`;

    $('#log-refresh').addEventListener('click', () => route());
    root.querySelectorAll('[data-restore]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await wa(`/activity-logs/${encodeURIComponent(btn.dataset.restore)}/restore`, { method: 'POST', body: { actorName: state.user?.name || 'Admin konsol' } });
        toast('Agenda dipulihkan.');
        route();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
    root.querySelectorAll('[data-remove]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirmAction('Hapus catatan ini secara permanen? Agenda terkait tidak ikut terhapus.')) return;
      try {
        await wa(`/activity-logs/${encodeURIComponent(btn.dataset.remove)}`, { method: 'DELETE' });
        toast('Catatan dihapus.');
        route();
      } catch (err) {
        toast(err.message, 'error');
      }
    }));
  }

  // ── Boot ───────────────────────────────────────────────────────────────
  restoreSession();
})();
