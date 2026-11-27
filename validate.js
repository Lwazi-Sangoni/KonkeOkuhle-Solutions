/* Shared input rules: phone = digits only, names = letters only, counts = whole numbers */
(function () {
  var PHONE_BAD = /[^\d+\s-]/g, NAME_BAD = /[^\p{L} .'’-]/gu;
  function phoneOk(v) {
    v = (v || '').trim(); if (!/^\+?[\d\s-]+$/.test(v)) return false;
    var d = v.replace(/[\s-]/g, ''); return /^0\d{9}$/.test(d) || /^\+?\d{10,15}$/.test(d);
  }
  function nameOk(v) { return /^[\p{L}][\p{L} .'’-]{1,79}$/u.test((v || '').trim()); }
  window.KLvalid = { phone: phoneOk, name: nameOk };

  var timers = new WeakMap();
  function flash(el, msg) {
    var f = el.closest('.field'); if (!f) return;
    var s = f.querySelector('.err-inline');
    if (!s) { s = document.createElement('span'); s.className = 'err-inline'; f.appendChild(s); }
    s.textContent = msg; f.classList.add('err');
    clearTimeout(timers.get(el)); timers.set(el, setTimeout(function () { f.classList.remove('err'); }, 2500));
  }
  window.KLvalid.flash = flash;

  function setup(root) {
    (root || document).querySelectorAll('input[type=tel]').forEach(function (i) { i.setAttribute('inputmode', 'tel'); i.maxLength = 16; i.setAttribute('autocomplete', i.getAttribute('autocomplete') || 'tel'); });
  }
  document.addEventListener('DOMContentLoaded', function () { setup(); });

  document.addEventListener('input', function (e) {
    var t = e.target; if (!t || !t.matches) return;
    if (t.matches('input[type=tel]')) {
      var v = t.value.replace(PHONE_BAD, '').replace(/(?!^)\+/g, '');
      if (v !== t.value) { t.value = v; flash(t, 'Phone numbers can only contain digits.'); }
    } else if (t.matches('input[data-kind=name], #name, input[autocomplete=name]')) {
      var n = t.value.replace(NAME_BAD, '');
      if (n !== t.value) { t.value = n; flash(t, 'Names can only contain letters.'); }
    } else if (t.matches('input[data-kind=int]')) {
      var d = t.value.replace(/\D/g, '');
      if (d !== t.value) { t.value = d; flash(t, 'Whole numbers only.'); }
    }
  });
  document.addEventListener('keydown', function (e) { // number boxes: block e, +, -, .
    if (e.target && e.target.matches && e.target.matches('input[type=number]') && ['e', 'E', '+', '-', '.'].indexOf(e.key) >= 0) e.preventDefault();
  });
})();
