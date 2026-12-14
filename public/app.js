// Vehicle OS web app. Plain JS, no build step.
const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const tabs = $('#tabs');

// ---------- utilities ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, digits = 2) => n == null ? '—' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const miles = n => n == null ? '—' : `${Number(n).toLocaleString('en-US')} mi`;
const dateStr = d => d ? new Date(d + (d.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const today = () => new Date().toLocaleDateString('en-CA'); // local date, YYYY-MM-DD
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';

// PHONE mode: the same UI runs with no server. phone/localapi.js provides window.__localApi.
const PHONE = !!window.__PHONE;
const api = (path, opts) => (PHONE ? window.__localApi(path, opts || {}) : realApi(path, opts));

async function realApi(path, { method = 'GET', body, form } = {}) {
  const opts = { method, headers: { 'X-Requested-With': 'vehicle-os' }, credentials: 'same-origin' };
  if (form) opts.body = form;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch('/api' + path, opts);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (res.status === 401 && !path.startsWith('/auth')) { state.user = null; go('#/welcome'); throw new Error('Please sign in.'); }
  if (!res.ok) throw new Error(data?.error || 'Something went wrong.');
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3200);
}

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  garage: '<path d="M5 17h14M6.5 17l1.6-4.6A2 2 0 0 1 10 11h4a2 2 0 0 1 1.9 1.4L17.5 17M5 17v3h2.5v-3m9 0v3H19v-3"/><path d="M3 9 12 4l9 5"/>',
  activity: '<path d="M4 6h16M4 12h10M4 18h7"/>',
  assistant: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  doc: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  dollar: '<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 1.5 2.6 4.5 3.2 4.5 1.6 4.5 3.3-2 3-4.5 3-4.5-1.3-4.5-3"/>',
  gauge: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 14 4-5"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  send: '<path d="M4 12 20 4l-6 16-2.5-6.5z"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  fuel: '<path d="M5 20V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v14M4 20h12M5 11h10"/><path d="M15 9h1.5a1.5 1.5 0 0 1 1.5 1.5V16a1.5 1.5 0 0 0 3 0V8.5L18 6"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  spark: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
const carArt = () => `<svg viewBox="0 0 120 56" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 38h100M18 38l6-14c1.5-3.5 4.5-5 8-5h40c4 0 7 1.5 9.5 4.5L92 30l12 3c3 .8 5 3 5 6v3H12v-4z"/><circle cx="34" cy="42" r="7" fill="var(--surface-2)"/><circle cx="88" cy="42" r="7" fill="var(--surface-2)"/><path d="M44 19v11M30 30h56"/></svg>`;

// ---------- charts ----------
// Calm, single-series charts: one accent color, thin marks, tap or hover a mark
// to read its value, and a table view for exact numbers.
function monthChart(trend, caption) {
  const max = Math.max(...trend.map(m => m.total));
  if (!max) return `<p class="muted small" style="margin:0">Spending you record shows up here by month.</p>`;
  const tip = m => `${m.label} ${m.year}: ${money(m.total, 0)}`;
  return `<figure class="chart" aria-label="${esc(caption)}">
    <div class="chart-top tiny muted"><span>${money(max, 0)}</span><span class="tip" aria-live="polite">Tap a month</span></div>
    <div class="cols">${trend.map(m => `<button type="button" class="col" data-tip="${esc(tip(m))}" aria-label="${esc(tip(m))}"><span style="height:${m.total ? Math.max(3, (m.total / max) * 100) : 0}%"></span></button>`).join('')}</div>
    <div class="xlabels tiny muted">${trend.map((m, i) => `<span>${i % 3 === 0 || i === trend.length - 1 ? esc(m.label) : ''}</span>`).join('')}</div>
    <details class="tiny"><summary>View as table</summary><table class="data">${trend.filter(m => m.total).map(m => `<tr><td>${esc(m.label)} ${m.year}</td><td class="amount">${money(m.total)}</td></tr>`).join('')}</table></details>
  </figure>`;
}

function mpgChart(series) {
  if (series.length < 2) return '';
  const pts = series.slice(-12);
  const vals = pts.map(p => p.mpg);
  const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
  const W = 320, H = 96, pad = 10;
  const x = i => pad + (i * (W - 2 * pad)) / (pts.length - 1);
  const y = v => pad + ((hi - v) * (H - 2 * pad)) / (hi - lo || 1);
  const tip = p => `${dateStr(p.date)}: ${p.mpg} MPG over ${p.miles.toLocaleString()} mi`;
  return `<figure class="chart" aria-label="Miles per gallon for your last ${pts.length} full-tank intervals">
    <div class="chart-top tiny muted"><span>${hi} MPG</span><span class="tip" aria-live="polite">Tap a point</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="line" role="img" aria-hidden="true">
      <line x1="${pad}" x2="${W - pad}" y1="${H - pad}" y2="${H - pad}" class="axis"/>
      <polyline points="${pts.map((p, i) => `${x(i)},${y(p.mpg)}`).join(' ')}"/>
      ${pts.map((p, i) => `<g data-tip="${esc(tip(p))}" tabindex="0"><circle class="hit" cx="${x(i)}" cy="${y(p.mpg)}" r="12"/><circle class="pt" cx="${x(i)}" cy="${y(p.mpg)}" r="4"/></g>`).join('')}
    </svg>
    <div class="chart-top tiny muted"><span>${lo} MPG</span><span></span></div>
    <details class="tiny"><summary>View as table</summary><table class="data">${pts.slice().reverse().map(p => `<tr><td>${dateStr(p.date)}</td><td>${p.miles.toLocaleString()} mi</td><td class="amount">${p.mpg} MPG</td></tr>`).join('')}</table></details>
  </figure>`;
}

function bindCharts(root = app) {
  root.querySelectorAll('.chart').forEach(ch => {
    const out = ch.querySelector('.tip');
    ch.querySelectorAll('[data-tip]').forEach(el => {
      const show = () => { ch.querySelectorAll('.on').forEach(o => o.classList.remove('on')); el.classList.add('on'); out.textContent = el.dataset.tip; };
      el.addEventListener('mouseenter', show); el.addEventListener('focus', show); el.addEventListener('click', show);
    });
  });
}

function categoryBars(byCategory) {
  const cats = Object.entries(byCategory).sort((a, b) => b[1] - a[1]);
  const maxCat = cats[0]?.[1] || 1;
  return cats.map(([c, amt]) => `<div style="margin-bottom:12px"><div class="row between small"><span>${esc(cap(c))}</span><span class="amount">${money(amt, 0)}</span></div><div class="bar"><span style="width:${Math.max(4, (amt / maxCat) * 100)}%"></span></div></div>`).join('');
}

// ---------- calendar export ----------
// Phones can't receive push notifications from this app, so reminders go to the
// phone's own Calendar, which alerts a week before and on the day.
async function addToCalendar(vehicleId) {
  try {
    const f = await api('/calendar' + (vehicleId ? `?vehicleId=${vehicleId}` : ''));
    if (!f.count) return toast('No upcoming reminders with a date yet.');
    const blob = new Blob([f.ics], { type: 'text/calendar' });
    if (PHONE) {
      const downloads = await window.claude?.use?.('downloads').catch(() => null);
      if (downloads) {
        await downloads.save({ filename: f.filename, data: blob });
        return toast(`Saved ${f.count} reminders. Open the file to add them to your calendar.`);
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = f.filename;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast(`Downloaded ${f.count} reminders. Open the file to add them to your calendar.`);
  } catch (e) { toast(e?.code === 'declined' ? 'Not saved.' : 'Couldn’t save the calendar file on this device.'); }
}

function calendarSheet(vehicleId) {
  openSheet(`
    <h2>Get reminder alerts</h2>
    <p class="muted small">Add your upcoming maintenance to your phone’s calendar. It will alert you a week before each item and again on the day, even when this app is closed.</p>
    <ul class="small muted" style="padding-left:18px;margin:12px 0">
      <li>Mileage-based items get a date estimated from how much you drive.</li>
      <li>If you finish or reschedule something, add the file again to refresh the dates.</li>
    </ul>
    <button class="btn primary block" id="ics">${icon('calendar')}Add to my calendar</button>`, sheet => {
    $('#ics', sheet).onclick = () => { closeSheet(); addToCalendar(vehicleId); };
  });
}

// ---------- state & routing ----------
const state = { user: null, config: null, vehicles: [], chat: [], chatVehicle: '' };

// In PHONE mode the route lives in memory: hosted pages can't use #/path hashes.
let phoneRoute = '#/home';
const phoneStack = [];
const curHash = () => (PHONE ? phoneRoute : (location.hash || '#/home'));
function go(hash) {
  if (PHONE) { if (hash !== phoneRoute) phoneStack.push(phoneRoute); phoneRoute = hash; render(); return; }
  if (location.hash === hash) render(); else location.hash = hash;
}
window.goBack = () => { if (PHONE) { phoneRoute = phoneStack.pop() || '#/home'; render(); } else history.back(); };
if (PHONE) {
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#/"]');
    if (a) { e.preventDefault(); go(a.getAttribute('href')); }
  });
} else window.addEventListener('hashchange', render);

document.addEventListener('click', e => {
  if (e.target.closest('[data-back]')) { e.preventDefault(); window.goBack(); }
  else if (e.target.closest('[data-reload]')) location.reload();
});

const TABS = [['home', 'Home'], ['garage', 'Garage'], ['activity', 'Activity'], ['assistant', 'Assistant'], ['profile', 'Profile']];
function setTabs(active) {
  tabs.hidden = !active;
  if (!active) return;
  tabs.innerHTML = TABS.map(([k, l]) => `<a href="#/${k}" class="${k === active ? 'on' : ''}" aria-current="${k === active ? 'page' : 'false'}">${icon(k)}<span>${l}</span></a>`).join('');
}

const PUBLIC_ROUTES = ['welcome', 'signin', 'signup', 'forgot', 'reset'];
async function render() {
  closeSheet();
  const [path, query = ''] = curHash().split('?');
  const [, route, arg] = path.split('/');
  state.query = new URLSearchParams(query);
  if (!state.config) state.config = await api('/config');
  if (!state.user && !PUBLIC_ROUTES.includes(route)) {
    try { state.user = (await api('/me')).user; } catch { return; }
  }
  const views = { welcome, signin: () => authView('signin'), signup: () => authView('signup'), forgot: forgotView, reset: () => resetView(arg), home, garage, vehicle: () => vehicleView(arg), activity, assistant, profile, review: () => reviewView(arg) };
  const view = views[route] || home;
  app.classList.remove('fade-in'); void app.offsetWidth; app.classList.add('fade-in');
  try { await view(); } catch (e) { if (e.message !== 'Please sign in.') app.innerHTML = `<div class="empty"><p>${esc(e.message)}</p><button class="btn" data-reload>Try again</button></div>`; }
  window.scrollTo(0, 0);
}

async function loadVehicles() { state.vehicles = await api('/vehicles'); return state.vehicles; }

// ---------- auth ----------
function welcome() {
  setTabs(null);
  app.innerHTML = `
    <div class="auth">
      <div class="brand"><div class="ic">${icon('garage')}</div>Vehicle OS</div>
      <h1>One calm place to own your car.</h1>
      <p class="lede">Every repair, reminder, document and ownership cost, organized for you.</p>
      <div class="stack" style="margin-top:32px">
        <a class="btn primary block" href="#/signup">Create an account</a>
        <a class="btn block" href="#/signin">Sign in</a>
      </div>
      <p class="tiny muted" style="margin-top:24px">Your records are private to you. You can export or delete everything at any time.${PHONE ? '' : ' <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>'}</p>
    </div>`;
}

function authView(mode) {
  setTabs(null);
  const signup = mode === 'signup';
  app.innerHTML = `
    <div class="auth">
      <button class="back" data-back>${icon('back')}Back</button>
      <h1>${signup ? 'Create your account' : 'Welcome back'}</h1>
      <p class="lede">${signup ? 'It takes less than a minute.' : 'Sign in to your garage.'}</p>
      <form id="f" style="margin-top:24px" novalidate>
        ${signup ? '<label class="field"><span>Your first name</span><input name="name" autocomplete="given-name"></label>' : ''}
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required></label>
        <label class="field"><span>Password</span><input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="8" required></label>
        <div class="error" id="err"></div>
        <button class="btn primary block">${signup ? 'Create account' : 'Sign in'}</button>
        ${signup ? '<p class="tiny muted" style="margin-top:12px">By creating an account you agree to the <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</p>' : ''}
      </form>
      <p class="small muted" style="margin-top:18px;text-align:center">${signup ? 'Already have an account? <a href="#/signin">Sign in</a>' : `New here? <a href="#/signup">Create an account</a>${state.config?.passwordReset ? '<br><a href="#/forgot">Forgot your password?</a>' : ''}`}</p>
    </div>`;
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button.primary'); btn.disabled = true;
    try {
      const body = Object.fromEntries(new FormData(e.target));
      state.user = (await api(`/auth/${signup ? 'signup' : 'login'}`, { method: 'POST', body })).user;
      go(signup ? '#/garage' : '#/home');
      if (signup) setTimeout(() => addVehicleSheet(), 250);
    } catch (err) { $('#err').textContent = err.message; btn.disabled = false; }
  };
}

