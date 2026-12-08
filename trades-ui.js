import {
  TRADE_STORAGE_KEY, MAX_QUANTITY, MAX_PRICE, emptyTrades,
  weekTotals, lifetimeProfit, savePurchase, saveSale, removeSale, startTradeWeek, resetLifetime,
} from "./trades.js";
import { createTradeSync } from "./trade-sync.js";

const tabs = document.getElementById("turnipTabs");
const forecast = document.getElementById("forecastPanel");
const panel = document.getElementById("tradesPanel");
const dialog = document.getElementById("tradeDialog");
const [forecastTab, tradesTab] = tabs.querySelectorAll("button");
const fmt = new Intl.NumberFormat();
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const number = v => fmt.format(v);
const signed = v => v > 0 ? "+" + number(v) : number(v);
const tone = v => v < 0 ? " trade-loss" : "";
const fieldNumber = field => field.value === "" ? NaN : field.valueAsNumber;
let state = emptyTrades();
let source = null;
let loadError = "";
let opener = null;

function load() {
  try {
    source = tradeSync.snapshot();
    state = source.state;
    loadError = "";
  } catch {
    loadError = "Trade data couldn’t be opened on this device. Nothing was overwritten.";
  }
}

function selectTab(showTrades, focus = false) {
  forecast.hidden = showTrades;
  panel.hidden = !showTrades;
  forecastTab.tabIndex = showTrades ? -1 : 0;
  tradesTab.tabIndex = showTrades ? 0 : -1;
  forecastTab.setAttribute("aria-selected", String(!showTrades));
  tradesTab.setAttribute("aria-selected", String(showTrades));
  if (showTrades) {
    load();
    render();
    void tradeSync.sync();
  } else {
    requestAnimationFrame(() => globalThis.Chart?.getChart("priceChart")?.resize());
  }
  if (focus) (showTrades ? tradesTab : forecastTab).focus();
}
forecastTab.addEventListener("click", () => selectTab(false));
tradesTab.addEventListener("click", () => selectTab(true));
tabs.addEventListener("keydown", event => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  selectTab(event.key === "Home" ? false : event.key === "End" ? true : event.target === forecastTab, true);
});

const purchaseCost = week => week.quantity * week.buyPrice;
const salesTotal = totals => `<p class="trade-muted"><strong>Total sale proceeds: ${number(totals.revenue)} Bells</strong></p>`;
const pastAttr = pastIndex => pastIndex === null ? "" : ` data-week="${pastIndex}"`;
function saleList(week, pastIndex = null) {
  if (!week?.sales.length) return '<p class="trade-muted">No sales logged yet.</p>';
  return `<ul class="trade-list">${week.sales.map(sale => `
    <li><button type="button" class="trade-sale-edit" data-action="sale" data-sale="${sale.id}"${pastAttr(pastIndex)}>
      <span class="trade-line">
        <span><strong>${number(sale.quantity)} × ${number(sale.price)} Bells</strong><small>Sale proceeds: ${number(sale.quantity * sale.price)} Bells</small></span>
        <span class="trade-edit-label">Edit</span>
      </span>
    </button></li>`).join("")}</ul>`;
}

