/* =============================================================================
 * Tarpana Restriction Calendar — client logic
 *
 * Every calculation lives in js/astro-core.js, which is also imported by the
 * Cloudflare Pages Worker (_worker.js).  The table shown here and the
 * subscribed calendar feeds are therefore produced by exactly the same maths
 * and can never drift apart.
 *
 * Nothing about the user's birth is ever sent to a server: only the derived
 * vedic birthday data (masa + tithi) is kept in localStorage and put into
 * the stateless feed URL.
 * ========================================================================== */

import {
  TITHIS,
  jdFromUTC,
  localISO,
  dayFeatures,
  restrictedReasons,
  auspiciousReasons,
  janmaFromBirth,
  janmaBirthdays,
  solarEclipses,
  lunarEclipses,
  visibleEclipses
} from "./js/astro-core.js";

const GEOCODE_API = "https://geocoding-api.open-meteo.com/v1/search";
const DRIP_PANCHANG = "https://www.drikpanchang.com/panchang/day-panchang.html?date=";
const JANMA_KEY = "tarpana-janma";

/* Common abbreviations people type after a city name. */
const REGION_ALIASES = {
  "uk": "united kingdom", "gb": "united kingdom", "great britain": "united kingdom",
  "usa": "united states", "us": "united states", "u.s.": "united states",
  "uae": "united emirates", "nz": "new zealand", "nl": "netherlands"
};

let currentRows = [];
let currentAuspicious = [];
let currentAddress = "";
let currentLoc = null;
let currentDateFormat = "DMY";
let currentView = "restricted";

/* ---------------------------------------------------------------------------
 * Theme — dark by default, remembered per browser.
 * ------------------------------------------------------------------------ */
const THEME_KEY = "tarpana-theme";
const THEME_UI = { dark: "#191310", light: "#fffbeb" };

function currentTheme() {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

function applyTheme(theme, persist) {
  document.documentElement.setAttribute("data-theme", theme);

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_UI[theme]);

  const btn = document.getElementById("themeToggle");
  if (btn) {
    const toLight = theme === "dark";
    btn.textContent = toLight ? "☀️ Light" : "🌙 Dark";
    const label = toLight ? "Switch to light theme" : "Switch to dark theme";
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.setAttribute("aria-pressed", toLight ? "false" : "true");
  }

  if (persist) {
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* storage blocked */ }
  }
}

function toggleTheme() {
  applyTheme(currentTheme() === "dark" ? "light" : "dark", true);
}

function setStatus(text) {
  const st = document.getElementById("status");
  if (st) st.textContent = text;
}

function pad2(n) { return String(n).padStart(2, "0"); }

/* ---------------------------------------------------------------------------
 * Geocoding — Open-Meteo geocoding API.
 * ------------------------------------------------------------------------ */
async function geocodeCity(query) {
  const clean = (query || "").trim();
  if (!clean) throw new Error("Please enter a city.");

  const parts = clean.split(",").map((s) => s.trim()).filter(Boolean);
  const city = parts[0];
  const regionTokens = parts.slice(1).join(" ").toLowerCase().split(/\s+/).filter(Boolean);

  const url = GEOCODE_API + "?name=" + encodeURIComponent(city) +
    "&count=10&language=en&format=json";

  const res = await fetch(url);
  if (!res.ok) throw new Error("Location lookup failed (HTTP " + res.status + ")");
  const data = await res.json();
  if (!data.results || !data.results.length) {
    throw new Error("City not found. Try 'City, State, Country'.");
  }

  let best = data.results[0];
  let bestScore = -1;
  for (const it of data.results) {
    let score = 0;
    const name = (it.name || "").toLowerCase();
    const admin = (it.admin1 || "").toLowerCase();
    const country = (it.country || "").toLowerCase();
    if (name === city.toLowerCase()) score += 5;
    for (const tok of regionTokens) {
      const full = REGION_ALIASES[tok] || tok;
      if (admin && (admin === full || admin.indexOf(full) === 0)) score += 3;
      if (country && (country === full || country.indexOf(full) === 0)) score += 3;
    }
    if (score > bestScore) { bestScore = score; best = it; }
  }

  return {
    address: [best.name, best.admin1, best.country].filter(Boolean).join(", "),
    lat: best.latitude,
    lon: best.longitude,
    tz: best.timezone || "UTC",
    offset: typeof best.utc_offset_seconds === "number" ? best.utc_offset_seconds : 0,
    countryCode: best.country_code || ""
  };
}