function forgotView() {
  setTabs(null);
  app.innerHTML = `
    <div class="auth">
      <button class="back" data-back>${icon('back')}Back</button>
      <h1>Reset your password</h1>
      <p class="lede">Enter your account email and we’ll send you a link to choose a new password.</p>
      <form id="f" style="margin-top:24px">
        <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required></label>
        <div class="error" id="err"></div>
        <button class="btn primary block">Send reset link</button>
      </form>
    </div>`;
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      const r = await api('/auth/forgot', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      e.target.outerHTML = `<div class="card" style="margin-top:24px"><p style="margin:0">${esc(r.message)}</p><p class="small muted" style="margin:8px 0 0">The link works for one hour. Check your spam folder if it doesn’t arrive.</p></div>`;
    } catch (err) { $('#err').textContent = err.message; btn.disabled = false; }
  };
}

function resetView(token) {
  setTabs(null);
  app.innerHTML = `
    <div class="auth">
      <h1>Choose a new password</h1>
      <p class="lede">You’ll be signed out on your other devices.</p>
      <form id="f" style="margin-top:24px">
        <label class="field"><span>New password</span><input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
        <div class="error" id="err"></div>
        <button class="btn primary block">Save and sign in</button>
      </form>
    </div>`;
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      state.user = (await api('/auth/reset', { method: 'POST', body: { token, password: e.target.password.value } })).user;
      toast('Password changed.'); go('#/home');
    } catch (err) { $('#err').textContent = err.message; btn.disabled = false; }
  };
}

// ---------- home ----------
async function home() {
  setTabs('home');
  const h = await api('/home');
  state.vehicles = h.vehicles;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const due = h.vehicles.reduce((s, v) => s + v.attention.due, 0);
  const summary = !h.vehicles.length ? 'Let’s add your first vehicle.' : due ? `${due} thing${due > 1 ? 's' : ''} could use your attention.` : 'Everything’s in good shape.';
  app.innerHTML = `
    <p class="muted small">${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p>
    <h1>${greet}${PHONE ? '' : ', ' + esc(h.user.name)}</h1>
    <p class="lede">${summary}</p>

    ${h.alerts?.length ? `<div class="card alert ${h.alerts.some(r => r.state === 'due') ? 'due' : 'soon'}" style="margin-top:16px">
      <div class="row"><div class="ic">${icon('bell')}</div><div class="grow"><div style="font-weight:600">${h.alerts.length === 1 ? esc(h.alerts[0].title) + (h.alerts[0].state === 'due' ? ' is due' : ' is coming up') : `${h.alerts.length} maintenance items need attention`}</div>
      <div class="small muted">${esc(h.alerts.slice(0, 3).map(r => `${r.title} · ${r.vehicleLabel}${r.projected?.date ? ' · ' + dateStr(r.projected.date) : ''}`).join('  /  '))}</div></div></div>
      <div class="row" style="margin-top:10px;gap:8px"><a class="btn ghost" href="#/vehicle/${h.alerts[0].vehicleId}">See details</a><button class="btn ghost" id="cal">${icon('calendar')}Calendar alerts</button></div>
    </div>` : ''}

    ${h.pendingReviews.length ? `<a class="card row" href="#/review/${h.pendingReviews[0].id}" style="margin-top:20px;color:inherit"><div class="ic">${icon('doc')}</div><div class="grow"><div class="title" style="font-weight:600">An invoice is ready to review</div><div class="small muted">${esc(h.pendingReviews[0].filename)}</div></div><span class="pill accent">Review</span></a>` : ''}

    ${h.vehicles.length ? `<h2>Your vehicles</h2><div class="vehicles">${h.vehicles.map(vehicleCard).join('')}</div>` : `
      <div class="card empty" style="margin-top:24px"><div class="ic">${icon('garage')}</div><p>Your garage is empty.</p><button class="btn primary" id="add">Add a vehicle</button></div>`}

    ${h.nextUp.length ? `<div class="row between"><h2>Next up</h2>${h.alerts?.length ? '' : `<button class="btn ghost" id="cal">${icon('calendar')}Calendar alerts</button>`}</div><div class="list">${h.nextUp.map(r => reminderRow(r, true)).join('')}</div>` : ''}

    ${h.vehicles.length ? `
      <h2>This month</h2>
      <a class="card" href="#/activity" style="display:block;color:inherit">
        <div class="big-number">${money(h.costs.thisMonth, 0)}</div>
        <div class="small muted">Recorded vehicle spending${h.costs.monthlyAverage ? ` · about ${money(h.costs.monthlyAverage, 0)}/mo over the past year` : ''}</div>
      </a>` : ''}

    ${h.insight ? `<div class="insight" style="margin-top:16px"><div class="ic">${icon('spark')}</div><div class="small">${esc(h.insight)}</div></div>` : ''}

    ${h.vehicles.length ? `
      <div class="stack" style="margin-top:24px">
        <button class="btn primary block" id="scan">${icon('upload')}Add an invoice or receipt</button>
        <a class="btn block" href="#/assistant">${icon('assistant')}Ask about your vehicle</a>
      </div>` : ''}`;
  $('#add')?.addEventListener('click', addVehicleSheet);
  $('#scan')?.addEventListener('click', () => uploadSheet());
  $('#cal')?.addEventListener('click', () => calendarSheet());
  bindReminderActions(home);
}

