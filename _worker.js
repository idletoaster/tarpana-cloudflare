/* =============================================================================
 * Tarpana Restriction Calendar — Cloudflare Pages Worker (advanced mode)
 *
 * Serves the auto-sync calendar feed at /calendar.ics. The panchang maths
 * here is intentionally identical to app.js so that the table on the page and
 * the subscribed calendar feed always produce the same dates.
 *
 * NOTE: the sunrise Julian Day must subtract the longitude correction
 * exactly once. Subtracting it twice puts sunrise ~5h early and shifts the
 * tithi by one step on roughly a third of all days.
 * ========================================================================== */

const TITHIS = [
  "Shukla Pratipada", "Shukla Dwitiya", "Shukla Tritiya", "Shukla Chaturthi",
  "Shukla Panchami", "Shukla Shashthi", "Shukla Saptami", "Shukla Ashtami",
  "Shukla Navami", "Shukla Dashami", "Shukla Ekadashi", "Shukla Dwadashi",
  "Shukla Trayodashi", "Shukla Chaturdashi", "Purnima",
  "Krishna Pratipada", "Krishna Dwitiya", "Krishna Tritiya", "Krishna Chaturthi",
  "Krishna Panchami", "Krishna Shashthi", "Krishna Saptami", "Krishna Ashtami",
  "Krishna Navami", "Krishna Dashami", "Krishna Ekadashi", "Krishna Dwadashi",
  "Krishna Trayodashi", "Krishna Chaturdashi", "Amavasya"
];

const NAKSHATRAS = [
  "Ashwini", "Bharani", "Krittika", "Rohini", "Mrigashira", "Ardra",
  "Punarvasu", "Pushya", "Ashlesha", "Magha", "Purva Phalguni", "Uttara Phalguni",
  "Hasta", "Chitra", "Swati", "Vishakha", "Anuradha", "Jyeshtha",
  "Mula", "Purva Ashadha", "Uttara Ashadha", "Shravana", "Dhanishta",
  "Shatabhisha", "Purva Bhadrapada", "Uttara Bhadrapada", "Revati"
];

const RAD = Math.PI / 180;
const GEOCODE_API = "https://geocoding-api.open-meteo.com/v1/search";
const DRIP_PANCHANG = "https://www.drikpanchang.com/panchang/day-panchang.html?date=";

const REGION_ALIASES = {
  "uk": "united kingdom", "gb": "united kingdom", "great britain": "united kingdom",
  "usa": "united states", "us": "united states", "u.s.": "united states",
  "uae": "united emirates", "nz": "new zealand", "nl": "netherlands"
};

const norm360 = (deg) => ((deg % 360) + 360) % 360;
const pad2 = (n) => String(n).padStart(2, "0");

/* ---------------------------------------------------------------------------
 * Geocoding
 * ------------------------------------------------------------------------ */