/* ---------------------------------------------------------------------------
 * Date display format per country.  Everything behind the display stays ISO.
 * ------------------------------------------------------------------------ */
const COUNTRY_DATE_FORMAT = (function () {
  const map = {};
  ["US", "LR", "MM", "FM", "PW", "PH", "AS", "GU", "MP", "PR", "VI", "UM"].forEach((c) => { map[c] = "MDY"; });
  ["JP", "CN", "KR", "TW", "MN", "IR", "AF", "KZ", "KG"].forEach((c) => { map[c] = "YMD"; });
  map["SE"] = "ISO";
  return map;
})();

function dateFormatFor(countryCode) {
  return COUNTRY_DATE_FORMAT[(countryCode || "").toUpperCase()] || "DMY";
}

function formatDate(iso, format) {
  const p = String(iso).split("-");
  const y = p[0], m = p[1], d = p[2];
  if (format === "MDY") return m + "/" + d + "/" + y;
  if (format === "YMD") return y + "/" + m + "/" + d;
  if (format === "ISO") return y + "-" + m + "-" + d;
  return d + "/" + m + "/" + y;
}

function drikPanchangUrl(y, m, d) {
  /* Drik Panchang expects DD/MM/YYYY. */
  return DRIP_PANCHANG + pad2(d) + "/" + pad2(m) + "/" + y;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
}

/* ---------------------------------------------------------------------------
 * Vedic birthday (Janma)
 *
 * Only the derived values are kept: the lunar month (masa) and the tithi.
 * The original date, time and place are never stored and never sent anywhere.
 * ------------------------------------------------------------------------ */
function loadJanma() {
  try {
    const raw = localStorage.getItem(JANMA_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    if (!j || !j.masa || typeof j.tithiIdx !== "number") return null;
    return j;
  } catch (e) { return null; }
}

function saveJanma(j) {
  try { localStorage.setItem(JANMA_KEY, JSON.stringify(j)); } catch (e) { /* ignore */ }
}

function clearJanma() {
  try { localStorage.removeItem(JANMA_KEY); } catch (e) { /* ignore */ }
  renderJanmaCard(null);
}

/** The vedic birthday days of the given year for the stored janma. */
function janmaDaysForYear(year, janma, loc) {
  const out = {};
  if (!janma || !loc) return out;
  const list = janmaBirthdays(year, janma, loc.lat, loc.lon, loc.offset / 3600);
  for (const b of list) out[b.iso] = b;
  return out;
}

function renderJanmaCard(janma) {
  const card = document.getElementById("janmaCard");
  if (!card) return;
  if (!janma) {
    card.style.display = "none";
    card.innerHTML = "";
    return;
  }
  const tithi = TITHIS[janma.tithiIdx] || janma.tithi;
  card.style.display = "block";
  card.innerHTML =
    "<div class='janma-head'>Your Vedic birthday</div>" +
    "<div class='janma-grid'>" +
    "<span>Masa (month)</span><strong>" + escapeHtml(janma.masa) + "</strong>" +
    "<span>Tithi</span><strong>" + escapeHtml(tithi) + "</strong>" +
    "<span>Annual birthday</span><strong>" + escapeHtml(janma.label || (janma.masa + " " + tithi)) + "</strong>" +
    "</div>" +
    "<div class='janma-note'>Only this derived data is stored on this device. " +
    "Your date of birth and birthplace are never saved or sent to any server.</div>" +
    "<button type='button' id='janmaCopy' class='small-btn'>Copy data</button> " +
    "<button type='button' id='janmaClear' class='small-btn'>Forget</button>";
  const copy = document.getElementById("janmaCopy");
  if (copy) copy.addEventListener("click", copyJanma);
  const clear = document.getElementById("janmaClear");
  if (clear) clear.addEventListener("click", () => { clearJanma(); if (currentLoc) loadDates(); });
}

function copyJanma() {
  const janma = loadJanma();
  if (!janma) return;
  const text = "Masa: " + janma.masa + "\nTithi: " + (TITHIS[janma.tithiIdx] || janma.tithi) +
    "\nVedic birthday: " + (janma.label || (janma.masa + " " + (TITHIS[janma.tithiIdx] || janma.tithi)));
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => setStatus("Vedic birthday data copied to the clipboard."),
      () => alert("Copy failed — please copy manually:\n" + text));
  } else {
    alert(text);
  }
}

