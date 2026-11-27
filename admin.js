/* Admin console */
(function () {
  var $ = function (i) { return document.getElementById(i); };
  var state = { orders: [], meta: null, current: null, filter: '', status: '', tab: 'orders' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function api(url, method, body) {
    return fetch(url, { method: method || 'GET', headers: { 'X-Requested-With': 'kl', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 401 && url !== '/api/admin/login') { showLogin(); } if (!r.ok) throw new Error(j.error || 'Request failed'); return j; }); });
  }
  function toast(t) { var e = $('toast'); e.textContent = t; e.style.display = 'block'; setTimeout(function () { e.style.display = 'none'; }, 2600); }
  function dt(iso) { return iso ? new Date(iso).toLocaleString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'; }
  function toLocalInput(iso) { if (!iso) return ''; var d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }
  function fromLocalInput(v) { return v ? new Date(v).toISOString() : ''; }

  /* ---------- login ---------- */
  function showLogin() { $('appView').hidden = true; $('loginView').style.display = 'grid'; }
  function showApp() { $('loginView').style.display = 'none'; $('appView').hidden = false; }
  $('lForm').addEventListener('submit', function (e) {
    e.preventDefault(); var b = e.target.querySelector('button'); b.disabled = true;
    api('/api/admin/login', 'POST', { username: $('u').value, password: $('p').value }).then(function () { $('p').value = ''; boot(); })
      .catch(function (err) { $('lErr').textContent = err.message; $('lErr').className = 'alert bad show'; }).then(function () { b.disabled = false; });
  });
  $('outBtn').addEventListener('click', function () { api('/api/logout', 'POST', {}).then(showLogin); });

  /* ---------- orders ---------- */
  function load() {
    return api('/api/admin/orders').then(function (j) {
      state.orders = j.orders; state.meta = j; showApp();
      if (!$('f_status').options.length) {
        fill($('f_status'), j.statuses.map(function (s) { return [s, j.statusText[s]]; })); fill($('f_service'), j.services.map(function (s) { return [s, s]; }));
        var cs = j.cities.map(function (c) { return [c.name, c.name]; }); fill($('f_fromCity'), cs); fill($('f_toCity'), cs);
        fill($('fStatus'), [['', 'All statuses']].concat(j.statuses.map(function (s) { return [s, s.replace('_', ' ')]; })));
      }
      renderOrders();
    });
  }
  function fill(sel, pairs) { sel.innerHTML = pairs.map(function (p) { return '<option value="' + esc(p[0]) + '">' + esc(p[1]) + '</option>'; }).join(''); }
  function renderOrders() {
    var o = state.orders, c = function (s) { return o.filter(function (x) { return x.status === s; }).length; }, today = new Date().toDateString();
    $('stats').innerHTML = [['Total orders', o.length], ['Awaiting confirmation', c('pending')], ['In transit', c('in_transit')], ['Delivered', c('delivered')],
      ['Ordered today', o.filter(function (x) { return new Date(x.createdAt).toDateString() === today; }).length]]
      .map(function (k) { return '<div class="kpi"><small>' + k[0] + '</small><b>' + k[1] + '</b></div>'; }).join('');
    var f = state.filter.toLowerCase();
    var rows = o.filter(function (x) {
      if (state.status && x.status !== state.status) return false;
      if (!f) return true;
      return [x.id, x.customer.name, x.customer.phone, x.userEmail, x.vehicle.description, x.vehicle.reg, x.from.city, x.to.city, x.driver.name, x.driver.truck].join(' ').toLowerCase().indexOf(f) >= 0;
    });
    $('none').style.display = rows.length ? 'none' : 'block';
    $('rows').innerHTML = rows.map(function (x) {
      return '<tr class="row" data-id="' + esc(x.id) + '"><td><b>' + esc(x.id) + '</b></td><td><span class="badge ' + x.status + '">' + esc(x.status.replace('_', ' ')) + '</span></td>' +
        '<td>' + esc(x.customer.name) + '<br><small>' + esc(x.customer.phone) + '</small></td><td>' + esc(x.vehicle.description) + (x.vehicleCount > 1 ? ' ×' + x.vehicleCount : '') + '<br><small>' + esc(x.vehicle.reg) + '</small></td>' +
        '<td>' + esc(x.from.city) + ' → ' + esc(x.to.city) + '</td><td>' + x.distanceKm.toLocaleString() + '</td><td>' + (x.price != null ? 'R ' + x.price.toLocaleString() : '—') + '</td>' +
        '<td>' + (x.status === 'in_transit' ? Math.round(x.tracking.progress * 100) + '% · ' + (x.tracking.source === 'gps' ? 'GPS' : 'est.') + (x.tracking.schedule === 'delayed' ? ' ⚠' : '') : '—') + '</td><td>' + dt(x.createdAt) + '</td></tr>';
    }).join('');
  }
  $('search').addEventListener('input', function (e) { state.filter = e.target.value; renderOrders(); });
  $('fStatus').addEventListener('change', function (e) { state.status = e.target.value; renderOrders(); });
  $('rows').addEventListener('click', function (e) { var tr = e.target.closest('tr.row'); if (tr) openOrder(tr.dataset.id); });
  $('csv').addEventListener('click', function () { location.href = '/api/admin/orders.csv'; });

  /* ---------- order editor ---------- */
  var F = ['status', 'price', 'collectionDate', 'customerName', 'customerPhone', 'service', 'vehicleDescription', 'vehicleReg', 'vehicleCount', 'fromCity', 'toCity', 'fromAddress', 'toAddress', 'truckReg', 'driverName', 'driverPhone', 'adminNotes'];
  function openOrder(id) {
    var o = state.orders.filter(function (x) { return x.id === id; })[0]; if (!o) return; state.current = o;
    $('mTitle').textContent = 'Order ' + o.id; $('mSub').textContent = 'Placed ' + dt(o.createdAt) + ' · ' + o.distanceKm.toLocaleString() + ' km · last updated ' + dt(o.updatedAt);
    $('mErr').className = 'alert bad';
    var map = { customerName: o.customer.name, customerPhone: o.customer.phone, vehicleDescription: o.vehicle.description, vehicleReg: o.vehicle.reg, fromCity: o.from.city, toCity: o.to.city,
      fromAddress: o.from.address, toAddress: o.to.address, truckReg: o.driver.truck, driverName: o.driver.name, driverPhone: o.driver.phone };
    F.forEach(function (k) { var el = $('f_' + k), v = k in map ? map[k] : o[k]; el.value = v == null ? '' : v; });
    $('f_runner').value = o.vehicle.runner ? '1' : '0'; $('f_email').value = o.userEmail || o.customer.email; $('f_notes').value = o.notes || '';
    $('f_shippedAt').value = toLocalInput(o.shippedAt); $('f_etaAt').value = toLocalInput(o.etaAt);
    $('f_lat').value = ''; $('f_lng').value = ''; $('f_note').value = ''; $('f_noteVisible').value = '1';
    $('f_last').value = o.lastPing ? o.lastPing.lat.toFixed(4) + ', ' + o.lastPing.lng.toFixed(4) + ' (' + dt(o.lastPing.at) + (o.lastPing.manual ? ', manual' : ', GPS') + ')' : 'None yet';
    $('driverLink').textContent = location.origin + '/driver.html?order=' + o.id + '&token=' + o.driverToken;
    $('mTimeline').innerHTML = o.events.slice().reverse().map(function (e) { return '<li>' + esc(e.text) + (e.visible === false ? ' <em>(internal)</em>' : '') + '<small>' + dt(e.at) + ' · ' + esc(e.by) + '</small></li>'; }).join('');
    $('modal').classList.add('open');
  }
  function closeModal() { $('modal').classList.remove('open'); state.current = null; }
  $('mClose').addEventListener('click', closeModal); $('mCancel').addEventListener('click', closeModal);
  $('copyLink').addEventListener('click', function () { navigator.clipboard.writeText($('driverLink').textContent).then(function () { toast('Driver link copied'); }); });
  $('mForm').addEventListener('submit', function (e) {
    e.preventDefault(); var o = state.current; if (!o) return;
    var b = {}; F.forEach(function (k) { b[k] = $('f_' + k).value; });
    b.runner = $('f_runner').value === '1'; b.shippedAt = fromLocalInput($('f_shippedAt').value); b.etaAt = fromLocalInput($('f_etaAt').value);
    if ($('f_lat').value !== '' && $('f_lng').value !== '') { b.lat = $('f_lat').value; b.lng = $('f_lng').value; }
    if ($('f_note').value.trim()) { b.note = $('f_note').value; b.noteVisible = $('f_noteVisible').value === '1'; }
    api('/api/admin/orders/' + encodeURIComponent(o.id), 'PATCH', b).then(function (j) {
      var i = state.orders.findIndex(function (x) { return x.id === o.id; }); state.orders[i] = j.order; renderOrders(); openOrder(o.id); toast('Saved');
    }).catch(function (err) { $('mErr').textContent = err.message; $('mErr').className = 'alert bad show'; });
  });
  $('mDelete').addEventListener('click', function () {
    var o = state.current; if (!o || !confirm('Permanently delete order ' + o.id + '? This cannot be undone.')) return;
    api('/api/admin/orders/' + encodeURIComponent(o.id), 'DELETE', {}).then(function () { closeModal(); load(); toast('Order deleted'); }).catch(function (e) { toast(e.message); });
  });

  /* ---------- tabs ---------- */
  document.querySelectorAll('.tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.tabs button').forEach(function (x) { x.classList.toggle('on', x === b); });
      state.tab = b.dataset.tab; ['orders', 'users', 'audit', 'settings'].forEach(function (t) { $('tab-' + t).hidden = t !== state.tab; });
      if (state.tab === 'users') loadUsers(); if (state.tab === 'audit') loadAudit(); if (state.tab === 'settings') loadSettings();
    });
  });
  function loadUsers() {
    api('/api/admin/users').then(function (j) {
      $('urows').innerHTML = j.users.map(function (u) {
        return '<tr><td>' + esc(u.name) + '</td><td>' + esc(u.email) + '</td><td>' + esc(u.phone) + '</td><td>' + (u.google ? 'Google' : 'Password') + '</td><td>' + u.orders + '</td><td>' + dt(u.createdAt) + '</td>' +
          '<td><button class="btn btn-outline btn-s" data-uid="' + esc(u.id) + '" data-dis="' + (u.disabled ? 0 : 1) + '">' + (u.disabled ? 'Enable' : 'Disable') + '</button></td></tr>';
      }).join('') || '<tr><td colspan="7">No customers yet.</td></tr>';
    });
  }
  $('urows').addEventListener('click', function (e) { var b = e.target.closest('button[data-uid]'); if (!b) return;
    api('/api/admin/users/' + b.dataset.uid, 'PATCH', { disabled: b.dataset.dis === '1' }).then(loadUsers); });
  function loadAudit() {
    api('/api/admin/audit').then(function (j) { $('arows').innerHTML = j.audit.map(function (a) { return '<tr><td>' + dt(a.at) + '</td><td>' + esc(a.actor) + '</td><td>' + esc(a.action) + '</td><td>' + esc(a.detail) + '</td></tr>'; }).join(''); });
  }

  function loadSettings() {
    api('/api/admin/settings').then(function (s) {
      $('gRedirect').textContent = s.redirectUri; $('gDirect').textContent = s.directLink; $('gId').value = s.googleId;
      $('gStatus').textContent = s.googleActive ? '✅ Google sign-in is ON. Customers can use "Continue with Google".' : '⚠️ Google sign-in is OFF until you save a Client ID and secret below.';
    });
  }
  $('gSave').addEventListener('click', function () {
    api('/api/admin/settings', 'POST', { googleId: $('gId').value.trim(), googleSecret: $('gSecret').value.trim() })
      .then(function () { $('gSecret').value = ''; $('gErr').className = 'alert bad'; toast('Google settings saved'); loadSettings(); })
      .catch(function (e) { $('gErr').textContent = e.message; $('gErr').className = 'alert bad show'; });
  });

  /* ---------- password ---------- */
  $('pwBtn').addEventListener('click', function () { $('pwModal').classList.add('open'); });
  $('pwClose').addEventListener('click', function () { $('pwModal').classList.remove('open'); });
  $('pwForm').addEventListener('submit', function (e) {
    e.preventDefault();
    api('/api/admin/password', 'POST', { current: $('pw0').value, next: $('pw1').value }).then(function () { $('pw0').value = $('pw1').value = ''; $('pwModal').classList.remove('open'); toast('Password updated'); })
      .catch(function (err) { $('pwErr').textContent = err.message; $('pwErr').className = 'alert bad show'; });
  });

  var timer = null;
  ['f_customerPhone', 'f_driverPhone'].forEach(function (id) { $(id).addEventListener('input', function (e) { var v = e.target.value.replace(/[^\d+\s-]/g, ''); if (v !== e.target.value) { e.target.value = v; toast('Phone numbers can only contain digits'); } }); });
  function boot() { load().then(function () { if (timer) return; timer = setInterval(function () { if (state.tab === 'orders' && !$('modal').classList.contains('open') && !$('appView').hidden) load().catch(function () {}); }, 15000); }).catch(showLogin); }
  var started = false;
  api('/api/me').then(function (j) { if (j.user && j.user.role === 'admin') { if (!started) { started = true; boot(); } } else showLogin(); }).catch(showLogin);
})();
