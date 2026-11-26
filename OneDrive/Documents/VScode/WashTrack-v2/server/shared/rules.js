// =====================================================================
// rules.js - the checks and formulas used by BOTH sides:
//   * the Node.js server (require("./shared/rules"))
//   * the browser pages   (<script src="/shared/rules.js">)
// One copy means the page and the server always agree. The server still
// re-checks everything, because a browser can be tricked.
// =====================================================================
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Rules = factory();
})(typeof self !== "undefined" ? self : this, function () {

  // ---------------------------------------------------------------
  // EMAIL - only real email providers. Temporary / throwaway emails
  // are blocked because verification codes are sent to this address.
  // ---------------------------------------------------------------
  var EMAIL_DOMAINS = [
    "gmail.com", "googlemail.com",                                        // Google
    "yahoo.com", "yahoo.com.ph", "ymail.com", "rocketmail.com",           // Yahoo
    "outlook.com", "outlook.ph", "hotmail.com", "live.com", "msn.com"     // Microsoft
  ];

  function checkEmail(email) {
    var e = String(email || "").trim().toLowerCase();
    if (!e) return "Enter an email address.";
    if (!/^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) || e.indexOf("..") >= 0) {
      return "Enter a valid email address (for example juan.delacruz@gmail.com).";
    }
    var domain = e.split("@")[1];
    if (EMAIL_DOMAINS.indexOf(domain) < 0) {
      return "Use a Gmail, Yahoo or Microsoft (Outlook, Hotmail, Live) email. Temporary or other emails are not accepted.";
    }
    return "";
  }

  // ---------------------------------------------------------------
  // PASSWORD - must have a special character (and more)
  // ---------------------------------------------------------------
  var PASSWORD_RULES = [
    { id: "len",     label: "At least 8 characters",                 short: "at least 8 characters", test: function (p) { return p.length >= 8; } },
    { id: "upper",   label: "An uppercase letter (A-Z)",             short: "an uppercase letter",   test: function (p) { return /[A-Z]/.test(p); } },
    { id: "lower",   label: "A lowercase letter (a-z)",              short: "a lowercase letter",    test: function (p) { return /[a-z]/.test(p); } },
    { id: "number",  label: "A number (0-9)",                        short: "a number",              test: function (p) { return /[0-9]/.test(p); } },
    { id: "special", label: "A special character (! @ $ % & * ? …)", short: "a special character like ! @ $ %", test: function (p) { return /[^A-Za-z0-9\s]/.test(p); } }
  ];

  function checkPassword(password, email) {
    var p = String(password || "");
    if (p.length > 64) return "Password is too long (64 characters max).";
    if (/\s/.test(p)) return "Password can't contain spaces.";
    var missing = PASSWORD_RULES.filter(function (r) { return !r.test(p); }).map(function (r) { return r.short; });
    if (missing.length) return "Password needs: " + missing.join(", ") + ".";
    var local = String(email || "").split("@")[0].toLowerCase();
    if (local.length >= 4 && p.toLowerCase().indexOf(local) >= 0) return "Don't use your email name inside the password.";
    return "";
  }

  // ---------------------------------------------------------------
  // GIBBERISH CHECK - "asdfgh", "qwrtzx", "aaaaa" are rejected
  // ---------------------------------------------------------------
  var VOWEL = /[aeiouyáéíóúàèìòùâêîôûäëïöü]/;
  var KEYBOARD_RUNS = ["qwer", "asdf", "uiop", "yuio", "tyui", "wqer", "fdsa", "poiu", "lkjh", "mnbv", "vcxz",
                       "sdf", "dfg", "fgh", "ghj", "hjk", "jkl", "zxc", "xcv", "cvb", "vbn", "bnm", "qwe"];
  // short words with no vowel that are still real (addresses, units, names)
  var KNOWN = ["st", "sts", "rd", "dr", "blvd", "brgy", "bldg", "blk", "lt", "hwy", "ph", "qc", "mm", "ncr", "km",
               "kg", "pcs", "pc", "ltd", "mgmt", "dept", "govt", "mtrs", "pkg", "pkgs", "jr", "sr", "mr", "mrs", "ms",
               "ng", "sy", "mrt", "lrt", "sm", "bdo", "bpi", "pldt", "tv", "cctv", "ac", "dc", "lpg", "sss", "bir",
               "ctc", "nbi", "dti", "lgu", "mcdo", "kfc", "bgc", "ust", "feu", "srp", "vat", "rfid", "gps", "cpu"];

  function lettersOf(word) {
    return String(word).toLowerCase().replace(/[^a-zñáéíóúàèìòùâêîôûäëïöü]/g, "");
  }

  function wordLooksReal(word) {
    var w = lettersOf(word);
    if (w.length === 0) return true;                       // numbers like "123" or "6th"
    if (KNOWN.indexOf(w) >= 0) return true;
    if (/(.)\1\1/.test(w)) return false;                   // same letter 3x in a row: "aaa"
    if (/(..)\1\1/.test(w)) return false;                  // same pair 3x: "ababab"
    if (/(...)\1\1/.test(w)) return false;                 // same 3 letters 3x: "asdasdasd"
    if (w.length >= 4 && !VOWEL.test(w)) return false;     // no vowel at all: "bcdfg"
    if (/[^aeiouyáéíóúàèìòùâêîôûäëïöü]{6,}/.test(w)) return false;  // 6 consonants in a row
    for (var i = 0; i < KEYBOARD_RUNS.length; i++) {
      if (w.indexOf(KEYBOARD_RUNS[i]) >= 0) return false;  // keyboard mashing: "asdf"
    }
    if (w.length >= 7) {
      var vowels = w.replace(/[^aeiouyáéíóúàèìòùâêîôûäëïöü]/g, "").length;
      if (vowels / w.length < 0.13) return false;          // almost no vowels: "qwrtypsdf"
    }
    return true;
  }

  function cleanSpaces(text) {
    return String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  }

  // A person's name: letters only, first and last name, no gibberish
  var NAME_PARTICLES = ["de", "la", "del", "dela", "delos", "los", "las", "y", "van", "von", "di", "da", "dos", "san", "sta", "sto", "ma"];
  function checkPersonName(name, label) {
    label = label || "Name";
    var n = cleanSpaces(name);
    if (!n) return "Enter the " + label.toLowerCase() + ".";
    if (n.length > 80) return label + " is too long.";
    if (!/^[A-Za-zÀ-ÖØ-öø-ÿÑñ .'-]+$/.test(n)) return label + " can only have letters, spaces, period, hyphen or apostrophe.";
    var words = n.split(" ").filter(function (w) { return lettersOf(w).length > 0; });
    if (words.length < 2) return "Enter the first and last name.";
    for (var i = 0; i < words.length; i++) {
      var w = words[i], letters = lettersOf(w);
      var isInitial = letters.length === 1 && (/\.$/.test(w) || (i > 0 && i < words.length - 1));
      if (letters.length === 1 && !isInitial && NAME_PARTICLES.indexOf(letters) < 0) {
        return "\"" + w + "\" doesn't look like a real name. Type the full name.";
      }
      if (letters.length >= 2 && NAME_PARTICLES.indexOf(letters) < 0 && !wordLooksReal(w)) {
        return "\"" + w + "\" doesn't look like a real name. Please check the spelling.";
      }
    }
    return "";
  }

  // Free text (address, landmark, expense description): no gibberish
  function checkText(text, label, opts) {
    opts = opts || {};
    var min = opts.min || 3, max = opts.max || 200;
    var t = cleanSpaces(text);
    if (!t) return "Enter the " + label.toLowerCase() + ".";
    if (t.length < min) return label + " is too short.";
    if (t.length > max) return label + " is too long (" + max + " characters max).";
    if (!/^[A-Za-z0-9À-ÖØ-öø-ÿÑñ .,#&()'\/:;+-]+$/.test(t)) return label + " has characters that aren't allowed.";
    var letters = lettersOf(t);
    if (letters.length < 2) return label + " needs real words, not just numbers or symbols.";
    if (/(.)\1{3,}/.test(t.toLowerCase())) return label + " looks like random typing. Please check it.";
    var words = t.split(/[\s,\/]+/);
    for (var i = 0; i < words.length; i++) {
      if (!wordLooksReal(words[i])) return "\"" + words[i] + "\" in " + label.toLowerCase() + " doesn't look like a real word. Please check it.";
    }
    var vowels = letters.replace(/[^aeiouyáéíóúàèìòùâêîôûäëïöü]/g, "").length;
    if (letters.length >= 8 && vowels / letters.length < 0.2) return label + " looks like random typing. Please check it.";
    return "";
  }

  // Philippine mobile number: 09XXXXXXXXX
  function cleanPhone(phone) {
    return String(phone || "").replace(/[\s-]/g, "");
  }
  function checkPhone(phone) {
    var d = cleanPhone(phone);
    if (!d) return "Enter the mobile number.";
    if (!/^09\d{9}$/.test(d)) return "Enter an 11-digit mobile number starting with 09 (for example 09171234567).";
    if (/(\d)\1{6}/.test(d.slice(2))) return "That mobile number doesn't look real. Please check it.";
    return "";
  }

  // ---------------------------------------------------------------
  // LIMITS PER ORDER - change these numbers to change the limits.
  // The pages and the server both read them from here.
  // ---------------------------------------------------------------
  var LIMITS = {
    kg: 10000,       // most kilos in one Wash & fold order
    pc: 30,       // most pieces in one Dry cleaning order
    hanger: 30,   // most coat hangers in one order
    steam: 30     // most pieces for steam pressing in one order
  };

  function blank(v) { return v === undefined || v === null || String(v).trim() === ""; }

  // weight (kg) or pieces (pc), depending on the service
  function checkQty(raw, unit) {
    if (blank(raw)) return unit === "pc" ? "Enter the number of pieces." : "Enter the weight in kg.";
    var n = Number(raw);
    if (!isFinite(n) || n <= 0) return (unit === "pc" ? "Pieces" : "Weight") + " must be more than 0.";
    if (unit === "pc") {
      if (!Number.isInteger(n)) return "Pieces must be a whole number.";
      if (n > LIMITS.pc) return "Dry cleaning is limited to " + LIMITS.pc + " pieces per order. Split it into two orders.";
    } else {
      if (Math.round(n * 10) !== n * 10) return "Weight can have at most 1 decimal (e.g. 4.5 kg).";
      if (n > LIMITS.kg) return "Wash & fold is limited to " + LIMITS.kg + " kg per order. Split it into two orders.";
    }
    return "";
  }

  // coat hangers / steam pressing; for pieces-based services they can't be more than the pieces
  function checkCount(raw, key, label, pieces) {
    if (blank(raw)) return "Enter the number of " + label + " (type 0 if none).";
    var n = Number(raw);
    if (!Number.isInteger(n) || n < 0) return label.charAt(0).toUpperCase() + label.slice(1) + " must be a whole number (0 or more).";
    if (n > LIMITS[key]) return label.charAt(0).toUpperCase() + label.slice(1) + " are limited to " + LIMITS[key] + " per order.";
    if (pieces && n > pieces) return label.charAt(0).toUpperCase() + label.slice(1) + " can't be more than the " + pieces + " pieces in the order.";
    return "";
  }

  // ---------------------------------------------------------------
  // MONEY
  // ---------------------------------------------------------------
  function round2(n) { return Math.round(Number(n) * 100) / 100; }

  // base service + add-ons + rush + delivery fee
  function computeBill(priceList, o, deliveryFee) {
    var p = priceList.prices[o.service];
    if (!p) return { billed: 0, base: 0, hanger: 0, steam: 0, addons: 0, rush: 0, delivery: 0, total: 0 };
    var qty = Number(o.qty) || 0;
    var billed = qty > 0 ? Math.max(qty, p.min) : 0;
    var base = round2(billed * p.rate);
    var hanger = round2((Number(o.hanger) || 0) * priceList.hanger);
    var steam = round2((Number(o.steam) || 0) * priceList.steam);
    var rush = o.rush ? priceList.rush : 0;
    var delivery = round2(deliveryFee || 0);
    return { billed: billed, base: base, hanger: hanger, steam: steam, addons: round2(hanger + steam),
             rush: rush, delivery: delivery, total: round2(base + hanger + steam + rush + delivery) };
  }

  // ---------------------------------------------------------------
  // DELIVERY FEE - automatic, from the distance between shop and customer
  // ---------------------------------------------------------------
  function straightKm(lat1, lng1, lat2, lng2) {                 // haversine formula
    var R = 6371, rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  // settings: shop_lat, shop_lng, road_factor, delivery_free_km, delivery_base_fee,
  //           delivery_base_km, delivery_per_km, delivery_max_km
  // roadKm: the real road distance from the route service (OSRM). When it isn't
  // available, the straight distance x road factor is used as an estimate.
  function deliveryQuote(s, lat, lng, roadKm) {
    lat = Number(lat); lng = Number(lng);
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false, error: "Pick the address on the map." };
    var byRoad = roadKm !== undefined && roadKm !== null && isFinite(Number(roadKm)) && Number(roadKm) >= 0;
    var km = byRoad ? round2(Number(roadKm)) : round2(straightKm(Number(s.shop_lat), Number(s.shop_lng), lat, lng) * Number(s.road_factor || 1));
    if (km > Number(s.delivery_max_km)) {
      return { ok: false, km: km, byRoad: byRoad, error: "Too far for delivery (" + km + " km). The shop delivers up to " + s.delivery_max_km + " km." };
    }
    var fee = 0;
    if (km > Number(s.delivery_free_km)) {
      fee = Number(s.delivery_base_fee) + Math.max(0, Math.ceil(km - Number(s.delivery_base_km))) * Number(s.delivery_per_km);
    }
    return { ok: true, km: km, fee: round2(fee), byRoad: byRoad };
  }

  return {
    EMAIL_DOMAINS: EMAIL_DOMAINS, PASSWORD_RULES: PASSWORD_RULES,
    checkEmail: checkEmail, checkPassword: checkPassword, checkPersonName: checkPersonName,
    checkText: checkText, checkPhone: checkPhone, cleanPhone: cleanPhone, cleanSpaces: cleanSpaces,
    wordLooksReal: wordLooksReal, round2: round2, computeBill: computeBill,
    straightKm: straightKm, deliveryQuote: deliveryQuote,
    LIMITS: LIMITS, checkQty: checkQty, checkCount: checkCount
  };
});