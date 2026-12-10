/* Pulse landing: PWA install flow + tiny helpers */
(function () {
  "use strict";

  // Register the service worker (enables installability + offline shell).
  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register("/sw.js").catch(function () {});
  }

  var deferredPrompt = null;
  var modal = document.getElementById("installModal");
  var hint = document.querySelector(".js-install-hint");

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredPrompt = e;
    if (hint) hint.textContent = "✓ Pulse can be installed on this device — hit the button above.";
  });

  function openModal() { if (modal) modal.hidden = false; }
  function closeModal() { if (modal) modal.hidden = true; }

  function tryInstall() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function () { deferredPrompt = null; closeModal(); });
    } else {
      openModal();
    }
  }

  document.querySelectorAll(".js-install").forEach(function (b) {
    b.addEventListener("click", tryInstall);
  });
  var closeBtn = document.getElementById("installClose");
  if (closeBtn) closeBtn.addEventListener("click", closeModal);
  var promptBtn = document.getElementById("installPromptBtn");
  if (promptBtn) promptBtn.addEventListener("click", tryInstall);
  if (modal) modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });

  window.addEventListener("appinstalled", function () {
    if (hint) hint.textContent = "✓ Pulse is installed. Find it on your home screen / app list.";
    closeModal();
  });
})();
