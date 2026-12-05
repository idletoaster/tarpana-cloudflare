import { geocodeCity, calculateRestrictedDates, buildIcsContent } from "./panchang.js";

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const city = url.searchParams.get("city") || "Irvine, CA, USA";
  const days = Math.min(parseInt(url.searchParams.get("days") || "365", 10), 730);
  const useBday = url.searchParams.get("use_bday") !== "false";
  const month = parseInt(url.searchParams.get("month") || "1", 10);
  const day = parseInt(url.searchParams.get("day") || "1", 10);
  const nak = url.searchParams.get("nak") || "None";
  const tithi = url.searchParams.get("tithi") || "None";

  const loc = await geocodeCity(city);
  if (!loc) return new Response("Invalid city", { status: 400 });

  const { rows } = calculateRestrictedDates(loc, { days, useBday, month, day, nak, tithi });
  const ics = buildIcsContent(rows, loc.address);

  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="tarpana_restricted.ics"',
      "Cache-Control": "public, max-age=3600"
    }
  });
}
