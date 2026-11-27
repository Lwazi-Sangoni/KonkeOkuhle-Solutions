(function () {
  var q = new URLSearchParams(location.search), order = q.get('order'), token = q.get('token');
  var $ = function (i) { return document.getElementById(i); }, watch = null, last = 0, sent = 0;
  function err(t) { $('err').textContent = t; $('err').className = 'alert bad show'; }
  fetch('/api/driver/ping?order=' + encodeURIComponent(order) + '&token=' + encodeURIComponent(token)).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
    .then(function (r) {
      if (!r.ok) { $('info').textContent = 'This link is not valid.'; return err(r.j.error || 'Invalid link'); }
      $('info').textContent = 'Order ' + r.j.id + ' · ' + r.j.vehicle + ' · ' + r.j.from + ' → ' + r.j.to; $('go').disabled = false;
    }).catch(function () { err('Could not reach the server.'); });
  $('go').addEventListener('click', function () {
    if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; $('go').textContent = 'Start sharing my location'; $('st').textContent = 'Stopped'; return; }
    if (!navigator.geolocation) return err('This device does not support location sharing.');
    $('go').textContent = 'Stop sharing'; $('st').textContent = 'Waiting for GPS…'; $('err').className = 'alert bad';
    watch = navigator.geolocation.watchPosition(function (p) {
      var now = Date.now(); if (now - last < 5000) return; last = now;
      fetch('/api/driver/ping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ order: order, token: token, lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed }) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (r) { if (r.ok) { sent++; $('st').textContent = 'Sharing live · ' + sent + ' updates sent (last ' + new Date().toLocaleTimeString() + ')'; } else if (r.j.error !== 'Slow down') err(r.j.error || 'Failed to send'); })
        .catch(function () { $('st').textContent = 'No signal — retrying…'; });
    }, function (e) { err(e.code === 1 ? 'Location permission denied. Please allow location access.' : 'Could not read GPS.'); $('st').textContent = 'Not sharing'; watch = null; $('go').textContent = 'Start sharing my location'; },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  });
})();
