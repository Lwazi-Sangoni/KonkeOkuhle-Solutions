'use strict';
/*
 * KonkeOkuhle Solutions — web server
 * Zero npm dependencies (Node 18+). Run:  node server.js
 *
 *  - Customer sign-up / login (scrypt-hashed passwords) + "Continue with Google"
 *  - Every site page is behind login (server-enforced, not just hidden)
 *  - Orders with live vehicle tracking (driver GPS or time-based estimate)
 *  - Hidden admin portal (not linked anywhere, separate login, lock-out, short sessions)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const ADMIN_DIR = path.join(ROOT, 'admin');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

/* ---------- tiny .env loader ---------- */
try {
  fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/).forEach(function (l) {
    var m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
} catch (e) { /* no .env — fine */ }

const PORT = +process.env.PORT || 3000;
const BASE_URL = (process.env.BASE_URL || '').replace(/\/+$/, '');
const gId = function () { return process.env.GOOGLE_CLIENT_ID || (db.settings && db.settings.googleId) || ''; };
const gSecret = function () { return process.env.GOOGLE_CLIENT_SECRET || (db.settings && db.settings.googleSecret) || ''; };
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

/* ---------- reference data ---------- */
const CITIES = [
  ['Dawn Park (Boksburg)', 'Gauteng', -26.2556, 28.2500], ['Johannesburg', 'Gauteng', -26.2041, 28.0473],
  ['Pretoria', 'Gauteng', -25.7479, 28.2293], ['Sandton', 'Gauteng', -26.1076, 28.0567],
  ['Midrand', 'Gauteng', -25.9992, 28.1263], ['Kempton Park', 'Gauteng', -26.1005, 28.2294],
  ['Vereeniging', 'Gauteng', -26.6731, 27.9262], ['Durban', 'KwaZulu-Natal', -29.8587, 31.0218],
  ['Pietermaritzburg', 'KwaZulu-Natal', -29.6006, 30.3794], ['Richards Bay', 'KwaZulu-Natal', -28.7830, 32.0377],
  ['Newcastle', 'KwaZulu-Natal', -27.7574, 29.9318], ['Cape Town', 'Western Cape', -33.9249, 18.4241],
  ['Stellenbosch', 'Western Cape', -33.9321, 18.8602], ['George', 'Western Cape', -33.9608, 22.4617],
  ['Gqeberha (Port Elizabeth)', 'Eastern Cape', -33.9180, 25.5701], ['East London', 'Eastern Cape', -33.0153, 27.9116],
  ['Mthatha', 'Eastern Cape', -31.5889, 28.7844], ['Bloemfontein', 'Free State', -29.0852, 26.1596],
  ['Welkom', 'Free State', -27.9774, 26.7340], ['Kimberley', 'Northern Cape', -28.7282, 24.7499],
  ['Upington', 'Northern Cape', -28.4478, 21.2561], ['Polokwane', 'Limpopo', -23.9045, 29.4689],
  ['Mbombela (Nelspruit)', 'Mpumalanga', -25.4753, 30.9694], ['eMalahleni (Witbank)', 'Mpumalanga', -25.8713, 29.2332],
  ['Ermelo', 'Mpumalanga', -26.5333, 29.9833], ['Rustenburg', 'North West', -25.6676, 27.2421],
  ['Mahikeng', 'North West', -25.8560, 25.6403], ['Potchefstroom', 'North West', -26.7145, 27.0970],
  ['Klerksdorp', 'North West', -26.8521, 26.6667]
].map(function (c) { return { name: c[0], province: c[1], lat: c[2], lng: c[3] }; });
const CITY = {}; CITIES.forEach(function (c) { CITY[c.name] = c; });

const SERVICES = ['Single vehicle delivery', 'Dealer transfer', 'Long distance (Durban–CPT)', 'Auction collection', 'Fleet relocation'];
const STATUSES = ['pending', 'confirmed', 'collected', 'in_transit', 'delivered', 'cancelled'];
const STATUS_TEXT = {
  pending: 'Order received — awaiting confirmation', confirmed: 'Booking confirmed', collected: 'Vehicle collected',
  in_transit: 'Vehicle shipped — in transit', delivered: 'Vehicle delivered', cancelled: 'Order cancelled'
};
const ROAD_FACTOR = 1.15;     // straight-line km → estimated road km
const AVG_KMH = 50;           // effective average incl. rests/loading, for ETA estimates
const GPS_FRESH_MS = 20 * 60 * 1000;

/* ---------- JSON database ---------- */
let db = { users: [], sessions: [], orders: [], audit: [], counter: 0, settings: {} };
fs.mkdirSync(DATA_DIR, { recursive: true });
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))); } catch (e) { /* new db */ }
let saveTimer = null;
function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  var tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
function save() { if (!saveTimer) saveTimer = setTimeout(saveNow, 250); }
['SIGINT', 'SIGTERM'].forEach(function (s) { process.on(s, function () { try { saveNow(); } catch (e) {} process.exit(0); }); });

