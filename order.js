/* Order form: loads cities, live distance/ETA estimate, submits order */
(function () {
  var form = document.getElementById('orderForm'); if (!form) return;
  var err = document.getElementById('orderErr'), est = document.getElementById('estimate'), cities = [], kmF = 1.15, kmh = 50;
  function api(url, opt) { opt = opt || {}; opt.headers = Object.assign({ 'X-Requested-With': 'kl', 'Content-Type': 'application/json' }, opt.headers); return fetch(url, opt).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); }); }
  function show(t) { err.textContent = t; err.className = 'alert bad show'; err.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  function hav(a, b) { var R = 6371, d = Math.PI / 180, x = Math.sin((b.lat - a.lat) * d / 2) ** 2 + Math.cos(a.lat * d) * Math.cos(b.lat * d) * Math.sin((b.lng - a.lng) * d / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
  function find(n) { return cities.filter(function (c) { return c.name === n; })[0]; }
  function fill(sel, items, ph) {
    sel.innerHTML = ''; if (ph) { var o = document.createElement('option'); o.value = ''; o.textContent = ph; sel.appendChild(o); }
    items.forEach(function (t) { var o = document.createElement('option'); o.value = o.textContent = t; sel.appendChild(o); });
  }
  function estimate() {
    var a = find(form.fromCity.value), b = find(form.toCity.value);
    if (!a || !b) { est.textContent = 'Choose a collection and delivery city to see the estimated distance and transit time.'; return; }
    if (a === b) { est.textContent = 'Collection and delivery cities must be different.'; return; }
    var km = Math.round(hav(a, b) * kmF), h = km / kmh, d = h < 20 ? 'about ' + Math.max(1, Math.round(h)) + ' hours' : '≈ ' + (Math.round(h / 24 * 10) / 10) + ' days';
    est.innerHTML = '<b>Estimated route:</b> ' + km.toLocaleString() + ' km · transit ' + d + '. Your price is confirmed by our team after you order.';
  }
  api('/api/me').then(function (r) { if (r.ok) { form.name.value = r.body.user.name || ''; form.phone.value = r.body.user.phone || ''; } });
  api('/api/cities').then(function (r) {
    cities = r.body.cities; kmF = r.body.kmFactor; kmh = r.body.avgKmh;
    fill(form.service, r.body.services);
    var names = cities.map(function (c) { return c.name; });
    fill(form.fromCity, names, 'Select city…'); fill(form.toCity, names, 'Select city…');
    var q = new URLSearchParams(location.search);
    if (q.get('from')) form.fromCity.value = q.get('from'); if (q.get('to')) form.toCity.value = q.get('to'); if (q.get('service')) form.service.value = q.get('service');
    estimate();
  });
  form.fromCity.addEventListener('change', estimate); form.toCity.addEventListener('change', estimate);
  var today = new Date().toISOString().slice(0, 10); form.collectionDate.min = today;
  form.addEventListener('submit', function (e) {
    e.preventDefault(); err.className = 'alert bad';
    if (!KLvalid.name(form.name.value)) { KLvalid.flash(form.name, 'Enter your name using letters only.'); return show('Please enter your name using letters only.'); }
    if (!KLvalid.phone(form.phone.value)) { KLvalid.flash(form.phone, 'Enter digits only, e.g. 072 123 4567.'); return show('Please enter a valid phone number (digits only), e.g. 072 123 4567.'); }
    if (!form.fromCity.value || !form.toCity.value) return show('Please choose both a collection and delivery city.');
    if (form.fromCity.value === form.toCity.value) return show('Collection and delivery cities must be different.');
    if (form.vehicleDescription.value.trim().length < 2) return show('Please describe the vehicle.');
    var btn = form.querySelector('button[type=submit]'); btn.disabled = true;
    api('/api/orders', { method: 'POST', body: JSON.stringify({
      name: form.name.value, phone: form.phone.value, service: form.service.value, vehicleCount: form.vehicleCount.value,
      vehicleDescription: form.vehicleDescription.value, vehicleReg: form.vehicleReg.value, runner: form.runner.value === '1',
      fromCity: form.fromCity.value, toCity: form.toCity.value, fromAddress: form.fromAddress.value, toAddress: form.toAddress.value,
      collectionDate: form.collectionDate.value, notes: form.notes.value }) })
      .then(function (r) { if (r.ok) location.href = 'track.html?id=' + encodeURIComponent(r.body.order.id) + '&new=1'; else { show(r.body.error || 'Could not place order'); btn.disabled = false; } })
      .catch(function () { show('Network error. Please try again.'); btn.disabled = false; });
  });
})();