function vehicleCard(v) {
  const s = v.attention.due ? 'due' : v.attention.soon ? 'soon' : '';
  return `<a class="card vcard" href="#/vehicle/${v.id}">
    <div class="car-art">${carArt()}</div>
    <h3>${esc(v.label)}</h3>
    <div class="small muted">${esc([v.nickname && [v.year, v.make, v.model].filter(Boolean).join(' '), v.currentMiles != null && miles(v.currentMiles)].filter(Boolean).join(' · ') || 'No mileage yet')}</div>
    <div class="status" style="margin-top:8px"><span class="dot ${s}"></span>${esc(v.attention.status)}</div>
  </a>`;
}

function reminderRow(r, showVehicle) {
  const est = r.projected?.estimated && r.projected.date ? ` (around ${new Date(r.projected.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})` : '';
  const when = [r.dueMiles != null && `~${miles(r.dueMiles)}${est}`, r.dueDate && dateStr(r.dueDate)].filter(Boolean).join(' or ');
  const label = { due: 'Due', soon: 'Soon', later: 'Later', done: 'Done' }[r.state] || '';
  return `<div class="item">
    <div class="ic">${icon('wrench')}</div>
    <div class="grow">
      <div class="title">${esc(r.title)}</div>
      <div class="sub">${showVehicle && r.vehicleLabel ? esc(r.vehicleLabel) + ' · ' : ''}${esc(when || 'No due date')}${r.basis === 'guideline' ? ' · <span title="' + esc(state.config.guidelineNote) + '">general guideline</span>' : ''}</div>
    </div>
    ${r.state !== 'done' ? `<button class="btn ghost" data-rem="${r.id}" aria-label="Options for ${esc(r.title)}"><span class="pill ${r.state}">${label}</span></button>` : ''}
  </div>`;
}

function bindReminderActions(refresh) {
  app.querySelectorAll('[data-rem]').forEach(b => b.onclick = () => reminderSheet(b.dataset.rem, refresh));
}

function reminderSheet(id, refresh) {
  openSheet(`
    <h2>Reminder</h2>
    <p class="muted small">${esc(state.config.guidelineNote)}</p>
    <div class="stack" style="margin-top:16px">
      <button class="btn primary block" data-a="done">${icon('check')}Mark as done today</button>
      <button class="btn block" data-a="snooze">Remind me in 30 days</button>
      <button class="btn block" data-a="na">Not applicable to this vehicle</button>
    </div>
    <p class="tiny muted" style="margin-top:14px">Tip: uploading the receipt marks it done and keeps a record.</p>`, sheet => {
    sheet.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
      try {
        await api(`/reminders/${id}`, { method: 'PATCH', body: { action: b.dataset.a } });
        closeSheet(); toast(b.dataset.a === 'done' ? 'Marked as done. Next one scheduled.' : 'Updated.'); refresh();
      } catch (e) { toast(e.message); }
    });
  });
}

// ---------- garage ----------
async function garage() {
  setTabs('garage');
  const vehicles = await loadVehicles();
  const plan = state.user.planInfo;
  app.innerHTML = `
    <div class="topbar"><h1>Garage</h1><button class="btn ghost" id="add">${icon('plus')}Add</button></div>
    <p class="lede">${vehicles.length} of ${plan.vehicles} vehicle${plan.vehicles > 1 ? 's' : ''} on the ${esc(plan.name)} plan</p>
    <div class="stack" style="margin-top:16px">
      ${vehicles.length ? vehicles.map(vehicleCard).join('') : `<div class="card empty"><div class="ic">${icon('garage')}</div><p>Add your first vehicle to get started.<br>It takes about 30 seconds.</p><button class="btn primary" id="add2">Add a vehicle</button></div>`}
    </div>`;
  $('#add').onclick = addVehicleSheet;
  $('#add2')?.addEventListener('click', addVehicleSheet);
}

function addVehicleSheet() {
  openSheet(`
    <h2>Add a vehicle</h2>
    <p class="muted small">Enter a VIN to fill in details automatically, or type them in.${PHONE ? ' The VIN is on the driver’s door frame or at the base of the windshield.' : ''}</p>
    <form id="vf" style="margin-top:16px">
      <label class="field"><span>VIN (optional)</span>
        <div class="row"><input name="vin" maxlength="17" autocapitalize="characters" placeholder="17 characters" style="text-transform:uppercase"><button type="button" class="btn" id="decode">Look up</button></div>
      </label>
      <p class="notice" id="vnote" hidden style="margin:-4px 0 14px"></p>
      <div class="two">
        <label class="field"><span>Year</span><input name="year" inputmode="numeric" maxlength="4"></label>
        <label class="field"><span>Make</span><input name="make" placeholder="Toyota"></label>
      </div>
      <label class="field"><span>Model</span><input name="model" placeholder="Camry"></label>
      <div class="two">
        <label class="field"><span>Nickname (optional)</span><input name="nickname" placeholder="Family car"></label>
        <label class="field"><span>Current mileage</span><input name="currentMiles" inputmode="numeric" placeholder="42,000"></label>
      </div>
      <details style="margin-bottom:14px"><summary class="small" style="color:var(--accent);cursor:pointer">More details</summary>
        <div style="margin-top:14px">
          <div class="two"><label class="field"><span>Trim</span><input name="trim"></label><label class="field"><span>Color</span><input name="color"></label></div>
          <label class="field"><span>Engine</span><input name="engine"></label>
          <label class="field"><span>Ownership</span><select name="ownership"><option value="owned">Owned</option><option value="financed">Financed</option><option value="leased">Leased</option><option value="other">Other</option></select></label>
          <div class="two"><label class="field"><span>Purchase date</span><input name="purchaseDate" type="date"></label><label class="field"><span>Purchase price</span><input name="purchasePrice" inputmode="decimal"></label></div>
        </div>
      </details>
      <div class="error" id="verr"></div>
      <button class="btn primary block">Add to garage</button>
    </form>`, sheet => {
    const f = $('#vf', sheet);
    $('#decode', sheet).onclick = async () => {
      const b = $('#decode', sheet); b.disabled = true; b.textContent = 'Looking…';
      try {
        const d = await api('/vin/' + encodeURIComponent(f.vin.value));
        for (const k of ['year', 'make', 'model', 'trim', 'engine']) if (d[k]) f[k].value = d[k];
        $('#verr', sheet).textContent = '';
        $('#vnote', sheet).textContent = d.note || ''; $('#vnote', sheet).hidden = !d.note;
        if (d.trim || d.engine) f.querySelector('details').open = true;
        toast(`Found ${[d.year, d.make, d.model].filter(Boolean).join(' ')}`);
      } catch (e) { $('#verr', sheet).textContent = e.message; }
      b.disabled = false; b.textContent = 'Look up';
    };
    f.onsubmit = async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      body.currentMiles = body.currentMiles.replace(/[^\d]/g, '');
      try {
        const v = await api('/vehicles', { method: 'POST', body });
        closeSheet(); toast(`${v.label} added. I set up general maintenance reminders.`); go('#/vehicle/' + v.id);
      } catch (err) { $('#verr', sheet).textContent = err.message; }
    };
  });
}