/** Calculate the vedic birthday from the birth details entered by the user. */
async function calculateJanma() {
  const dateEl = document.getElementById("jmDate");
  const timeEl = document.getElementById("jmTime");
  const placeEl = document.getElementById("jmPlace");
  const out = document.getElementById("janmaStatus");
  if (!dateEl || !placeEl) return;

  const dateVal = dateEl.value;
  const timeVal = (timeEl && timeEl.value) || "00:00";
  if (!dateVal) {
    if (out) out.textContent = "Please enter the date of birth.";
    return;
  }
  const place = placeEl.value.trim();
  if (!place) {
    if (out) out.textContent = "Please enter the place of birth.";
    return;
  }
  if (out) out.textContent = "Looking up the place of birth...";

  try {
    const loc = await geocodeCity(place);
    const [y, m, d] = dateVal.split("-").map(Number);
    const [hh, mm] = timeVal.split(":").map(Number);
    /* the birth instant: local civil time at the place of birth */
    const birthJD = jdFromUTC(y, m, d, hh || 0, mm || 0) - loc.offset / 86400;
    const j = janmaFromBirth(birthJD, loc.offset / 3600, loc.lat, loc.lon);
    if (!j.masa) throw new Error("Could not determine the lunar month of that date.");
    const tithi = TITHIS[j.tithiIdx];
    const janma = {
      masa: j.masa,
      masaRashi: j.masaRashi,
      tithiIdx: j.tithiIdx,
      tithi,
      paksha: j.paksha,
      label: j.masa + " " + tithi
    };
    saveJanma(janma);
    renderJanmaCard(janma);
    if (out) out.textContent = "Vedic birthday: " + janma.label + " (" + j.paksha + " Paksha).";
    if (currentLoc) loadDates();
  } catch (e) {
    if (out) out.textContent = "Error: " + e.message;
  }
}

/* ---------------------------------------------------------------------------
 * Main routine
 * ------------------------------------------------------------------------ */
