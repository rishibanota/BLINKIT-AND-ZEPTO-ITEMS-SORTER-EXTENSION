(function () {
  "use strict";

  const toggle = document.getElementById("pp-toggle");
  const scanBtn = document.getElementById("pp-scan");
  const status = document.getElementById("pp-status");

  function activeTab() {
    return new Promise(function (resolve) {
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
          resolve(tabs && tabs[0] ? tabs[0].id : null);
        });
      } catch (e) { resolve(null); }
    });
  }

  function send(msg) {
    activeTab().then(function (id) {
      if (id === null) return;
      try {
        chrome.tabs.sendMessage(id, msg, function () {
          if (chrome.runtime.lastError) {
            status.textContent = "Open a Blinkit or Zepto page first.";
          }
        });
      } catch (e) {
        status.textContent = "Open a Blinkit or Zepto page first.";
      }
    });
  }

  try {
    chrome.storage.local.get({ ppEnabled: true }, function (res) {
      toggle.checked = res.ppEnabled !== false;
    });
  } catch (e) { /* ignore */ }

  toggle.addEventListener("change", function () {
    try { chrome.storage.local.set({ ppEnabled: toggle.checked }); } catch (e) { /* ignore */ }
    send({ type: "TOGGLE", value: toggle.checked });
  });

  scanBtn.addEventListener("click", function () {
    send({ type: "SCAN" });
    status.textContent = "Scanning…";
    setTimeout(function () {
      if (status.textContent === "Scanning…") status.textContent = "";
    }, 1200);
  });
})();