// ---------- vehicle profile ----------
async function vehicleView(id) {
  setTabs('garage');
  const d = await api('/vehicles/' + id);
  const v = d.vehicle;
  const fs = d.fuelStats;
  app.innerHTML = `
    <div class="topbar"><a class="back" href="#/garage">${icon('back')}Garage</a><button class="btn ghost" id="edit">Edit</button></div>
    <div class="car-art" style="height:120px;margin-top:6px">${carArt()}</div>
    <h1>${esc(v.label)}</h1>
    <p class="lede">${esc([v.nickname && [v.year, v.make, v.model].filter(Boolean).join(' '), v.trim, v.engine].filter(Boolean).join(' · ') || ' ')}</p>
    <div class="status"><span class="dot ${v.attention.due ? 'due' : v.attention.soon ? 'soon' : ''}"></span>${esc(v.attention.status)}</div>

    <div class="stats" style="margin-top:20px">
      <button class="stat" id="miles" style="text-align:left;font:inherit;color:inherit;cursor:pointer">
        <div class="k">Mileage</div><div class="v">${v.currentMiles != null ? Number(v.currentMiles).toLocaleString() : 'Add'}</div>
        <div class="tiny muted">${v.milesDate ? 'Updated ' + dateStr(v.milesDate) : 'Tap to record'}</div>
      </button>
      <div class="stat"><div class="k">Spent, past year</div><div class="v">${money(d.costs.last12Months, 0)}</div><div class="tiny muted">${d.costs.costPerMile != null ? money(d.costs.costPerMile) + ' per mile' : 'Past 12 months'}</div></div>
    </div>

    <div class="stack" style="margin-top:16px">
      <button class="btn primary block" id="scan">${icon('upload')}Add an invoice or receipt</button>
    </div>

    <div class="row between"><h2>Maintenance</h2><div class="row" style="gap:0"><button class="btn ghost" id="cal" aria-label="Calendar alerts">${icon('calendar')}</button><button class="btn ghost" id="addrem">${icon('plus')}Reminder</button></div></div>
    ${d.reminders.length ? `<div class="list" id="rems">${d.reminders.slice(0, 3).map(r => reminderRow(r)).join('')}</div>${d.reminders.length > 3 ? `<button class="btn ghost" id="allrems">Show all ${d.reminders.length}</button>` : ''}` : '<p class="muted small">No reminders.</p>'}
    <p class="tiny muted" style="margin-top:8px">${esc(state.config.guidelineNote)}</p>

    <div class="row between"><h2>Fuel</h2><button class="btn ghost" id="addfuel">${icon('plus')}Fill-up</button></div>
    ${fs.count ? `
      <div class="stats">
        <div class="stat"><div class="k">Average MPG</div><div class="v">${fs.avgMpg ?? '—'}</div><div class="tiny muted">${fs.lastMpg != null ? `Last tank ${fs.lastMpg}` : 'Needs two full tanks'}</div></div>
        <div class="stat"><div class="k">Fuel cost per mile</div><div class="v">${fs.fuelCostPerMile != null ? money(fs.fuelCostPerMile) : '—'}</div><div class="tiny muted">${fs.avgPricePerGallon != null ? `Avg ${money(fs.avgPricePerGallon, 2)}/gal` : ''}</div></div>
      </div>
      ${fs.series.length > 1 ? `<div class="card" style="margin-top:12px">${mpgChart(fs.series)}</div>` : ''}
      <div class="list" style="margin-top:12px" id="fills">${d.fuel.slice(0, 3).map(fuelRow).join('')}</div>
      ${d.fuel.length > 3 ? `<button class="btn ghost" id="allfuel">Show all ${d.fuel.length}</button>` : ''}
      <p class="tiny muted" style="margin-top:8px">${esc(fs.note)}</p>`
    : `<div class="card empty"><div class="ic">${icon('fuel')}</div><p class="small">Log fill-ups to track MPG and what fuel costs you per mile.</p><button class="btn primary" id="addfuel2">Log a fill-up</button></div>`}

    <div class="row between"><h2>Service history</h2><button class="btn ghost" id="addsvc">${icon('plus')}Add</button></div>
    ${d.services.length ? `<div class="list">${d.services.map(serviceRow).join('')}</div>` : `<div class="card empty"><p class="small">No service records yet. Upload an invoice and I’ll fill this in.</p></div>`}

    <div class="row between"><h2>Costs</h2><button class="btn ghost" id="addexp">${icon('plus')}Expense</button></div>
    <div class="card">
      <h3 class="small" style="margin-bottom:10px">By month</h3>
      ${monthChart(d.trend, 'Spending on this vehicle by month, past 12 months')}
      <div class="divider"></div>
      <h3 class="small" style="margin-bottom:10px">By category</h3>
      ${categoryBars(d.costs.byCategory) || '<p class="muted small" style="margin:0">No expenses recorded yet.</p>'}
      <p class="tiny muted" style="margin:4px 0 0">${esc(d.costs.note)} Past 12 months.</p>
    </div>

    <h2>Documents</h2>
    ${d.documents.length ? `<div class="list">${d.documents.map(doc => `<${PHONE ? 'div' : 'a'} class="item" ${PHONE ? '' : `href="/api/documents/${doc.id}/file" target="_blank" rel="noopener"`}><div class="ic">${icon('doc')}</div><div class="grow"><div class="title">${esc(doc.filename)}</div><div class="sub">${esc(cap(doc.kind))} · ${dateStr(doc.uploadedAt.slice(0, 10))}${doc.status === 'pending_review' ? ' · needs review' : ''}</div></div></${PHONE ? 'div' : 'a'}>`).join('')}</div>` : `<p class="muted small">${PHONE ? 'Invoices you add show up here.' : 'Insurance cards, registration, invoices and warranties live here.'}</p>`}
    ${PHONE ? '' : `<button class="btn block" id="adddoc" style="margin-top:12px">${icon('doc')}Add a document</button>`}

    <div class="row" style="margin-top:28px;justify-content:center"><a class="btn ghost" href="#/assistant" id="ask">${icon('assistant')}Ask about this vehicle</a></div>`;

  $('#miles').onclick = () => mileageSheet(v);
  $('#scan').onclick = () => uploadSheet(v.id);
  $('#adddoc')?.addEventListener('click', () => uploadSheet(v.id, true));
  $('#addrem').onclick = () => reminderAddSheet(v);
  $('#cal').onclick = () => calendarSheet(v.id);
  $('#addfuel').onclick = () => fuelSheet(v);
  $('#addfuel2')?.addEventListener('click', () => fuelSheet(v));
  const bindFills = () => app.querySelectorAll('[data-fuel]').forEach(b => b.onclick = () => fuelDetailSheet(d.fuel.find(f => f.id === b.dataset.fuel), () => vehicleView(id)));
  bindFills();
  $('#allfuel')?.addEventListener('click', e => { $('#fills').innerHTML = d.fuel.map(fuelRow).join(''); e.target.remove(); bindFills(); });
  bindCharts();
  $('#addsvc').onclick = () => serviceSheet(v);
  $('#addexp').onclick = () => expenseSheet(v.id);
  $('#edit').onclick = () => editVehicleSheet(v);
  $('#ask').onclick = () => { state.chatVehicle = v.id; };
  bindReminderActions(() => vehicleView(id));
  $('#allrems')?.addEventListener('click', e => { $('#rems').innerHTML = d.reminders.map(r => reminderRow(r)).join(''); e.target.remove(); bindReminderActions(() => vehicleView(id)); });
  app.querySelectorAll('[data-svc]').forEach(b => b.onclick = () => serviceDetailSheet(d.services.find(s => s.id === b.dataset.svc), () => vehicleView(id)));
}

function fuelRow(f) {
  return `<button class="item" data-fuel="${f.id}">
    <div class="ic">${icon('fuel')}</div>
    <div class="grow"><div class="title">${Number(f.gallons).toLocaleString('en-US', { maximumFractionDigits: 3 })} gal${f.fullTank ? '' : ' <span class="pill">partial</span>'}</div><div class="sub">${dateStr(f.date)} · ${miles(f.miles)}${f.station ? ' · ' + esc(f.station) : ''}</div></div>
    <div class="amount">${money(f.total)}</div>
  </button>`;
}

