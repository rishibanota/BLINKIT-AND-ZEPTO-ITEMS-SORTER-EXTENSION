/* Shared parsing helpers. Loaded into both the page (MAIN) and content-script
   (ISOLATED) worlds. Ported from scrape.py so the extension and the script
   agree on how pack sizes and prices are interpreted. */
(function () {
  "use strict";

  const UNIT_PATTERN = "kg|g|gm|gms|gram|grams|litre|liter|ltr|l|ml|pcs?|pieces?|packs?|units?|nos?|capsules?|tablets?|strips?";
  const NUTRITION_RE = /\b(?:protein|fibre|fiber|fat|trans-fat|sugar|carb|carbs|calor(?:ie|ies)|kcal|vitamin|calcium|sodium|iron|omega)\b|\/\s*100\s*g\b/i;

  function parsePrice(text) {
    if (text === null || text === undefined) return null;
    const cleaned = String(text).replace(/[₹]/g, "").replace(/,/g, "").trim();
    if (!cleaned) return null;
    const n = parseFloat(cleaned.replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n : null;
  }

  function sameUnitParse(a, b) {
    const pa = parseWeight(a);
    const pb = parseWeight(b);
    if (!pa.grams) return pb;
    if (!pb.grams) return pa;
    if (pa.unitType === pb.unitType) {
      return pa.grams <= pb.grams ? pa : pb;
    }
    return pa;
  }

  function parseWeight(text) {
    if (!text) return { grams: null, unitType: "unknown" };
    let t = String(text).toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").trim();
    if (!t) return { grams: null, unitType: "unknown" };

    // Handle "700 g or 800 g" / "2 L or 1.8 L" / "100 or 110 g"
    t = t.replace(/(\d+(?:\.\d+)?)\s*(?:-|to|or)\s*(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|gram|grams|ml|l|ltr|litre|liter|pcs?|pieces?|units?|nos?)\b/g, "$1 $3");
    if (!/[()]/.test(t) && /\s+or\s+/i.test(t)) {
      const parts = t.split(/\s+or\s+/i);
      if (parts.length >= 2) {
        const picked = sameUnitParse(parts[0], parts[1]);
        if (picked.grams && picked.grams > 0) return picked;
      }
    }

    let multiplier = 1;
    let hasExplicitMultiplier = false;

    // "2 packs (500 g)" or "2 x (500 g)"
    let m = t.match(/^(\d+)\s*(?:packs?|pcs?|pieces?|units?|[x×])\s*\(([^)]+)\)/);
    if (m) {
      const mult = parseInt(m[1], 10);
      const inner = parseWeight(m[2]);
      if (inner.grams && inner.grams > 0) {
        const innerHasMult = /[x×]/.test(m[2]);
        return {
          grams: innerHasMult ? inner.grams : inner.grams * (mult > 0 ? mult : 1),
          unitType: inner.unitType
        };
      }
    }

    // "2 x 450 g" or "450 g x 2"
    m = t.match(new RegExp("^(\\d+)\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)\\s*(" + UNIT_PATTERN + ")\\b"));
    if (m) {
      multiplier = parseInt(m[1], 10) || 1;
      hasExplicitMultiplier = true;
      t = m[2] + " " + m[3];
    } else {
      m = t.match(/[x×]\s*(\d+)\s*$/);
      if (m) {
        multiplier = parseInt(m[1], 10) || 1;
        hasExplicitMultiplier = true;
        t = t.replace(/\s*[x×]\s*\d+\s*$/, "").trim();
      }
    }

    // Zepto often writes "1 pack (2 kg)" or "1 pack (700 g or 800 g)": the
    // parenthesised measure is the real pack size, while "1 pack" is only the
    // number of packs.
    const paren = t.match(/\(([^)]+)\)/);
    if (paren) {
      const innerText = paren[1].trim();
      if (/\bor\b/i.test(innerText)) {
        const parts = innerText.split(/\s+or\s+/i);
        if (parts.length >= 2) {
          const picked = sameUnitParse(parts[0], parts[1]);
          if (picked.grams && picked.grams > 0) {
            return {
              grams: hasExplicitMultiplier ? picked.grams * multiplier : picked.grams,
              unitType: picked.unitType
            };
          }
        }
      }
      const inner = parseWeight(innerText);
      if (inner.grams && inner.grams > 0) {
        return {
          grams: hasExplicitMultiplier && !/[x×]/.test(innerText) ? inner.grams * multiplier : inner.grams,
          unitType: inner.unitType
        };
      }
    }

    m = t.match(new RegExp("(\\d+(?:\\.\\d+)?)\\s*(" + UNIT_PATTERN + ")\\b"));
    if (!m) return { grams: null, unitType: "unknown" };

    const val = parseFloat(m[1]);
    const unit = m[2];
    if (!Number.isFinite(val) || val <= 0) return { grams: null, unitType: "unknown" };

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

  function canonicalId(site, name, price, grams, link) {
    const s = String(site || "").toLowerCase();
    const l = String(link || "");
    const prid = l.match(/\/prid\/(\d+)/i);
    if (prid) return s + "|prid|" + prid[1];
    const pvid = l.match(/\/pvid\/([a-z0-9-]+)/i);
    if (pvid) return s + "|pvid|" + pvid[1].toLowerCase();
    const normName = String(name || "").toLowerCase().replace(/\s+/g, " ").trim();
    return [s, normName, Math.round(price * 100), Math.round(grams * 100)].join("|");
  }

  function makeProduct(o) {
    const unitType = o.unitType || "weight";
    const per = o.price / o.grams;
    const mrp = Number(o.mrp);
    return {
      name: o.name || "",
      brand: o.brand || "",
      price: o.price,
      mrp: Number.isFinite(mrp) && mrp > o.price ? mrp : o.price,
      grams: o.grams,
      unitType: unitType,
      pricePerUnit: per,
      pack: o.pack || "",
      site: o.site || "",
      link: o.link || "",
      outOfStock: !!o.outOfStock,
      source: o.source || "dom",
      id: canonicalId(o.site, o.name, o.price, o.grams, o.link)
    };
  }

  /* ---------- Blinkit API ---------- */
  function parseBlinkit(data) {
    const out = [];
    const seen = new Set();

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
        outOfStock: soldOut,
        source: "api"
      }));
    }

    const snippets = (data && data.response && data.response.snippets) || [];
    for (const snippet of snippets) {
      const d = (snippet && snippet.data) || {};
      collect(d);
      const items = d.items || [];
      for (const it of items) collect((it && it.data) || it || {});
      const variants = d.variant_list || [];
      for (const v of variants) collect((v && v.data) || {});
    }

    // Feed / homepage layout objects
    const objects = (data && data.objects) || [];
    for (const obj of objects) {
      if (!obj || typeof obj !== "object") continue;
      const items = (obj.data && obj.data.items) || obj.objects || [];
      for (const it of items) {
        collect((it && it.data) || it || {});
      }
    }
    return out;
  }

  /* ---------- Zepto API ---------- */
  function collectZeptoItem(item, out, seen) {
    if (!item || typeof item !== "object") return;
    const pr = item.productResponse || (item.product && item.productVariant ? item : null);
    if (!pr || typeof pr !== "object") return;
    const product = pr.product || {};
    const variant = pr.productVariant || {};
    const name = product.name || "";
    if (!name) return;

    const variantId = variant.id || "";
    if (!variantId || seen.has(variantId)) return;
    seen.add(variantId);

    // Zepto prices arrive in paise. Prefer the lower positive selling price.
    const sp = Number(pr.sellingPrice || 0);
    const dsp = Number(pr.discountedSellingPrice || 0);
    const rawSelling = (sp > 0 && dsp > 0) ? Math.min(sp, dsp) : (dsp || sp);
    const selling = rawSelling / 100;
    const mrp = (Number(pr.mrp || variant.mrp || 0)) / 100;
    if (!selling || !Number.isFinite(selling)) return;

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
    if (!grams || grams <= 0) return;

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
      outOfStock: !!pr.outOfStock,
      source: "api"
    }));
  }

  function parseZepto(data) {
    const out = [];
    const seen = new Set();
    if (!data || typeof data !== "object") return out;

    const blocks = data.layout || (data.pageLayout && data.pageLayout.widgets) || [];
    for (const block of blocks) {
      const rdata = ((((block || {}).data || {}).resolver || {}).data) || {};
      const items = rdata.items || [];
      for (const item of items) collectZeptoItem(item, out, seen);
    }

    // Zepto homepage "Buy Again" endpoint returns { storeProducts: [...] }.
    if (Array.isArray(data.storeProducts)) {
      for (const sp of data.storeProducts) collectZeptoItem(sp, out, seen);
    }
    return out;
  }

  function parseResponse(data, url) {
    if (!data || !url) return [];
    if (/zepto|bff-gateway/i.test(url)) return parseZepto(data);
    if (/blinkit/i.test(url)) return parseBlinkit(data);
    return [];
  }

  /* ---------- Validation & junk guards ---------- */
  const OFFER_WORD_RE = /\b(?:off|cashback|coupon|discount|save|saving|savings|flat|free|delivery|extra|instant|worth|upto|up to|min\.?\s*order|above|below|cart|total|per\s*(?:g|gm|kg|ml|l|ltr|pc|unit|100))\b|\/\s*(?:100\s*)?(?:g|gm|kg|ml|l|ltr|pc|unit)\b|%/i;
  const OFFER_ONLY_RE = /^(?:off|discount|save|savings|cashback|coupon|flat|extra|deal|offer|mrp|\d+\s*%?\s*off|flat\s*₹?\s*[\d,]+\s*off|₹?\s*[\d,]+\s*off|cashback.*|.*cashback|save\s*₹?\s*[\d,]+|free\s*delivery)$/i;
  const PRICE_LINE_RE = /^₹\s*[\d,]+(?:\.\d+)?$/;
  const RATING_RE = /^\d+(?:\.\d+)?$|^\(\s*[\d.,]+\s*k?\s*\)$/i;
  const ETA_RE = /^\d+\s*mins?$/i;
  const ADD_RE = /^(?:add|add\+|\+|notify me|out of stock|sold out|\d+\s*options?)$/i;
  const PACK_LINE_RE = /^(?:\d+(?:\.\d+)?\s*[x×]\s*)?\d+(?:\.\d+)?\s*(?:kg|g|gm|gms|grams?|ml|l|ltr|litre|liter|pcs?|pieces?|packs?|units?|nos?|capsules?|tablets?|strips?)\b/i;
  const SKIP_TAGS = ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"];

  function isJunkName(name) {
    const n = String(name || "").trim().toLowerCase();
    if (n.length < 2) return true;
    if (ETA_RE.test(n) || ADD_RE.test(n) || OFFER_ONLY_RE.test(n)) return true;
    if (isPackLine(n)) return true;
    return /^(?:organic|high protein|protein rich|no preservatives|no added sugar|bestseller|best seller|assured|fresh|premium)$/.test(n);
  }

  function isValidProduct(p) {
    if (!p || typeof p !== "object") return false;
    if (typeof p.name !== "string" || p.name.trim().length < 2 || isJunkName(p.name)) return false;
    if (!Number.isFinite(p.price) || p.price <= 0 || p.price > 100000) return false;
    if (!Number.isFinite(p.grams) || p.grams <= 0 || p.grams > 1000000) return false;
    if (!Number.isFinite(p.pricePerUnit) || p.pricePerUnit <= 0 || p.pricePerUnit > 100000) return false;
    return ["weight", "volume", "count"].indexOf(p.unitType) !== -1;
  }

  /* ---------- DOM scraping (card-scoped + style-aware) ---------- */
  function textOf(el) {
    if (!el) return "";
    return String(el.innerText || el.textContent || "").trim();
  }

  function linesOf(text) {
    return String(text || "")
      .split(/\n+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function amountsFrom(text) {
    const out = [];
    const re = /₹\s*([\d,]+(?:\.\d+)?)/g;
    let m;
    while ((m = re.exec(String(text || ""))) !== null) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0 && n <= 100000) out.push(n);
    }
    return out;
  }

  function isOfferLine(text) {
    return OFFER_WORD_RE.test(String(text || ""));
  }

  function isStrikeThrough(el, stopAt) {
    let cur = el;
    while (cur && cur !== stopAt && cur.nodeType === 1) {
      const tag = cur.tagName;
      if (tag === "S" || tag === "DEL" || tag === "STRIKE") return true;
      const cls = typeof cur.className === "string" ? cur.className : "";
      if (/line-through|strikethrough|mrp/i.test(cls)) return true;
      const inline = cur.getAttribute && (cur.getAttribute("style") || "");
      if (/line-through/i.test(inline)) return true;
      if (typeof getComputedStyle === "function") {
        try {
          const td = getComputedStyle(cur).textDecorationLine || getComputedStyle(cur).textDecoration || "";
          if (/line-through/i.test(td)) return true;
        } catch (e) { /* ignore */ }
      }
      cur = cur.parentElement;
    }
    return false;
  }

  /* Extract selling price & MRP from a dedicated price container element using
     strike-through metadata so MRP is never picked as the selling price. */
  function pickPriceFromPriceContainer(el) {
    if (!el) return null;
    const normal = [];
    const struck = [];
    const walk = function (node) {
      if (!node) return;
      if (node.nodeType === 3) {
        const txt = String(node.textContent || "").trim();
        if (!/₹/.test(txt)) return;
        if (isOfferLine(txt)) return;
        const parent = node.parentElement;
        if (parent) {
          const pCls = typeof parent.className === "string" ? parent.className : "";
          if (/offer|discount|coupon|cashback|saving/i.test(pCls) && !/price/i.test(pCls)) return;
          if (parent.children.length === 0 && isOfferLine(textOf(parent))) return;
        }
        const vals = amountsFrom(txt);
        const isStruck = parent ? isStrikeThrough(parent, el.parentElement) : false;
        for (let i = 0; i < vals.length; i++) {
          if (isStruck) struck.push(vals[i]);
          else normal.push(vals[i]);
        }
        return;
      }
      if (node.nodeType !== 1) return;
      if (SKIP_TAGS.indexOf(node.tagName) !== -1) return;
      const children = node.childNodes || [];
      for (let i = 0; i < children.length; i++) walk(children[i]);
    };
    walk(el);

    if (normal.length) {
      // Inside a dedicated price container, if multiple non-struck numbers
      // appear (e.g. selling + unstruck MRP), selling is the lower one.
      let price = normal[0];
      let mrp = normal[0];
      for (let i = 1; i < normal.length; i++) {
        if (normal[i] < price) price = normal[i];
        if (normal[i] > mrp) mrp = normal[i];
      }
      for (let i = 0; i < struck.length; i++) {
        if (struck[i] > mrp) mrp = struck[i];
      }
      return { price: price, mrp: mrp > price ? mrp : price };
    }
    if (struck.length) {
      const p = struck[0];
      return { price: p, mrp: p };
    }
    return null;
  }

  /* Return the selling price and MRP from a card's lines. Selling price is
     the first real price; a larger later price is the MRP. Discount badges
     ("₹22" + "OFF", "SAVE" + "₹22", "Flat ₹30 OFF", "20% OFF") are skipped. */
  function pickPrice(lines) {
    const amounts = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!/₹/.test(line)) continue;
      if (isOfferLine(line)) continue;
      const prev = (lines[i - 1] || "").trim();
      const next = (lines[i + 1] || "").trim();
      if (PRICE_LINE_RE.test(line)) {
        if (!/₹/.test(next) && OFFER_ONLY_RE.test(next)) continue;
        if (!/₹/.test(prev) && OFFER_ONLY_RE.test(prev)) continue;
      }
      const vals = amountsFrom(line);
      for (let j = 0; j < vals.length; j++) amounts.push(vals[j]);
    }
    if (!amounts.length) return null;
    const price = amounts[0];
    let mrp = price;
    for (let i = 1; i < amounts.length; i++) {
      if (amounts[i] > mrp) mrp = amounts[i];
    }
    return { price: price, mrp: mrp > price ? mrp : price };
  }

  function isPackLine(line) {
    const t = String(line || "").trim();
    if (!t || NUTRITION_RE.test(t)) return false;
    return PACK_LINE_RE.test(t);
  }

  function isNameLine(line) {
    const t = String(line || "").trim();
    if (t.length < 3 || !/[a-zA-Z]/.test(t)) return false;
    if (/₹/.test(t)) return false;
    if (ADD_RE.test(t) || ETA_RE.test(t) || OFFER_ONLY_RE.test(t) || isOfferLine(t)) return false;
    if (RATING_RE.test(t) || isPackLine(t)) return false;
    return true;
  }

  /* The pack line tells us where the product name ends, so the name is the
     closest real text line before it. Product names may contain numbers
     ("Provilac 25g ..."), so never take a measurement from the name. */
  function pickName(lines, packIndex) {
    if (packIndex > 0) {
      for (let i = packIndex - 1; i >= 0; i--) {
        if (isNameLine(lines[i])) return lines[i];
      }
    }
    let best = "";
    for (let i = 0; i < lines.length; i++) {
      if (!isNameLine(lines[i])) continue;
      if (lines[i].length > best.length) best = lines[i];
    }
    return best;
  }

  /* Pick the FIRST real pack line (not the last, so bottom attribute tags
     like "21.6 g Protein / 100g" never overwrite "450 g"). */
  function pickPack(lines) {
    for (let i = 0; i < lines.length; i++) {
      if (!isPackLine(lines[i])) continue;
      return { pack: lines[i], index: i };
    }
    return { pack: "", index: -1 };
  }

  function pickLink(card, site) {
    const anchor = card.closest ? card.closest("a") : null;
    const el = anchor || (card.querySelector ? card.querySelector("a[href]") : null);
    if (!el) return "";
    const href = el.getAttribute("href") || "";
    if (!href || /^javascript:/i.test(href) || href === "#") return "";
    if (/^\/\//.test(href)) return "https:" + href;
    if (/^https?:/i.test(href)) return href;
    try {
      return new URL(href, site === "Zepto" ? "https://www.zepto.com/" : "https://blinkit.com/").href;
    } catch (e) {
      return "";
    }
  }

  function buildProduct(fields) {
    const w = parseWeight(fields.pack);
    if (!w.grams || w.grams <= 0) return null;
    return makeProduct({
      name: fields.name,
      brand: fields.brand || "",
      price: fields.price,
      mrp: fields.mrp || fields.price,
      grams: w.grams,
      unitType: w.unitType,
      pack: fields.pack,
      site: fields.site,
      link: fields.link || "",
      outOfStock: fields.outOfStock,
      source: fields.source || "dom"
    });
  }

  function lineOfText(el) {
    return linesOf(textOf(el))[0] || "";
  }

  /* Blinkit card: supports both styled-components homepage/category cards and
     Tailwind search cards (div[role="button"][id]). */
  function parseBlinkitCard(card) {
    if (!card || !card.querySelector) return null;
    const text = textOf(card);
    if (!text || !/₹/.test(text)) return null;

    let name = "";
    const titleEl =
      card.querySelector('[class*="UpdatedTitle-"]') ||
      card.querySelector('[class*="Product__Title"]') ||
      card.querySelector('[class*="Product--Title"]') ||
      card.querySelector('[class*="line-clamp-2"]');
    if (titleEl) name = linesOf(textOf(titleEl))[0] || "";
    if (!name) {
      const img = card.querySelector("img[alt]");
      if (img) name = String(img.getAttribute("alt") || "").trim();
    }

    const packEl =
      card.querySelector(".plp-product__quantity--box") ||
      card.querySelector('[class*="UpdatedTitleAndVariant"] span') ||
      card.querySelector('[class*="line-clamp-1"]') ||
      card.querySelector('[class*="quantity"]');
    let pack = packEl ? linesOf(textOf(packEl))[0] || "" : "";
    if (!pack || !parseWeight(pack).grams) pack = pickPack(linesOf(text)).pack;

    if (!name) {
      const lines = linesOf(text);
      const p = pickPack(lines);
      name = pickName(lines, p.index);
    }

    let priceEl =
      card.querySelector('[class*="PriceAndAtcContainer"]') ||
      card.querySelector('[class*="Product__Price"]');
    if (!priceEl) {
      const struckEl = card.querySelector('[class*="line-through"], s, del, strike');
      if (struckEl && struckEl.parentElement) priceEl = struckEl.parentElement;
    }

    const prices = priceEl
      ? (pickPriceFromPriceContainer(priceEl) || pickPrice(linesOf(textOf(priceEl))))
      : pickPrice(linesOf(text));
    if (!name || !pack || !prices) return null;

    let link = pickLink(card, "Blinkit");
    if (!link && card.id && /^\d+$/.test(card.id)) {
      link = "https://blinkit.com/prn/x/prid/" + card.id;
    }

    return buildProduct({
      name: name,
      price: prices.price,
      mrp: prices.mrp,
      pack: pack,
      site: "Blinkit",
      link: link,
      outOfStock: /out of stock|sold out/i.test(text),
      source: "dom"
    });
  }

  /* Zepto card: prefer semantic data-slot-id slots (ProductName, PackSize,
     EdlpPrice) so discount badges ("₹22 OFF"), ratings, and nutrition tags
     ("21.6 g Protein / 100g") never contaminate price, name, or pack size. */
  function parseZeptoCard(card) {
    if (!card) return null;
    const text = textOf(card);
    if (!text || !/₹/.test(text)) return null;
    const lines = linesOf(text);

    let name = "";
    const nameSlot = card.querySelector ? card.querySelector('[data-slot-id="ProductName"]') : null;
    if (nameSlot) name = lineOfText(nameSlot);

    let pack = "";
    const packSlot = card.querySelector ? card.querySelector('[data-slot-id="PackSize"]') : null;
    if (packSlot) pack = lineOfText(packSlot);
    if (!pack || !parseWeight(pack).grams) {
      const p = pickPack(lines);
      pack = p.pack;
      if (!name) name = pickName(lines, p.index);
    } else if (!name) {
      const p = pickPack(lines);
      name = pickName(lines, p.index);
    }

    if (!name) {
      const img = card.querySelector ? card.querySelector("img[alt]") : null;
      if (img) name = String(img.getAttribute("alt") || "").trim();
    }

    const priceSlot = card.querySelector
      ? card.querySelector('[data-slot-id="EdlpPrice"], [data-slot-id*="Price" i]')
      : null;
    const prices = priceSlot
      ? (pickPriceFromPriceContainer(priceSlot) || pickPrice(linesOf(textOf(priceSlot))))
      : pickPrice(lines);
    if (!name || !pack || !prices) return null;

    return buildProduct({
      name: name,
      price: prices.price,
      mrp: prices.mrp,
      pack: pack,
      site: "Zepto",
      link: pickLink(card, "Zepto"),
      outOfStock: /out of stock|sold out/i.test(text),
      source: "dom"
    });
  }

  const CARD_SELECTORS = {
    Blinkit: [
      '[class*="UpdatedPlpProductContainer"]',
      '[class*="Product__ProductContainer"]',
      '[class*="ProductListing__ProductContainer"]',
      '[class*="Product__UpdatedProductContainer"]',
      'div[role="button"][tabindex="0"][id]'
    ],
    Zepto: [
      'a[href*="/pn/"]',
      'a[href*="/pvid/"]'
    ]
  };

  function cardsFor(root, site) {
    const selectors = CARD_SELECTORS[site] || [];
    const seen = new Set();
    const cards = [];
    for (let s = 0; s < selectors.length; s++) {
      const found = root.querySelectorAll(selectors[s]);
      for (let i = 0; i < found.length; i++) {
        const el = found[i];
        if (seen.has(el)) continue;
        if (el.closest && el.closest("#pp-panel, #pp-launcher")) continue;
        if (el.id && /^pp-/.test(el.id)) continue;
        // Skip nested duplicates: never parse a card inside another card, and
        // never treat a grid that wraps an already-found card as a card.
        let nested = false;
        for (let c = 0; c < cards.length; c++) {
          if (cards[c].contains(el) || el.contains(cards[c])) { nested = true; break; }
        }
        if (nested) continue;
        seen.add(el);
        cards.push(el);
      }
    }
    return cards;
  }

  function isPlausibleCard(text) {
    if (!text || text.length > 500) return false;
    const prices = text.match(/₹\s*[\d,]+(?:\.\d+)?/g) || [];
    if (prices.length < 1 || prices.length > 5) return false;
    if ((text.match(/\badd\b/gi) || []).length > 1) return false;
    const lines = linesOf(text);
    let hasPack = false;
    let hasName = false;
    let hasPrice = false;
    for (let i = 0; i < lines.length; i++) {
      if (isPackLine(lines[i])) hasPack = true;
      if (isNameLine(lines[i])) hasName = true;
      if (/₹/.test(lines[i])) hasPrice = true;
    }
    return hasPack && hasName && hasPrice;
  }

  function parseGenericCard(card) {
    if (!card) return null;
    const text = textOf(card);
    const lines = linesOf(text);
    const p = pickPack(lines);
    let pack = p.pack;
    const packEl = card.querySelector('.pack, [class*="pack" i], [class*="size" i]');
    if (packEl) {
      const elText = lineOfText(packEl);
      if (elText && parseWeight(elText).grams) pack = elText;
    }
    let name = "";
    const nameEl = card.querySelector('.name, [itemprop="name"], [class*="product-name" i], [class*="ProductName"]');
    if (nameEl) name = lineOfText(nameEl);
    if (!name) {
      const img = card.querySelector("img[alt]");
      if (img) name = String(img.getAttribute("alt") || "").trim();
    }
    if (!name) name = pickName(lines, p.index);

    const priceContainer = card.querySelector('.prices, [class*="price" i]');
    const prices = priceContainer
      ? (pickPriceFromPriceContainer(priceContainer) || pickPrice(lines))
      : pickPrice(lines);
    if (!name || !pack || !prices) return null;
    return buildProduct({
      name: name,
      price: prices.price,
      mrp: prices.mrp,
      pack: pack,
      site: "",
      link: pickLink(card, ""),
      outOfStock: /out of stock|sold out/i.test(text),
      source: "dom"
    });
  }

  /* Generic fallback for a site/class change: find the smallest ancestor
     around each price that still looks like one product card. */
  function extractGeneric(root) {
    const out = [];
    const seenCards = new Set();
    const elements = root.querySelectorAll("*");
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (SKIP_TAGS.indexOf(el.tagName) !== -1) continue;
      if (el.closest && el.closest("#pp-panel, #pp-launcher")) continue;

      let direct = "";
      const nodes = el.childNodes || [];
      for (let j = 0; j < nodes.length; j++) {
        if (nodes[j].nodeType === 3) direct += nodes[j].textContent + " ";
      }
      if (!/₹\s*[\d,]+/.test(direct)) continue;

      let card = null;
      let node = el;
      for (let level = 0; level < 8 && node; level++, node = node.parentElement) {
        if (node.tagName === "BODY" || node.tagName === "HTML") break;
        if (!isPlausibleCard(textOf(node))) continue;
        card = node;
        break;
      }
      if (!card || seenCards.has(card)) continue;
      seenCards.add(card);
      const product = parseGenericCard(card);
      if (product) out.push(product);
    }
    return out;
  }

  function extractFromDOM(root, siteName) {
    const out = [];
    const seen = new Set();
    if (!root || !root.querySelectorAll) return out;

    const site = /zepto/i.test(siteName || "") ? "Zepto" : "Blinkit";
    const cards = cardsFor(root, site);
    const parse = site === "Zepto" ? parseZeptoCard : parseBlinkitCard;

    if (cards.length) {
      for (let i = 0; i < cards.length; i++) {
        let product = null;
        try { product = parse(cards[i]); } catch (e) { product = null; }
        if (!product || !isValidProduct(product)) continue;
        if (seen.has(product.id)) continue;
        seen.add(product.id);
        out.push(product);
      }
      if (out.length) return out;
    }

    // No cards matched: fall back to the generic ancestor heuristic.
    const generic = extractGeneric(root);
    for (let i = 0; i < generic.length; i++) {
      const product = generic[i];
      if (!isValidProduct(product) || seen.has(product.id)) continue;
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
