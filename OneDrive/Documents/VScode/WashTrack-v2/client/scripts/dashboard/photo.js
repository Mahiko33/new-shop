// =====================================================================
// photo.js - your own profile photo (top right, in the account menu, and
// on My Account). Pick a picture, drag / zoom it inside the circle, save.
// The page makes a small 256 x 256 JPEG; the server keeps it in the
// database (user_photos), so it shows on any PC you log in from.
// Every <img class="my-photo"> on the page shows it.
// =====================================================================
var Photo = (function () {
  var DEFAULT = "/images/avatar.png";
  var OUT = 256;                          // size of the saved photo (pixels)
  var VIEW = 240;                         // size of the circle in the pop-up
  var MAX_FILE = 15 * 1024 * 1024;        // bigger files are refused before opening them

  function url() { return MY_PHOTO ? "/api/account/photo?v=" + encodeURIComponent(MY_PHOTO) : DEFAULT; }
  // another account's photo (the Admin sees the Cashier's on My Account)
  function urlFor(id, version) {
    if (CURRENT_USER && id === CURRENT_USER.id) return url();
    return version ? "/api/account/photo?user=" + id + "&v=" + encodeURIComponent(version) : DEFAULT;
  }
  function setSrc(img, src) {
    img.onerror = function () { img.onerror = null; img.src = DEFAULT; };
    if (img.getAttribute("src") !== src) img.src = src;
  }

  // every picture of "me" on the page, other accounts' pictures (data-photo-of="ID"), and the Remove buttons
  function show() {
    document.querySelectorAll("img.my-photo").forEach(function (img) { setSrc(img, url()); });
    document.querySelectorAll("img[data-photo-of]").forEach(function (img) {
      var id = Number(img.dataset.photoOf), a = ACCOUNTS.filter(function (x) { return x.id === id; })[0];
      setSrc(img, urlFor(id, a && a.photo));
    });
    document.querySelectorAll('[data-photo="remove"]').forEach(function (b) { b.hidden = !MY_PHOTO; });
  }

  // When the Cashier changes (or removes) their photo, the Admin's My Account shows it by itself:
  // while My Account is open, ask the server every 15 seconds which photo each account has.
  function checkPhotos() {
    if (!CURRENT_USER) return;
    fetch("/api/account/photos", { headers: { Accept: "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (d) {
        if (!d || !d.photos) return;
        var changed = false, mine = d.photos[CURRENT_USER.id] || null;
        if (mine !== MY_PHOTO) { MY_PHOTO = mine; changed = true; }
        ACCOUNTS.forEach(function (a) {
          var v = d.photos[a.id] || null;
          if ((a.photo || null) !== v) { a.photo = v; changed = true; }
        });
        if (changed) show();
      })
      .catch(function () { /* try again next time */ });
  }
  setInterval(function () { if (!document.hidden && window.current === "account") checkPhotos(); }, 15000);
  window.addEventListener("hashchange", function () { if (location.hash === "#account") checkPhotos(); });

  function choose() {
    if (typeof showWhoMenu === "function") showWhoMenu(false);
    var input = $("photoFile");
    input.value = "";                     // so choosing the same file again still works
    input.click();
  }

  function picked(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast("⚠ Choose a picture (JPG, PNG or WebP).", "bad"); return; }
    if (file.size > MAX_FILE) { toast("⚠ That picture is bigger than 15 MB. Choose a smaller one.", "bad"); return; }
    var img = new Image(), src = URL.createObjectURL(file);
    img.onload = function () { edit(img).finally(function () { URL.revokeObjectURL(src); }); };
    img.onerror = function () {
      URL.revokeObjectURL(src);
      toast("⚠ This picture can't be opened here. Choose a JPG or PNG picture.", "bad");
    };
    img.src = src;
  }

  // the pop-up: move and zoom the picture inside the circle, then save
  async function edit(img) {
    var W = img.naturalWidth, H = img.naturalHeight;
    var base = Math.max(VIEW / W, VIEW / H);          // at zoom 1 the picture just fills the circle
    var zoom = 1, dx = 0, dy = 0, drag = null;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var answer = modal({
      title: "Your profile photo",
      html: '<div class="photo-edit">' +
        '<canvas id="photoCanvas" width="' + VIEW * dpr + '" height="' + VIEW * dpr + '" tabindex="0" ' +
          'aria-label="Photo preview. Drag it, or use the arrow keys, to move the picture."></canvas>' +
        '<label class="photo-zoom"><span>Zoom</span><input type="range" id="photoZoom" min="1" max="4" step="0.01" value="1"></label>' +
        '<p class="muted note">Drag the picture to move it. What is inside the circle is shown at the top right.</p>' +
        "</div>",
      ok: "Save photo", cancel: "Cancel"
    });
    var canvas = $("photoCanvas"), slider = $("photoZoom");
    canvas.style.width = canvas.style.height = VIEW + "px";

    function keepInside() {                           // the picture must always cover the whole circle
      var s = base * zoom, mx = Math.max(0, (W * s - VIEW) / 2), my = Math.max(0, (H * s - VIEW) / 2);
      dx = Math.min(mx, Math.max(-mx, dx));
      dy = Math.min(my, Math.max(-my, dy));
    }
    // draws the picture on a square canvas of `size` pixels: the preview (with the circle) or the saved photo
    function paint(c, size, preview) {
      var g = c.getContext("2d"), k = size / VIEW, s = base * zoom * k, w = W * s, h = H * s, r = size / 2;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, size, size);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(img, (size - w) / 2 + dx * k, (size - h) / 2 + dy * k, w, h);
      if (!preview) return;
      g.fillStyle = "rgba(12, 14, 29, .6)";           // darken the corners outside the circle
      g.beginPath(); g.rect(0, 0, size, size); g.arc(r, r, r - k, 0, Math.PI * 2); g.fill("evenodd");
      g.strokeStyle = "rgba(255, 255, 255, .9)";
      g.lineWidth = 2 * k;
      g.beginPath(); g.arc(r, r, r - k, 0, Math.PI * 2); g.stroke();
    }
    function draw() { keepInside(); paint(canvas, VIEW * dpr, true); }
    function setZoom(z) { zoom = Math.min(4, Math.max(1, z)); slider.value = zoom; draw(); }

    canvas.addEventListener("pointerdown", function (e) {
      drag = { x: e.clientX, y: e.clientY, dx: dx, dy: dy };
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add("dragging");
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!drag) return;
      dx = drag.dx + e.clientX - drag.x;
      dy = drag.dy + e.clientY - drag.y;
      draw();
    });
    ["pointerup", "pointercancel"].forEach(function (t) {
      canvas.addEventListener(t, function () { drag = null; canvas.classList.remove("dragging"); });
    });
    canvas.addEventListener("wheel", function (e) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
    canvas.addEventListener("keydown", function (e) {
      var step = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
      if (!step) return;
      e.preventDefault();
      dx += step[0];
      dy += step[1];
      draw();
    });
    slider.addEventListener("input", function () { setZoom(Number(slider.value)); });
    draw();

    if (!(await answer)) return;
    var out = document.createElement("canvas"), data = "";
    out.width = out.height = OUT;
    paint(out, OUT, false);
    // a small JPEG (the server takes up to about 75 KB)
    [0.9, 0.8, 0.65, 0.5].some(function (q) { data = out.toDataURL("image/jpeg", q); return data.length < 90000; });
    try {
      var r = await api("PUT", "/api/account/photo", { image: data });
      MY_PHOTO = r.photo;
      show();
      toast("Your profile photo was saved.", "good");
    } catch (ex) {
      toast("⚠ " + esc(ex.message), "bad");
    }
  }

  async function remove() {
    if (typeof showWhoMenu === "function") showWhoMenu(false);
    if (!(await modal({ title: "Remove your photo?", html: "<p>The default picture will be shown instead.</p>", ok: "Remove photo", danger: true }))) return;
    try {
      await api("DELETE", "/api/account/photo");
      MY_PHOTO = null;
      show();
      toast("Your profile photo was removed.", "good");
    } catch (ex) {
      toast("⚠ " + esc(ex.message), "bad");
    }
  }

  // buttons anywhere on the page: data-photo="change" / data-photo="remove"
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-photo]");
    if (!b) return;
    if (b.dataset.photo === "change") choose();
    else if (b.dataset.photo === "remove") remove();
  });
  document.addEventListener("change", function (e) {
    if (e.target.id === "photoFile") picked(e.target.files && e.target.files[0]);
  });

  return { show: show, url: url, urlFor: urlFor, check: checkPhotos };
})();