function fuelSheet(v) {
  openSheet(`
    <h2>Log a fill-up</h2>
    <p class="muted small">Fill the tank all the way when you can. MPG is measured between full tanks.</p>
    <form id="ff" style="margin-top:12px">
      <div class="two">
        <label class="field"><span>Odometer</span><input name="miles" inputmode="numeric" required placeholder="${v.currentMiles != null ? Number(v.currentMiles + 300).toLocaleString() : '42,300'}"></label>
        <label class="field"><span>Gallons</span><input name="gallons" inputmode="decimal" required placeholder="11.2"></label>
      </div>
      <div class="two">
        <label class="field"><span>Total cost</span><input name="total" inputmode="decimal" placeholder="$0.00"></label>
        <label class="field"><span>or price per gallon</span><input name="pricePerGallon" inputmode="decimal" placeholder="3.49"></label>
      </div>
      <div class="two">
        <label class="field"><span>Date</span><input name="date" type="date" value="${today()}" max="${today()}"></label>
        <label class="field"><span>Station (optional)</span><input name="station"></label>
      </div>
      <label class="check"><input type="checkbox" name="fullTank" checked> Filled the tank all the way</label>
      <div class="error" id="ferr"></div>
      <button class="btn primary block">Save fill-up</button>
      <p class="tiny muted" style="margin-top:10px">Also adds a fuel expense and updates the mileage.</p>
    </form>`, sheet => {
    $('#ff', sheet).onsubmit = async e => {
      e.preventDefault();
      const f = e.target;
      const body = { miles: f.miles.value.replace(/[^\d]/g, ''), gallons: f.gallons.value.replace(/[^\d.]/g, ''), total: f.total.value.replace(/[^\d.]/g, ''), pricePerGallon: f.pricePerGallon.value.replace(/[^\d.]/g, ''), date: f.date.value, station: f.station.value, fullTank: f.fullTank.checked };
      try {
        const r = await api(`/vehicles/${v.id}/fuel`, { method: 'POST', body });
        closeSheet(); toast(r.stats.lastMpg != null && r.fill.fullTank ? `Saved. That tank averaged ${r.stats.series.at(-1).mpg} MPG.` : 'Fill-up saved.'); vehicleView(v.id);
      } catch (err) { $('#ferr', sheet).textContent = err.message; }
    };
  });
}

function fuelDetailSheet(f, refresh) {
  openSheet(`
    <h2>Fill-up</h2>
    <p class="muted">${dateStr(f.date)} · ${miles(f.miles)}${f.station ? ' · ' + esc(f.station) : ''}</p>
    <div class="list" style="margin-top:14px">
      <div class="item"><div class="grow">Gallons</div><div class="amount">${f.gallons}</div></div>
      <div class="item"><div class="grow">Price per gallon</div><div class="amount">${money(f.pricePerGallon, 3)}</div></div>
      <div class="item"><div class="grow">Total</div><div class="amount">${money(f.total)}</div></div>
      <div class="item"><div class="grow">Tank</div><div class="amount">${f.fullTank ? 'Full' : 'Partial'}</div></div>
    </div>
    <div class="actions"><button class="btn danger" id="del">Delete fill-up</button></div>`, sheet => {
    $('#del', sheet).onclick = async () => {
      if (!$('#del', sheet).dataset.sure) { $('#del', sheet).dataset.sure = 1; $('#del', sheet).textContent = 'Tap again to delete'; return; }
      await api('/fuel/' + f.id, { method: 'DELETE' }); closeSheet(); toast('Fill-up deleted.'); refresh();
    };
  });
}

function serviceRow(s) {
  return `<button class="item" data-svc="${s.id}">
    <div class="ic">${icon('wrench')}</div>
    <div class="grow"><div class="title">${esc(s.title)}</div><div class="sub">${dateStr(s.date)}${s.mileage ? ' · ' + miles(s.mileage) : ''}${s.shop ? ' · ' + esc(s.shop) : ''}</div></div>
    <div class="amount">${s.cost != null ? money(s.cost) : ''}</div>
  </button>`;
}

function serviceDetailSheet(s, refresh) {
  openSheet(`
    <h2>${esc(s.title)}</h2>
    <p class="muted">${dateStr(s.date)}${s.mileage ? ' · ' + miles(s.mileage) : ''}${s.shop ? ' · ' + esc(s.shop) : ''}</p>
    ${s.lineItems?.length ? `<div class="list" style="margin-top:14px">${s.lineItems.map(i => `<div class="item"><div class="grow"><div class="title" style="font-weight:500">${esc(i.description)}</div><div class="sub">${esc(state.config.categories[i.category] || i.category)}</div></div><div class="amount">${i.amount != null ? money(i.amount) : ''}</div></div>`).join('')}</div>` : ''}
    ${s.cost != null ? `<div class="row between" style="margin-top:14px"><strong>Total</strong><strong class="amount">${money(s.cost)}</strong></div>` : ''}
    ${s.notes ? `<p class="small" style="margin-top:12px">${esc(s.notes)}</p>` : ''}
    <p class="tiny muted" style="margin-top:12px">${s.source === 'invoice' ? 'Added from an invoice you confirmed.' : 'Added manually.'}</p>
    <div class="actions">
      ${s.documentId && !PHONE ? `<a class="btn" href="/api/documents/${s.documentId}/file" target="_blank" rel="noopener">View invoice</a>` : ''}
      <button class="btn danger" id="del">Delete record</button>
    </div>`, sheet => {
    $('#del', sheet).onclick = async () => {
      if (!$('#del', sheet).dataset.sure) { $('#del', sheet).dataset.sure = 1; $('#del', sheet).textContent = 'Tap again to delete'; return; }
      await api('/services/' + s.id, { method: 'DELETE' }); closeSheet(); toast('Record deleted.'); refresh();
    };
  });
}

function mileageSheet(v) {
  openSheet(`
    <h2>Update mileage</h2>
    <p class="muted small">${v.currentMiles != null ? `Last recorded: ${miles(v.currentMiles)} on ${dateStr(v.milesDate)}` : 'What does the odometer say?'}</p>
    <form id="mf" style="margin-top:16px">
      <label class="field"><span>Odometer</span><input name="miles" inputmode="numeric" required autofocus placeholder="${v.currentMiles != null ? Number(v.currentMiles + 500).toLocaleString() : '42,000'}"></label>
      <label class="field"><span>Date</span><input name="date" type="date" value="${today()}" max="${today()}"></label>
      <div class="error" id="merr"></div>
      <button class="btn primary block">Save</button>
    </form>`, sheet => {
    $('#mf', sheet).onsubmit = async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      body.miles = body.miles.replace(/[^\d]/g, '');
      try { await api(`/vehicles/${v.id}/mileage`, { method: 'POST', body }); closeSheet(); toast('Mileage saved.'); vehicleView(v.id); }
      catch (err) { $('#merr', sheet).textContent = err.message; }
    };
  });
}

function catOptions(selected) {
  return Object.entries(state.config.categories).map(([k, l]) => `<option value="${k}" ${k === selected ? 'selected' : ''}>${esc(l)}</option>`).join('');
}

function reminderAddSheet(v) {
  openSheet(`
    <h2>New reminder</h2>
    <form id="rf" style="margin-top:12px">
      <label class="field"><span>What</span><input name="title" required placeholder="Replace tires"></label>
      <label class="field"><span>Type</span><select name="category">${catOptions('other')}</select></label>
      <div class="two">
        <label class="field"><span>Due date</span><input name="dueDate" type="date"></label>
        <label class="field"><span>or at mileage</span><input name="dueMiles" inputmode="numeric"></label>
      </div>
      <div class="two">
        <label class="field"><span>Repeat every (months)</span><input name="intervalMonths" inputmode="numeric"></label>
        <label class="field"><span>or every (miles)</span><input name="intervalMiles" inputmode="numeric"></label>
      </div>
      <div class="error" id="rerr"></div>
      <button class="btn primary block">Save reminder</button>
    </form>`, sheet => {
    $('#rf', sheet).onsubmit = async e => {
      e.preventDefault();
      try { await api(`/vehicles/${v.id}/reminders`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); closeSheet(); toast('Reminder added.'); vehicleView(v.id); }
      catch (err) { $('#rerr', sheet).textContent = err.message; }
    };
  });
}

function serviceSheet(v) {
  openSheet(`
    <h2>Add service</h2>
    <p class="muted small">Have a receipt? <a href="#" id="toscan">Upload it instead</a> and skip the typing.</p>
    <form id="sf" style="margin-top:12px">
      <label class="field"><span>Type</span><select name="category">${catOptions('oil_change')}</select></label>
      <label class="field"><span>Description (optional)</span><input name="title"></label>
      <div class="two">
        <label class="field"><span>Date</span><input name="date" type="date" value="${today()}" max="${today()}"></label>
        <label class="field"><span>Mileage</span><input name="mileage" inputmode="numeric"></label>
      </div>
      <div class="two">
        <label class="field"><span>Shop</span><input name="shop"></label>
        <label class="field"><span>Cost</span><input name="cost" inputmode="decimal"></label>
      </div>
      <div class="error" id="serr"></div>
      <button class="btn primary block">Save</button>
    </form>`, sheet => {
    $('#toscan', sheet).onclick = e => { e.preventDefault(); closeSheet(); uploadSheet(v.id); };
    $('#sf', sheet).onsubmit = async e => {
      e.preventDefault();
      const body = { ...Object.fromEntries(new FormData(e.target)), vehicleId: v.id };
      body.mileage = body.mileage.replace(/[^\d]/g, '');
      try { await api('/services', { method: 'POST', body }); closeSheet(); toast('Service saved.'); vehicleView(v.id); }
      catch (err) { $('#serr', sheet).textContent = err.message; }
    };
  });
}