/* ---------- crypto helpers ---------- */
function scrypt(pw, salt) {
  return new Promise(function (res, rej) {
    crypto.scrypt(pw, salt, 64, function (e, k) { e ? rej(e) : res(k); });
  });
}
async function hashPassword(pw) {
  var salt = crypto.randomBytes(16);
  var k = await scrypt(pw, salt);
  return { salt: salt.toString('hex'), hash: k.toString('hex') };
}
const DUMMY = { salt: crypto.randomBytes(16).toString('hex'), hash: crypto.randomBytes(64).toString('hex') };
async function verifyPassword(pw, rec) {
  rec = rec || DUMMY;                       // always do the work → no user-enumeration by timing
  var k = await scrypt(pw, Buffer.from(rec.salt, 'hex'));
  var ok = crypto.timingSafeEqual(k, Buffer.from(rec.hash, 'hex'));
  return rec !== DUMMY && ok;
}
const sha = function (s) { return crypto.createHash('sha256').update(s).digest('hex'); };
const rid = function (n) { return crypto.randomBytes(n || 16).toString('base64url'); };

/* ---------- admin bootstrap (hash only — plaintext is never stored) ---------- */
let ADMIN_PATH = '/' + (process.env.ADMIN_PATH || '').replace(/^\/+/, '');
(async function seedAdmin() {
  if (db.users.some(function (u) { return u.role === 'admin'; })) {
    var seedPath = readJson(path.join(ROOT, 'config', 'admin.seed.json'));
    if (!process.env.ADMIN_PATH && seedPath && seedPath.adminPath) ADMIN_PATH = '/' + seedPath.adminPath;
    return;
  }
  var seed = readJson(path.join(ROOT, 'config', 'admin.seed.json'));
  var rec, username;
  if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
    username = process.env.ADMIN_USERNAME; rec = await hashPassword(process.env.ADMIN_PASSWORD);
  } else if (seed) {
    username = seed.username; rec = { salt: seed.salt, hash: seed.hash };
  } else { console.warn('! No admin account configured. Run:  node scripts/new-admin.js'); return; }
  if (!process.env.ADMIN_PATH && seed && seed.adminPath) ADMIN_PATH = '/' + seed.adminPath;
  db.users.push({ id: rid(8), role: 'admin', username: username, name: 'Administrator', email: '', pass: rec, createdAt: nowIso() });
  saveNow();
  console.log('Admin account created from seed.');
})();
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } }
function nowIso() { return new Date().toISOString(); }

/* ---------- sessions ---------- */
const CUSTOMER_TTL = 14 * 864e5, ADMIN_IDLE = 2 * 36e5, ADMIN_MAX = 12 * 36e5;
function cookies(req) {
  var o = {};
  (req.headers.cookie || '').split(';').forEach(function (p) {
    var i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return o;
}
function isSecure(req) {
  return BASE_URL.indexOf('https') === 0 || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
}
function setCookie(req, res, name, val, maxAgeSec) {
  var c = name + '=' + encodeURIComponent(val) + '; Path=/; HttpOnly; SameSite=Lax' +
    (maxAgeSec != null ? '; Max-Age=' + maxAgeSec : '') + (isSecure(req) ? '; Secure' : '');
  var prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [].concat(prev, c));
}
function startSession(req, res, user) {
  var id = rid(32), t = Date.now();
  db.sessions.push({ h: sha(id), uid: user.id, role: user.role, created: t, last: t });
  setCookie(req, res, 'kl_sid', id, user.role === 'admin' ? ADMIN_MAX / 1000 : CUSTOMER_TTL / 1000);
  save();
}
function getSession(req) {
  var sid = cookies(req).kl_sid; if (!sid) return null;
  var h = sha(sid), s = db.sessions.find(function (x) { return x.h === h; });
  if (!s) return null;
  var t = Date.now();
  var dead = s.role === 'admin' ? (t - s.last > ADMIN_IDLE || t - s.created > ADMIN_MAX) : (t - s.created > CUSTOMER_TTL);
  if (dead) { db.sessions = db.sessions.filter(function (x) { return x !== s; }); save(); return null; }
  s.last = t;
  var u = db.users.find(function (x) { return x.id === s.uid; });
  if (!u || u.disabled) return null;
  return { session: s, user: u };
}
function endSession(req, res) {
  var sid = cookies(req).kl_sid;
  if (sid) { var h = sha(sid); db.sessions = db.sessions.filter(function (x) { return x.h !== h; }); save(); }
  setCookie(req, res, 'kl_sid', '', 0);
}
setInterval(function () {
  var t = Date.now();
  db.sessions = db.sessions.filter(function (s) {
    return s.role === 'admin' ? (t - s.last < ADMIN_IDLE && t - s.created < ADMIN_MAX) : (t - s.created < CUSTOMER_TTL);
  }); save();
}, 10 * 60 * 1000).unref();

/* ---------- rate limiting ---------- */
const hits = new Map();
function limited(key, max, windowMs) {
  var t = Date.now(), a = (hits.get(key) || []).filter(function (x) { return t - x < windowMs; });
  hits.set(key, a); return a.length >= max;
}
function hit(key) { var a = hits.get(key) || []; a.push(Date.now()); hits.set(key, a); }
function clearHits(key) { hits.delete(key); }
setInterval(function () { hits.forEach(function (v, k) { if (!v.length || Date.now() - v[v.length - 1] > 36e5) hits.delete(k); }); }, 36e5).unref();
function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || '?';
}

