(function () {
  var list = document.getElementById('list');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function d(iso) { return iso ? new Date(iso).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function load() {
    fetch('/api/orders', { headers: { 'X-Requested-With': 'kl' } }).then(function (r) { return r.json(); }).then(function (j) {
      var o = j.orders || [];
      if (!o.length) { list.innerHTML = '<div class="empty"><b>No orders yet.</b><br>When you book a vehicle move it will appear here with live tracking.<br><br><a class="btn btn-primary" href="quote.html">Book your first move</a></div>'; return; }
      list.innerHTML = o.map(function (x) {
        var t = x.tracking, pct = Math.round(t.progress * 100);
        return '<div class="order-card"><div><div class="oid">' + esc(x.id) + ' &nbsp;<span class="badge ' + x.status + '">' + esc(x.status.replace('_', ' ')) + '</span></div>' +
          '<div class="meta">' + esc(x.vehicle.description) + (x.vehicleCount > 1 ? ' × ' + x.vehicleCount : '') + ' · ' + esc(x.from.city) + ' → ' + esc(x.to.city) + ' · ' + x.distanceKm.toLocaleString() + ' km</div>' +
          '<div class="meta">Ordered ' + d(x.createdAt) + (x.status === 'in_transit' ? ' · <b>' + pct + '% of the way · ' + t.remainingKm.toLocaleString() + ' km to go</b>' : '') + '</div></div>' +
          '<a class="btn ' + (x.status === 'in_transit' ? 'btn-accent' : 'btn-outline') + '" href="track.html?id=' + encodeURIComponent(x.id) + '">' + (x.status === 'in_transit' ? 'Track live' : 'View') + '</a></div>';
      }).join('');
    }).catch(function () { list.innerHTML = '<div class="empty">Could not load your orders. Please refresh.</div>'; });
  }
  load(); setInterval(load, 20000);
})();
