/* Builds the side panel. Primary data comes from network-hook.js (MAIN world);
   a DOM scraper runs as a fallback and keeps the panel in sync while you
   scroll / load more results. */
(function () {
  "use strict";

  const MAX_ITEMS = 300;

  let allProducts = [];
  let sortMode = "value";
  let unitFilter = "all";
  let enabled = true;
  let panel = null;
  let listEl = null;
  let countEl = null;
  let siteEl = null;
  let unitsEl = null;
  let launcher = null;
  let open = true;
  let scanTimer = null;
  let lastUrl = "";
  let filterText = "";
  let filterEl = null;

  const siteName = /blinkit/i.test(location.hostname) ? "Blinkit" : "Zepto";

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

  function fallbackKey(p) {
    const norm = String(p.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return [String(p.site || "").toLowerCase(), norm, Math.round(p.price * 100), Math.round(p.grams * 100)].join("|");
  }

  /* ---------- state ---------- */
  function mergeProducts(incoming) {
    if (!Array.isArray(incoming) || !incoming.length) return;
    const parser = window.__PricePanelParse;
    const valid = parser && parser.isValidProduct;
    const byId = new Map();
    const byFallback = new Map();

    for (const p of allProducts) {
      byId.set(p.id, p);
      byFallback.set(fallbackKey(p), p.id);
    }

    let changed = false;
    for (const p of incoming) {
      if (!p || !p.id) continue;
      if (valid && !valid(p)) continue;
      if (!valid && (!p.price || !p.grams || !Number.isFinite(p.pricePerUnit))) continue;

      const fk = fallbackKey(p);
      const existingId = byId.has(p.id) ? p.id : byFallback.get(fk);
      if (existingId) {
        const prev = byId.get(existingId);
        // Prefer richer API entry over DOM entry, and preserve link/brand if missing.
        const preferIncoming = p.source === "api" || prev.source !== "api";
        if (preferIncoming) {
          const merged = Object.assign({}, prev, p, {
            link: p.link || prev.link || "",
            brand: p.brand || prev.brand || "",
            pack: p.pack || prev.pack || ""
          });
          if (existingId !== p.id) byId.delete(existingId);
          byId.set(merged.id, merged);
          byFallback.set(fk, merged.id);
          changed = true;
        }
      } else {
        byId.set(p.id, p);
        byFallback.set(fk, p.id);
        changed = true;
      }
    }

    if (!changed) return;
    allProducts = Array.from(byId.values());
    if (allProducts.length > MAX_ITEMS) allProducts = allProducts.slice(-MAX_ITEMS);
    render();
  }

  function money(n) {
    if (!Number.isFinite(n)) return "₹0";
    return "₹" + (Math.abs(n - Math.round(n)) < 0.005 ? String(Math.round(n)) : n.toFixed(2));
  }

  function pageKey(rawUrl) {
    try {
      const u = new URL(rawUrl || location.href);
      return u.pathname + u.search;
    } catch (e) {
      return rawUrl || location.href;
    }
  }

  function maybeResetOnQueryChange() {
    const key = pageKey();
    if (key !== lastUrl) {
      lastUrl = key;
      allProducts = [];
      unitFilter = "all";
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

  function scheduleScan(delay) {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, typeof delay === "number" ? delay : 450);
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
        '<input id="pp-filter" class="pp-filter" type="search" placeholder="Filter products…" autocomplete="off" spellcheck="false">' +
        '<div id="pp-units" class="pp-units pp-hidden"></div>' +
        '<div class="pp-tools-row">' +
          '<label class="pp-sort-label">Sort ' +
            '<select id="pp-sort">' +
              '<option value="value">Best value first</option>' +
              '<option value="price">Lowest price</option>' +
              '<option value="discount">Biggest discount</option>' +
              '<option value="page">Page order</option>' +
            '</select>' +
          '</label>' +
          '<button id="pp-refresh" class="pp-btn">Refresh</button>' +
        '</div>' +
      '</div>' +
      '<div id="pp-list" class="pp-list"></div>' +
      '<div class="pp-foot">Prices read from items on this page. Tap a product to open it.</div>';
    document.body.appendChild(panel);

    listEl = panel.querySelector("#pp-list");
    countEl = panel.querySelector("#pp-count");
    siteEl = panel.querySelector("#pp-site");
    unitsEl = panel.querySelector("#pp-units");
    filterEl = panel.querySelector("#pp-filter");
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
    if (filterEl) {
      filterEl.addEventListener("input", function (e) {
        filterText = e.target.value || "";
        render();
      });
      filterEl.addEventListener("keydown", function (e) { e.stopPropagation(); });
    }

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
    else { setOpen(true); scan(); }
  }

  function discountPct(p) {
    if (!(p.mrp > p.price)) return 0;
    return Math.round((1 - p.price / p.mrp) * 100);
  }

  function renderUnitChips(items) {
    if (!unitsEl) return;
    const counts = { weight: 0, volume: 0, count: 0 };
    for (let i = 0; i < items.length; i++) {
      if (counts[items[i].unitType] !== undefined) counts[items[i].unitType]++;
    }
    const activeTypes = ["weight", "volume", "count"].filter(function (k) { return counts[k] > 0; });
    if (activeTypes.length <= 1) {
      unitsEl.classList.add("pp-hidden");
      unitsEl.textContent = "";
      if (unitFilter !== "all") unitFilter = "all";
      return;
    }
    if (unitFilter !== "all" && !counts[unitFilter]) unitFilter = "all";

    unitsEl.classList.remove("pp-hidden");
    unitsEl.textContent = "";
    const defs = [
      { key: "all", label: "All (" + items.length + ")" },
      { key: "weight", label: "g/kg (" + counts.weight + ")" },
      { key: "volume", label: "ml/L (" + counts.volume + ")" },
      { key: "count", label: "pcs (" + counts.count + ")" }
    ];
    for (let i = 0; i < defs.length; i++) {
      const d = defs[i];
      if (d.key !== "all" && !counts[d.key]) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pp-chip" + (unitFilter === d.key ? " pp-chip-active" : "");
      btn.textContent = d.label;
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        unitFilter = d.key;
        render();
      });
      unitsEl.appendChild(btn);
    }
  }

  function render() {
    if (!listEl) return;
    const query = filterText.trim().toLowerCase();
    let items = allProducts.filter(function (p) { return !p.outOfStock && p.price > 0 && p.grams > 0; });
    if (query) {
      items = items.filter(function (p) {
        return (p.name + " " + p.brand + " " + p.pack).toLowerCase().indexOf(query) !== -1;
      });
    }

    renderUnitChips(items);
    if (unitFilter !== "all") {
      items = items.filter(function (p) { return p.unitType === unitFilter; });
    }

    if (countEl) {
      countEl.textContent = items.length + (items.length === 1 ? " item" : " items") + (query ? " match" : "");
    }

    if (sortMode === "value") {
      items.sort(function (a, b) { return a.pricePerUnit - b.pricePerUnit; });
    } else if (sortMode === "price") {
      items.sort(function (a, b) { return a.price - b.price; });
    } else if (sortMode === "discount") {
      items.sort(function (a, b) {
        const d = discountPct(b) - discountPct(a);
        return d !== 0 ? d : a.pricePerUnit - b.pricePerUnit;
      });
    }

    listEl.textContent = "";
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "pp-empty";
      empty.textContent = query
        ? "No products match “" + filterText.trim() + "” on this page."
        : "Browse or search on " + siteName + ". Products will appear here automatically.";
      listEl.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      const lab = labelFor(p);
      const best = sortMode === "value" && i === 0;
      const off = discountPct(p);
      const row = document.createElement(p.link ? "a" : "div");
      row.className = "pp-row" + (best ? " pp-best" : "");
      if (p.link) { row.href = p.link; row.target = "_blank"; row.rel = "noopener noreferrer"; }

      const rank = document.createElement("span");
      rank.className = "pp-rank";
      rank.textContent = best ? "★" : String(i + 1);

      const info = document.createElement("div");
      info.className = "pp-info";
      const name = document.createElement("div");
      name.className = "pp-name";
      name.textContent = p.name;

      const meta = document.createElement("div");
      meta.className = "pp-meta";

      const pack = document.createElement("span");
      pack.className = "pp-pack";
      pack.textContent = p.pack || (Math.round(p.grams) + " g");
      meta.appendChild(pack);

      const price = document.createElement("strong");
      price.className = "pp-price";
      price.textContent = money(p.price);
      meta.appendChild(price);

      if (p.mrp > p.price) {
        const mrp = document.createElement("s");
        mrp.className = "pp-mrp";
        mrp.textContent = money(p.mrp);
        meta.appendChild(mrp);

        if (off > 0) {
          const offEl = document.createElement("span");
          offEl.className = "pp-off";
          offEl.textContent = off + "% off";
          meta.appendChild(offEl);
        }
      }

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
    if (!e || e.source !== window || !e.data || e.data.__pricePanel !== true) return;
    if (e.data.type === "NAV") {
      maybeResetOnQueryChange();
      scheduleScan(550);
      return;
    }
    if (e.data.type !== "PRODUCTS") return;
    if (e.data.pageUrl && pageKey(e.data.pageUrl) !== pageKey()) return;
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