/* ---------- http helpers ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
function secHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src https://fonts.gstatic.com; " +
    "img-src 'self' data: https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com; " +
    "connect-src 'self' https://router.project-osrm.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (isSecure(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function redirect(res, loc) { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store' }); res.end(); }
function readBody(req) {
  return new Promise(function (res, rej) {
    var chunks = [], n = 0;
    req.on('data', function (c) { n += c.length; if (n > 100000) { rej(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', function () {
      if (!chunks.length) return res({});
      try { res(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { rej(new Error('bad json')); }
    });
    req.on('error', rej);
  });
}
function safeNext(n) { return (typeof n === 'string' && /^\/(?!\/)[^\s\\]*$/.test(n) && n.indexOf('/api') !== 0) ? n : '/index.html'; }
function str(v, max) { return (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max); }
const isEmail = function (v) { return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(v); };
const isPhone = function (v) {
  // digits only (optional leading +, spaces/dashes allowed as separators): 0XXXXXXXXX (SA) or international 10–15 digits
  if (typeof v !== 'string' || !/^\+?[\d\s-]+$/.test(v)) return false;
  var d = v.replace(/[\s-]/g, '');
  return /^0\d{9}$/.test(d) || /^\+?\d{10,15}$/.test(d);
};
const isName = function (v) { return /^[\p{L}][\p{L} .'’-]{1,79}$/u.test(v); };
function audit(actor, action, detail) {
  db.audit.push({ at: nowIso(), actor: actor, action: action, detail: detail || '' });
  if (db.audit.length > 3000) db.audit = db.audit.slice(-3000);
  save();
}
function strongEnough(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 128 && /[A-Za-z]/.test(pw) && /\d/.test(pw);
}

/* ---------- geo / tracking ---------- */
function haversine(a, b) {
  var R = 6371, rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.sqrt(x));
}
const lerp = function (a, b, f) { return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f }; };
const clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
function routeKm(from, to) { return Math.round(haversine(CITY[from], CITY[to]) * ROAD_FACTOR); }
function etaFrom(startIso, km) { return new Date(new Date(startIso).getTime() + (km / AVG_KMH) * 36e5).toISOString(); }

function trackingFor(o) {
  var from = CITY[o.from.city], to = CITY[o.to.city], total = o.distanceKm || 1, t = Date.now();
  var out = { source: 'none', progress: 0, travelledKm: 0, remainingKm: total, position: { lat: from.lat, lng: from.lng },
    expected: null, behindKm: 0, schedule: 'n/a', etaAt: o.etaAt || null, lastUpdate: o.updatedAt };
  if (o.status === 'delivered') {
    out.source = 'delivered'; out.progress = 1; out.travelledKm = total; out.remainingKm = 0; out.position = { lat: to.lat, lng: to.lng };
    out.schedule = 'delivered'; return out;
  }
  if (o.status === 'cancelled' || o.status === 'pending' || o.status === 'confirmed') { out.source = 'waiting'; return out; }
  if (o.status === 'collected') { out.source = 'at_origin'; out.lastUpdate = o.collectedAt || o.updatedAt; return out; }
  // in transit
  var shipped = new Date(o.shippedAt || o.updatedAt).getTime();
  var eta = new Date(o.etaAt || etaFrom(new Date(shipped).toISOString(), total)).getTime();
  var span = Math.max(eta - shipped, 36e5);
  var expProg = clamp((t - shipped) / span, 0, 0.99);
  out.expected = Object.assign(lerp(from, to, expProg), { progress: expProg });
  var ping = o.lastPing;
  if (ping && t - new Date(ping.at).getTime() < GPS_FRESH_MS) {
    var rem = Math.round(haversine(ping, to) * ROAD_FACTOR);
    var prog = clamp(1 - rem / total, 0, 0.99);
    out.source = 'gps'; out.position = { lat: ping.lat, lng: ping.lng }; out.progress = prog;
    out.remainingKm = rem; out.travelledKm = Math.max(0, total - rem); out.lastUpdate = ping.at; out.speedKmh = ping.speed || null;
    out.behindKm = Math.round((expProg - prog) * total);
  } else {
    out.source = 'estimate'; out.position = lerp(from, to, expProg); out.progress = expProg;
    out.remainingKm = Math.round(total * (1 - expProg)); out.travelledKm = total - out.remainingKm;
    out.lastUpdate = ping ? ping.at : (o.shippedAt || o.updatedAt);
  }
  out.schedule = out.behindKm > Math.max(25, total * 0.05) ? 'delayed' : (out.behindKm < -Math.max(25, total * 0.05) ? 'ahead' : 'on_time');
  if (t > eta && out.progress < 0.99) out.schedule = 'delayed';
  return out;
}

