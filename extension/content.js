/* Builds the side panel. Primary data comes from network-hook.js (MAIN world);
   a DOM scraper runs as a fallback and keeps the panel in sync while you
   scroll / load more results. */
(function () {
  "use strict";

  const CHANNEL = "__pricePanelData__";
  const MAX_ITEMS = 300;

  let allProducts = [];
  let sortMode = "value";
  let enabled = true;
  let panel = null;
  let listEl = null;
  let countEl = null;
  let siteEl = null;
  let launcher = null;
  let open = true;
  let scanTimer = null;
  let lastQuery = "";

  const siteName = /blinkit/i.test(location.hostname) ? "Blinkit" : "Zepto";

  function queryFromUrl() {
    try {
      const p = new URL(location.href).searchParams;
      return p.get("q") || p.get("search") || p.get("query") || p.get("keyword") || "";
    } catch (e) { return ""; }
  }

  function labelFor(p) {
    if (p.unitType === "volume") {
      return {
        main: "₹" + p.pricePerUnit.toFixed(2) + "/ml",
        sub: "₹" + (p.pricePerUnit * 1000).toFixed(0) + "/L"
      };
    }
    if (p.unitType === "count") {
      return { main: "₹" + p.pricePerUnit.toFixed(2) + "/pc", sub: "per piece" };
    }
    return {
      main: "₹" + p.pricePerUnit.toFixed(2) + "/g",
      sub: "₹" + (p.pricePerUnit * 100).toFixed(0) + "/100g"
    };
  }

  /* ---------- state ---------- */
  function mergeProducts(incoming) {
    if (!Array.isArray(incoming)) return;
    const parser = window.__PricePanelParse;
    const valid = parser && parser.isValidProduct;
    const byId = new Map();
    for (const p of allProducts) byId.set(p.id, p);
    for (const p of incoming) {
      if (!p || !p.id) continue;
      if (valid && !valid(p)) continue;
      if (!valid && (!p.price || !p.grams || !Number.isFinite(p.pricePerUnit))) continue;
      byId.set(p.id, p);
    }
    allProducts = Array.from(byId.values());
    if (allProducts.length > MAX_ITEMS) allProducts = allProducts.slice(-MAX_ITEMS);
    render();
  }

  function maybeResetOnQueryChange() {
    const q = queryFromUrl();
    if (q !== lastQuery) {
      lastQuery = q;
      allProducts = [];
      render();
    }
  }

  /* ---------- DOM scraping fallback ---------- */
  function scan() {
    if (!enabled) return;
    maybeResetOnQueryChange();
    try {
      const parser = window.__PricePanelParse;
      if (parser && parser.extractFromDOM) {
        mergeProducts(parser.extractFromDOM(document, siteName));
      }
    } catch (e) { /* ignore malformed pages */ }
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 450);
  }

  /* ---------- UI ---------- */
  function ensureUI() {
    if (!document.body) { setTimeout(ensureUI, 100); return; }
    if (panel) return;

    launcher = document.createElement("button");
    launcher.id = "pp-launcher";
    launcher.type = "button";
    launcher.title = "Show per-gram prices";
    launcher.textContent = "₹/g";
    launcher.addEventListener("click", function (e) {
      e.stopPropagation();
      setOpen(!open);
    });
    document.body.appendChild(launcher);

    panel = document.createElement("div");
    panel.id = "pp-panel";
    panel.innerHTML =
      '<div class="pp-head">' +
        '<div class="pp-brand"><span class="pp-mark">₹/g</span>' +
          '<div><div class="pp-h1">Price per gram</div>' +
          '<div class="pp-sub"><span id="pp-site"></span> · <span id="pp-count"></span></div></div>' +
        '</div>' +
        '<button id="pp-close" class="pp-icon" title="Close panel">×</button>' +
      '</div>' +
      '<div class="pp-tools">' +
        '<label class="pp-sort-label">Sort ' +
          '<select id="pp-sort">' +
            '<option value="value">Best value first</option>' +
            '<option value="page">Page order</option>' +
          '</select>' +
        '</label>' +
        '<button id="pp-refresh" class="pp-btn">Refresh</button>' +
      '</div>' +
      '<div id="pp-list" class="pp-list"></div>' +
      '<div class="pp-foot">Prices read from items on this page. Tap a product to open it.</div>';
    document.body.appendChild(panel);

    listEl = panel.querySelector("#pp-list");
    countEl = panel.querySelector("#pp-count");
    siteEl = panel.querySelector("#pp-site");
    if (siteEl) siteEl.textContent = siteName;

    panel.querySelector("#pp-close").addEventListener("click", function (e) {
      e.stopPropagation();
      setOpen(false);
    });
    panel.querySelector("#pp-refresh").addEventListener("click", function (e) {
      e.stopPropagation();
      scan();
    });
    panel.querySelector("#pp-sort").addEventListener("change", function (e) {
      sortMode = e.target.value;
      render();
    });

    setOpen(open);
    render();
  }

  function setOpen(value) {
    open = value;
    if (panel) panel.classList.toggle("pp-hidden", !open);
    if (launcher) launcher.classList.toggle("pp-hidden", open);
  }

  function setEnabled(value) {
    enabled = !!value;
    try { chrome.storage.local.set({ ppEnabled: enabled }); } catch (e) { /* ignore */ }
    if (!enabled) setOpen(false);
    else setOpen(true);
  }

  function render() {
    if (!listEl) return;
    const items = allProducts.filter(function (p) { return !p.outOfStock && p.price > 0 && p.grams > 0; });
    if (countEl) countEl.textContent = items.length + (items.length === 1 ? " item" : " items");

    if (sortMode === "value") {
      items.sort(function (a, b) { return a.pricePerUnit - b.pricePerUnit; });
    }

    listEl.textContent = "";
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "pp-empty";
      empty.textContent = "Search for something on " + siteName + ". Products will appear here automatically.";
      listEl.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      const lab = labelFor(p);
      const row = document.createElement(p.link ? "a" : "div");
      row.className = "pp-row" + (sortMode === "value" && i === 0 ? " pp-best" : "");
      if (p.link) { row.href = p.link; row.target = "_blank"; row.rel = "noopener noreferrer"; }

      const rank = document.createElement("span");
      rank.className = "pp-rank";
      rank.textContent = sortMode === "value" && i === 0 ? "★" : String(i + 1);

      const info = document.createElement("div");
      info.className = "pp-info";
      const name = document.createElement("div");
      name.className = "pp-name";
      name.textContent = p.name;
      const meta = document.createElement("div");
      meta.className = "pp-meta";
      meta.textContent = (p.pack || Math.round(p.grams) + " g") + "  ·  ₹" + p.price.toFixed(2) +
        (p.mrp > p.price ? "  ·  ₹" + p.mrp.toFixed(2) + " MRP" : "");
      info.appendChild(name);
      info.appendChild(meta);

      const rate = document.createElement("div");
      rate.className = "pp-rate";
      const main = document.createElement("div");
      main.className = "pp-rate-main";
      main.textContent = lab.main;
      const sub = document.createElement("div");
      sub.className = "pp-rate-sub";
      sub.textContent = lab.sub;
      rate.appendChild(main);
      rate.appendChild(sub);

      row.appendChild(rank);
      row.appendChild(info);
      row.appendChild(rate);
      fragment.appendChild(row);
    }
    listEl.appendChild(fragment);
  }

  /* ---------- wiring ---------- */
  try {
    chrome.storage.local.get({ ppEnabled: true }, function (res) {
      enabled = res.ppEnabled !== false;
      ensureUI();
      if (enabled) scan();
    });
  } catch (e) {
    ensureUI();
    scan();
  }

  window.addEventListener("message", function (e) {
    if (!e || e.source !== window || !e.data) return;
    if (e.data.__pricePanel !== true || e.data.type !== "PRODUCTS") return;
    maybeResetOnQueryChange();
    mergeProducts(e.data.products);
  });

  chrome.runtime.onMessage && chrome.runtime.onMessage.addListener(function (msg) {
    if (!msg || !msg.type) return;
    if (msg.type === "SCAN") scan();
    if (msg.type === "TOGGLE") setEnabled(msg.value === undefined ? !enabled : msg.value);
    if (msg.type === "STATE") {
      try { chrome.runtime.sendMessage({ type: "STATE_RESULT", value: enabled, count: allProducts.length }); } catch (e) { /* ignore */ }
    }
  });

  if (typeof MutationObserver !== "undefined") {
    const observer = new MutationObserver(function () { scheduleScan(); });
    observer.observe(document.documentElement || document, { childList: true, subtree: true });
  }
  window.addEventListener("load", function () { scheduleScan(); });
  setInterval(function () { scheduleScan(); }, 2500);
})();