function render(notice = "") {
  const openHistory = panel.querySelector(".trade-history")?.open;
  const openWeeks = [...panel.querySelectorAll(".trade-history details[open]")].map(node => node.dataset.week);
  if (loadError) {
    panel.innerHTML = '<section class="card"><h2>Trades unavailable</h2><p class="trade-error" role="alert"></p></section>';
    panel.querySelector("[role=alert]").textContent = loadError;
    return;
  }
  const current = state.current;
  const totals = weekTotals(current);
  const lifetime = lifetimeProfit(state);
  panel.innerHTML = `
    <section class="card trade-summary" aria-label="Profit summary">
      <h2 class="trade-kicker">Lifetime net profit</h2>
      <p id="lifetimeProfit" class="trade-total${tone(lifetime)}">${signed(lifetime)} <span>Bells</span></p>
      <div class="trade-stats">
        <div><small>This week</small><strong id="tradeWeekProfit" class="mono${tone(totals.profit)}">${signed(totals.profit)} Bells</strong></div>
        <div><small>Turnips remaining</small><strong id="tradeRemaining" class="mono">${current ? number(totals.remaining) : "—"}</strong></div>
      </div>
      <p class="trade-muted">Profit counts only turnips you’ve recorded as sold.</p>
      <p class="trade-muted" id="tradeNotice" role="status" hidden></p>
    </section>
    <section class="card">
      <div class="trade-line"><h2>Purchase</h2><button class="${current ? "" : "btn-primary"}" type="button" data-action="purchase">${current ? "Edit purchase" : "Log purchase"}</button></div>
      <p class="trade-muted">${current ? `${number(current.quantity)} turnips × ${number(current.buyPrice)} Bells each` : "Set your buy quantity and price to start a trade week."}</p>
      ${current ? `<p class="trade-muted"><strong>Total purchase cost: ${number(purchaseCost(current))} Bells</strong></p>` : ""}
    </section>
    <section class="card">
      <div class="trade-line"><h2>Sales</h2><button class="btn-primary" type="button" data-action="sale"${totals.remaining ? "" : " disabled"}>+ Add sale</button></div>
      ${current?.sales.length ? salesTotal(totals) : ""}
      ${saleList(current)}
    </section>
    <details class="card trade-history"${openHistory ? " open" : ""}>
      <summary>Past weeks (${state.past.length})</summary>
      ${state.past.length ? state.past.map((week, index) => {
        const past = weekTotals(week);
        return `<details data-week="${index}"${openWeeks.includes(String(index)) ? " open" : ""}>
          <summary>${date.format(new Date(week.openedAt))} · <strong class="${tone(past.profit).trim()}">${signed(past.profit)} Bells</strong></summary>
          <div class="trade-line"><p class="trade-muted">${number(week.quantity)} bought at ${number(week.buyPrice)} Bells · ${number(past.sold)} sold</p>
          <button type="button" data-action="purchase" data-week="${index}">Edit purchase</button></div>
          <p class="trade-muted"><strong>Total purchase cost: ${number(purchaseCost(week))} Bells</strong></p>
          ${week.sales.length ? salesTotal(past) : ""}
          ${saleList(week, index)}
        </details>`;
      }).reverse().join("") : '<p class="trade-muted">Archived trading weeks will appear here.</p>'}
    </details>
    <section class="card trade-week-actions" aria-label="Trade settings">
      <div><h2>Trade settings</h2><div id="tradeSyncControls"></div></div>
      <div><button type="button" data-action="archive"${current ? "" : " disabled"}>Start a new trade week</button>
        <p class="trade-muted">Archives the current week and keeps its profit.</p></div>
      <div class="trade-reset"><button type="button" class="btn-danger" data-action="reset"${state.lastId > state.lifetimeAfter ? "" : " disabled"}>Reset lifetime profit</button>
        <p class="trade-muted">Starts the lifetime total at zero. Keeps all trade entries.</p></div>
    </section>`;
  renderTradeSync();
  if (notice) {
    const line = panel.querySelector("#tradeNotice");
    line.hidden = false;
    line.textContent = notice;
  }
}

function openDialog(title, fields, submitLabel, onSubmit, notice, { danger = false, focusCancel = false, action = null } = {}) {
  const expected = source;
  dialog.innerHTML = `
    <form>
      <div class="trade-line"><h2 id="tradeDialogTitle"></h2><button type="button" data-close aria-label="Close">×</button></div>
      ${fields}
      <p class="trade-error" role="alert"></p>
      <div class="trade-line trade-form-footer">
        <button type="button" data-cancel${focusCancel ? " autofocus" : ""}>Cancel</button>
        <button type="submit" class="${danger ? "btn-danger" : "btn-primary"}"></button>
      </div>
    </form>`;
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("[type=submit]").textContent = submitLabel;
  dialog.querySelectorAll("[data-close], [data-cancel]").forEach(button => button.addEventListener("click", () => dialog.close()));
  const form = dialog.querySelector("form");
  form.addEventListener("submit", event => {
    event.preventDefault();
    const error = form.querySelector("[role=alert]");
    let saved;
    try {
      saved = onSubmit(form);
    } catch (failure) {
      error.textContent = failure.message;
      return;
    }
    try {
      tradeSync.save(expected, saved);
      source = tradeSync.snapshot();
    } catch (failure) {
      dialog.dataset.reloadOnClose = "true";
      error.textContent = failure?.name === "QuotaExceededError"
        ? "Couldn’t save trades on this device. Your previous entries are unchanged."
        : failure.message;
      return;
    }
    state = saved;
    dialog.close();
    render(notice);
    void tradeSync.sync();
    // Rendering replaces the original opener; restore focus to its equivalent.
    const target = action && panel.querySelector(`button[data-action="${action}"]:not(:disabled)`);
    (target || tradesTab).focus({ preventScroll: true });
  });
  if (!dialog.open) dialog.showModal();
  const first = form.querySelector(focusCancel ? "[data-cancel]" : "[data-close]");
  first.focus({ preventScroll: true });
  return form;
}

