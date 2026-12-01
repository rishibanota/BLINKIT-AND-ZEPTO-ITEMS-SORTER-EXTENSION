/* Runs in the page's MAIN world so it can see the site's own fetch/XHR
   traffic. Clean API data is forwarded to the content script, which builds
   the panel. DOM scraping in content.js is the fallback. */
(function () {
  "use strict";

  const CHANNEL = "__pricePanelData__";

  function post(products, url) {
    try {
      window.postMessage({
        __pricePanel: true,
        type: "PRODUCTS",
        products: products,
        url: url,
        pageUrl: location.href
      }, "*");
    } catch (e) { /* ignore */ }
  }

  function handle(url, text) {
    if (!url || typeof text !== "string" || text.length < 80) return;
    // Search/layout/recommendation responses carry clean product data.
    // Other endpoints are ignored so banners/analytics never become products.
    if (!/search|feed|layout|collection|plp|home|buy-again|get_page|listing|widget/i.test(url)) return;
    let data;
    try { data = JSON.parse(text); } catch (e) { return; }
    let products = [];
    try {
      const parser = window.__PricePanelParse;
      if (!parser) return;
      products = parser.parseResponse(data, url) || [];
    } catch (e) { return; }
    if (products.length) post(products, url);
  }

  function urlOf(arg) {
    if (typeof arg === "string") return arg;
    if (arg && typeof arg === "object") {
      if (arg.url) return arg.url;
      if (arg.href) return arg.href;
    }
    return "";
  }

  /* ----- fetch ----- */
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function () {
      const args = Array.prototype.slice.call(arguments);
      const url = urlOf(args[0]);
      let result;
      try {
        result = origFetch.apply(this, args);
      } catch (e) {
        throw e;
      }
      try {
        Promise.resolve(result).then(function (res) {
          if (!res || typeof res.clone !== "function") return;
          const clone = res.clone();
          clone.text().then(function (t) { handle(url, t); }).catch(function () {});
        }).catch(function () {});
      } catch (e) { /* ignore */ }
      return result;
    };
  }

  /* ----- XMLHttpRequest ----- */
  const OrigXHR = window.XMLHttpRequest;
  if (OrigXHR && OrigXHR.prototype) {
    const origOpen = OrigXHR.prototype.open;
    const origSend = OrigXHR.prototype.send;

    OrigXHR.prototype.open = function (method, url) {
      try { this.__ppUrl = url; } catch (e) { /* ignore */ }
      return origOpen.apply(this, arguments);
    };

    OrigXHR.prototype.send = function () {
      const self = this;
      try {
        self.addEventListener("load", function () {
          try {
            if (self.responseType === "" || self.responseType === "text") {
              handle(self.__ppUrl, self.responseText);
            }
          } catch (e) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }
      return origSend.apply(this, arguments);
    };
  }

  /* ----- SPA navigation notifications ----- */
  function notifyNav() {
    try {
      window.postMessage({ __pricePanel: true, type: "NAV", pageUrl: location.href }, "*");
    } catch (e) { /* ignore */ }
  }
  ["pushState", "replaceState"].forEach(function (fn) {
    const orig = history[fn];
    if (typeof orig !== "function") return;
    history[fn] = function () {
      const res = orig.apply(this, arguments);
      notifyNav();
      return res;
    };
  });
  window.addEventListener("popstate", notifyNav);
})();
