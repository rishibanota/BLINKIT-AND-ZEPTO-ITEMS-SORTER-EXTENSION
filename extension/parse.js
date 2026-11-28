/* Shared parsing helpers. Loaded into both the page (MAIN) and content-script
   (ISOLATED) worlds. Ported from scrape.py so the extension and the script
   agree on how pack sizes and prices are interpreted. */
(function () {
  "use strict";

  function parsePrice(text) {
    if (text === null || text === undefined) return null;
    const cleaned = String(text).replace(/[₹]/g, "").replace(/,/g, "").trim();
    if (!cleaned) return null;
    const n = parseFloat(cleaned.replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n : null;
  }

  function parseWeight(text) {
    if (!text) return { grams: null, unitType: "unknown" };
    let t = String(text).toLowerCase().trim();
    let multiplier = 1;

    // "2 x 450 g" or "450 g x 2"
    let m = t.match(/^(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(g|gm|gms|gram|grams|kg|ml|l|litre|liter)/);
    if (m) {
      multiplier = parseInt(m[1], 10);
      t = m[2] + " " + m[3];
    } else {
      m = t.match(/[x×]\s*(\d+)\s*$/);
      if (m) multiplier = parseInt(m[1], 10);
    }

    // Zepto often writes "1 pack (2 kg)": the parenthesised measure is the
    // real pack size, while "1 pack" is only the number of packs.
    const paren = t.match(/\(\s*(\d+(?:\.\d+)?)(?:\s*-\s*\d+(?:\.\d+)?)?\s*(kg|g|gm|gms|gram|grams|ml|l|ltr|litre|liter|pcs?|pieces?|units?|nos?)\s*\)/);
    if (paren) {
      const pv = parseFloat(paren[1]);
      const pu = paren[2];
      if (pu === "kg") return { grams: pv * 1000, unitType: "weight" };
      if (["g", "gm", "gms", "gram", "grams"].indexOf(pu) !== -1) return { grams: pv, unitType: "weight" };
      if (["l", "ltr", "litre", "liter"].indexOf(pu) !== -1) return { grams: pv * 1000, unitType: "volume" };
      if (/^(pcs?|pieces?|units?|nos?)$/.test(pu)) return { grams: pv, unitType: "count" };
      return { grams: pv, unitType: "volume" };
    }

    m = t.match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|gram|grams|litre|liter|ltr|l|ml|pcs?|pieces?|pack|units?|nos?|capsules?|tablets?|strips?)\b/);
    if (!m) return { grams: null, unitType: "unknown" };

    const val = parseFloat(m[1]);
    const unit = m[2];
    if (unit === "kg") return { grams: val * 1000 * multiplier, unitType: "weight" };
    if (["g", "gm", "gms", "gram", "grams"].indexOf(unit) !== -1) {
      return { grams: val * multiplier, unitType: "weight" };
    }
    if (["l", "ltr", "litre", "liter"].indexOf(unit) !== -1) {
      return { grams: val * 1000 * multiplier, unitType: "volume" };
    }
    if (unit === "ml") return { grams: val * multiplier, unitType: "volume" };
    return { grams: val * multiplier, unitType: "count" };
  }

  function makeProduct(o) {
    const unitType = o.unitType || "weight";
    const per = o.price / o.grams;
    return {
      name: o.name || "",
      brand: o.brand || "",
      price: o.price,
      mrp: o.mrp || o.price,
      grams: o.grams,
      unitType: unitType,
      pricePerUnit: per,
      pack: o.pack || "",
      site: o.site || "",
      link: o.link || "",
      outOfStock: !!o.outOfStock,
      id: [o.site, o.name, o.price, o.grams].join("|").toLowerCase()
    };
  }

  /* ---------- Blinkit ---------- */
  function parseBlinkit(data) {
    const out = [];
    const seen = new Set();
    const snippets = (data && data.response && data.response.snippets) || [];

    function collect(d) {
      if (!d || typeof d !== "object") return;
      const name = d.name && d.name.text;
      if (!name) return;
      const pid = String((d.identity && d.identity.id) || "");
      if (!pid || pid === "product_container" || seen.has(pid)) return;
      seen.add(pid);

      const cart = (((d.atc_action || {}).add_to_cart || {}).cart_item) || {};
      let price = null;
      let mrp = null;
      let unitText = "";

      if (cart.price) {
        price = Number(cart.price);
        mrp = Number(cart.mrp || cart.price);
        unitText = cart.unit || ((d.variant || {}).text || "");
      } else {
        price = parsePrice((d.normal_price || {}).text) || parsePrice((d.mrp || {}).text);
        mrp = parsePrice((d.mrp || {}).text) || price;
        unitText = (d.variant || {}).text || "";
      }
      if (!price || !Number.isFinite(price)) return;

      const w = parseWeight(unitText);
      if (!w.grams || w.grams <= 0) return;

      const soldOut = !!(d.is_sold_out || d.inventory === 0);
      out.push(makeProduct({
        name: name,
        brand: ((d.brand_name || {}).text) || (((d.tracking || {}).click_map || {}).brand) || "",
        price: price,
        mrp: mrp,
        grams: w.grams,
        unitType: w.unitType,
        pack: unitText,
        site: "Blinkit",
        link: "https://blinkit.com/prn/x/prid/" + pid,
        outOfStock: soldOut
      }));
    }

    for (const snippet of snippets) {
      const d = (snippet && snippet.data) || {};
      collect(d);
      const variants = d.variant_list || [];
      for (const v of variants) collect((v && v.data) || {});
    }
    return out;
  }

  /* ---------- Zepto ---------- */
  function parseZepto(data) {
    const out = [];
    const seen = new Set();
    const blocks = (data && data.layout) || [];

    for (const block of blocks) {
      const rdata = ((((block || {}).data || {}).resolver || {}).data) || {};
      const items = rdata.items || [];
      for (const item of items) {
        const pr = item && item.productResponse;
        if (!pr || typeof pr !== "object") continue;
        const product = pr.product || {};
        const variant = pr.productVariant || {};
        const name = product.name || "";
        if (!name) continue;

        const variantId = variant.id || "";
        if (!variantId || seen.has(variantId)) continue;
        seen.add(variantId);

        // Zepto prices arrive in paise.
        const selling = (Number(pr.sellingPrice || pr.discountedSellingPrice || 0)) / 100;
        const mrp = (Number(pr.mrp || 0)) / 100;
        if (!selling) continue;

        const uom = String(variant.unitOfMeasure || "").toUpperCase();
        const packsize = Number(variant.packsize || 0);
        const formatted = variant.formattedPacksize || "";
        let grams = 0;
        let unitType = "weight";

        // The formatted pack text carries the real measure for things like
        // "1 pack (2 kg)", where packsize/uom only say "1 piece".
        const w = parseWeight(formatted);
        if (w.grams && w.grams > 0 && (w.unitType === "weight" || w.unitType === "volume")) {
          grams = w.grams;
          unitType = w.unitType;
        } else if (uom === "GRAM" && packsize) { grams = packsize; unitType = "weight"; }
        else if (uom === "MILLILITRE" && packsize) { grams = packsize; unitType = "volume"; }
        else if (["PIECE", "COUNT", "UNIT"].indexOf(uom) !== -1 && packsize) { grams = packsize; unitType = "count"; }
        else if (w.grams && w.grams > 0) { grams = w.grams; unitType = w.unitType; }
        if (!grams || grams <= 0) continue;

        out.push(makeProduct({
          name: name,
          brand: product.brand || "",
          price: selling,
          mrp: mrp,
          grams: grams,
          unitType: unitType,
          pack: formatted || (Math.round(grams) + " " + (unitType === "weight" ? "g" : unitType === "volume" ? "ml" : "pcs")),
          site: "Zepto",
          link: variantId ? "https://www.zepto.com/pn/x/pvid/" + variantId : "",
          outOfStock: !!pr.outOfStock
        }));
      }
    }
    return out;
  }

  function parseResponse(data, url) {
    if (!data || !url) return [];
    if (/zepto|bff-gateway/i.test(url)) return parseZepto(data);
    if (/blinkit/i.test(url)) return parseBlinkit(data);
    return [];
  }

  /* Guard against NaN, zero, absurd values and bad unit types before a
     product ever reaches the panel. */
  function isValidProduct(p) {
    if (!p || typeof p !== "object") return false;
    if (typeof p.name !== "string" || p.name.trim().length < 2) return false;
    if (!Number.isFinite(p.price) || p.price <= 0 || p.price > 100000) return false;
    if (!Number.isFinite(p.grams) || p.grams <= 0 || p.grams > 1000000) return false;
    if (!Number.isFinite(p.pricePerUnit) || p.pricePerUnit <= 0 || p.pricePerUnit > 100000) return false;
    return ["weight", "volume", "count"].indexOf(p.unitType) !== -1;
  }

  /* ---------- DOM scraping (fallback) ---------- */
  function isPlausibleCard(text, priceRe, packRe, junkRe) {
    if (!text || text.length > 350) return false;
    const prices = text.match(/₹\s*[\d,]+(?:\.\d+)?/g) || [];
    if (prices.length > 4) return false;
    if ((text.match(/\badd\b/gi) || []).length > 1) return false;
    if (!priceRe.test(text) || !packRe.test(text)) return false;
    const lines = text.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
    let names = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length < 4 || !/[a-zA-Z]/.test(line)) continue;
      if (priceRe.test(line) || packRe.test(line) || junkRe.test(line)) continue;
      names++;
    }
    return names >= 1;
  }

  function extractFromDOM(doc, siteName) {
    const out = [];
    const seen = new Set();
    if (!doc || !doc.querySelectorAll) return out;

    const priceRe = /(?:₹|rs\.?\s*)\s*([\d,]+(?:\.\d+)?)/i;
    const packRe = /(\d+(?:\.\d+)?)\s*(kg|gm|gms|gram|grams|g|ml|l|litre|liter|pcs?|pieces?|pack|units?|nos?|capsules?|tablets?|strips?)\b/i;
    // Capture the optional multiplier / parenthesised measure too, so
    // "2 x 500 g" and "1 pack (2 kg)" are not reduced to their first number.
    const packFullRe = /((?:\d+\s*[x×]\s*)?\d+(?:\.\d+)?\s*(?:kg|gm|gms|gram|grams|g|ml|ltr|l|litre|liter|pcs?|pieces?|pack|units?|nos?|capsules?|tablets?|strips?)\b(?:\s*\([^)]*\))?)/i;
    const junkRe = /^(add|add\+|out of stock|sold out|notify me|\d+%\s*off|.*\boff\b|free delivery|assured|best before.*)$/i;
    const elements = doc.querySelectorAll("body *");

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      // Inline scripts/styles can contain price-looking text; never read them.
      if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"].indexOf(el.tagName) !== -1) continue;
      // Never read our own panel (prevents a feedback loop).
      if (el.closest && el.closest("#pp-panel, #pp-launcher")) continue;

      let direct = "";
      const nodes = el.childNodes || [];
      for (let j = 0; j < nodes.length; j++) {
        if (nodes[j].nodeType === 3) direct += nodes[j].textContent + " ";
      }
      const pm = direct.match(priceRe);
      if (!pm) continue;
      const seed = parseFloat(pm[1].replace(/,/g, ""));
      if (!Number.isFinite(seed) || seed <= 0 || seed > 100000) continue;

      // Walk up to the smallest *bounded* ancestor that looks like a card.
      let card = null;
      let node = el;
      for (let level = 0; level < 8 && node; level++, node = node.parentElement) {
        if (node.tagName === "BODY" || node.tagName === "HTML") break;
        const text = node.innerText || "";
        if (!isPlausibleCard(text, priceRe, packRe, junkRe)) continue;
        card = node;
        break;
      }
      if (!card) continue;

      const text = card.innerText || "";
      const prices = [];
      const globalPrice = new RegExp(priceRe.source, "gi");
      let mm;
      while ((mm = globalPrice.exec(text)) !== null) {
        const n = parseFloat(mm[1].replace(/,/g, ""));
        if (n > 0 && n <= 100000) prices.push(n);
      }
      if (!prices.length) continue;
      const price = Math.min.apply(null, prices);
      const mrp = Math.max.apply(null, prices);

      const packMatch = text.match(packFullRe);
      if (!packMatch) continue;
      const w = parseWeight(packMatch[0]);
      if (!w.grams || w.grams <= 0) continue;

      let name = "";
      const lines = text.split("\n").map(function (s) { return s.trim(); }).filter(Boolean);
      for (let k = 0; k < lines.length; k++) {
        const line = lines[k];
        if (priceRe.test(line) || packRe.test(line) || junkRe.test(line)) continue;
        if (line.length < 4 || !/[a-zA-Z]/.test(line)) continue;
        name = line;
        break;
      }
      if (name.length < 3) continue;

      const anchor = card.closest ? card.closest("a") : null;
      const product = makeProduct({
        name: name,
        brand: "",
        price: price,
        mrp: mrp,
        grams: w.grams,
        unitType: w.unitType,
        pack: packMatch[0],
        site: siteName || "",
        link: anchor ? anchor.href : "",
        outOfStock: /out of stock|sold out/i.test(text)
      });
      if (!isValidProduct(product)) continue;
      if (seen.has(product.id)) continue;
      seen.add(product.id);
      out.push(product);
    }
    return out;
  }

  const api = {
    parsePrice: parsePrice,
    parseWeight: parseWeight,
    makeProduct: makeProduct,
    isValidProduct: isValidProduct,
    extractFromDOM: extractFromDOM,
    parseResponse: parseResponse,
    parseBlinkit: parseBlinkit,
    parseZepto: parseZepto
  };

  if (typeof window !== "undefined") window.__PricePanelParse = api;
  if (typeof globalThis !== "undefined") globalThis.__PricePanelParse = api;
})();
