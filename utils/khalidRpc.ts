/**
 * Khalid Voice Agent — Live Upedia Academy DOM RPC Actions
 *
 * Runs inside the persistent Host Shell window (via page-automation.js) and
 * drives the live Upedia site inside `#upedia-live-frame` without ever
 * reloading the top window (so the LiveKit voice call never drops).
 *
 * Also exposed on `window` as:
 *   - `window.openProduct(payload)`
 *   - `window.selectOptions(payload)`
 *   - `window.startRegistration(payload)`
 *   - `window.getPageState()`
 * so anyone can test all 4 handlers directly from the browser DevTools console.
 */

export interface ProductOptionValue {
  id: string;
  label: string;
}

export interface ProductOptionGroup {
  id: string;
  label: string;
  values: ProductOptionValue[];
  selected: string | null;
}

export interface ProductPackageCard {
  id: string;
  label: string;
  price: string;
  discount: string;
}

export interface ProductPageDetails {
  id: string;
  name: string;
  price: string;
  details: Record<string, string>;
  options: ProductOptionGroup[];
  packages: ProductPackageCard[];
  selected_price: string | null;
  can_register: boolean;
}

export interface CategoryProductItem {
  id: string;
  name: string;
  path: string;
  price: string;
}

export interface KhalidPageState {
  path: string;
  url: string;
  page_type: "product" | "category" | "registration" | "home" | "other";
  title: string;
  product?: ProductPageDetails;
  products?: CategoryProductItem[];
  demo_checkout_modal_open?: boolean;
}

export interface KhalidRpcResult {
  ok: boolean;
  error?: string;
  message?: string;
  state?: KhalidPageState;
  modal_open?: boolean;
  demo_mode?: boolean;
}

interface HostShellWindow extends Window {
  __upediaLiveNavigate?: (rawUrl: string, forceReload?: boolean) => boolean;
}

interface FrameJQuery {
  (selector: unknown): {
    val: (v: string) => { trigger: (ev: string) => void };
    trigger: (ev: string) => void;
  };
  _data?: (
    el: Element,
    key: string,
  ) => Record<string, unknown> | undefined;
}

interface FrameWindow extends Window {
  jQuery?: FrameJQuery;
  HTMLSelectElement: typeof HTMLSelectElement;
  Event: typeof Event;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getLiveFrame(): {
  frame: HTMLIFrameElement | null;
  win: FrameWindow | null;
  doc: Document | null;
} {
  const frame = document.getElementById(
    "upedia-live-frame",
  ) as HTMLIFrameElement | null;
  if (!frame) {
    // Fallback if ever running directly on a non-framed page
    return {
      frame: null,
      win: window as unknown as FrameWindow,
      doc: document,
    };
  }
  try {
    const win = frame.contentWindow as FrameWindow | null;
    const doc = frame.contentDocument || win?.document || null;
    return { frame, win, doc };
  } catch {
    return { frame, win: null, doc: null };
  }
}

function normalizePath(rawPath: string): string {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed || trimmed === "/") return "/";
  const clean = trimmed.replace(/\/+$/, "");
  return clean || "/";
}

function getCleanFramePath(win: Window | null): string {
  try {
    const frameHref = win?.location?.href || "";
    if (frameHref && !frameHref.startsWith("about:")) {
      return normalizePath(win?.location?.pathname || "/");
    }
  } catch {
    // fallback to top window pathname
  }
  return normalizePath(window.location.pathname || "/");
}

function extractCleanText(el: Element | null | undefined): string {
  if (!el) return "";
  const clone = el.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll(".screen-reader-text, script, style")
    .forEach((n) => n.remove());
  return (clone.textContent || "").replace(/\s+/g, " ").trim();
}

function extractSelectedVariationPrice(doc: Document): string | null {
  const priceWrap = doc.querySelector(".woocommerce-variation-price");
  if (!priceWrap) return null;

  // Prefer discounted (<ins>) price when on sale, otherwise the primary amount
  const insAmount = priceWrap.querySelector("ins .woocommerce-Price-amount");
  if (insAmount) {
    const txt = extractCleanText(insAmount);
    if (txt) return txt;
  }

  const singleAmount = priceWrap.querySelector(".woocommerce-Price-amount");
  if (singleAmount) {
    const txt = extractCleanText(singleAmount);
    if (txt) return txt;
  }

  const fallback = extractCleanText(priceWrap);
  return fallback || null;
}