function publicOrder(o) {
  var f = CITY[o.from.city], d = CITY[o.to.city];
  return {
    id: o.id, status: o.status, statusText: STATUS_TEXT[o.status], service: o.service, vehicle: o.vehicle, vehicleCount: o.vehicleCount,
    from: Object.assign({ lat: f.lat, lng: f.lng }, o.from), to: Object.assign({ lat: d.lat, lng: d.lng }, o.to),
    distanceKm: o.distanceKm, collectionDate: o.collectionDate, price: o.price, notes: o.notes,
    driver: { name: o.driverName || '', phone: o.driverPhone || '', truck: o.truckReg || '' },
    createdAt: o.createdAt, collectedAt: o.collectedAt, shippedAt: o.shippedAt, etaAt: o.etaAt, deliveredAt: o.deliveredAt,
    events: o.events.filter(function (e) { return e.visible !== false; }), tracking: trackingFor(o)
  };
}
function adminOrder(o) {
  var u = db.users.find(function (x) { return x.id === o.userId; });
  return Object.assign(publicOrder(o), {
    customer: o.customer, userId: o.userId, userEmail: u ? u.email : '', adminNotes: o.adminNotes || '',
    driverToken: o.driverToken, events: o.events, updatedAt: o.updatedAt, lastPing: o.lastPing || null
  });
}
function addEvent(o, text, by, visible) {
  o.events.push({ at: nowIso(), text: text, by: by, visible: visible !== false });
  o.updatedAt = nowIso();
}

/* ---------- order logic ---------- */
function newOrderId() { db.counter += 1; return 'KL-' + new Date().getFullYear() + '-' + String(db.counter).padStart(4, '0'); }
function applyStatus(o, status, by) {
  if (status === o.status) return;
  o.status = status; var t = nowIso();
  if (status === 'collected' && !o.collectedAt) o.collectedAt = t;
  if (status === 'in_transit') {
    if (!o.collectedAt) o.collectedAt = t;
    if (!o.shippedAt) o.shippedAt = t;
    if (!o.etaAt) o.etaAt = etaFrom(o.shippedAt, o.distanceKm);
  }
  if (status === 'delivered') { o.deliveredAt = t; if (!o.shippedAt) o.shippedAt = t; }
  addEvent(o, STATUS_TEXT[status], by);
}
function validCity(n) { return typeof n === 'string' && CITY[n] ? n : null; }

/* ---------- Google OAuth (authorization-code flow) ---------- */
function baseUrl(req) { return BASE_URL || ((isSecure(req) ? 'https://' : 'http://') + req.headers.host); }
async function googleStart(req, res, url) {
  if (!gId() || !gSecret()) return redirect(res, '/login.html?error=google_off');
  var state = rid(24), next = safeNext(url.searchParams.get('next'));
  setCookie(req, res, 'kl_oauth', state + '|' + next, 600);
  var q = new URLSearchParams({
    client_id: gId(), redirect_uri: baseUrl(req) + '/auth/google/callback', response_type: 'code',
    scope: 'openid email profile', state: state, prompt: 'select_account'
  });
  redirect(res, 'https://accounts.google.com/o/oauth2/v2/auth?' + q);
}
async function googleCallback(req, res, url) {
  var ck = (cookies(req).kl_oauth || '').split('|'), state = url.searchParams.get('state'), code = url.searchParams.get('code');
  setCookie(req, res, 'kl_oauth', '', 0);
  if (!code || !state || ck[0] !== state) return redirect(res, '/login.html?error=google_failed');
  try {
    var r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: code, client_id: gId(), client_secret: gSecret(),
        redirect_uri: baseUrl(req) + '/auth/google/callback', grant_type: 'authorization_code' })
    });
    var tok = await r.json();
    if (!tok.id_token) throw new Error('no id_token');
    // id_token received directly from Google over TLS: payload can be trusted (per Google's docs); still verify claims.
    var p = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString('utf8'));
    if (p.aud !== gId() || ['accounts.google.com', 'https://accounts.google.com'].indexOf(p.iss) < 0 ||
        !p.email || p.email_verified !== true || p.exp * 1000 < Date.now()) throw new Error('bad claims');
    var email = p.email.toLowerCase();
    var user = db.users.find(function (u) { return u.role === 'customer' && (u.googleId === p.sub || u.email === email); });
    if (!user) {
      user = { id: rid(8), role: 'customer', name: str(p.name || email.split('@')[0], 80), email: email, phone: '', pass: null,
        googleId: p.sub, picture: str(p.picture || '', 300), createdAt: nowIso() };
      db.users.push(user); audit(email, 'signup', 'google');
    } else if (!user.googleId) { user.googleId = p.sub; }
    if (user.disabled) return redirect(res, '/login.html?error=disabled');
    startSession(req, res, user); audit(user.email, 'login', 'google');
    redirect(res, ck[1] ? safeNext(ck[1]) : '/index.html');
  } catch (e) {
    console.error('Google sign-in failed:', e.message);
    redirect(res, '/login.html?error=google_failed');
  }
}

/* ---------- API ---------- */
function sameOrigin(req) {
  var o = req.headers.origin; if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch (e) { return false; }
}
function csv(rows) {
  return rows.map(function (r) {
    return r.map(function (v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }).join(',');
  }).join('\r\n');
}
function customerView(u) {
  return { id: u.id, name: u.name, email: u.email, phone: u.phone || '', role: u.role, google: !!u.googleId, picture: u.picture || '' };
}

