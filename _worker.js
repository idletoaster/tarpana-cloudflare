/* =============================================================================
 * Tarpana Calendar — Cloudflare Pages Worker (advanced mode)
 *
 * Serves the two calendar feeds:
 *   /calendar.ics    — the days on which sesame tarpana is not recommended
 *   /auspicious.ics  — the special days of the vedic calendar
 *
 * All the panchang maths lives in js/astro-core.js, the very same module the
 * browser app imports, so the table on the page and the subscribed feeds
 * always produce identical dates.
 * ========================================================================== */

import {
  dayFeatures,
  restrictedReasons,
  auspiciousReasons,
  janmaBirthdays,
  buildContext,
  tzOffsetSeconds
} from "./js/astro-core.js";

const GEOCODE_API = "https://geocoding-api.open-meteo.com/v1/search";
const DRIP_PANCHANG = "https://www.drikpanchang.com/panchang/day-panchang.html?date=";

const REGION_ALIASES = {
  "uk": "united kingdom", "gb": "united kingdom", "great britain": "united kingdom",
  "usa": "united states", "us": "united states", "u.s.": "united states",
  "uae": "united emirates", "nz": "new zealand", "nl": "netherlands"
};

const pad2 = (n) => String(n).padStart(2, "0");

/* ---------------------------------------------------------------------------
 * Geocoding
 * ------------------------------------------------------------------------ */
/* Remember the answer for a while: a calendar client polls the feed often
   and the lookup does not change. */
const geoCache = new Map();
const ctxCache = new Map();

async function geocodeCity(city) {
  const clean = (city || "").trim();
  if (!clean) return null;
  if (geoCache.has(clean)) return geoCache.get(clean);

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

  const loc = {
    address: [best.name, best.admin1, best.country].filter(Boolean).join(", "),
    lat: best.latitude,
    lon: best.longitude,
    tz: best.timezone || "UTC",
    /* the geocoding service has no offset field - derive it from the zone */
    offset: tzOffsetSeconds(best.timezone || "UTC")
  };
  geoCache.set(clean, loc);
  return loc;
}

/* ---------------------------------------------------------------------------
 * The days of the two calendars
 * ------------------------------------------------------------------------ */
function calculateDays(loc, { days = 365, useBday = true, month = 1, day = 1, janma = null }) {
  const nowStr = new Date().toLocaleDateString("en-CA", { timeZone: loc.tz });
  const [startY, startM, startD] = nowStr.split("-").map(Number);
  const baseUTC = Date.UTC(startY, startM - 1, startD);
  const tz = loc.offset / 3600;

  /* the vedic birthday days of every year the feed covers */
  const janmaDays = {};
  if (janma) {
    for (let y = startY; y <= startY + 1; y++) {
      for (const b of janmaBirthdays(y, janma, loc.lat, loc.lon, tz)) janmaDays[b.iso] = b;
    }
  }

  const restricted = [];
  const auspicious = [];

  /* The month tables are expensive - build them once for the whole window
     and keep them for the next poll of the same feed. */
  const ctxKey = [baseUTC, days, tz, loc.lat, loc.lon].join("|");
  if (!ctxCache.has(ctxKey)) {
    ctxCache.set(ctxKey, buildContext(baseUTC / 86400000 + 2440587.5,
      (baseUTC + days * 86400000) / 86400000 + 2440587.5, tz, loc.lat, loc.lon));
  }
  const ctx = ctxCache.get(ctxKey);

  for (let i = 0; i <= days; i++) {
    const dt = new Date(baseUTC + i * 86400000);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();

    const f = dayFeatures(y, m, d, loc.lat, loc.lon, tz, { ctx });
    const rReasons = restrictedReasons(f, {
      useBday, month, day,
      janma: janma ? { ...janma, days: janmaDays } : null
    });
    const aReasons = auspiciousReasons(f);

    const row = {
      date: f.date,
      tithi: f.tithi,
      nakshatra: f.nakshatra,
      masa: f.masa,
      yoga: f.yoga,
      /* the vedic date, e.g. "Margashirsha Shukla Ashtami" */
      vedicDate: f.vedicDate,
      /* Drik Panchang expects DD/MM/YYYY. */
      url: `${DRIP_PANCHANG}${pad2(d)}/${pad2(m)}/${y}`
    };
    if (rReasons.length) restricted.push({ ...row, reason: rReasons.join(" & ") });
    if (aReasons.length) auspicious.push({ ...row, reason: aReasons.join(" & ") });
  }

  return { restricted, auspicious };
}

function buildIcsContent(rows, cityLabel, kind) {
  const isRestricted = kind === "restricted";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tarpana Restriction Calendar//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:" + (isRestricted ? "Tarpana Restricted Dates" : "Tarpana Auspicious Days")
  ];
  for (const r of rows) {
    const dtStart = r.date.replace(/-/g, "");
    const nextDay = new Date(Date.parse(r.date + "T00:00:00Z") + 86400000).toISOString().slice(0, 10).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:tarpana-${dtStart}-${isRestricted ? "r" : "a"}@tarpana-calendar`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${nextDay}`,
      `SUMMARY:${isRestricted ? "Avoid Sesame Tarpana" : "Good for Tarpana"} - ${r.vedicDate || r.tithi}`,
      `DESCRIPTION:${isRestricted ? "Reason: " + r.reason + "\\n" : "Reason: " + r.reason + "\\n"}${isRestricted ? "Use plain water + akshatas instead.\\n" : ""}Location: ${cityLabel}\\nVedic date: ${r.vedicDate || ""}\\nTithi: ${r.tithi}\\nNakshatra: ${r.nakshatra}` +
        `\\nMasa: ${r.masa}\\nYoga: ${r.yoga}` +
        `\\nVerify: ${r.url}`,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/calendar.ics" || url.pathname === "/calendar" ||
        url.pathname === "/auspicious.ics" || url.pathname === "/auspicious") {
      const city = url.searchParams.get("city") || "Irvine, CA, USA";
      const days = Math.min(Math.max(parseInt(url.searchParams.get("days") || "365", 10) || 365, 1), 730);
      const useBday = url.searchParams.get("use_bday") !== "false";
      const month = parseInt(url.searchParams.get("month") || "0", 10) || 0;
      const day = parseInt(url.searchParams.get("day") || "1", 10) || 1;

      /* The vedic birthday: only the derived values (masa + tithi index)
         travel in the URL - never the date or place of birth. */
      let janma = null;
      const jmMasa = url.searchParams.get("jm_masa");
      const jmTithi = parseInt(url.searchParams.get("jm_tithi") || "", 10);
      if (jmMasa && !isNaN(jmTithi) && jmTithi >= 0 && jmTithi <= 29) {
        janma = { masa: jmMasa, tithiIdx: jmTithi };
      }

      try {
        const loc = await geocodeCity(city);
        if (!loc) {
          return new Response("Invalid or unknown city: " + city, {
            status: 400,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        }

        const { restricted, auspicious } = calculateDays(loc, { days, useBday, month, day, janma });
        const isRestricted = url.pathname === "/calendar.ics" || url.pathname === "/calendar";
        const rows = isRestricted ? restricted : auspicious;
        const ics = buildIcsContent(rows, loc.address, isRestricted ? "restricted" : "auspicious");

        return new Response(ics, {
          headers: {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": `inline; filename="tarpana_${isRestricted ? "restricted" : "auspicious"}.ics"`,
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