async function loadDates() {
  setStatus("Calculating Drik Panchang dates...");

  const city = document.getElementById("city").value.trim();
  const days = Number(document.getElementById("days").value) || 90;
  const month = Number(document.getElementById("month").value);
  const day = Number(document.getElementById("day").value);
  const useBday = month !== 0;

  try {
    const loc = await geocodeCity(city);
    currentLoc = loc;
    currentAddress = loc.address;
    currentDateFormat = dateFormatFor(loc.countryCode);
    const tz = loc.offset / 3600;

    const nowStr = new Date().toLocaleDateString("en-CA", { timeZone: loc.tz });
    const base = Date.UTC(...nowStr.split("-").map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))));

    const janma = loadJanma();
    const restricted = [];
    const auspicious = [];

    for (let i = 0; i <= days; i++) {
      const dt = new Date(base + i * 86400000);
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth() + 1;
      const d = dt.getUTCDate();
      const f = dayFeatures(y, m, d, loc.lat, loc.lon, tz);

      const janmaDays = janmaDaysForYear(y, janma, loc);
      const rReasons = restrictedReasons(f, { useBday, month, day, janma: { ...janma, days: janmaDays } });
      const aReasons = auspiciousReasons(f);

      const row = {
        date: f.date,
        display: formatDate(f.date, currentDateFormat),
        day: dt.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
        tithi: f.tithi,
        nak: f.nakshatra,
        masa: f.masa,
        yoga: f.yoga,
        url: drikPanchangUrl(y, m, d)
      };
      if (rReasons.length) restricted.push({ ...row, reason: rReasons.join(" & ") });
      if (aReasons.length) auspicious.push({ ...row, reason: aReasons.join(" & ") });
    }

    currentRows = restricted;
    currentAuspicious = auspicious;

    const year = Number(nowStr.slice(0, 4));
    const janmaDays = janmaDaysForYear(year, janma, loc);
    const janmaText = janma && Object.keys(janmaDays).length
      ? " — vedic birthday: " + Object.keys(janmaDays).sort().map((k) => formatDate(k, currentDateFormat)).join(", ")
      : "";

    setStatus("📍 " + loc.address + " (" + loc.tz + ") — " + restricted.length +
      " restricted and " + auspicious.length + " special dates from " +
      formatDate(nowStr, currentDateFormat) + janmaText);

    renderTable();
    renderFeeds(city, useBday, month, day);
  } catch (e) {
    setStatus("Error: " + e.message);
    if (window.console && console.error) console.error(e);
  }
}

function renderTable() {
  const rows = currentView === "auspicious" ? currentAuspicious : currentRows;
  const body = document.getElementById("resultsBody");
  if (!body) return;
  if (!rows.length) {
    body.innerHTML = "<tr><td colspan='8'>No dates in this category for the selected range.</td></tr>";
    return;
  }
  body.innerHTML = rows.map((x) =>
    "<tr>" +
    "<td><strong>" + escapeHtml(x.display) + "</strong></td>" +
    "<td>" + escapeHtml(x.day) + "</td>" +
    "<td>" + escapeHtml(x.tithi) + "</td>" +
    "<td>" + escapeHtml(x.nak) + "</td>" +
    "<td>" + escapeHtml(x.masa || "") + "</td>" +
    "<td>" + escapeHtml(x.yoga || "") + "</td>" +
    "<td><span class='badge'>" + escapeHtml(x.reason) + "</span></td>" +
    "<td><a class='drik-link' href='" + escapeHtml(x.url) + "' target='_blank' rel='noopener'>Drik Panchang ↗</a></td>" +
    "</tr>").join("");
}

function renderFeeds(city, useBday, month, day) {
  const janma = loadJanma();
  let qs = "city=" + encodeURIComponent(city) +
    "&days=365" +
    "&use_bday=" + useBday +
    "&month=" + month +
    "&day=" + day;
  if (janma) {
    /* only the derived values travel in the URL - never the birth date */
    qs += "&jm_masa=" + encodeURIComponent(janma.masa) +
      "&jm_tithi=" + janma.tithiIdx;
  }
  const origin = window.location.origin;
  const restrictedUrl = origin + "/calendar.ics?" + qs;
  const auspiciousUrl = origin + "/auspicious.ics?" + qs;
  const feedEl = document.getElementById("feedUrl");
  if (feedEl) feedEl.textContent = restrictedUrl;
  const ausEl = document.getElementById("auspiciousFeedUrl");
  if (ausEl) ausEl.textContent = auspiciousUrl;
  const card = document.getElementById("syncCard");
  if (card) card.style.display = "block";
}

function copyUrl() {
  const text = document.getElementById("feedUrl").textContent;
  copyText(text, "Subscription URL copied!");
}

function copyAuspiciousUrl() {
  const text = document.getElementById("auspiciousFeedUrl").textContent;
  copyText(text, "Auspicious days feed URL copied!");
}

function copyText(text, okMessage) {
  if (!text) { alert("Nothing to copy yet."); return; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => alert(okMessage),
      () => alert("Copy failed — please select and copy manually:\n" + text));
  } else {
    alert(text);
  }
}