const amountPreview = (withProfit = false) => `
  <div class="trade-price-preview" role="status">
    <strong data-total></strong>
    ${withProfit ? '<span data-profit></span>' : ""}
  </div>`;

function bindAmountPreview(form, label, buyPrice = null) {
  const { quantity, price } = form.elements;
  const total = form.querySelector("[data-total]");
  const profit = form.querySelector("[data-profit]");
  const update = () => {
    if (!quantity.validity.valid || !price.validity.valid) {
      total.textContent = "Enter a valid quantity and price to see the total.";
      if (profit) profit.textContent = "";
      return;
    }
    const count = fieldNumber(quantity);
    const unitPrice = fieldNumber(price);
    total.textContent = `${label}: ${number(count * unitPrice)} Bells`;
    if (profit) {
      const net = count * (unitPrice - buyPrice);
      profit.textContent = `${net < 0 ? "Net loss" : "Net profit"}: ${signed(net)} Bells`;
    }
  };
  form.addEventListener("input", update);
  update();
}

function purchaseSheet(pastIndex, week) {
  const suggestion = document.getElementById("buyPrice").valueAsNumber;
  const validSuggestion = Number.isInteger(suggestion) && suggestion >= 1 && suggestion <= MAX_PRICE;
  const fields = `
    <p class="trade-muted">${week?.sales.length ? "Changing the purchase price recalculates profit for this week’s sales." : "Save what you actually paid. Forecast changes won’t affect it."}</p>
    <div class="field-row">
      <label class="field">Turnips bought<input name="quantity" type="number" min="${Math.max(1, weekTotals(week).sold)}" max="${MAX_QUANTITY}" step="1" inputmode="numeric" required value="${week?.quantity ?? ""}"></label>
      <label class="field">Buy price (Bells each)<input name="price" type="number" min="1" max="${MAX_PRICE}" step="1" inputmode="numeric" required value="${week?.buyPrice ?? (validSuggestion ? suggestion : "")}"></label>
    </div>
    ${amountPreview()}`;
  const form = openDialog(week ? "Edit purchase" : "Log purchase", fields, "Save purchase", form =>
    savePurchase(state, fieldNumber(form.elements.quantity), fieldNumber(form.elements.price), new Date(), pastIndex),
  "Purchase saved.", { action: "purchase" });
  bindAmountPreview(form, "Total purchase cost");
}

function saleSheet(pastIndex, week, sale) {
  if (!week) return;
  const max = weekTotals(week).remaining + (sale?.quantity ?? 0);
  if (!max) return;
  const fields = `
    <p class="trade-muted">Bought at ${number(week.buyPrice)} Bells each · ${number(max)} available for this sale</p>
    <div class="field-row">
      <label class="field">Turnips sold<input name="quantity" type="number" min="1" max="${max}" step="1" inputmode="numeric" required value="${sale?.quantity ?? max}"></label>
      <label class="field">Sale price (Bells each)<input name="price" type="number" min="0" max="${MAX_PRICE}" step="1" inputmode="numeric" required value="${sale?.price ?? ""}"></label>
    </div>
    ${amountPreview(true)}
    ${sale ? '<button class="btn-danger" type="button" data-delete>Delete sale</button>' : ""}`;
  const form = openDialog(sale ? "Edit sale" : "Log a sale", fields, "Save sale", f =>
    saveSale(state, fieldNumber(f.elements.quantity), fieldNumber(f.elements.price), sale?.id ?? null, pastIndex),
  "Sale saved.", { action: "sale" });
  bindAmountPreview(form, "Total sale proceeds", week.buyPrice);
  form.querySelector("[data-delete]")?.addEventListener("click", () => {
    openDialog("Delete this sale?", '<p class="trade-muted">This returns its turnips to the week’s unsold quantity and updates profit totals.</p>',
      "Delete sale", () => removeSale(state, sale.id, pastIndex), "Sale deleted.",
      { danger: true, focusCancel: true, action: "sale" });
  });
}

