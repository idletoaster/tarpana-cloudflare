# Tarpana Restriction Calendar

A PWA that finds the dates on which **sesame (tila) tarpana should be avoided**, using
Drik Ganita Panchang (tithi + nakshatra at sunrise).

Live site: **https://tarpana-cloudflare.pages.dev**

---

## What it does

1. You enter a **city** (plus optional birth month/day, Janma Nakshatra and Janma Tithi).
2. The app geocodes the city (Open-Meteo geocoding API) and computes the **tithi** and
   **nakshatra at sunrise** for every day in the selected lookahead window.
3. A day is flagged as restricted when it is:
   - **Sunday + Saptami Tithi**
   - **Friday + Nanda Tithi** (Pratipada / Shashthi / Ekadashi)
   - **Sunday + Bharani / Krittika / Magha** Nakshatra
   - your **Gregorian birthday** (optional)
   - your **Janma Nakshatra / Janma Tithi** (optional)
4. You get a results table with a "Drik Panchang ↗" verification link per date, plus:
   - a **live auto-sync feed URL** (`/calendar.ics`) for Google Calendar / Apple Calendar
   - a **one-time `.ics` download**

## Architecture (100% Cloudflare Pages compatible)

| File | Role |
|---|---|
| `index.html` | the page (no inline JavaScript — it loads `app.js`) |
| `app.js` | client logic: geocoding, panchang maths, table, ICS download |
| `_worker.js` | Cloudflare Pages Worker (advanced mode) serving `/calendar.ics` |
| `sw.js` | service worker (network-first, offline fallback) |
| `manifest.json`, `icon.svg` | PWA manifest and icon |

**No build step, no npm dependencies, no third-party runtime dependency.**
`app.js` and `_worker.js` implement the *same* panchang maths, so the table on the page and
the subscribed calendar feed always agree.

## Local development (same runtime as production)

```bash
npx wrangler pages dev . --port 8788
# → http://127.0.0.1:8788
```

`wrangler pages dev` runs the code in **workerd**, the exact engine Cloudflare Pages uses in
production, including the `_worker.js` advanced-mode Worker.

## Accuracy note

The sunrise Julian Day must subtract the longitude correction **exactly once**
(`jd0` already contains `- lon / 360`, so `Jstar` must not subtract it again).
Subtracting it twice puts sunrise ~5 h early and shifts the tithi by one step on roughly a
third of all days — which would silently change which dates get flagged.

The implementation was validated against NASA JPL's `astronomy-engine` and against
Drik Panchang's own day panchang pages (e.g. New Delhi, 2026‑09‑04 → Krishna Ashtami /
Rohini, which the code reproduces).