/* ---------------------------------------------------------------------------
 * ICS download (client side copy of the feeds)
 * ------------------------------------------------------------------------ */
function buildIcs(rows, title, summaryPrefix, name) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tarpana Calendar//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:" + title
  ];
  for (const r of rows) {
    const s = r.date.replace(/-/g, "");
    const n = new Date(Date.parse(r.date + "T00:00:00Z") + 86400000)
      .toISOString().slice(0, 10).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      "UID:tarpana-" + s + "-" + name + "@tarpana-calendar",
      "DTSTART;VALUE=DATE:" + s,
      "DTEND;VALUE=DATE:" + n,
      "SUMMARY:" + summaryPrefix + " (" + r.reason + ")",
      "DESCRIPTION:Location: " + currentAddress + "\\nTithi: " + r.tithi +
        "\\nNakshatra: " + r.nak + "\\nMasa: " + (r.masa || "") +
        "\\nYoga: " + (r.yoga || "") + "\\nVerify: " + r.url,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

function downloadIcs() {
  if (!currentRows.length) {
    alert("No dates calculated yet — press \"Find Restricted Dates\" first.");
    return;
  }
  saveIcs(buildIcs(currentRows, "Tarpana Restricted Dates", "Avoid Sesame Tarpana", "r"), "tarpana_restricted.ics");
}

function downloadAuspiciousIcs() {
  if (!currentAuspicious.length) {
    alert("No dates calculated yet — press \"Find Restricted Dates\" first.");
    return;
  }
  saveIcs(buildIcs(currentAuspicious, "Tarpana Auspicious Days", "Vedic special day", "a"), "tarpana_auspicious.ics");
}

function saveIcs(text, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => { URL.revokeObjectURL(a.href); }, 1000);
}

/* ---------------------------------------------------------------------------
 * Bootstrap
 * ------------------------------------------------------------------------ */
function setView(view) {
  currentView = view;
  const btnR = document.getElementById("viewRestricted");
  const btnA = document.getElementById("viewAuspicious");
  if (btnR) btnR.classList.toggle("active", view === "restricted");
  if (btnA) btnA.classList.toggle("active", view === "auspicious");
  const head = document.getElementById("viewNote");
  if (head) {
    head.textContent = view === "restricted"
      ? "Days on which sesame tarpana is not recommended."
      : "Special days of the vedic calendar: Amavasya, Purnima, Sankranti, Pitri Paksha and visible eclipses.";
  }
  renderTable();
}

function init() {
  const required = ["city", "days", "month", "day", "runBtn", "status", "resultsBody", "themeToggle"];
  const missing = required.filter((id) => !document.getElementById(id));
  if (missing.length) {
    setStatus("App updated — please reload the page (F5) to get the latest version.");
    return;
  }

  document.getElementById("runBtn").addEventListener("click", loadDates);

  const themeBtn = document.getElementById("themeToggle");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);

  const btnR = document.getElementById("viewRestricted");
  const btnA = document.getElementById("viewAuspicious");
  if (btnR) btnR.addEventListener("click", () => setView("restricted"));
  if (btnA) btnA.addEventListener("click", () => setView("auspicious"));

  const jmCalc = document.getElementById("janmaCalc");
  if (jmCalc) jmCalc.addEventListener("click", calculateJanma);

  applyTheme(currentTheme(), false);
  renderJanmaCard(loadJanma());
  setView("restricted");
  loadDates();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => { /* offline support is optional */ });
    });
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

/* Exposed for the inline onclick handlers in index.html. */
window.loadDates = loadDates;
window.copyUrl = copyUrl;
window.copyAuspiciousUrl = copyAuspiciousUrl;
window.downloadIcs = downloadIcs;
window.downloadAuspiciousIcs = downloadAuspiciousIcs;
window.toggleTheme = toggleTheme;
window.calculateJanma = calculateJanma;