panel.addEventListener("click", event => {
  const syncButton = event.target.closest("button[data-trade-sync]");
  if (syncButton) {
    const action = syncButton.dataset.tradeSync;
    if (action === "enable") void tradeSync.enable();
    if (action === "retry") void tradeSync.sync();
    if (action === "shared" || action === "local") void tradeSync.resolve(action === "local");
    if (action === "backup") {
      const backup = tradeSync.view().backup;
      if (!backup) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "turnip-trade-backup.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return;
  }
  const button = event.target.closest("button[data-action]");
  if (!button || button.disabled || loadError) return;
  opener = button;
  const pastIndex = button.hasAttribute("data-week") ? Number(button.dataset.week) : null;
  const week = pastIndex === null ? state.current : state.past[pastIndex];
  const action = button.dataset.action;
  if (action === "purchase") purchaseSheet(pastIndex, week);
  if (action === "sale") {
    const sale = week?.sales.find(entry => entry.id === Number(button.dataset.sale));
    saleSheet(pastIndex, week, sale);
  }
  if (action === "archive") {
    const remaining = weekTotals(week).remaining;
    openDialog("Start a new trade week?",
      `<p class="trade-muted">Your current trade week moves to Past weeks. Lifetime profit and forecast entries won’t change.</p>
        ${remaining ? `<p class="trade-muted"><strong>${number(remaining)} unsold turnips</strong> will be archived with the week and won’t count toward profit.</p>` : ""}`,
      "Start new week", () => startTradeWeek(state), "Trade week archived. Lifetime profit was kept.",
      { focusCancel: true, action: "purchase" });
  }
  if (action === "reset") {
    openDialog("Reset lifetime profit?",
      '<p class="trade-muted">The lifetime total goes to zero and counts only sales logged after this reset. Current and past sales and the forecast are kept.</p>',
      "Reset lifetime profit", () => resetLifetime(state), "Lifetime profit reset. Trade entries were kept.",
      { danger: true, focusCancel: true });
  }
});
dialog.addEventListener("close", () => {
  if (dialog.dataset.reloadOnClose) {
    delete dialog.dataset.reloadOnClose;
    load();
    render();
    tradesTab.focus({ preventScroll: true });
  }
  // Cancel/Escape leaves the opener in the document.
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
});
function renderTradeSync() {
  const wrap = panel.querySelector("#tradeSyncControls");
  if (!wrap) return;
  const view = tradeSync.view();
  const signature = JSON.stringify([view.linked, view.attached, view.busy, view.conflict, Boolean(view.backup)]);
  if (wrap.dataset.signature !== signature) {
    wrap.dataset.signature = signature;
    wrap.innerHTML = `<p class="trade-muted" role="status"></p>
      ${view.linked && !view.attached ? '<button type="button" data-trade-sync="enable">Sync trades</button><p class="trade-muted">Anyone with this private sync link can view and edit shared trades. Forecast snapshots don’t include trades.</p>' : ""}
      ${!view.linked ? '<p class="trade-muted">Create or join a private sync link from Forecast → Share to sync trades.</p>' : ""}
      ${view.attached ? '<button type="button" data-trade-sync="retry">Check trade sync</button>' : ""}
      ${view.conflict ? '<div class="trade-line"><button type="button" data-trade-sync="shared">Use shared trades</button><button type="button" data-trade-sync="local">Use this device’s trades</button></div>' : ""}
      ${view.backup ? '<button type="button" data-trade-sync="backup">Download trade backup</button>' : ""}`;
    wrap.querySelectorAll("button:not([data-trade-sync=backup])").forEach(button => { button.disabled = view.busy; });
  }
  const status = wrap.querySelector("[role=status]");
  if (status.textContent !== view.status) status.textContent = view.status;
}
function refreshTradeSync() {
  if (panel.hidden || dialog.open) return;
  try {
    const next = tradeSync.snapshot();
    if (next.key !== source?.key || JSON.stringify(next.state) !== JSON.stringify(state) || loadError) {
      load();
      render();
    } else {
      source = next;
      renderTradeSync();
    }
  } catch {
    load();
    render();
  }
}
const tradeSync = createTradeSync({
  storage: localStorage, fetcher: fetch.bind(window), confirm: window.confirm.bind(window), notify: refreshTradeSync,
});
const connectTrades = () => window.dispatchEvent(new CustomEvent("turnip:request-forecast-link", { detail: tradeSync.setConnection }));
window.addEventListener("turnip:forecast-link-changed", connectTrades);
window.addEventListener("storage", event => {
  if (event.key?.startsWith(TRADE_STORAGE_KEY) || event.key === null) refreshTradeSync();
});
dialog.addEventListener("close", refreshTradeSync);
window.addEventListener("online", () => void tradeSync.sync());
window.addEventListener("focus", () => { if (!panel.hidden) void tradeSync.sync(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && !panel.hidden) void tradeSync.sync(); });
setInterval(() => { if (!document.hidden && !panel.hidden) void tradeSync.sync(); }, 15000);
connectTrades();
tabs.hidden = false;
