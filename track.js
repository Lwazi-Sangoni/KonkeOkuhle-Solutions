/* Live tracking page: polls the server every 5s, moves the marker, updates the stats */
(function () {
  var q = new URLSearchParams(location.search), id = q.get('id');
  var $ = function (i) { return document.getElementById(i); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dt(iso) { return iso ? new Date(iso).toLocaleString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; }
  function ago(iso) { var s = Math.max(0, Math.round((Date.now() - new Date(iso)) / 1000)); return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; }
  function fail(t) { var e = $('tErr'); e.textContent = t; e.className = 'alert bad show'; }
  if (!id) return fail('No order selected. Open an order from My Orders.');
  if (q.get('new')) $('newMsg').classList.add('show');

  var map, mkVeh, mkExp, line, routeCoords = null, mapReady = false, lastRouteKey = '', curOrder = null, lastUpdateIso = null;
  function mk(cls) { return L.divIcon({ className: '', html: '<div class="mk ' + cls + '"></div>', iconSize: [20, 20], iconAnchor: [10, 10] }); }

  function haversine(a, b) { var R = 6371, r = Math.PI / 180, x = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); }
  function along(coords, f) { // point at fraction f of the polyline length
    if (!coords || coords.length < 2) return null;
    var tot = 0, seg = []; for (var i = 1; i < coords.length; i++) { var s = haversine(coords[i - 1], coords[i]); seg.push(s); tot += s; }
    var want = tot * f, acc = 0;
    for (var j = 0; j < seg.length; j++) { if (acc + seg[j] >= want) { var k = seg[j] ? (want - acc) / seg[j] : 0; return [coords[j][0] + (coords[j + 1][0] - coords[j][0]) * k, coords[j][1] + (coords[j + 1][1] - coords[j][1]) * k]; } acc += seg[j]; }
    return coords[coords.length - 1];
  }

  function initMap(o) {
    if (mapReady || typeof L === 'undefined') return;
    mapReady = true;
    map = L.map('map', { scrollWheelZoom: false }).setView([o.from.lat, o.from.lng], 6);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }).addTo(map);
    L.marker([o.from.lat, o.from.lng], { icon: mk('a') }).addTo(map).bindTooltip('Collection: ' + o.from.city);
    L.marker([o.to.lat, o.to.lng], { icon: mk('b') }).addTo(map).bindTooltip('Delivery: ' + o.to.city);
    line = L.polyline([[o.from.lat, o.from.lng], [o.to.lat, o.to.lng]], { color: '#D24E00', weight: 4, opacity: .7, dashArray: '8 8' }).addTo(map);
    map.fitBounds(line.getBounds(), { padding: [40, 40] });
    mkVeh = L.marker([o.from.lat, o.from.lng], { icon: L.divIcon({ className: '', html: '<div style="font-size:26px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.5))">🚚</div>', iconSize: [30, 30], iconAnchor: [15, 15] }), zIndexOffset: 1000 }).addTo(map);
    // road geometry (OSRM public demo); falls back to the straight line if unavailable
    fetch('https://router.project-osrm.org/route/v1/driving/' + o.from.lng + ',' + o.from.lat + ';' + o.to.lng + ',' + o.to.lat + '?overview=simplified&geometries=geojson')
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!j.routes || !j.routes[0]) return;
        routeCoords = j.routes[0].geometry.coordinates.map(function (c) { return [c[1], c[0]]; });
        map.removeLayer(line); line = L.polyline(routeCoords, { color: '#D24E00', weight: 4, opacity: .8 }).addTo(map);
        if (curOrder) placeVehicle(curOrder);
      }).catch(function () {});
  }
  function placeVehicle(o) {
    if (!mapReady) return;
    var t = o.tracking, pos = [t.position.lat, t.position.lng];
    if (t.source === 'estimate' && routeCoords) pos = along(routeCoords, t.progress) || pos;
    if (t.source === 'delivered') pos = [o.to.lat, o.to.lng];
    mkVeh.setLatLng(pos);
    if (t.expected && t.source === 'gps') {
      var ep = routeCoords ? along(routeCoords, t.expected.progress) : [t.expected.lat, t.expected.lng];
      if (!mkExp) mkExp = L.marker(ep, { icon: mk('exp') }).addTo(map).bindTooltip('Where it should be by now');
      else mkExp.setLatLng(ep);
    } else if (mkExp) { map.removeLayer(mkExp); mkExp = null; }
    var key = o.status + t.source; if (key !== lastRouteKey && (o.status === 'in_transit')) { map.panTo(pos); } lastRouteKey = key;
    if (o.status === 'in_transit' && !map._userMoved) map.panTo(pos, { animate: true });
  }

  function render(o) {
    curOrder = o; var t = o.tracking, pct = Math.round(t.progress * 100);
    $('trackBody').hidden = false;
    $('tTitle').textContent = 'Order ' + o.id; $('tSub').textContent = o.vehicle.description + (o.vehicleCount > 1 ? ' × ' + o.vehicleCount : '') + ' · ' + o.from.city + ' → ' + o.to.city;
    $('tBadge').className = 'badge ' + o.status; $('tBadge').textContent = o.statusText;
    var live = $('tLive');
    if (o.status === 'in_transit') { live.className = t.source === 'gps' ? 'live' : 'live est'; live.textContent = t.source === 'gps' ? 'Live GPS' : 'Estimated position'; }
    else { live.className = 'live off'; live.textContent = o.status === 'delivered' ? 'Delivered' : o.status === 'cancelled' ? 'Cancelled' : 'Not shipped yet'; }
    lastUpdateIso = t.lastUpdate; refreshAgo();
    $('kShipped').textContent = o.shippedAt ? dt(o.shippedAt) : 'Not yet';
    $('kEta').textContent = o.deliveredAt ? dt(o.deliveredAt) : (o.etaAt ? dt(o.etaAt) : 'To be confirmed');
    $('kRemain').textContent = o.status === 'delivered' ? 'Arrived' : (o.status === 'in_transit' ? t.remainingKm.toLocaleString() + ' km' : o.distanceKm.toLocaleString() + ' km total');
    var box = $('kSchedBox'), sch = $('kSched'); box.className = 'kpi';
    if (o.status === 'in_transit') {
      if (t.schedule === 'on_time') { sch.textContent = 'On schedule'; box.classList.add('good'); }
      else if (t.schedule === 'ahead') { sch.textContent = Math.abs(t.behindKm) + ' km ahead'; box.classList.add('good'); }
      else { sch.textContent = (t.behindKm > 0 ? t.behindKm + ' km behind' : 'Running late'); box.classList.add('warn'); }
    } else sch.textContent = o.status === 'delivered' ? 'Completed' : '—';
    $('routeTitle').textContent = o.from.city + ' → ' + o.to.city + ' · ' + o.distanceKm.toLocaleString() + ' km';
    $('barFill').style.width = pct + '%'; $('barTruck').style.left = pct + '%';
    $('endA').textContent = o.from.city; $('endB').textContent = o.to.city;
    $('pctTxt').textContent = o.status === 'in_transit' || o.status === 'delivered' ? pct + '% complete · ' + t.travelledKm.toLocaleString() + ' km travelled' : '';
    var note = {
      gps: 'Position is coming from the driver\'s live GPS and refreshes every few seconds.' + (t.speedKmh ? ' Current speed: ' + t.speedKmh + ' km/h.' : ''),
      estimate: 'Showing an estimated position based on the departure time and expected arrival. It switches to live GPS as soon as the driver shares their location.',
      waiting: o.status === 'cancelled' ? 'This order was cancelled.' : 'Tracking starts as soon as your vehicle is collected and shipped.',
      at_origin: 'Your vehicle has been collected and will be on its way shortly.',
      delivered: 'Your vehicle has been delivered. Thank you for choosing KonkeOkuhle Solutions.', none: ''
    }[t.source];
    $('srcNote').textContent = note;
    var rows = [['Order', o.id], ['Service', o.service], ['Vehicle', o.vehicle.description + (o.vehicle.reg ? ' (' + o.vehicle.reg + ')' : '') + (o.vehicle.runner ? '' : ' — non-runner')],
      ['Collect from', o.from.city + (o.from.address ? ', ' + o.from.address : '')], ['Deliver to', o.to.city + (o.to.address ? ', ' + o.to.address : '')],
      ['Collection date', o.collectionDate || 'To be arranged'], ['Price', o.price != null ? 'R ' + o.price.toLocaleString() : 'Being confirmed']];
    if (o.driver.name) rows.push(['Driver', o.driver.name + (o.driver.phone ? ' · ' + o.driver.phone : '')]);
    if (o.driver.truck) rows.push(['Truck', o.driver.truck]);
    $('details').innerHTML = rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('');
    $('timeline').innerHTML = o.events.slice().reverse().map(function (e) { return '<li>' + esc(e.text) + '<small>' + dt(e.at) + '</small></li>'; }).join('');
    var cb = $('cancelBox');
    if (o.status === 'pending' || o.status === 'confirmed') { if (!cb.firstChild) { cb.innerHTML = '<button class="btn btn-outline btn-sm" type="button" id="cancelBtn">Cancel this order</button>'; $('cancelBtn').addEventListener('click', cancel); } }
    else cb.innerHTML = '';
    initMap(o); placeVehicle(o);
  }
  function refreshAgo() { if (lastUpdateIso) $('tUpdated').textContent = 'Last update ' + ago(lastUpdateIso); }
  function cancel() {
    if (!confirm('Cancel order ' + id + '?')) return;
    fetch('/api/orders/' + encodeURIComponent(id) + '/cancel', { method: 'POST', headers: { 'X-Requested-With': 'kl', 'Content-Type': 'application/json' }, body: '{}' })
      .then(function (r) { return r.json(); }).then(function (j) { if (j.order) render(j.order); else alert(j.error || 'Could not cancel'); });
  }
  function poll() {
    fetch('/api/orders/' + encodeURIComponent(id), { headers: { 'X-Requested-With': 'kl' } }).then(function (r) {
      if (r.status === 404) throw new Error('We could not find that order.'); if (!r.ok) throw new Error('Could not load the order.'); return r.json();
    }).then(function (j) { $('tErr').className = 'alert bad'; render(j.order); }).catch(function (e) { if (!curOrder) fail(e.message); });
  }
  setTimeout(function () { if (map) map.on('dragstart', function () { map._userMoved = true; }); }, 1500);
  poll(); setInterval(poll, 5000); setInterval(refreshAgo, 1000);
})();
