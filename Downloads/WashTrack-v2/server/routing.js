// routing.js - real road distance (by car) from the shop to the customer,
// using OSRM, a free route service based on OpenStreetMap.
// If it can't be reached, the delivery fee falls back to an estimate
// (straight distance x road factor, set in Settings).
const OSRM = (process.env.OSRM_URL || "https://router.project-osrm.org").replace(/\/$/, "");
const cache = new Map();          // the same trip asked twice (page + server) is fetched once

async function roadKm(from, to) {
  const key = [from.lat, from.lng, to.lat, to.lng].map((n) => Number(n).toFixed(5)).join(",");
  if (cache.has(key)) return cache.get(key);
  try {
    const url = `${OSRM}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "WashTrack/2.0 (Fronia Laundry)" } });
    const d = await res.json();
    if (d.code === "Ok" && d.routes && d.routes[0]) {
      const km = Math.round(d.routes[0].distance / 10) / 100;
      if (cache.size > 500) cache.clear();
      cache.set(key, km);
      return km;
    }
  } catch (err) {
    console.log("[route] couldn't reach the route service, using the estimate:", err.message);
  }
  return null;
}

module.exports = { roadKm };