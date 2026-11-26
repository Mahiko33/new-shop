// =====================================================================
// map.js - delivery map (Leaflet + OpenStreetMap).
//   * starts at the shop (Fronia Laundry pin)
//   * search the customer's address -> the map goes straight to it
//   * a BLUE LINE shows the road route from the shop to the customer
// The map library is served by our own server (/vendor/leaflet). Map pictures,
// address search (Nominatim) and routes (OSRM) come from free OpenStreetMap
// services, so they need internet. Searching runs only when the user presses
// Search or Enter (OpenStreetMap's rule: no search-while-typing).
// =====================================================================
var MapPicker = (function () {
  var TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  var NOMINATIM = "https://nominatim.openstreetmap.org";
  var OSRM = "https://router.project-osrm.org";
  var ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · routes by OSRM';

  function available() { return typeof window.L !== "undefined"; }

  // opts: { center, shop, zoom, pinLabel, onPick(lat, lng), draggableShop, onShopMove(lat, lng) }
  function create(container, opts) {
    if (!available()) {
      container.innerHTML = '<p class="map-off">The map couldn\'t load. Check that the server is running (npm start) and the internet is on.</p>';
      return null;
    }
    var map = L.map(container, { scrollWheelZoom: false }).setView(opts.center, opts.zoom || 15);
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);

    var shopIcon = L.divIcon({ className: "pin pin-shop", html: "<span>" + esc(SHOP) + "</span>", iconSize: [110, 24], iconAnchor: [55, 24] });
    var shop = null;
    if (opts.shop) {
      shop = L.marker(opts.shop, { icon: shopIcon, draggable: !!opts.draggableShop, title: SHOP, zIndexOffset: 1000 }).addTo(map);
      if (opts.draggableShop) shop.on("dragend", function () { var p = shop.getLatLng(); opts.onShopMove(p.lat, p.lng); });
    }

    var pin = null, line = null;
    function setPin(lat, lng, fire) {
      if (!pin) {
        pin = L.marker([lat, lng], { draggable: true, title: opts.pinLabel || "Customer" }).addTo(map);
        pin.on("dragend", function () { var p = pin.getLatLng(); opts.onPick(p.lat, p.lng); });
      } else pin.setLatLng([lat, lng]);
      if (fire && opts.onPick) opts.onPick(lat, lng);
    }

    map.on("click", function (e) {
      if (opts.draggableShop) { shop.setLatLng(e.latlng); opts.onShopMove(e.latlng.lat, e.latlng.lng); return; }
      setPin(e.latlng.lat, e.latlng.lng, true);
    });

    function clearLine() { if (line) { map.removeLayer(line); line = null; } }

    return {
      map: map,
      // put the customer pin and zoom to it
      setPin: function (lat, lng) { setPin(lat, lng, false); map.setView([lat, lng], Math.max(map.getZoom(), 16)); },
      clearPin: function () { if (pin) { map.removeLayer(pin); pin = null; } clearLine(); map.setView(shop ? shop.getLatLng() : opts.center, opts.zoom || 15); },
      setShop: function (lat, lng) { if (shop) shop.setLatLng([lat, lng]); },
      // blue road route; estimate = true draws a dashed straight line instead
      showRoute: function (latlngs, estimate) {
        clearLine();
        line = L.polyline(latlngs, estimate
          ? { color: "#2563eb", weight: 4, opacity: 0.8, dashArray: "8 8" }
          : { color: "#2563eb", weight: 6, opacity: 0.85 }).addTo(map);
        map.fitBounds(line.getBounds(), { padding: [40, 40], maxZoom: 17 });
      },
      clearRoute: clearLine,
      center: function (lat, lng, zoom) { map.setView([lat, lng], zoom || map.getZoom()); },
      refresh: function () { setTimeout(function () { map.invalidateSize(); }, 50); }
    };
  }

  // a short, readable address from OpenStreetMap's address parts (no shop or building names)
  function shortAddress(a, fallback) {
    if (!a) return fallback || "";
    var street = [a.house_number, a.road || a.pedestrian || a.footway].filter(Boolean).join(" ");
    var parts = [street, a.neighbourhood || a.quarter || a.hamlet, a.suburb || a.village, a.city_district,
                 a.city || a.town || a.municipality].filter(Boolean);
    var seen = {}, out = [];
    parts.forEach(function (p) { if (!seen[p]) { seen[p] = 1; out.push(p); } });
    return out.length ? out.join(", ") : (fallback || "");
  }
  function cleanName(n) { return String(n || "").replace(/,\s*Philippines$/, "").replace(/,\s*\d{4}$/, ""); }

  // address search (Philippines only), near the shop first
  async function search(query, near) {
    var url = NOMINATIM + "/search?format=jsonv2&countrycodes=ph&limit=5&addressdetails=1&q=" + encodeURIComponent(query);
    if (near) {
      var d = 0.25;   // about 25 km box around the shop, preferred but not required
      url += "&viewbox=" + (near[1] - d) + "," + (near[0] + d) + "," + (near[1] + d) + "," + (near[0] - d);
    }
    var res = await fetch(url, { headers: { "Accept-Language": "en" } });
    if (!res.ok) throw new Error("Address search is busy. Try again in a moment.");
    var rows = await res.json();
    return rows.map(function (r) {
      return { name: shortAddress(r.address, cleanName(r.display_name)), full: cleanName(r.display_name), lat: Number(r.lat), lng: Number(r.lon) };
    });
  }

  // the address of a map point
  async function reverse(lat, lng) {
    var url = NOMINATIM + "/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=" + lat + "&lon=" + lng;
    var res = await fetch(url, { headers: { "Accept-Language": "en" } });
    if (!res.ok) throw new Error("no address");
    var r = await res.json();
    if (!r || !r.display_name) throw new Error("no address");
    return shortAddress(r.address, cleanName(r.display_name));
  }

  // road route by car from the shop to the customer: { km, latlngs }
  async function route(from, to) {
    var url = OSRM + "/route/v1/driving/" + from[1] + "," + from[0] + ";" + to[1] + "," + to[0] + "?overview=full&geometries=geojson";
    var res = await fetch(url);
    if (!res.ok) throw new Error("route service busy");
    var d = await res.json();
    if (d.code !== "Ok" || !d.routes || !d.routes[0]) throw new Error("no route");
    return {
      km: Math.round(d.routes[0].distance / 10) / 100,
      latlngs: d.routes[0].geometry.coordinates.map(function (c) { return [c[1], c[0]]; })
    };
  }

  return { available: available, create: create, search: search, reverse: reverse, route: route };
})();