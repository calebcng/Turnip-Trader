import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptyTrades, readTrades, savePurchase, saveSale, removeSale, startTradeWeek,
  resetLifetime, weekTotals, lifetimeProfit,
} from "../trades.js";

const week = () => savePurchase(emptyTrades(), 1_200, 102);
const completed = () => saveSale(saveSale(week(), 700, 186), 500, 154);

test("split sales use only sold turnips’ cost at the saved buy price", () => {
  const partial = saveSale(week(), 700, 186);
  assert.deepEqual(weekTotals(partial.current), {
    sold: 700, remaining: 500, revenue: 130_200, cost: 71_400, profit: 58_800,
  });
  assert.equal(lifetimeProfit(completed()), 84_800);
  assert.equal(lifetimeProfit(saveSale(week(), 100, 80)), -2_200);
});

test("invalid quantities and prices cannot change inventory", () => {
  const first = saveSale(week(), 700, 186);
  assert.throws(() => saveSale(first, 501, 100), /Only 500/);
  assert.throws(() => savePurchase(first, 699, 102), /lower/);
  assert.throws(() => saveSale(first, 100.5, 100), /whole/);
  assert.throws(() => saveSale(first, 100, -1), /price/);
  assert.equal(weekTotals(first.current).remaining, 500);
  assert.equal(lifetimeProfit(saveSale(week(), 100, 0)), -10_200);
});

test("closing a week archives it without discarding sales or profit", () => {
  const source = saveSale(week(), 700, 186);
  const next = startTradeWeek(source);
  assert.equal(next.current, null);
  assert.equal(next.past.length, 1);
  assert.equal(weekTotals(next.past[0]).remaining, 500);
  assert.equal(lifetimeProfit(next), 58_800);
  assert.equal(next.past[0].sales[0].price, 186);
  assert.equal(startTradeWeek(next), next);
});

test("reset preserves current and archived history and excludes prior sale edits", () => {
  let state = startTradeWeek(completed());
  state = saveSale(savePurchase(state, 200, 100), 100, 111);
  state = resetLifetime(state);
  assert.equal(lifetimeProfit(state), 0);
  assert.equal(weekTotals(state.current).profit, 1_100);
  assert.equal(weekTotals(state.past[0]).profit, 84_800);
  state = saveSale(state, 100, 120, 3);
  assert.equal(lifetimeProfit(state), 0);
  state = saveSale(state, 100, 140);
  assert.equal(lifetimeProfit(state), 4_000);
  const reloaded = readTrades(JSON.stringify(state));
  assert.equal(lifetimeProfit(reloaded), 4_000);
  assert.equal(weekTotals(reloaded.current).profit, 6_000);
  assert.equal(lifetimeProfit(removeSale(reloaded, 4)), 0);
});

test("archived sales and buy price remain correctable; adding is only for the current week", () => {
  let state = startTradeWeek(completed());
  state = savePurchase(state, 1_200, 100, new Date(), 0);
  assert.equal(lifetimeProfit(state), 87_200);
  state = saveSale(state, 700, 180, 1, 0);
  assert.equal(lifetimeProfit(state), 83_000);
  assert.throws(() => saveSale(state, 1, 150, null, 0), /current week/);
  state = removeSale(state, 1, 0);
  assert.equal(lifetimeProfit(state), 27_000);
});

test("corrupt or unknown local data is refused rather than silently replaced", () => {
  assert.deepEqual(readTrades(null), emptyTrades());
  assert.throws(() => readTrades("invalid"));
  assert.throws(() => readTrades(JSON.stringify({ ...emptyTrades(), version: 2 })), /Unrecognized/);
  const data = completed();
  data.current.quantity = 1;
  assert.throws(() => readTrades(JSON.stringify(data)), /quantity/);
});
