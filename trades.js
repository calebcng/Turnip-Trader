export const TRADE_STORAGE_KEY = "turnip-trader.trades.v1";
export const MAX_QUANTITY = 1_000_000;
export const MAX_PRICE = 9_999;

export function emptyTrades() {
  return { version: 1, lastId: 0, lifetimeAfter: 0, current: null, past: [] };
}

function int(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

export function readTrades(raw) {
  if (raw === null) return emptyTrades();
  const state = JSON.parse(raw);
  if (!state || state.version !== 1 || !int(state.lastId, 0, Number.MAX_SAFE_INTEGER) ||
      !int(state.lifetimeAfter, 0, state.lastId) || !Array.isArray(state.past)) {
    throw new Error("Unrecognized trade data.");
  }
  const saleIds = new Set();
  for (const week of [...state.past, ...(state.current === null ? [] : [state.current])]) {
    if (!week || !int(week.quantity, 1, MAX_QUANTITY) || !int(week.buyPrice, 1, MAX_PRICE) ||
        !Number.isFinite(Date.parse(week.openedAt)) || !Array.isArray(week.sales)) {
      throw new Error("Invalid trade week.");
    }
    for (const sale of week.sales) {
      if (!sale || !int(sale.id, 1, state.lastId) || saleIds.has(sale.id) ||
          !int(sale.quantity, 1, MAX_QUANTITY) || !int(sale.price, 0, MAX_PRICE)) {
        throw new Error("Invalid sale.");
      }
      saleIds.add(sale.id);
    }
    if (weekTotals(week).remaining < 0) throw new Error("Invalid trade quantity.");
  }
  return state;
}

export function weekTotals(week) {
  let sold = 0, revenue = 0;
  for (const sale of week?.sales ?? []) {
    sold += sale.quantity;
    revenue += sale.quantity * sale.price;
  }
  const cost = sold * (week?.buyPrice ?? 0);
  return { sold, remaining: (week?.quantity ?? 0) - sold, revenue, cost, profit: revenue - cost };
}

export function lifetimeProfit(state) {
  let total = 0;
  for (const week of [...state.past, ...(state.current ? [state.current] : [])]) {
    for (const sale of week.sales) {
      if (sale.id > state.lifetimeAfter) total += sale.quantity * (sale.price - week.buyPrice);
    }
  }
  return total;
}

export function savePurchase(state, quantity, buyPrice, now = new Date(), pastIndex = null) {
  if (!int(quantity, 1, MAX_QUANTITY) || !int(buyPrice, 1, MAX_PRICE)) {
    throw new Error("Enter a whole turnip quantity and buy price greater than zero.");
  }
  if (pastIndex !== null) {
    const saved = getWeek(state, pastIndex);
    return replaceWeek(state, { ...saved, ...purchaseFields(saved, quantity, buyPrice) }, pastIndex);
  }
  const week = state.current ?? { openedAt: now.toISOString(), sales: [] };
  return { ...state, current: { ...week, ...purchaseFields(week, quantity, buyPrice) } };
}

function purchaseFields(week, quantity, buyPrice) {
  if (quantity < weekTotals(week).sold) {
    throw new Error("Purchase quantity can’t be lower than the quantity already sold.");
  }
  return { quantity, buyPrice };
}

function getWeek(state, pastIndex) {
  const week = pastIndex === null ? state.current : state.past[pastIndex];
  if (!week) throw new Error("That trade week is no longer available.");
  return week;
}

function replaceWeek(state, week, pastIndex) {
  if (pastIndex === null) return { ...state, current: week };
  return { ...state, past: state.past.map((item, index) => index === pastIndex ? week : item) };
}

export function saveSale(state, quantity, price, id = null, pastIndex = null) {
  if (!int(quantity, 1, MAX_QUANTITY) || !int(price, 0, MAX_PRICE)) {
    throw new Error("Enter a whole quantity greater than zero and a valid sale price.");
  }
  if (pastIndex !== null && id === null) throw new Error("Start a new sale in the current week.");
  const week = getWeek(state, pastIndex);
  const prior = id === null ? null : week.sales.find(sale => sale.id === id);
  if (id !== null && !prior) throw new Error("That sale is no longer available.");
  const max = weekTotals(week).remaining + (prior?.quantity ?? 0);
  if (quantity > max) throw new Error(`Only ${max.toLocaleString()} turnips are available for this sale.`);
  const sale = { id: prior?.id ?? state.lastId + 1, quantity, price };
  const sales = prior ? week.sales.map(item => item.id === id ? sale : item) : [...week.sales, sale];
  return replaceWeek({ ...state, lastId: prior ? state.lastId : sale.id }, { ...week, sales }, pastIndex);
}

export function removeSale(state, id, pastIndex = null) {
  const week = getWeek(state, pastIndex);
  return replaceWeek(state, { ...week, sales: week.sales.filter(sale => sale.id !== id) }, pastIndex);
}

export function startTradeWeek(state, now = new Date()) {
  if (!state.current) return state;
  return { ...state, current: null, past: [...state.past, { ...state.current, closedAt: now.toISOString() }] };
}

export function resetLifetime(state) {
  return { ...state, lifetimeAfter: state.lastId };
}