async function geocodeCity(city) {
  const clean = (city || "").trim();
  if (!clean) return null;

  const parts = clean.split(",").map((s) => s.trim()).filter(Boolean);
  const name = parts[0];
  const regionTokens = parts.slice(1).join(" ").toLowerCase().split(/\s+/).filter(Boolean);

  const url = `${GEOCODE_API}?name=${encodeURIComponent(name)}&count=10&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data.results || !data.results.length) return null;

  let best = data.results[0];
  let bestScore = -1;
  for (const it of data.results) {
    let score = 0;
    const itName = (it.name || "").toLowerCase();
    const admin = (it.admin1 || "").toLowerCase();
    const country = (it.country || "").toLowerCase();
    if (itName === name.toLowerCase()) score += 5;
    for (const tok of regionTokens) {
      const full = REGION_ALIASES[tok] || tok;
      if (admin && (admin === full || admin.indexOf(full) === 0)) score += 3;
      if (country && (country === full || country.indexOf(full) === 0)) score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      best = it;
    }
  }

  return {
    address: [best.name, best.admin1, best.country].filter(Boolean).join(", "),
    lat: best.latitude,
    lon: best.longitude,
    tz: best.timezone || "UTC"
  };
}

/* ---------------------------------------------------------------------------
 * Panchang
 * ------------------------------------------------------------------------ */
function getPanchang(y, m, d, lat, lon) {
  if (m <= 2) { y -= 1; m += 12; }

  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);

  /* Julian day at 00:00 UT, corrected once for longitude. */
  const jd0 = Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) +
    d + 0.5 + B - 1524.5 - lon / 360;
  const Jstar = jd0 - 2451545.0 + 0.0008;

  /* Solar longitude -> sunrise Julian day. */
  const M0 = norm360(357.5291 + 0.98560028 * Jstar);
  const lam = norm360(M0 + 1.9148 * Math.sin(M0 * RAD) + 0.02 * Math.sin(2 * M0 * RAD) + 282.9372);
  const Jtr = 2451545.0 + Jstar + 0.0053 * Math.sin(M0 * RAD) - 0.0069 * Math.sin(2 * lam * RAD);
  const sinD = Math.sin(lam * RAD) * Math.sin(23.4397 * RAD);
  const cosO = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinD) /
    (Math.cos(lat * RAD) * Math.cos(Math.asin(sinD)));
  const jd = (cosO < -1 || cosO > 1) ? jd0 - 0.25 : Jtr - (Math.acos(cosO) / RAD) / 360;

  /* Sidereal longitudes at sunrise. */
  const T = (jd - 2451545.0) / 36525.0;
  const M = norm360(357.52911 + 35999.05029 * T);
  const sun = norm360(280.46646 + 36000.76983 * T +
    (1.914602 - 0.004817 * T) * Math.sin(M * RAD) + 0.019993 * Math.sin(2 * M * RAD));
  const Lp = norm360(218.3164477 + 481267.88123421 * T);
  const D = norm360(297.8501921 + 445267.1114034 * T);
  const Mp = norm360(134.9633964 + 477198.8675055 * T);
  const F = norm360(93.2720950 + 483202.0175233 * T);
  const dL = 6.288774 * Math.sin(Mp * RAD) +
    1.274027 * Math.sin((2 * D - Mp) * RAD) +
    0.658314 * Math.sin(2 * D * RAD) +
    0.213618 * Math.sin(2 * Mp * RAD) -
    0.185116 * Math.sin(M * RAD) -
    0.114332 * Math.sin(2 * F * RAD);
  const ayan = 23.853056 + (50.290966 / 3600) * (jd - 2451545.0) / 365.25;

  const sSid = norm360(sun - ayan);
  const mSid = norm360(Lp + dL - ayan);
  const tIdx = Math.floor(norm360(mSid - sSid) / 12.0);

  return {
    tithi: TITHIS[tIdx],
    tNum: (tIdx % 15) + 1,
    nak: NAKSHATRAS[Math.floor(mSid / (360.0 / 27.0))]
  };
}

function calculateRestrictedDates(loc, { days = 365, useBday = true, month = 1, day = 1, nak = "None", tithi = "None" }) {
  /* NOTE: `nak` and `tithi` (Janma Nakshatra / Janma Tithi) are accepted for
     backwards compatibility with older feed URLs, but they are NOT applied.
     The source (vedicastrologer.org/tarpana) lists only four restrictions:
       1. a Sunday that has saptami tithi (7th tithi of the lunar fortnight)
       2. a Friday that has a nanda tithi (1st, 6th or 11th tithi)
       3. a Sunday with the Moon in Bharani, Krittika or Magha nakshatra
       4. one's own birthday
     It never mentions the Janma Nakshatra or Janma Tithi, so those filters
     were our own extension and have been switched off. Re-enable the two
     lines marked "Janma" below if they are ever wanted again. */
  const nowStr = new Date().toLocaleDateString("en-CA", { timeZone: loc.tz });
  const [startY, startM, startD] = nowStr.split("-").map(Number);
  const baseUTC = Date.UTC(startY, startM - 1, startD);
  const rows = [];

  for (let i = 0; i <= days; i++) {
    const dt = new Date(baseUTC + i * 86400000);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    const weekday = dt.getUTCDay();
    const p = getPanchang(y, m, d, loc.lat, loc.lon);
    const reasons = [];

    if (weekday === 0 && p.tNum === 7) reasons.push("Sunday + Saptami Tithi");
    if (weekday === 5 && [1, 6, 11].includes(p.tNum)) reasons.push(`Friday + Nanda Tithi (${p.tithi})`);
    if (weekday === 0 && ["Bharani", "Krittika", "Magha"].includes(p.nak)) reasons.push(`Sunday + ${p.nak} Nakshatra`);
    if (useBday && m === month && d === day) reasons.push("Gregorian Birthday");
    /* Janma (disabled - not part of the source rules):
    if (nak !== "None" && p.nak === nak) reasons.push(`Janma Nakshatra (${nak})`);
    if (tithi !== "None" && p.tithi === tithi) reasons.push(`Janma Tithi (${tithi})`);
    */

    if (reasons.length > 0) {
      rows.push({
        date: `${y}-${pad2(m)}-${pad2(d)}`,
        tithi: p.tithi,
        nakshatra: p.nak,
        reason: reasons.join(" & "),
        /* Drik Panchang expects DD/MM/YYYY (verified: ?date=12/04/2026
           opens 12 April, ?date=04/12/2026 opens 4 December). */
        url: `${DRIP_PANCHANG}${pad2(d)}/${pad2(m)}/${y}`
      });
    }
  }
  return rows;
}

function buildIcsContent(rows, cityLabel) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tarpana Restriction Calendar//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Tarpana Restricted Dates"
  ];
  for (const r of rows) {
    const dtStart = r.date.replace(/-/g, "");
    const nextDay = new Date(Date.parse(r.date + "T00:00:00Z") + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:tarpana-${dtStart}@tarpana-calendar`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${nextDay}`,
      `SUMMARY:Avoid Sesame Tarpana (${r.reason})`,
      `DESCRIPTION:Location: ${cityLabel}\\nTithi: ${r.tithi}\\nNakshatra: ${r.nakshatra}\\nUse plain water + akshatas instead.\\nVerify: ${r.url}`,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/calendar.ics" || url.pathname === "/calendar") {
      const city = url.searchParams.get("city") || "Irvine, CA, USA";
      const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "365", 10) || 365, 1), 730);
      const useBday = url.searchParams.get("use_bday") !== "false";
      const month = parseInt(url.searchParams.get("month") || "0", 10) || 0;
      const day = parseInt(url.searchParams.get("day") || "1", 10) || 1;
      const nak = url.searchParams.get("nak") || "None";
      const tithi = url.searchParams.get("tithi") || "None";

      try {
        const loc = await geocodeCity(city);
        if (!loc) {
          return new Response("Invalid or unknown city: " + city, {
            status: 400,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        }

        const rows = calculateRestrictedDates(loc, { days, useBday, month, day, nak, tithi });
        const ics = buildIcsContent(rows, loc.address);

        return new Response(ics, {
          headers: {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'inline; filename="tarpana_restricted.ics"',
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*"
          }
        });
      } catch (err) {
        return new Response("Calendar feed error: " + (err && err.message ? err.message : String(err)), {
          status: 502,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
