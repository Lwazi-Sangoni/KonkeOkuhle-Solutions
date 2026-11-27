/* Login / sign-up page logic */
(function () {
  var params = new URLSearchParams(location.search);
  var next = params.get('next') || '';
  var msg = document.getElementById('msg');
  function show(t, good) { msg.textContent = t; msg.className = 'alert show ' + (good ? 'good' : 'bad'); }

  var errors = {
    google_off: 'Google sign-in is not switched on yet. Please use your email and password.',
    google_failed: 'Google sign-in did not complete. Please try again.',
    disabled: 'This account has been disabled. Please contact us on 060 270 3958.'
  };
  if (params.get('error') && errors[params.get('error')]) show(errors[params.get('error')]);

  // keep ?next= on the Google link and on the switch links
  var g = document.getElementById('googleBtn');
  if (g && next) g.href = '/auth/google?next=' + encodeURIComponent(next);
  ['toSignup', 'toLogin'].forEach(function (id) {
    var a = document.getElementById(id); if (a && next) a.href += '?next=' + encodeURIComponent(next);
  });

  function post(url, data) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'kl' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); });
  }
  function busy(form, on) { var b = form.querySelector('button[type=submit]'); b.disabled = on; b.style.opacity = on ? .6 : 1; }
  function go(j) { location.href = (j && j.next) || next || '/index.html'; }

  var lf = document.getElementById('loginForm');
  if (lf) lf.addEventListener('submit', function (e) {
    e.preventDefault(); busy(lf, true);
    post('/api/login', { email: lf.email.value, password: lf.password.value, next: next })
      .then(function (r) { if (r.ok) go(r.body); else { show(r.body.error || 'Login failed'); busy(lf, false); } })
      .catch(function () { show('Network error. Please try again.'); busy(lf, false); });
  });

  var sf = document.getElementById('signupForm');
  if (sf) {
    var bar = document.getElementById('pwBar');
    sf.password.addEventListener('input', function () {
      var v = sf.password.value, s = 0;
      if (v.length >= 8) s++; if (v.length >= 12) s++; if (/[A-Z]/.test(v) && /[a-z]/.test(v)) s++; if (/\d/.test(v)) s++; if (/[^A-Za-z0-9]/.test(v)) s++;
      bar.style.width = (s * 20) + '%'; bar.style.background = s < 3 ? '#d64545' : s < 5 ? '#e0a100' : '#26b24b';
    });
    sf.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!KLvalid.name(sf.name.value)) return show('Please enter your full name using letters only.');
      if (sf.phone.value.trim() && !KLvalid.phone(sf.phone.value)) return show('Phone number must contain digits only, e.g. 072 123 4567.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sf.email.value)) return show('Please enter a valid email address.');
      if (sf.password.value.length < 8 || !/[A-Za-z]/.test(sf.password.value) || !/\d/.test(sf.password.value))
        return show('Password must be 8+ characters and include a letter and a number.');
      busy(sf, true);
      post('/api/signup', { name: sf.name.value, email: sf.email.value, phone: sf.phone.value, password: sf.password.value })
        .then(function (r) { if (r.ok) go(); else { show(r.body.error || 'Sign-up failed'); busy(sf, false); } })
        .catch(function () { show('Network error. Please try again.'); busy(sf, false); });
    });
  }
})();
