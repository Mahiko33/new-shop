// login.js - logs in, and resets a forgotten password with a code sent by email.
// The checks come from /shared/rules.js (the same file the server uses).
// The page must be opened through the server: http://localhost:3000
document.addEventListener("DOMContentLoaded", function () {
  var DASHBOARD_URL = "../Dashboard/dashboard.html";
  var $ = function (id) { return document.getElementById(id); };

  function show(el, message, ok) {
    el.textContent = message || "";
    el.classList.toggle("ok", !!ok);
  }

  async function post(url, body) {
    var res;
    try {
      res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch (e) {
      throw new Error("Can't reach the server. Is it running? (npm start)");
    }
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { var err = new Error(data.error || "Something went wrong."); err.status = res.status; throw err; }
    return data;
  }

  if (location.protocol === "file:") {
    show($("error"), "Start the server first (npm start), then open http://localhost:3000");
  }

  // Show / hide password buttons
  document.querySelectorAll("[data-toggle]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var input = $(btn.dataset.toggle), hidden = input.type === "password";
      input.type = hidden ? "text" : "password";
      btn.textContent = hidden ? "Hide" : "Show";
      btn.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
    });
  });

  // ======================= LOGIN =======================
  var loginForm = $("loginForm"), emailInput = $("email"), passwordInput = $("password");
  var loginBtn = loginForm.querySelector('button[type="submit"]');

  function loginError(message, field) {
    show($("error"), message);
    emailInput.classList.remove("invalid");
    passwordInput.classList.remove("invalid");
    if (field) field.classList.add("invalid");
  }

  loginForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    var email = emailInput.value.trim();
    var password = passwordInput.value;
    var emailProblem = Rules.checkEmail(email);
    if (emailProblem) { loginError(emailProblem, emailInput); emailInput.focus(); return; }
    if (!password) { loginError("Please enter your password.", passwordInput); passwordInput.focus(); return; }

    loginBtn.disabled = true;
    loginBtn.textContent = "Logging in...";
    try {
      await post("/api/login", { email: email, password: password });
      loginError("");
      window.location.href = DASHBOARD_URL;
      return;
    } catch (err) {
      loginError(err.message, err.status === 401 ? passwordInput : null);
      if (err.status === 401) { passwordInput.value = ""; passwordInput.focus(); }
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = "login";
    }
  });

  [emailInput, passwordInput].forEach(function (input) {
    input.addEventListener("input", function () { loginError(""); });
  });

  // ======================= FORGOT PASSWORD =======================
  var resetForm = $("resetForm"), step = "email";

  // live checklist of the password rules
  $("pwRules").innerHTML = Rules.PASSWORD_RULES.map(function (r) {
    return '<li data-rule="' + r.id + '">' + r.label + "</li>";
  }).join("");
  $("newPassword").addEventListener("input", function () {
    var p = this.value;
    Rules.PASSWORD_RULES.forEach(function (r) {
      document.querySelector('[data-rule="' + r.id + '"]').classList.toggle("ok", r.test(p));
    });
  });

  function setStep(s) {
    step = s;
    $("stepEmail").hidden = s !== "email";
    $("stepCode").hidden = s !== "code";
    $("resendBtn").hidden = s !== "code";
    $("resetBtn").textContent = s === "email" ? "Send code" : "Change password";
  }

  $("forgotBtn").addEventListener("click", function () {
    loginForm.hidden = true;
    resetForm.hidden = false;
    $("resetEmail").value = emailInput.value.trim();
    show($("resetError"), "");
    setStep("email");
    $("resetEmail").focus();
  });

  $("backBtn").addEventListener("click", function () {
    resetForm.hidden = true;
    loginForm.hidden = false;
    emailInput.focus();
  });

  async function sendCode() {
    var email = $("resetEmail").value.trim();
    var problem = Rules.checkEmail(email);
    if (problem) { show($("resetError"), problem); $("resetEmail").focus(); return; }
    var data = await post("/api/password/forgot", { email: email });
    $("sentNote").textContent = data.message;
    show($("resetError"), "");
    setStep("code");
    $("code").focus();
  }

  $("resendBtn").addEventListener("click", function () {
    sendCode().catch(function (err) { show($("resetError"), err.message); });
  });

  resetForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    var btn = $("resetBtn");
    btn.disabled = true;
    try {
      if (step === "email") { await sendCode(); return; }

      var code = $("code").value.trim(), p1 = $("newPassword").value, p2 = $("confirmPassword").value;
      var email = $("resetEmail").value.trim();
      if (!/^\d{6}$/.test(code)) { show($("resetError"), "Enter the 6-digit code from the email."); $("code").focus(); return; }
      var pwProblem = Rules.checkPassword(p1, email);
      if (pwProblem) { show($("resetError"), pwProblem); $("newPassword").focus(); return; }
      if (p1 !== p2) { show($("resetError"), "The two passwords don't match."); $("confirmPassword").focus(); return; }

      var data = await post("/api/password/reset", { email: email, code: code, newPassword: p1, confirmPassword: p2 });
      resetForm.hidden = true;
      loginForm.hidden = false;
      emailInput.value = email;
      passwordInput.value = "";
      show($("error"), data.message, true);
      passwordInput.focus();
    } catch (err) {
      show($("resetError"), err.message);
    } finally {
      btn.disabled = false;
    }
  });
});
