# KonkeOkuhle Solutions — setup

## Run it
```
node server.js          # needs Node 18+, no npm install required
```
Open http://localhost:3000 — you'll be sent to the login page. Every page is locked until you sign in.

## Google sign-in (direct link: `/auth/google`)
**Easiest:** sign in to the admin portal → **Google sign-in** tab → follow the 4 steps shown there and paste the Client ID/secret. No files to edit.

Or via `.env`:
1. Go to https://console.cloud.google.com → create a project → **APIs & Services → OAuth consent screen** (External) → fill in app name/email.
2. **Credentials → Create credentials → OAuth client ID → Web application.**
3. Add **Authorised redirect URI**: `https://YOUR-DOMAIN/auth/google/callback` (and `http://localhost:3000/auth/google/callback` for testing).
4. Copy the Client ID and Secret into `.env` (copy `.env.example`) and set `BASE_URL` to your public address. Restart.

The "Continue with Google" buttons and the direct link `https://YOUR-DOMAIN/auth/google` then work.

## Admin portal
* Not linked anywhere on the site. Open the secret path you were given, e.g. `https://YOUR-DOMAIN/<secret-path>`.
* Only a password **hash** is stored (`config/admin.seed.json`). Generate fresh credentials any time:
  `node scripts/new-admin.js` (then delete `data/db.json`'s admin user, or the whole `data/` folder on a new install, and restart).
* Sign-up can never create an admin; the customer login rejects admin credentials.
* 5 wrong attempts → 15-minute lock-out; admin sessions expire after 2 h idle. Change the password inside the portal.

## Live tracking
* Admin sets an order to **In transit** → shipped time + ETA are recorded.
* Until the driver shares GPS, customers see an *estimated* position along the route.
* In the order editor, copy the **driver link** and send it to the driver. When they tap *Start sharing* (needs HTTPS in production),
  the customer sees the **live GPS** position, km remaining, and how far ahead/behind schedule the vehicle is.

## Deploying
Any Node host (Render, Railway, a VPS…): set the env vars above, `TRUST_PROXY=1`, `BASE_URL=https://…`, and keep the `data/` folder on a persistent disk (it holds users and orders).
