'use strict';
/*
 * Generates a brand-new strong admin username, password and hidden portal URL.
 * Only the scrypt HASH is written to config/admin.seed.json — the plaintext is printed ONCE here.
 *
 *   node scripts/new-admin.js
 *
 * To rotate credentials on an existing install, delete the admin user from data/db.json
 * (or delete data/db.json on a fresh install) and restart the server.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function pick(chars, n) {
  var out = '';
  while (out.length < n) { var b = crypto.randomBytes(1)[0]; if (b < 256 - (256 % chars.length)) out += chars[b % chars.length]; }
  return out;
}
const LOWER = 'abcdefghijkmnpqrstuvwxyz', UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ', DIGIT = '23456789', SYM = '!@#$%^&*-_=+?';
function shuffle(s) {
  var a = s.split('');
  for (var i = a.length - 1; i > 0; i--) { var j = crypto.randomInt(i + 1); var t = a[i]; a[i] = a[j]; a[j] = t; }
  return a.join('');
}
const username = 'KL-' + pick(UPPER + DIGIT, 4) + '-' + pick(LOWER + UPPER + DIGIT, 8);
const password = shuffle(pick(LOWER, 7) + pick(UPPER, 6) + pick(DIGIT, 5) + pick(SYM, 4) + pick(LOWER + UPPER + DIGIT, 6)); // 28 chars
const adminPath = 'ops-' + pick(LOWER + DIGIT, 20);

const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password, salt, 64);
fs.mkdirSync(path.join(__dirname, '..', 'config'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'config', 'admin.seed.json'),
  JSON.stringify({ username: username, salt: salt.toString('hex'), hash: hash.toString('hex'), adminPath: adminPath }, null, 2));

console.log('\n=== KONKEOKUHLE SOLUTIONS — ADMIN CREDENTIALS (shown once, store them safely) ===');
console.log('Admin URL path : /' + adminPath);
console.log('Username       : ' + username);
console.log('Password       : ' + password);
console.log('=================================================================================\n');
