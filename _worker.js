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
const norm360 = (deg) => ((deg % 360) + 360) % 360;

async function geocodeCity(city) {
  const url = `https://open-meteo.com{encodeURIComponent(city)}&count=1&language=en&format=json`;
  const res = await fetch(url);
  const data = await res.json();
  if (!data.results || data.results.length === 0) return null;
  const r = data.results[0];
  const label = [r.name, r.admin1, r.country].filter(Boolean).join(", ");
  return { address: label, lat: r.latitude, lon: r.longitude, tz: r.timezone || "UTC" };
}

function toJulianDay(year, month, day, utHour = 0) {
  if (month <= 2) { year -= 1; month += 12; }
  const A = Math.floor(year / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + day + utHour / 24 + B - 1524.5;
}

function getSunriseJD(year, month, day, lat, lon) {
  const jd0 = toJulianDay(year, month, day, 12) - lon / 360;
  const n = jd0 - 2451545.0 + 0.0008;
  const Jstar = n - lon / 360;
  const M = norm360(357.5291 + 0.98560028 * Jstar);
  const C = 1.9148 * Math.sin(M * RAD) + 0.0200 * Math.sin(2 * M * RAD) + 0.0003 * Math.sin(3 * M * RAD);
  const lambda = norm360(M + C + 180 + 102.9372);
  const Jtransit = 2451545.0 + Jstar + 0.0053 * Math.sin(M * RAD) - 0.0069 * Math.sin(2 * lambda * RAD);
  const sinDecl = Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD);
  const cosDecl = Math.cos(Math.asin(sinDecl));
  const cosOmega = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * sinDecl) / (Math.cos(lat * RAD) * cosDecl);
  if (cosOmega < -1 || cosOmega > 1) return jd0 - 0.25;
  const omegaDeg = Math.acos(cosOmega) / RAD;
  return Jtransit - omegaDeg / 360;
}

function getPanchangAtJD(jd) {
  const T = (jd - 2451545.0) / 36525.0;
  const L0 = norm360(280.46646 + 36000.76983 * T + 0.0003032 * T * T);
  const M = norm360(357.52911 + 35999.05029 * T - 0.0001537 * T * T);
  const C = (1.914602 - 0.004817 * T) * Math.sin(M * RAD) + 0.019993 * Math.sin(2 * M * RAD);
  const sunTrop = norm360(L0 + C);

  const Lp = norm360(218.3164477 + 481267.88123421 * T - 0.0015786 * T * T);
  const D = norm360(297.8501921 + 445267.1114034 * T - 0.0018819 * T * T);
  const Mp = norm360(134.9633964 + 477198.8675055 * T + 0.0087414 * T * T);
  const F = norm360(93.2720950 + 483202.0175233 * T - 0.0036539 * T * T);

  const dL =
    6.288774 * Math.sin(Mp * RAD) +
    1.274027 * Math.sin((2 * D - Mp) * RAD) +
    0.658314 * Math.sin(2 * D * RAD) +
    0.213618 * Math.sin(2 * Mp * RAD) -
    0.185116 * Math.sin(M * RAD) -
    0.114332 * Math.sin(2 * F * RAD) +
    0.058793 * Math.sin((2 * D - 2 * Mp) * RAD) +
    0.057066 * Math.sin((2 * D - M - Mp) * RAD) +
    0.053322 * Math.sin((2 * D + Mp) * RAD) +
    0.045758 * Math.sin((2 * D - M) * RAD);

  const moonTrop = norm360(Lp + dL);
  const ayanamsa = 23.853056 + (50.290966 / 3600) * (jd - 2451545.0) / 365.25;
  const sunSid = norm360(sunTrop - ayanamsa);
  const moonSid = norm360(moonTrop - ayanamsa);

  const diff = norm360(moonSid - sunSid);
  const tithiIdx = Math.floor(diff / 12.0);
  const tithiNum = (tithiIdx % 15) + 1;
  const nakIdx = Math.floor(moonSid / (360.0 / 27.0));

  return { tithiName: TITHIS[tithiIdx], tithiNum, nakshatra: NAKSHATRAS[nakIdx] };
}

function calculateRestrictedDates(loc, { days = 365, useBday = true, month = 1, day = 1, nak = "None", tithi = "None" }) {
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

    const jdSunrise = getSunriseJD(y, m, d, loc.lat, loc.lon);
    const p = getPanchangAtJD(jdSunrise);
    const reasons = [];

    if (weekday === 0 && p.tithiNum === 7) reasons.push("Sunday + Saptami Tithi");
    if (weekday === 5 && [1, 6, 11].includes(p.tithiNum)) reasons.push(`Friday + Nanda Tithi (${p.tithiName})`);
    if (weekday === 0 && ["Bharani", "Krittika", "Magha"].includes(p.nakshatra)) reasons.push(`Sunday + ${p.nakshatra} Nakshatra`);
    if (useBday && m === month && d === day) reasons.push("Gregorian Birthday");
    if (nak !== "None" && p.nakshatra === nak) reasons.push(`Janma Nakshatra (${nak})`);
    if (tithi !== "None" && p.tithiName === tithi) reasons.push(`Janma Tithi (${tithi})`);

    if (reasons.length > 0) {
      const isoDate = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const drikDate = `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
      const drikUrl = ["https://drikpanchang.com", "panchang", `day-panchang.html?date=${drikDate}`].join("/");
      rows.push({
        date: isoDate,
        tithi: p.tithiName,
        nakshatra: p.nakshatra,
        reason: reasons.join(" & "),
        url: drikUrl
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
      `UID:tarpana-${dtStart}@pages.dev`,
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
      const days = Math.min(parseInt(url.searchParams.get("days") || "365", 10), 730);
      const useBday = url.searchParams.get("use_bday") !== "false";
      const month = parseInt(url.searchParams.get("month") || "1", 10);
      const day = parseInt(url.searchParams.get("day") || "1", 10);
      const nak = url.searchParams.get("nak") || "None";
      const tithi = url.searchParams.get("tithi") || "None";

      const loc = await geocodeCity(city);
      if (!loc) return new Response("Invalid city", { status: 400 });

      const rows = calculateRestrictedDates(loc, { days, useBday, month, day, nak, tithi });
      const ics = buildIcsContent(rows, loc.address);

      return new Response(ics, {
        headers: {
          "Content-Type": "text/calendar; charset=utf-8",
          "Content-Disposition": 'inline; filename="tarpana_restricted.ics"',
          "Cache-Control": "public, max-age=3600"
        }
      });
    }

    return env.ASSETS.fetch(request);
  }
};
