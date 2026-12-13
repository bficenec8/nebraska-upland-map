// iPhone / iPad install guide.
// iOS has no "Install app" pop-up, so Safari users get a short card with the Add to Home Screen steps.
// Shown only on iOS, only when the app is running in the browser (not already installed), after the splash.
// "Not now" hides it for 14 days; "Got it" hides it for good. Open ?install on any device to preview it.
(function () {
  var KEY = 'upland-ios-install';
  var ua = navigator.userAgent;
  var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var installed = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  var preview = /[?&]install\b/.test(location.search);
  var state = {};
  try { state = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { state = {}; }
  var snoozed = state.done || (state.until && Date.now() < state.until);
  if (!preview && (!isIOS || installed || snoozed)) return;

  var SHARE = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  var ADD = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
    '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';

  function remember(obj) { try { localStorage.setItem(KEY, JSON.stringify(obj)); } catch (e) { /* private mode */ } }

  function show() {
    if (document.getElementById('ios-install')) return;
    var card = document.createElement('div');
    card.id = 'ios-install';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Install Nebraska Upland Hunter on your iPhone');
    card.innerHTML =
      '<button class="ii-close" aria-label="Close">×</button>' +
      '<div class="ii-head"><img src="apple-touch-icon.png" alt="" width="44" height="44">' +
      '<div><b>Install on your iPhone</b><span>Opens full screen, works offline, keeps your hunt log.</span></div></div>' +
      '<ol>' +
      '<li><span class="ii-ic">' + SHARE + '</span><span>Tap <b>Share</b>. In Safari it may be under the <b>⋯</b> button.</span></li>' +
      '<li><span class="ii-ic">' + ADD + '</span><span>Scroll down and tap <b>Add to Home Screen</b>.</span></li>' +
      '<li><span class="ii-ic ii-num">✓</span><span>Tap <b>Add</b>, then open the app from your home screen.</span></li>' +
      '</ol>' +
      '<div class="ii-btns"><button class="btn small secondary ii-later">Not now</button><button class="btn small ii-done">Got it</button></div>';
    document.body.appendChild(card);
    var close = function (obj) { if (!preview) remember(obj); card.remove(); };
    card.querySelector('.ii-close').onclick = function () { close({ until: Date.now() + 14 * 864e5 }); };
    card.querySelector('.ii-later').onclick = function () { close({ until: Date.now() + 14 * 864e5 }); };
    card.querySelector('.ii-done').onclick = function () { close({ done: true }); };
  }

  // Wait for the loading screen to finish, then give the map a moment to settle.
  function whenReady() {
    var s = document.getElementById('splash');
    if (s && document.body.contains(s)) return setTimeout(whenReady, 400);
    setTimeout(show, 1200);
  }
  window.showInstallGuide = show;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', whenReady); else whenReady();
})();