async function api(req, res, url) {
  var p = url.pathname, m = req.method;
  var sess = getSession(req), user = sess && sess.user;

  if (m !== 'GET' && m !== 'HEAD') {
    if (!sameOrigin(req)) return json(res, 403, { error: 'Cross-site request blocked' });
    if (p !== '/api/driver/ping' && req.headers['x-requested-with'] !== 'kl') return json(res, 403, { error: 'Bad request' });
  }
  var body = (m === 'POST' || m === 'PATCH' || m === 'PUT' || m === 'DELETE') ? await readBody(req) : {};
  var ip = clientIp(req), mm;

  /* ----- public: auth ----- */
  if (p === '/api/config' && m === 'GET') return json(res, 200, { google: !!(gId() && gSecret()) });

  if (p === '/api/signup' && m === 'POST') {
    if (limited('signup:' + ip, 8, 36e5)) return json(res, 429, { error: 'Too many sign-ups from this network. Try again later.' });
    hit('signup:' + ip);
    var name = str(body.name, 80), email = str(body.email, 254).toLowerCase(), phone = str(body.phone, 20);
    if (!isName(name)) return json(res, 400, { error: 'Please enter your full name using letters only.' });
    if (!isEmail(email)) return json(res, 400, { error: 'Please enter a valid email address.' });
    if (phone && !isPhone(phone)) return json(res, 400, { error: 'Phone number must contain digits only, e.g. 072 123 4567.' });
    if (!strongEnough(body.password)) return json(res, 400, { error: 'Password must be 8+ characters and include a letter and a number.' });
    if (db.users.some(function (u) { return u.role === 'customer' && u.email === email; }))
      return json(res, 409, { error: 'An account with this email already exists. Try logging in.' });
    var u = { id: rid(8), role: 'customer', name: name, email: email, phone: phone, pass: await hashPassword(body.password), createdAt: nowIso() };
    db.users.push(u); audit(email, 'signup', 'password'); startSession(req, res, u);
    return json(res, 201, { user: customerView(u) });
  }

  if (p === '/api/login' && m === 'POST') {
    var em = str(body.email, 254).toLowerCase(), key = 'login:' + ip, key2 = 'login:' + em;
    if (limited(key, 15, 15 * 6e4) || limited(key2, 8, 15 * 6e4)) return json(res, 429, { error: 'Too many attempts. Please wait 15 minutes and try again.' });
    var cu = db.users.find(function (x) { return x.role === 'customer' && x.email === em; });
    var ok = await verifyPassword(String(body.password || '').slice(0, 128), cu && cu.pass);
    if (!ok) {
      hit(key); hit(key2);
      if (cu && !cu.pass && cu.googleId) return json(res, 401, { error: 'This account uses Google sign-in. Please click "Continue with Google".' });
      return json(res, 401, { error: 'Incorrect email or password.' });
    }
    if (cu.disabled) return json(res, 403, { error: 'This account has been disabled. Please contact us.' });
    clearHits(key2); startSession(req, res, cu); audit(em, 'login', 'password');
    return json(res, 200, { user: customerView(cu), next: safeNext(body.next) });
  }

  if (p === '/api/logout' && m === 'POST') { endSession(req, res); return json(res, 200, { ok: true }); }

  /* ----- driver GPS ping (token-authorised, no login) ----- */
  if (p === '/api/driver/ping' && (m === 'POST' || m === 'GET')) {
    var dq = m === 'GET' ? Object.fromEntries(url.searchParams) : body;
    var dord = db.orders.find(function (o) { return o.id === dq.order; });
    if (!dord || !dq.token || dord.driverToken.length !== String(dq.token).length ||
        !crypto.timingSafeEqual(Buffer.from(dord.driverToken), Buffer.from(String(dq.token)))) return json(res, 403, { error: 'Invalid driver link' });
    if (m === 'GET') return json(res, 200, { id: dord.id, status: dord.status, from: dord.from.city, to: dord.to.city, vehicle: dord.vehicle.description });
    if (dord.status === 'delivered' || dord.status === 'cancelled') return json(res, 409, { error: 'This order is closed.' });
    if (limited('ping:' + dord.id, 1, 3000)) return json(res, 429, { error: 'Slow down' });
    hit('ping:' + dord.id); clearHits('ping:' + dord.id + 'x');
    var lat = +body.lat, lng = +body.lng;
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json(res, 400, { error: 'Bad coordinates' });
    dord.lastPing = { lat: lat, lng: lng, speed: isFinite(+body.speed) && body.speed != null ? Math.round(body.speed * 3.6) : null, at: nowIso() };
    dord.updatedAt = nowIso(); save();
    return json(res, 200, { ok: true });
  }

  /* ----- admin login (separate, stricter) ----- */
  if (p === '/api/admin/login' && m === 'POST') {
    var k1 = 'admin:' + ip, uname = str(body.username, 80), k2 = 'adminu:' + uname.toLowerCase();
    if (limited(k1, 5, 15 * 6e4) || limited(k2, 5, 15 * 6e4)) return json(res, 429, { error: 'Too many attempts. Locked for 15 minutes.' });
    var au = db.users.find(function (x) { return x.role === 'admin' && x.username === uname; });
    var aok = await verifyPassword(String(body.password || '').slice(0, 200), au && au.pass);
    if (!aok) { hit(k1); hit(k2); audit('admin-login', 'failed', 'ip ' + ip); return json(res, 401, { error: 'Invalid credentials.' }); }
    clearHits(k1); clearHits(k2); startSession(req, res, au); audit(au.username, 'admin login', 'ip ' + ip);
    return json(res, 200, { ok: true });
  }

  /* ----- everything below needs a signed-in user ----- */
  if (!user) return json(res, 401, { error: 'Please log in.' });

  if (p === '/api/me' && m === 'GET') return json(res, 200, { user: user.role === 'admin' ? { name: 'Administrator', role: 'admin' } : customerView(user) });

  /* ===== ADMIN API ===== */
  if (p.indexOf('/api/admin/') === 0) {
    if (user.role !== 'admin') return json(res, 404, { error: 'Not found' });
    var actor = user.username;

    if (p === '/api/admin/orders' && m === 'GET') {
      return json(res, 200, { orders: db.orders.slice().reverse().map(adminOrder), cities: CITIES, services: SERVICES, statuses: STATUSES, statusText: STATUS_TEXT });
    }
    if (p === '/api/admin/orders.csv' && m === 'GET') {
      var rows = [['Order', 'Created', 'Status', 'Customer', 'Phone', 'Email', 'Service', 'Vehicle', 'Reg', 'Qty', 'From', 'To', 'Km', 'Collection date', 'Price (R)', 'Shipped', 'ETA', 'Delivered', 'Driver', 'Truck']];
      db.orders.forEach(function (o) {
        rows.push([o.id, o.createdAt, o.status, o.customer.name, o.customer.phone, o.customer.email, o.service, o.vehicle.description, o.vehicle.reg, o.vehicleCount,
          o.from.city, o.to.city, o.distanceKm, o.collectionDate, o.price == null ? '' : o.price, o.shippedAt, o.etaAt, o.deliveredAt, o.driverName, o.truckReg]);
      });
      audit(actor, 'export csv', rows.length - 1 + ' orders');
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="orders.csv"', 'Cache-Control': 'no-store' });
      return res.end('\ufeff' + csv(rows));
    }
    if ((mm = p.match(/^\/api\/admin\/orders\/([\w-]+)$/))) {
      var o = db.orders.find(function (x) { return x.id === mm[1]; });
      if (!o) return json(res, 404, { error: 'Order not found' });
      if (m === 'DELETE') {
        db.orders = db.orders.filter(function (x) { return x !== o; }); audit(actor, 'delete order', o.id); return json(res, 200, { ok: true });
      }
      if (m === 'PATCH') {
        var routeChanged = false, changes = [];
        function setStr(k, max, target) { if (k in body) { var nv = str(body[k], max); if ((target || o)[k] !== nv) { (target || o)[k] = nv; changes.push(k); } } }
        if ('service' in body && SERVICES.indexOf(body.service) >= 0) { o.service = body.service; changes.push('service'); }
        if ('fromCity' in body && validCity(body.fromCity) && body.fromCity !== o.from.city) { o.from.city = body.fromCity; routeChanged = true; changes.push('from'); }
        if ('toCity' in body && validCity(body.toCity) && body.toCity !== o.to.city) { o.to.city = body.toCity; routeChanged = true; changes.push('to'); }
        if (o.from.city === o.to.city) return json(res, 400, { error: 'Collection and delivery cities must differ.' });
        if ('fromAddress' in body) o.from.address = str(body.fromAddress, 200);
        if ('toAddress' in body) o.to.address = str(body.toAddress, 200);
        if ('vehicleDescription' in body) o.vehicle.description = str(body.vehicleDescription, 100) || o.vehicle.description;
        if ('vehicleReg' in body) o.vehicle.reg = str(body.vehicleReg, 20).toUpperCase();
        if ('runner' in body) o.vehicle.runner = !!body.runner;
        if ('vehicleCount' in body) o.vehicleCount = clamp(parseInt(body.vehicleCount, 10) || 1, 1, 100);
        if ('customerName' in body) o.customer.name = str(body.customerName, 80) || o.customer.name;
        if ('customerPhone' in body) { var cp = str(body.customerPhone, 20); if (cp && !isPhone(cp)) return json(res, 400, { error: 'Customer phone must contain digits only.' }); o.customer.phone = cp; }
        if ('driverPhone' in body) { var dp = str(body.driverPhone, 20); if (dp && !isPhone(dp)) return json(res, 400, { error: 'Driver phone must contain digits only.' }); }
        if ('collectionDate' in body) o.collectionDate = /^\d{4}-\d{2}-\d{2}$/.test(body.collectionDate) ? body.collectionDate : '';
        if ('price' in body) { var pr = body.price === '' || body.price == null ? null : Math.max(0, Math.round(+body.price)); o.price = isFinite(pr) ? pr : o.price; changes.push('price'); }
        setStr('driverName', 80); setStr('driverPhone', 20); setStr('truckReg', 20); setStr('adminNotes', 1000);
        if (routeChanged) { o.distanceKm = routeKm(o.from.city, o.to.city); if (o.shippedAt && !('etaAt' in body)) o.etaAt = etaFrom(o.shippedAt, o.distanceKm); }
        ['shippedAt', 'etaAt'].forEach(function (k) {
          if (k in body) { var d = body[k] ? new Date(body[k]) : null; if (d && !isNaN(d)) { o[k] = d.toISOString(); changes.push(k); } else if (!body[k]) { o[k] = null; } }
        });
        if ('status' in body && STATUSES.indexOf(body.status) >= 0) applyStatus(o, body.status, actor);
        if (body.lat != null && body.lng != null && body.lat !== '' && body.lng !== '') {
          var la = +body.lat, ln = +body.lng;
          if (isFinite(la) && isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) { o.lastPing = { lat: la, lng: ln, speed: null, at: nowIso(), manual: true }; changes.push('location'); }
        }
        if (body.note) { addEvent(o, str(body.note, 300), actor, body.noteVisible !== false); changes.push('timeline note'); }
        o.updatedAt = nowIso();
        audit(actor, 'edit order ' + o.id, changes.join(', ') || 'saved');
        return json(res, 200, { order: adminOrder(o) });
      }
    }
    if (p === '/api/admin/users' && m === 'GET') {
      return json(res, 200, { users: db.users.filter(function (x) { return x.role === 'customer'; }).map(function (x) {
        return { id: x.id, name: x.name, email: x.email, phone: x.phone || '', google: !!x.googleId, disabled: !!x.disabled, createdAt: x.createdAt,
          orders: db.orders.filter(function (o) { return o.userId === x.id; }).length };
      }).reverse() });
    }
    if ((mm = p.match(/^\/api\/admin\/users\/(\w+)$/)) && m === 'PATCH') {
      var tu = db.users.find(function (x) { return x.id === mm[1] && x.role === 'customer'; });
      if (!tu) return json(res, 404, { error: 'User not found' });
      tu.disabled = !!body.disabled;
      if (tu.disabled) db.sessions = db.sessions.filter(function (s) { return s.uid !== tu.id; });
      audit(actor, (tu.disabled ? 'disable' : 'enable') + ' user', tu.email); return json(res, 200, { ok: true });
    }
    if (p === '/api/admin/settings' && m === 'GET') {
      return json(res, 200, { googleId: (db.settings && db.settings.googleId) || '', googleSecretSet: !!(db.settings && db.settings.googleSecret),
        googleActive: !!(gId() && gSecret()), fromEnv: !!process.env.GOOGLE_CLIENT_ID, redirectUri: baseUrl(req) + '/auth/google/callback', directLink: baseUrl(req) + '/auth/google' });
    }
    if (p === '/api/admin/settings' && m === 'POST') {
      var gi = str(body.googleId, 200), gs = str(body.googleSecret, 200);
      if (gi && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(gi)) return json(res, 400, { error: 'Client ID should end with .apps.googleusercontent.com' });
      db.settings = db.settings || {};
      db.settings.googleId = gi; if (gs) db.settings.googleSecret = gs; if (!gi) db.settings.googleSecret = '';
      audit(actor, 'updated Google sign-in settings', gi ? 'enabled' : 'cleared'); save();
      return json(res, 200, { ok: true, googleActive: !!(gId() && gSecret()) });
    }
    if (p === '/api/admin/audit' && m === 'GET') return json(res, 200, { audit: db.audit.slice(-300).reverse() });
    if (p === '/api/admin/password' && m === 'POST') {
      var okc = await verifyPassword(String(body.current || ''), user.pass);
      if (!okc) return json(res, 403, { error: 'Current password is incorrect.' });
      if (typeof body.next !== 'string' || body.next.length < 14 || !/[a-z]/.test(body.next) || !/[A-Z]/.test(body.next) || !/\d/.test(body.next) || !/[^A-Za-z0-9]/.test(body.next))
        return json(res, 400, { error: 'New password must be 14+ characters with upper, lower, number and symbol.' });
      user.pass = await hashPassword(body.next);
      db.sessions = db.sessions.filter(function (s) { return s.uid !== user.id || s === sess.session; });
      audit(actor, 'changed password', ''); return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Not found' });
  }

  /* ===== CUSTOMER API ===== */
  if (user.role !== 'customer') return json(res, 403, { error: 'Use the customer account for this.' });

  if (p === '/api/cities' && m === 'GET') return json(res, 200, { cities: CITIES, services: SERVICES, kmFactor: ROAD_FACTOR, avgKmh: AVG_KMH });

  if (p === '/api/profile' && m === 'PATCH') {
    if ('name' in body && isName(str(body.name, 80))) user.name = str(body.name, 80);
    if ('phone' in body) { var ph = str(body.phone, 20); if (ph && !isPhone(ph)) return json(res, 400, { error: 'Invalid phone number' }); user.phone = ph; }
    save(); return json(res, 200, { user: customerView(user) });
  }

  if (p === '/api/orders' && m === 'POST') {
    if (limited('order:' + user.id, 10, 36e5)) return json(res, 429, { error: 'Too many orders in a short time. Please call us on 060 270 3958.' });
    hit('order:' + user.id);
    var from = validCity(body.fromCity), to = validCity(body.toCity), svc = SERVICES.indexOf(body.service) >= 0 ? body.service : null;
    var cname = str(body.name, 80) || user.name, cphone = str(body.phone, 20);
    var vd = str(body.vehicleDescription, 100);
    if (body.vehicleCount != null && body.vehicleCount !== '' && !/^\d{1,3}$/.test(String(body.vehicleCount))) return json(res, 400, { error: 'Number of vehicles must be a whole number.' });
    if (!from || !to) return json(res, 400, { error: 'Please choose collection and delivery cities from the list.' });
    if (from === to) return json(res, 400, { error: 'Collection and delivery cities must be different.' });
    if (!svc) return json(res, 400, { error: 'Please choose a service.' });
    if (!isName(cname)) return json(res, 400, { error: 'Name must contain letters only.' });
    if (!isPhone(cphone)) return json(res, 400, { error: 'Phone number must contain digits only, e.g. 072 123 4567.' });
    if (vd.length < 2) return json(res, 400, { error: 'Please describe the vehicle (make, model, year).' });
    var cd = /^\d{4}-\d{2}-\d{2}$/.test(body.collectionDate || '') ? body.collectionDate : '';
    var ord = {
      id: newOrderId(), userId: user.id, status: 'pending', service: svc,
      customer: { name: cname, phone: cphone, email: user.email },
      vehicle: { description: vd, reg: str(body.vehicleReg, 20).toUpperCase(), runner: body.runner !== false },
      vehicleCount: clamp(parseInt(body.vehicleCount, 10) || 1, 1, 100),
      from: { city: from, address: str(body.fromAddress, 200) }, to: { city: to, address: str(body.toAddress, 200) },
      distanceKm: routeKm(from, to), collectionDate: cd, notes: str(body.notes, 600), price: null,
      createdAt: nowIso(), updatedAt: nowIso(), driverToken: rid(18), events: [], adminNotes: ''
    };
    addEvent(ord, 'Order placed — our team will confirm your booking and price shortly.', 'customer');
    db.orders.push(ord); audit(user.email, 'new order', ord.id);
    if (!user.phone) user.phone = cphone;
    save();
    return json(res, 201, { order: publicOrder(ord) });
  }
  if (p === '/api/orders' && m === 'GET') {
    return json(res, 200, { orders: db.orders.filter(function (o) { return o.userId === user.id; }).reverse().map(publicOrder) });
  }
  if ((mm = p.match(/^\/api\/orders\/([\w-]+)(\/cancel)?$/))) {
    var mo = db.orders.find(function (x) { return x.id === mm[1] && x.userId === user.id; });
    if (!mo) return json(res, 404, { error: 'Order not found' });
    if (!mm[2] && m === 'GET') return json(res, 200, { order: publicOrder(mo) });
    if (mm[2] && m === 'POST') {
      if (mo.status !== 'pending' && mo.status !== 'confirmed') return json(res, 409, { error: 'This order can no longer be cancelled online. Please call 060 270 3958.' });
      applyStatus(mo, 'cancelled', 'customer'); audit(user.email, 'cancel order', mo.id); save();
      return json(res, 200, { order: publicOrder(mo) });
    }
  }
  return json(res, 404, { error: 'Not found' });
}

/* ---------- static files ---------- */
const OPEN_FILES = new Set(['/login.html', '/signup.html', '/styles.css', '/auth.js', '/validate.js', '/logo-k.png', '/logo-full.jpg', '/favicon.png', '/driver.html', '/driver.js']);
function serveFile(req, res, file, noCache) {
  fs.readFile(file, function (err, buf) {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    var ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': noCache || ext === '.html' ? 'no-store' : 'private, max-age=300' });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

const server = http.createServer(async function (req, res) {
  secHeaders(req, res);
  var url;
  try { url = new URL(req.url, 'http://x'); } catch (e) { res.writeHead(400); return res.end(); }
  var p;
  try { p = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end(); }

  try {
    if (p.indexOf('/api/') === 0) return await api(req, res, url);
    if (p === '/auth/google') return await googleStart(req, res, url);
    if (p === '/auth/google/callback') return await googleCallback(req, res, url);
    if (p === '/logout') { endSession(req, res); return redirect(res, '/login.html'); }

    var s = getSession(req);

    /* hidden admin portal — exact path only, no links anywhere */
    if (ADMIN_PATH.length > 8 && (p === ADMIN_PATH || p === ADMIN_PATH + '/')) {
      var page = fs.readFileSync(path.join(ADMIN_DIR, 'admin.html'), 'utf8').replace(/__ADMIN_PATH__/g, ADMIN_PATH);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
      return res.end(page);
    }
    if (ADMIN_PATH.length > 8 && p === ADMIN_PATH + '/app.js') return serveFile(req, res, path.join(ADMIN_DIR, 'admin.js'), true);

    if (p === '/') p = '/index.html';
    if (!/^\/[\w.\- %()]+$/.test(p) || p.indexOf('..') >= 0) {
      if (!s) return redirect(res, '/login.html');
      res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found');
    }
    var customerSession = s && s.user.role === 'customer';
    if ((p === '/login.html' || p === '/signup.html') && customerSession) return redirect(res, '/index.html');
    if (!OPEN_FILES.has(p) && !customerSession) {
      if (/\.html$/.test(p)) return redirect(res, '/login.html?next=' + encodeURIComponent(p + url.search));
      return redirect(res, '/login.html');
    }
    var file = path.join(PUBLIC, p);
    if (file.indexOf(PUBLIC + path.sep) !== 0) { res.writeHead(403); return res.end(); }
    return serveFile(req, res, file);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, e.message === 'bad json' ? 400 : e.message === 'too large' ? 413 : 500, { error: 'Request failed' });
  }
});

server.listen(PORT, function () {
  console.log('KonkeOkuhle Solutions running on http://localhost:' + PORT);
  if (!gId()) console.log('(Google sign-in not configured — see SETUP.md)');
});