function expenseSheet(vehicleId, refresh) {
  if (!state.vehicles.length) return toast('Add a vehicle first.');
  openSheet(`
    <h2>Add expense</h2>
    <form id="ef" style="margin-top:12px">
      ${state.vehicles.length > 1 || !vehicleId ? `<label class="field"><span>Vehicle</span><select name="vehicleId">${state.vehicles.map(v => `<option value="${v.id}" ${v.id === vehicleId ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>` : `<input type="hidden" name="vehicleId" value="${vehicleId}">`}
      <label class="field"><span>Category</span><select name="category">${state.config.expenseCategories.map(c => `<option value="${c}">${cap(c)}</option>`).join('')}</select></label>
      <div class="two">
        <label class="field"><span>Amount</span><input name="amount" inputmode="decimal" required placeholder="0.00"></label>
        <label class="field"><span>Date</span><input name="date" type="date" value="${today()}"></label>
      </div>
      <label class="field"><span>Note (optional)</span><input name="note"></label>
      <div class="error" id="eerr"></div>
      <button class="btn primary block">Save</button>
    </form>`, sheet => {
    $('#ef', sheet).onsubmit = async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      body.amount = body.amount.replace(/[^\d.]/g, '');
      try { await api('/expenses', { method: 'POST', body }); closeSheet(); toast('Expense saved.'); (refresh || (() => vehicleView(body.vehicleId)))(); }
      catch (err) { $('#eerr', sheet).textContent = err.message; }
    };
  });
}

function editVehicleSheet(v) {
  openSheet(`
    <h2>Edit vehicle</h2>
    <form id="evf" style="margin-top:12px">
      <label class="field"><span>Nickname</span><input name="nickname" value="${esc(v.nickname)}"></label>
      <div class="two"><label class="field"><span>Year</span><input name="year" value="${esc(v.year)}"></label><label class="field"><span>Make</span><input name="make" value="${esc(v.make)}"></label></div>
      <label class="field"><span>Model</span><input name="model" value="${esc(v.model)}"></label>
      <div class="two"><label class="field"><span>Trim</span><input name="trim" value="${esc(v.trim)}"></label><label class="field"><span>Color</span><input name="color" value="${esc(v.color)}"></label></div>
      <label class="field"><span>Ownership</span><select name="ownership">${['owned', 'financed', 'leased', 'other'].map(o => `<option value="${o}" ${v.ownership === o ? 'selected' : ''}>${cap(o)}</option>`).join('')}</select></label>
      <div class="two"><label class="field"><span>Purchase date</span><input name="purchaseDate" type="date" value="${esc(v.purchaseDate || '')}"></label><label class="field"><span>Purchase price</span><input name="purchasePrice" value="${esc(v.purchasePrice ?? '')}"></label></div>
      <button class="btn primary block">Save changes</button>
    </form>
    <button class="btn danger block" id="delv" style="margin-top:12px">Remove vehicle</button>`, sheet => {
    $('#evf', sheet).onsubmit = async e => {
      e.preventDefault();
      await api('/vehicles/' + v.id, { method: 'PATCH', body: Object.fromEntries(new FormData(e.target)) });
      closeSheet(); toast('Saved.'); vehicleView(v.id);
    };
    $('#delv', sheet).onclick = async () => {
      const b = $('#delv', sheet);
      if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'This deletes all its records. Tap again to confirm.'; return; }
      await api('/vehicles/' + v.id, { method: 'DELETE' }); closeSheet(); toast('Vehicle removed.'); go('#/garage');
    };
  });
}

// ---------- invoice capture ----------
async function uploadSheet(vehicleId, generic = false) {
  if (!state.vehicles.length) await loadVehicles();
  if (!state.vehicles.length) return addVehicleSheet();
  vehicleId ||= state.vehicles[0].id;
  openSheet(`
    <h2>${generic ? 'Add a document' : 'Add an invoice'}</h2>
    <p class="muted small">${generic ? 'Store insurance cards, registration, warranties and more.' : 'Snap a photo or choose a PDF. I’ll read it and show you what I found before anything is saved.'}</p>
    <form id="uf" style="margin-top:16px">
      ${state.vehicles.length > 1 ? `<label class="field"><span>Vehicle</span><select name="vehicleId">${state.vehicles.map(v => `<option value="${v.id}" ${v.id === vehicleId ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>` : `<input type="hidden" name="vehicleId" value="${vehicleId}">`}
      ${generic ? `<label class="field"><span>Type</span><select name="kind">${['invoice', 'insurance', 'registration', 'inspection', 'warranty', 'purchase', 'other'].map(k => `<option value="${k}">${k === 'invoice' ? 'Repair invoice or receipt (I’ll read it)' : cap(k)}</option>`).join('')}</select></label>` : '<input type="hidden" name="kind" value="invoice">'}
      <label class="field"><span>File</span><input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp,text/plain" capture="environment" required></label>
      <div class="error" id="uerr"></div>
      <button class="btn primary block">${icon('upload')}Upload</button>
      <p class="tiny muted" style="margin-top:12px">Files stay private to your account. PDF, JPG, PNG or text, up to 15 MB.</p>
    </form>`, sheet => {
    $('#uf', sheet).onsubmit = async e => {
      e.preventDefault();
      const form = new FormData(e.target);
      if (!form.get('file')?.size) { $('#uerr', sheet).textContent = 'Choose a file first.'; return; }
      const isInvoice = form.get('kind') === 'invoice';
      form.set('file', await shrinkImage(form.get('file')));
      $('.sheet').innerHTML = `<div class="grab"></div><div class="processing"><div class="spinner"></div><h3>${isInvoice ? 'Reading your invoice…' : 'Uploading…'}</h3><p class="muted small">${isInvoice ? 'Finding the date, mileage, shop and line items.' : ''}</p></div>`;
      try {
        const doc = await api('/documents', { method: 'POST', form });
        closeSheet();
        if (doc.status === 'pending_review') go('#/review/' + doc.id);
        else { toast('Document saved.'); go('#/vehicle/' + doc.vehicleId); }
      } catch (err) { closeSheet(); toast(err.message); }
    };
  });
}

// Phone photos are often 5-10 MB. Resize big images to 2000px JPEG before
// upload: faster on mobile data, still sharp enough to read, cheaper to store.
async function shrinkImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5e6 || !window.createImageBitmap) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

async function reviewView(docId) {
  setTabs('activity');
  const [docs, vehicles] = await Promise.all([api('/documents'), loadVehicles()]);
  const doc = docs.find(d => d.id === docId);
  if (!doc) { app.innerHTML = '<div class="empty">This document is no longer available.</div>'; return; }
  if (doc.status === 'confirmed') { go('#/vehicle/' + doc.vehicleId); return; }
  const x = doc.extraction || { lineItems: [], uncertainFields: ['shop', 'date', 'mileage', 'total'] };
  const unsure = f => (x.uncertainFields || []).includes(f) ? 'uncertain' : '';
  const isImage = doc.mime.startsWith('image/');
  const imgSrc = PHONE ? (doc.previewUrl || '') : `/api/documents/${doc.id}/file`;
  app.innerHTML = `
    <div class="topbar"><button class="back" data-back>${icon('back')}Back</button><span class="pill ${x.confidence === 'high' ? 'accent' : x.confidence === 'medium' ? '' : 'soon'}">${x.confidence === 'high' ? 'Read clearly' : x.confidence === 'medium' ? 'Mostly clear' : 'Please check'}</span></div>
    <h1>Does this look right?</h1>
    <p class="lede">${esc(x.summary || 'Here’s what I found.')} Nothing is saved until you confirm.</p>
    ${isImage && imgSrc ? `<img class="preview" src="${imgSrc}" alt="Your uploaded invoice" style="margin-top:12px">` : PHONE ? '' : `<a class="card row" href="/api/documents/${doc.id}/file" target="_blank" rel="noopener" style="margin-top:12px;color:inherit"><div class="ic">${icon('doc')}</div><div class="grow small">${esc(doc.filename)}</div><span class="small" style="color:var(--accent)">View</span></a>`}
    <form id="cf" class="card" style="margin-top:16px">
      ${vehicles.length > 1 ? `<label class="field"><span>Vehicle</span><select name="vehicleId">${vehicles.map(v => `<option value="${v.id}" ${v.id === doc.vehicleId ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>` : `<input type="hidden" name="vehicleId" value="${doc.vehicleId}">`}
      <label class="field ${unsure('shop')}"><span>Shop</span><input name="shop" value="${esc(x.shop)}"></label>
      <div class="two">
        <label class="field ${unsure('date')}"><span>Date</span><input name="date" type="date" value="${esc(x.date || '')}" required></label>
        <label class="field ${unsure('mileage')}"><span>Mileage</span><input name="mileage" inputmode="numeric" value="${esc(x.mileage ?? '')}"></label>
      </div>
      <h3 style="margin:8px 0 10px">What was done</h3>
      <div id="items"></div>
      <button type="button" class="btn ghost" id="additem">${icon('plus')}Add a line</button>
      <div class="divider"></div>
      <label class="field ${unsure('total')}"><span>Total paid (incl. tax)</span><input name="total" inputmode="decimal" value="${esc(x.total ?? '')}"></label>
      <label class="field"><span>Notes (optional)</span><textarea name="notes"></textarea></label>
      <div class="error" id="cerr"></div>
      <button class="btn primary block">${icon('check')}Save to history</button>
      <button type="button" class="btn danger block" id="discard" style="margin-top:8px">Discard</button>
      <p class="tiny muted" style="margin-top:12px">Saving adds a service record and an expense, updates mileage if it’s higher, and moves matching reminders forward. You can edit or delete it later.</p>
    </form>`;

  const items = [...(x.lineItems || [])];
  const drawItems = () => {
    $('#items').innerHTML = items.map((i, n) => `<div class="lineitem-wrap"><div class="lineitem">
      <input data-n="${n}" data-k="description" value="${esc(i.description)}" placeholder="Description" aria-label="Description">
      <input data-n="${n}" data-k="amount" value="${esc(i.amount ?? '')}" inputmode="decimal" placeholder="$" aria-label="Amount">
      <button type="button" class="x" data-del="${n}" aria-label="Remove line">×</button>
      <select data-n="${n}" data-k="category" aria-label="Category">${catOptions(i.category)}</select>
    </div></div>`).join('') || '<p class="small muted">No line items found. Add what was done.</p>';
    $('#items').querySelectorAll('[data-k]').forEach(el => el.oninput = el.onchange = () => { items[el.dataset.n][el.dataset.k] = el.value; });
    $('#items').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { items.splice(Number(b.dataset.del), 1); drawItems(); });
  };
  drawItems();
  $('#additem').onclick = () => { items.push({ description: '', category: 'other', amount: '' }); drawItems(); };
  $('#discard').onclick = async () => { await api('/documents/' + doc.id, { method: 'DELETE' }); toast('Discarded.'); go('#/home'); };
  $('#cf').onsubmit = async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.mileage = String(body.mileage).replace(/[^\d]/g, '');
    body.total = String(body.total).replace(/[^\d.]/g, '');
    body.lineItems = items.map(i => ({ ...i, amount: String(i.amount ?? '').replace(/[^\d.]/g, '') }));
    try {
      const r = await api(`/documents/${doc.id}/confirm`, { method: 'POST', body });
      const extra = r.remindersUpdated.length ? ` ${r.remindersUpdated.map(x => x.title).join(', ')} rescheduled.` : '';
      toast(`Saved to history.${extra}`);
      go('#/vehicle/' + r.service.vehicleId);
    } catch (err) { $('#cerr').textContent = err.message; }
  };
}

// ---------- activity ----------
async function activity() {
  setTabs('activity');
  await loadVehicles();
  const vid = state.activityVehicle || '';
  const a = await api('/activity' + (vid ? `?vehicleId=${vid}` : ''));
  const iconFor = it => it.kind === 'service' ? 'wrench' : it.kind === 'mileage' ? 'gauge' : it.category === 'fuel' ? 'fuel' : 'dollar';
  const groups = {};
  for (const it of a.items) (groups[it.date.slice(0, 7)] ||= []).push(it);
  app.innerHTML = `
    <div class="topbar"><h1>Activity</h1><button class="btn ghost" id="addexp">${icon('plus')}Expense</button></div>
    <p class="lede">Service, spending and mileage in one timeline.</p>
    ${state.vehicles.length > 1 ? `<div class="seg" style="margin-top:12px"><button data-v="" class="${!vid ? 'on' : ''}">All</button>${state.vehicles.map(v => `<button data-v="${v.id}" class="${vid === v.id ? 'on' : ''}">${esc(v.label)}</button>`).join('')}</div>` : ''}
    <div class="stats" style="margin-top:16px">
      <div class="stat"><div class="k">This month</div><div class="v">${money(a.costs.thisMonth, 0)}</div></div>
      <div class="stat"><div class="k">Past 12 months</div><div class="v">${money(a.costs.last12Months, 0)}</div><div class="tiny muted">${a.costs.monthlyAverage ? `~${money(a.costs.monthlyAverage, 0)}/mo` : ''}</div></div>
    </div>
    ${a.costs.last12Months > 0 ? `
      <div class="card" style="margin-top:12px">
        <h3 class="small" style="margin-bottom:10px">Spending by month</h3>
        ${monthChart(a.trend, 'Vehicle spending by month, past 12 months')}
        <div class="divider"></div>
        <h3 class="small" style="margin-bottom:10px">By category, past 12 months</h3>
        ${categoryBars(a.costs.byCategory)}
      </div>` : ''}
    <p class="tiny muted" style="margin-top:8px">${esc(a.costs.note)}</p>
    ${a.items.length ? Object.entries(groups).map(([m, its]) => `
      <h2>${new Date(m + '-15').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h2>
      <div class="list">${its.map(it => `
        <div class="item"><div class="ic">${icon(iconFor(it))}</div>
          <div class="grow">
            <div class="title">${esc(it.kind === 'service' ? it.title : it.kind === 'mileage' ? 'Mileage update' : cap(it.category))}</div>
            <div class="sub">${dateStr(it.date)}${state.vehicles.length > 1 ? ' · ' + esc(it.vehicleLabel) : ''}${it.kind === 'service' && it.shop ? ' · ' + esc(it.shop) : ''}${it.kind === 'expense' && it.note ? ' · ' + esc(it.note) : ''}</div>
          </div>
          <div class="amount">${it.kind === 'mileage' ? miles(it.miles) : money(it.kind === 'service' ? it.cost : it.amount)}</div>
        </div>`).join('')}</div>`).join('') : `<div class="card empty" style="margin-top:20px"><div class="ic">${icon('activity')}</div><p>Nothing here yet.</p>${state.vehicles.length ? '<button class="btn primary" id="scan">Add an invoice</button>' : '<a class="btn primary" href="#/garage">Add a vehicle</a>'}</div>`}`;
  app.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { state.activityVehicle = b.dataset.v; activity(); });
  bindCharts();
  $('#addexp').onclick = () => expenseSheet(vid || state.vehicles[0]?.id, activity);
  $('#scan')?.addEventListener('click', () => uploadSheet(vid));
}

// ---------- assistant ----------
const SUGGESTIONS = ['What was done at my last service?', 'What maintenance is coming up?', 'What did I spend on repairs this year?', 'When were my brakes last serviced?', 'What MPG am I getting?'];

async function assistant() {
  setTabs('assistant');
  await loadVehicles();
  const ai = state.config.ai;
  app.innerHTML = `
    <div class="topbar"><h1>Assistant</h1><span class="pill ${ai.name === 'offline' ? '' : 'accent'}">${esc(ai.label)}</span></div>
    <p class="lede">Answers come from your own records. I’ll say when I don’t know.</p>
    ${state.vehicles.length > 1 ? `<div class="seg" style="margin-top:12px"><button data-v="" class="${!state.chatVehicle ? 'on' : ''}">All vehicles</button>${state.vehicles.map(v => `<button data-v="${v.id}" class="${state.chatVehicle === v.id ? 'on' : ''}">${esc(v.label)}</button>`).join('')}</div>` : ''}
    <div class="chat" id="chat"></div>
    <div class="composer"><form id="qf"><input name="q" placeholder="Ask about your vehicle" autocomplete="off" aria-label="Your question"><button class="btn primary" aria-label="Send">${icon('send')}</button></form></div>`;
  app.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { state.chatVehicle = b.dataset.v; assistant(); });
  drawChat();
  $('#qf').onsubmit = e => { e.preventDefault(); const q = e.target.q.value.trim(); if (q) { e.target.q.value = ''; ask(q); } };
}

function drawChat(pending) {
  const chat = $('#chat');
  if (!chat) return;
  if (!state.chat.length && !pending) {
    chat.innerHTML = state.vehicles.length
      ? `<div class="msg bot">Hi ${esc(state.user.name)}. Ask me anything about your ${state.vehicles.length > 1 ? 'vehicles' : esc(state.vehicles[0].label)}: what was done, what’s coming up, or what you’ve spent.</div><div class="chips">${SUGGESTIONS.map(s => `<button class="chip">${esc(s)}</button>`).join('')}</div>`
      : `<div class="msg bot">Add a vehicle first and I’ll be able to help. <a href="#/garage">Go to Garage</a></div>`;
    chat.querySelectorAll('.chip').forEach(c => c.onclick = () => ask(c.textContent));
    return;
  }
  chat.innerHTML = state.chat.map(m => `<div class="msg ${m.role === 'user' ? 'user' : 'bot'}">${esc(m.text)}${m.sources?.length ? `<div class="sources">Based on: ${m.sources.map(s => `<span class="pill">${esc(s.label)}</span>`).join('')}</div>` : ''}</div>`).join('')
    + (pending ? '<div class="msg bot"><span class="typing"><i></i><i></i><i></i></span></div>' : '');
  window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
}

async function ask(q) {
  const history = state.chat.slice(-6);
  state.chat.push({ role: 'user', text: q });
  drawChat(true);
  try {
    const r = await api('/assistant', { method: 'POST', body: { question: q, vehicleId: state.chatVehicle || null, history } });
    state.chat.push({ role: 'assistant', text: r.answer, sources: r.sources });
  } catch (e) { state.chat.push({ role: 'assistant', text: e.message }); }
  drawChat();
}

// ---------- profile ----------
async function profile() {
  setTabs('profile');
  state.user = (await api('/me')).user;
  const u = state.user;
  const plans = state.config.plans;
  app.innerHTML = `
    <h1>Profile</h1>
    <p class="lede">${esc(u.name)}${PHONE ? '' : ' · ' + esc(u.email)}</p>

    ${PHONE ? '' : `<h2>Plan</h2>`}
    <div class="list" ${PHONE ? 'hidden' : ''}>
      ${Object.entries(plans).map(([k, p]) => `
        <div class="item"><div class="grow"><div class="title">${esc(p.name)} ${u.plan === k ? '<span class="pill accent">Current</span>' : ''}</div>
          <div class="sub">${p.price ? `$${p.price}/year` : 'Free'} · up to ${p.vehicles} vehicle${p.vehicles > 1 ? 's' : ''} · ${p.aiPerMonth} AI requests/month</div></div>
          ${u.plan === k || !planChangeable(k) ? '' : `<button class="btn ghost" data-plan="${k}">${p.price > (plans[u.plan]?.price || 0) ? 'Upgrade' : 'Switch'}</button>`}
        </div>`).join('')}
      ${u.subscription ? `<button class="item" id="manage"><div class="grow"><div class="title">Manage subscription</div><div class="sub">${esc(subscriptionLine(u.subscription))}</div></div></button>` : ''}
    </div>
    <p class="tiny muted" style="margin-top:8px" ${PHONE ? 'hidden' : ''}>AI used this month: ${u.aiUsedThisMonth} of ${u.planInfo.aiPerMonth}. ${billingNote()}</p>

    <h2>AI</h2>
    <div class="card small">
      <div class="row between"><span>Mode</span><span class="pill ${state.config.ai.name === 'offline' ? '' : 'accent'}">${esc(state.config.ai.label)}</span></div>
      <p class="muted" style="margin:10px 0 0">${state.config.ai.name === 'offline'
        ? 'Offline mode reads text-based PDF and text invoices and answers common questions from your records. To read photos and answer open questions, start the app with a Claude API key (see the README).'
        : 'Claude reads your invoices and answers questions using only your records. AI never changes your records without your confirmation.'}</p>
    </div>

    <h2>Your data</h2>
    <div class="list">
      ${PHONE
        ? `<button class="item" id="copyexport"><div class="ic">${icon('doc')}</div><div class="grow"><div class="title">Copy all my records</div><div class="sub">Copies everything as JSON so you can paste it anywhere</div></div></button>`
        : `<a class="item" href="/api/account/export" download><div class="ic">${icon('doc')}</div><div class="grow"><div class="title">Export everything</div><div class="sub">Download all your records as a JSON file</div></div></a>`}
      <button class="item" id="logout" ${PHONE ? 'hidden' : ''}><div class="ic">${icon('profile')}</div><div class="grow"><div class="title">Sign out</div></div></button>
      <button class="item" id="delete"><div class="ic" style="background:var(--due-soft);color:var(--due)">${icon('doc')}</div><div class="grow"><div class="title" style="color:var(--due)">${PHONE ? 'Erase all my data' : 'Delete account'}</div><div class="sub">Permanently remove your account, records and files</div></div></button>
    </div>
    <p class="tiny muted" style="margin-top:20px;text-align:center">${PHONE ? 'Vehicle OS preview' : '<a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>'} · Your data is never sold.</p>`;
  app.querySelectorAll('[data-plan]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      const r = await api('/account/plan', { method: 'POST', body: { plan: b.dataset.plan } });
      if (r.redirect) { location.href = r.redirect; return; }
      state.user = r.user; toast(`You’re on ${state.user.planInfo.name}.`); profile();
    } catch (e) { toast(e.message); b.disabled = false; }
  });
  $('#manage')?.addEventListener('click', async () => {
    try { location.href = (await api('/billing/portal', { method: 'POST' })).redirect; } catch (e) { toast(e.message); }
  });
  if (state.query?.get('upgraded')) { toast(`Thanks! You’re on ${u.planInfo.name}.`); history.replaceState(null, '', '#/profile'); }
  $('#copyexport')?.addEventListener('click', async () => {
    try { const data = await api('/account/export'); await navigator.clipboard.writeText(JSON.stringify(data, null, 2)); toast('Copied. Paste it into Notes or an email to keep a backup.'); }
    catch { toast('Couldn’t copy on this device.'); }
  });
  $('#logout').onclick = async () => { await api('/auth/logout', { method: 'POST' }); state.user = null; state.chat = []; go('#/welcome'); };
  $('#delete').onclick = () => openSheet(`
    <h2>Delete your account?</h2>
    <p class="muted">This permanently deletes your vehicles, history, expenses and uploaded files. Consider exporting first.</p>
    <form id="df" style="margin-top:16px">
      ${PHONE ? '' : '<label class="field"><span>Enter your password to confirm</span><input name="password" type="password" required autocomplete="current-password"></label>'}
      <div class="error" id="derr"></div>
      <button class="btn block" style="background:var(--due);color:#fff">Delete everything</button>
    </form>`, sheet => {
    $('#df', sheet).onsubmit = async e => {
      e.preventDefault();
      try { await api('/account', { method: 'DELETE', body: { password: e.target.password?.value } }); state.chat = []; closeSheet(); if (PHONE) { go('#/home'); toast('All your data was erased.'); } else { state.user = null; go('#/welcome'); toast('Your account was deleted.'); } }
      catch (err) { $('#derr', sheet).textContent = err.message; }
    };
  });
}

function planChangeable(k) {
  const b = state.config.billing || {};
  if (b.enabled) return k !== 'free' || !!state.user.subscription; // moving to Free = cancel in the portal
  return !!b.previewSwitching;
}
function subscriptionLine(s) {
  const when = s.renewsAt ? dateStr(s.renewsAt.slice(0, 10)) : null;
  if (s.status === 'past_due') return 'Payment failed. Update your card to keep your plan.';
  if (['canceled', 'incomplete_expired', 'unpaid'].includes(s.status)) return 'Ended. Choose a plan above to subscribe again.';
  if (s.cancelAtPeriodEnd) return when ? `Ends ${when}. You can turn renewal back on.` : 'Set to end at the close of this period.';
  return when ? `Renews ${when} · change plan, card or cancel` : 'Change plan, card or cancel';
}
function billingNote() {
  const b = state.config.billing || {};
  if (b.enabled) return b.testMode ? 'Payments are in test mode: use card 4242 4242 4242 4242, any future date and any CVC.' : 'Plans renew yearly. Cancel anytime from Manage subscription.';
  if (b.previewSwitching) return 'Billing isn’t connected here, so plan changes are free and instant.';
  return 'Paid plans are coming soon.';
}

// ---------- sheets ----------
function openSheet(html, bind) {
  closeSheet();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="scrim"></div><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  $('.scrim', root).onclick = closeSheet;
  const sheet = $('.sheet', root);
  bind?.(sheet);
  setTimeout(() => sheet.querySelector('input:not([type=hidden]),select,button')?.focus(), 60);
}
function closeSheet() { $('#sheet-root').innerHTML = ''; }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });

render();

// Installable app: the service worker keeps the app shell available offline.
if (!PHONE && 'serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').catch(() => { /* still works without it */ });
}