function slugifyId(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeToken(raw: string): string {
  return String(raw || "")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase()
    .replace(/[\s\-_/.,:;]+/g, "")
    .trim();
}

const OPTION_SYNONYM_GROUPS: string[][] = [
  ["onelevel", "1level", "level1", "مستويواحد", "مستوىواحد"],
  ["twolevels", "2levels", "levels2", "مستويان", "مستويين"],
  ["threelevels", "3levels", "levels3", "ثلاثمستويات", "3مستويات"],
  [
    "quarterly",
    "threemonths",
    "3months",
    "3month",
    "quarter",
    "ربعسنوي",
    "3شهور",
    "ثلاثهشهور",
  ],
  [
    "halfyear",
    "6months",
    "6month",
    "sixmonths",
    "semiannual",
    "semiannualpackage",
    "نصسنوي",
    "نصفسنوي",
    "نصفسنه",
    "6شهور",
  ],
  [
    "oneyear",
    "12months",
    "12month",
    "twelvemonths",
    "annual",
    "annualpackage",
    "سنهكامله",
    "سنوي",
    "12شهر",
  ],
  ["annualpackageextra", "annualextra", "الباقهالسنويهالاضافيه"],
  ["onestudent", "1student", "طالبواحد"],
  ["twostudents", "2students", "طالبان", "طالبين"],
];

function getSynonymTokens(token: string): Set<string> {
  const out = new Set<string>();
  if (!token) return out;
  out.add(token);
  for (const group of OPTION_SYNONYM_GROUPS) {
    if (group.includes(token)) {
      for (const alias of group) out.add(alias);
    }
  }
  return out;
}

function normalizeAttrKey(raw: string): string {
  return normalizeToken(
    String(raw || "")
      .replace(/^attribute_/i, "")
      .replace(/^pa_/i, ""),
  );
}

function isDemoCheckoutModalOpen(): boolean {
  const overlay = document.getElementById("eracoda-demo-checkout-overlay");
  return Boolean(overlay && overlay.classList.contains("open"));
}

function isVariationFormReady(
  win: FrameWindow | null,
  doc: Document | null,
): boolean {
  if (!win || !doc) return false;
  const form = doc.querySelector("form.variations_form");
  if (!form) return true; // non-variable product
  const btn = form.querySelector("button.single_add_to_cart_button");
  if (!btn) return false;

  // Check if WooCommerce jQuery wc_variation_form has bound its handlers
  try {
    const jq = win.jQuery;
    if (jq && typeof jq._data === "function") {
      const events = jq._data(form, "events");
      if (events && (events.check_variations || events.found_variation)) {
        return true;
      }
    }
  } catch {
    // ignore
  }

  // Also ready once wc_variation_form's initial check_variations adds its class
  if (
    btn.classList.contains("wc-variation-selection-needed") ||
    btn.classList.contains("wc-variation-is-unavailable")
  ) {
    return true;
  }

  return false;
}

function readProductDetails(doc: Document, path: string): ProductPageDetails {
  const slugMatch = path.match(/^\/(?:ar\/)?product\/([^/?#]+)/i);
  const id = slugMatch ? decodeURIComponent(slugMatch[1]) : "";
  const name =
    extractCleanText(doc.querySelector("h1.product_title")) ||
    extractCleanText(doc.querySelector("h1")) ||
    id;

  const price = extractCleanText(
    doc.querySelector(".summary p.price, .product-info p.price, p.price"),
  );

  // Parse course bullet specs (<ul class="prod-list"><li>Key: Value</li></ul>)
  const details: Record<string, string> = {};
  const listItems = doc.querySelectorAll("ul.prod-list li");
  for (const li of Array.from(listItems)) {
    const line = extractCleanText(li);
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0 && colonIdx < 50) {
      const k = line.slice(0, colonIdx).trim();
      const v = line.slice(colonIdx + 1).trim();
      if (k && v) details[k] = v;
    }
  }

  // Parse WooCommerce variation option dropdowns
  const options: ProductOptionGroup[] = [];
  const selects = doc.querySelectorAll<HTMLSelectElement>(
    "form.variations_form table.variations select, form.variations_form select[name^='attribute_']",
  );
  for (const select of Array.from(selects)) {
    const rawName =
      select.getAttribute("data-attribute_name") ||
      select.getAttribute("name") ||
      select.id ||
      "option";
    const optId = rawName
      .replace(/^attribute_/i, "")
      .replace(/^pa_/i, "")
      .toLowerCase();

    const tr = select.closest("tr");
    const labelEl =
      tr?.querySelector("th.label label, label") ||
      (select.id ? doc.querySelector(`label[for="${select.id}"]`) : null);
    const label = extractCleanText(labelEl) || optId;

    const values: ProductOptionValue[] = [];
    for (const opt of Array.from(select.options)) {
      const val = String(opt.value || "").trim();
      if (!val) continue;
      values.push({
        id: val,
        label: (opt.textContent || "").replace(/\s+/g, " ").trim() || val,
      });
    }

    const currentVal = String(select.value || "").trim();
    options.push({
      id: optId,
      label,
      values,
      selected: currentVal || null,
    });
  }

  // Parse sidebar package cards (<div class="sb-product">)
  const packages: ProductPackageCard[] = [];
  const cards = doc.querySelectorAll(".sb-product");
  for (const card of Array.from(cards)) {
    const cardLabel = extractCleanText(card.querySelector(".sb-product-info"));
    const cardPrice = extractCleanText(card.querySelector(".sb-product-price"));
    const cardDiscount = extractCleanText(card.querySelector(".sb-discount"));
    if (cardLabel || cardPrice) {
      packages.push({
        id: slugifyId(cardLabel || cardPrice),
        label: cardLabel,
        price: cardPrice,
        discount: cardDiscount,
      });
    }
  }

  const selectedPrice = extractSelectedVariationPrice(doc);

  const regBtn = doc.querySelector<HTMLButtonElement>(
    "form.variations_form button.single_add_to_cart_button, form.cart button.single_add_to_cart_button",
  );
  const varInput = doc.querySelector<HTMLInputElement>(
    "form.variations_form input.variation_id, form.variations_form input[name='variation_id']",
  );
  const allOptionsSelected =
    options.length === 0 || options.every((o) => Boolean(o.selected));
  const hasVariationId =
    !varInput || (Number(varInput.value) > 0 && Number.isFinite(Number(varInput.value)));

  const canRegister = Boolean(
    regBtn &&
      allOptionsSelected &&
      hasVariationId &&
      !regBtn.disabled &&
      !regBtn.classList.contains("disabled") &&
      !regBtn.classList.contains("wc-variation-selection-needed") &&
      !regBtn.classList.contains("wc-variation-is-unavailable"),
  );

  return {
    id,
    name,
    price,
    details,
    options,
    packages,
    selected_price: selectedPrice,
    can_register: canRegister,
  };
}

function readCategoryProducts(doc: Document): CategoryProductItem[] {
  const items: CategoryProductItem[] = [];
  const seen = new Set<string>();
  const cards = doc.querySelectorAll(
    "ul.product-grid li.product, ul.products li.product, .products .product, li.product",
  );
  for (const card of Array.from(cards)) {
    const link = card.querySelector<HTMLAnchorElement>(
      ".product__title a[href*='/product/'], a.title[href*='/product/'], a[href*='/product/']",
    );
    if (!link) continue;
    const rawHref = link.getAttribute("href") || "";
    let cleanPath = "";
    try {
      const parsed = new URL(rawHref, window.location.origin);
      cleanPath = normalizePath(parsed.pathname);
    } catch {
      continue;
    }
    const slugMatch = cleanPath.match(/^\/(?:ar\/)?product\/([^/?#]+)/i);
    if (!slugMatch) continue;
    const id = decodeURIComponent(slugMatch[1]);
    if (seen.has(id)) continue;
    seen.add(id);

    const name =
      extractCleanText(
        card.querySelector(
          ".product__title a.title, h2.woocommerce-loop-product__title, .product-title, h2, h3, a.title",
        ),
      ) || extractCleanText(link) || id;
    const price = extractCleanText(card.querySelector(".price"));

    items.push({ id, name, path: cleanPath, price });
  }
  return items;
}

// ============================================================================
// 4. get_page_state
// ============================================================================

export function getPageState(): KhalidPageState {
  const { win, doc } = getLiveFrame();
  const path = getCleanFramePath(win);
  const url = `${window.location.origin}${path}`;
  const rawTitle = (doc?.title || document.title || "")
    .replace(/\s*[-–|]\s*Upedia Academy.*$/i, "")
    .trim();
  const modalOpen = isDemoCheckoutModalOpen();

  if (/^\/(?:ar\/)?product\/[^/?#]+/i.test(path) && doc) {
    const product = readProductDetails(doc, path);
    return {
      path,
      url,
      page_type: "product",
      title: product.name || rawTitle,
      product,
      ...(modalOpen ? { demo_checkout_modal_open: true } : {}),
    };
  }

  if (/^\/(?:ar\/)?(?:product-category\/|courses(?:\/|$))/i.test(path) && doc) {
    const heading = extractCleanText(doc.querySelector("h1")) || rawTitle;
    return {
      path,
      url,
      page_type: "category",
      title: heading,
      products: readCategoryProducts(doc),
      ...(modalOpen ? { demo_checkout_modal_open: true } : {}),
    };
  }

  if (path === "/" || path === "/ar") {
    return {
      path,
      url,
      page_type: "home",
      title: rawTitle || "Upedia Academy",
      ...(modalOpen ? { demo_checkout_modal_open: true } : {}),
    };
  }

  return {
    path,
    url,
    page_type: "other",
    title: rawTitle || "Upedia Academy",
    ...(modalOpen ? { demo_checkout_modal_open: true } : {}),
  };
}

// ============================================================================
// 1. open_product
// ============================================================================

export async function openProduct(
  payload: Record<string, unknown> = {},
): Promise<KhalidRpcResult> {
  // Resolve requested path from path / url / id / slug
  let targetPath = String(payload.path || "").trim();
  if (!targetPath && payload.url) {
    try {
      const parsed = new URL(String(payload.url), window.location.origin);
      targetPath = parsed.pathname || "";
    } catch {
      targetPath = String(payload.url);
    }
  }
  if (!targetPath && (payload.id || payload.slug)) {
    const slug = String(payload.id || payload.slug)
      .trim()
      .replace(/^\/+|\/+$/g, "");
    if (slug) {
      const prefix = /^\/ar(?:\/|$)/i.test(window.location.pathname) ? "/ar" : "";
      targetPath = `${prefix}/product/${encodeURIComponent(slug)}`;
    }
  }

  targetPath = normalizePath(targetPath);

  // Strict allowlist: must start with /product/ (or /ar/product/)
  if (!/^\/(?:ar\/)?product\/[^/?#]+$/i.test(targetPath)) {
    return {
      ok: false,
      error: "not_allowed",
      message: "Path must start with /product/",
    };
  }

  const hostWin = window as HostShellWindow;
  const { win: initialWin, doc: initialDoc } = getLiveFrame();
  const currentPath = getCleanFramePath(initialWin);

  // Close any open EraCoda demo checkout modal or product overlay before navigating
  document
    .getElementById("eracoda-demo-checkout-overlay")
    ?.classList.remove("open");

  const alreadyOnTarget =
    currentPath.toLowerCase() === targetPath.toLowerCase() &&
    Boolean(initialDoc?.querySelector("h1.product_title")) &&
    isVariationFormReady(initialWin, initialDoc);

  if (!alreadyOnTarget) {
    if (typeof hostWin.__upediaLiveNavigate === "function") {
      const started = hostWin.__upediaLiveNavigate(targetPath);
      if (!started) {
        return {
          ok: false,
          error: "navigation_failed",
          message: `Failed to navigate to ${targetPath}`,
        };
      }
    } else {
      return {
        ok: false,
        error: "bridge_unavailable",
        message: "Live navigation handler is unavailable",
      };
    }

    // Wait up to 6.5s for the product page title, dropdown, and WooCommerce variation handler to render
    const deadline = Date.now() + 6500;
    let rendered = false;

    // Small initial pause so iframe begins unloading old document
    await sleep(150);

    while (Date.now() < deadline) {
      const { win, doc } = getLiveFrame();
      const activePath = getCleanFramePath(win);
      if (
        activePath.toLowerCase() === targetPath.toLowerCase() &&
        doc &&
        doc.readyState !== "loading" &&
        doc.querySelector("h1.product_title")
      ) {
        const hasSelect = Boolean(
          doc.querySelector(
            "form.variations_form select, form.cart button.single_add_to_cart_button",
          ),
        );
        if (hasSelect && isVariationFormReady(win, doc)) {
          rendered = true;
          break;
        }
      }
      await sleep(120);
    }

    if (!rendered) {
      // Check if DOM actually loaded even if variation script took slightly longer
      const { win, doc } = getLiveFrame();
      const activePath = getCleanFramePath(win);
      if (
        activePath.toLowerCase() !== targetPath.toLowerCase() ||
        !doc?.querySelector("h1.product_title")
      ) {
        return {
          ok: false,
          error: "timeout",
          message: `Timed out waiting for ${targetPath} to load`,
        };
      }
    }
  }

  return {
    ok: true,
    state: getPageState(),
  };
}

// ============================================================================
// 2. select_options
// ============================================================================

export async function selectOptions(
  payload: Record<string, unknown> = {},
): Promise<KhalidRpcResult> {
  const { win, doc } = getLiveFrame();
  if (!win || !doc) {
    return {
      ok: false,
      error: "not_found",
      message: "Live page document is unavailable",
    };
  }

  const form = doc.querySelector<HTMLFormElement>("form.variations_form");
  const selects = Array.from(
    doc.querySelectorAll<HTMLSelectElement>(
      "form.variations_form table.variations select, form.variations_form select[name^='attribute_']",
    ),
  );

  if (!form || selects.length === 0) {
    return {
      ok: false,
      error: "not_found",
      message: "No Levels or option dropdown found on this page",
    };
  }

  // Wait briefly if WooCommerce's deferred wc_variation_form script is still finishing init
  if (!isVariationFormReady(win, doc)) {
    const readyDeadline = Date.now() + 2500;
    while (Date.now() < readyDeadline && !isVariationFormReady(win, doc)) {
      await sleep(100);
    }
  }

  // Extract requested selections cleanly from payload.selections / labels / keys / flat fields
  const rawSelections =
    payload.selections && typeof payload.selections === "object"
      ? (payload.selections as Record<string, unknown>)
      : {};
  const rawLabels =
    payload.labels && typeof payload.labels === "object"
      ? (payload.labels as Record<string, unknown>)
      : {};
  const rawKeys =
    payload.keys && typeof payload.keys === "object"
      ? (payload.keys as Record<string, unknown>)
      : {};

  const entriesMap = new Map<string, string[]>();
  const addCandidate = (attrKey: string, val: unknown) => {
    const str = String(val ?? "").trim();
    if (!str) return;
    const list = entriesMap.get(attrKey) || [];
    if (!list.includes(str)) list.push(str);
    entriesMap.set(attrKey, list);
  };

  for (const [k, v] of Object.entries(rawSelections)) addCandidate(k, v);
  for (const [k, v] of Object.entries(rawLabels)) addCandidate(k, v);
  for (const [k, v] of Object.entries(rawKeys)) addCandidate(k, v);

  // Also support shorthand payloads like { level: "One Level" } or { levels: "One Level" }
  if (entriesMap.size === 0) {
    if (payload.levels) addCandidate("levels", payload.levels);
    if (payload.level) addCandidate("levels", payload.level);
  }

  if (entriesMap.size === 0) {
    return {
      ok: false,
      error: "invalid_option",
      message: "No option selections were provided",
    };
  }

  const nativeSetter = Object.getOwnPropertyDescriptor(
    win.HTMLSelectElement.prototype,
    "value",
  )?.set;

  for (const [reqKey, candidates] of entriesMap.entries()) {
    const normReqKey = normalizeAttrKey(reqKey);

    // Find the matching <select> element
    let targetSelect: HTMLSelectElement | null = null;
    for (const sel of selects) {
      const selName = normalizeAttrKey(
        sel.getAttribute("data-attribute_name") || sel.name || sel.id,
      );
      const tr = sel.closest("tr");
      const labelText = normalizeToken(
        extractCleanText(tr?.querySelector("th.label label, label")),
      );
      if (
        selName === normReqKey ||
        selName.includes(normReqKey) ||
        normReqKey.includes(selName) ||
        (labelText && (labelText === normReqKey || labelText.includes(normReqKey)))
      ) {
        targetSelect = sel;
        break;
      }
    }

    // If page has a single dropdown (e.g. Levels), allow "level"/"levels"/"package" to target it
    if (
      !targetSelect &&
      selects.length === 1 &&
      (normReqKey === "levels" ||
        normReqKey === "level" ||
        normReqKey === "package" ||
        normReqKey === "plan")
    ) {
      targetSelect = selects[0];
    }

    if (!targetSelect) {
      return {
        ok: false,
        error: "not_found",
        message: `Dropdown "${reqKey}" not found on this page`,
      };
    }

    const availableOptions = Array.from(targetSelect.options).filter(
      (o) => String(o.value || "").trim() !== "",
    );

    // Build expanded synonym token set for all provided candidate strings
    const candidateTokens = new Set<string>();
    for (const c of candidates) {
      for (const tok of getSynonymTokens(normalizeToken(c))) {
        candidateTokens.add(tok);
      }
    }

    let matchedOption: HTMLOptionElement | null = null;
    for (const opt of availableOptions) {
      const valTok = normalizeToken(opt.value);
      const textTok = normalizeToken(opt.textContent || "");
      if (candidateTokens.has(valTok) || candidateTokens.has(textTok)) {
        matchedOption = opt;
        break;
      }
    }

    if (!matchedOption) {
      const allowed = availableOptions
        .map((o) => (o.textContent || o.value || "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
      return {
        ok: false,
        error: "invalid_option",
        message: `Allowed: ${allowed.join(", ")}`,
      };
    }

    // Apply selection via native setter + standard DOM & jQuery change events
    if (nativeSetter) {
      nativeSetter.call(targetSelect, matchedOption.value);
    } else {
      targetSelect.value = matchedOption.value;
    }

    targetSelect.dispatchEvent(new win.Event("input", { bubbles: true }));
    targetSelect.dispatchEvent(new win.Event("change", { bubbles: true }));

    try {
      if (win.jQuery) {
        win.jQuery(targetSelect).val(matchedOption.value).trigger("change");
      }
    } catch {
      // ignore if jQuery unavailable
    }
  }

  // Smoothly scroll the variation box into view so the visitor visibly sees the update
  try {
    form.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch {
    // ignore
  }

  // Wait up to 1.8s for WooCommerce's onFoundVariation -> onShow to update price & enable REGISTER NOW
  const updateDeadline = Date.now() + 1800;
  let state = getPageState();
  while (Date.now() < updateDeadline) {
    state = getPageState();
    if (state.product?.can_register && state.product?.selected_price) {
      break;
    }
    await sleep(90);
  }

  // Verify the dropdown actually holds a selected value (never lie about success)
  const anySelected = Boolean(
    state.product?.options?.some((o) => Boolean(o.selected)),
  );
  if (!anySelected) {
    return {
      ok: false,
      error: "selection_failed",
      message: "Dropdown selection did not take effect",
    };
  }

  return {
    ok: true,
    state,
  };
}

// ============================================================================
// 3. start_registration
// ============================================================================

export async function startRegistration(
  _payload: Record<string, unknown> = {},
): Promise<KhalidRpcResult> {
  void _payload;
  const { win, doc } = getLiveFrame();
  if (!win || !doc) {
    return {
      ok: false,
      error: "not_found",
      message: "Live page document is unavailable",
    };
  }

  const stateBefore = getPageState();
  if (stateBefore.page_type !== "product" || !stateBefore.product) {
    return {
      ok: false,
      error: "not_found",
      message: "Open a course product page first",
    };
  }

  const regBtn = doc.querySelector<HTMLButtonElement>(
    "form.variations_form button.single_add_to_cart_button, form.cart button.single_add_to_cart_button",
  );
  if (!regBtn) {
    return {
      ok: false,
      error: "not_found",
      message: "REGISTER NOW button not found on this page",
    };
  }

  // Enforce spec: if no level/option is selected yet, return choose_options_first
  if (!stateBefore.product.can_register) {
    return {
      ok: false,
      error: "choose_options_first",
      message: "Choose a level first",
    };
  }

  const prevPath = stateBefore.path;

  // Scroll button into view and trigger a real click on REGISTER NOW
  try {
    regBtn.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch {
    // ignore
  }
  regBtn.click();

  // Wait up to 6s until either our EraCoda Demo Checkout Modal opens OR the page navigates
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (isDemoCheckoutModalOpen()) {
      const langPrefix = /^\/ar(?:\/|$)/i.test(prevPath) ? "/ar" : "";
      const checkoutPath = `${langPrefix}/checkout`;
      return {
        ok: true,
        modal_open: true,
        demo_mode: true,
        state: {
          path: checkoutPath,
          url: `${window.location.origin}${checkoutPath}`,
          page_type: "registration",
          title: langPrefix ? "إتمام الطلب" : "Checkout",
          demo_checkout_modal_open: true,
        },
      };
    }

    const { win: curWin } = getLiveFrame();
    const curPath = getCleanFramePath(curWin);
    if (curPath && curPath !== prevPath) {
      const nextState = getPageState();
      return {
        ok: true,
        state: {
          ...nextState,
          page_type: "registration",
        },
      };
    }

    await sleep(100);
  }

  return {
    ok: false,
    error: "timeout",
    message: "Registration modal or checkout page did not open in time",
  };
}

/**
 * Expose console test helpers directly on the Host Shell `window` object
 * matching the exact signatures in the Khalid frontend spec.
 */
export function exposeKhalidConsoleHelpers(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  w.openProduct = openProduct;
  w.selectOptions = selectOptions;
  w.startRegistration = startRegistration;
  w.getPageState = getPageState;
}
