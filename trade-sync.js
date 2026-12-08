import { TRADE_STORAGE_KEY, emptyTrades, readTrades } from "./trades.js";

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function tradeSyncDecision(record, remote) {
  if (same(record.local, remote.state)) return "read";
  if (same(record.local, record.base)) return "read";
  if (same(remote.state, record.base)) return "write";
  return "conflict";
}

export function createTradeSync({ storage, fetcher, notify, confirm }) {
  let connection = null, busy = false, status = "", conflict = null;
  const key = () => connection && `${TRADE_STORAGE_KEY}.shared.${connection.id}`;
  const tracked = () => key() && storage.getItem(key()) !== null;
  const currentKey = () => tracked() ? key() : TRADE_STORAGE_KEY;
  const readRecord = raw => {
    const record = JSON.parse(raw);
    if (!Number.isSafeInteger(record.version) || record.version < 0 ||
        !record.local || (record.base === null) !== (record.version === 0)) throw new Error("Invalid sync cache.");
    readTrades(JSON.stringify(record.local));
    if (record.base !== null) readTrades(JSON.stringify(record.base));
    return record;
  };
  const snapshot = () => {
    const storageKey = currentKey();
    const raw = storage.getItem(storageKey);
    return { key: storageKey, raw, state: storageKey === TRADE_STORAGE_KEY ? readTrades(raw) : readRecord(raw).local };
  };
  function save(expected, next) {
    if (expected.key !== currentKey() || storage.getItem(expected.key) !== expected.raw) {
      throw new Error("Trades changed in another tab or device. Close this sheet and try again.");
    }
    storage.setItem(expected.key, JSON.stringify(expected.key === TRADE_STORAGE_KEY
      ? next : { ...readRecord(expected.raw), local: next }));
  }

  async function request(conn, method, data) {
    const url = `${conn.endpoint}/v1/weeks/${encodeURIComponent(conn.id)}/trades`;
    const response = await fetcher(url, {
      method, cache: "no-store", signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${conn.secret}`, ...(data ? { "Content-Type": "application/json" } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (response.status === 413) throw new Error("This ledger is too large to sync. Changes are saved on this device.");
    if (response.status === 404) throw new Error("Trade sync isn’t available for this link yet.");
    if (!response.ok && response.status !== 409) throw new Error("Couldn’t sync trades. Local changes are kept here.");
    const remote = await response.json();
    if (!Number.isSafeInteger(remote.version) || remote.version < 0 ||
        (remote.state === null) !== (remote.version === 0)) throw new Error("Invalid remote ledger.");
    if (remote.state !== null) readTrades(JSON.stringify(remote.state));
    return { ...remote, rejected: response.status === 409 };
  }
  function setConnection(next) {
    if (connection?.id === next?.id && connection?.secret === next?.secret) return;
    connection = next;
    conflict = null;
    status = "";
    notify();
    void sync();
  }
  async function exclusive(work) {
    if (!connection || busy) return;
    const active = connection;
    const lockedKey = key();
    busy = true;
    notify();
    try { await work(active, lockedKey); }
    catch (error) {
      if (connection === active) status = error?.name === "QuotaExceededError"
        ? "This device is out of storage. Your existing entries were kept."
        : "Couldn’t sync trades. Your entries are kept here.";
      if (connection === active && /ledger is too large|isn’t available/.test(error?.message ?? "")) status = error.message;
    } finally {
      busy = false;
      notify();
      if (connection !== active) void sync();
    }
  }
  function setSynced(lockedKey, remote, old, backup = old.backup) {
    storage.setItem(lockedKey, JSON.stringify({
      version: remote.version, base: remote.state, local: remote.state, ...(backup ? { backup } : {}),
    }));
    conflict = null;
    status = "Trades synced across devices.";
  }
  async function enable() {
    await exclusive(async (active, lockedKey) => {
      if (tracked()) return;
      const original = storage.getItem(TRADE_STORAGE_KEY);
      const local = readTrades(original);
      const remote = await request(active, "GET");
      if (connection !== active || storage.getItem(TRADE_STORAGE_KEY) !== original || tracked()) return;
      if (remote.state) {
        const different = original && !same(local, emptyTrades()) && !same(local, remote.state);
        if (different && !confirm("Open the shared trade ledger? Your existing on-device ledger will be kept separately and available to download.")) return;
        setSynced(lockedKey, remote, {}, different ? local : undefined);
      } else {
        if (!confirm("Share this device’s current and past trades, including lifetime profit, with anyone who has this private sync link?")) return;
        storage.setItem(lockedKey, JSON.stringify({ version: 0, base: null, local }));
        status = "Trades saved here. Syncing…";
      }
    });
    await sync();
  }
  async function sync() {
    if (!connection || busy) return;
    try { if (!tracked()) return; } catch { return; }
    await exclusive(async (active, lockedKey) => {
      const raw = storage.getItem(lockedKey);
      if (raw === null) return;
      const record = readRecord(raw);
      const remote = await request(active, "GET");
      if (connection !== active || storage.getItem(lockedKey) !== raw) return;
      const decision = tradeSyncDecision(record, remote);
      if (decision === "read" && remote.state !== null) {
        if (record.version !== remote.version || !same(record.local, remote.state)) setSynced(lockedKey, remote, record);
        else { conflict = null; status = "Trades synced across devices."; }
      } else if (decision === "write") {
        await write(active, lockedKey, raw, record, remote.version);
      } else if (remote.state === null) {
        status = "The shared ledger is unavailable. Your entries are kept here.";
      } else {
        conflict = remote;
        status = "Trades changed in two places. Choose a version to continue syncing.";
      }
    });
  }
  async function write(active, lockedKey, raw, record, version, backup = record.backup) {
    const response = await request(active, "PUT", { state: record.local, version });
    if (connection !== active) return;
    const latest = storage.getItem(lockedKey);
    if (latest === null) return;
    if (latest === raw) {
      if (response.rejected) {
        conflict = response;
        status = "Trades changed on another device. Choose a version to continue syncing.";
      } else setSynced(lockedKey, response, record, backup);
    } else if (!response.rejected) {
      const current = readRecord(latest);
      if (current.version === record.version && same(current.base, record.base)) {
        storage.setItem(lockedKey, JSON.stringify({
          ...current, base: response.state, version: response.version, ...(backup ? { backup } : {}),
        }));
        status = "More changes saved here. Syncing…";
      }
    }
  }
  async function resolve(useLocal) {
    if (!conflict || !confirm(useLocal
      ? "Replace shared trades with this device’s version? Other devices using this link will see the change."
      : "Use the shared trades? A backup of this device’s changes will be available to download.")) return;
    await exclusive(async (active, lockedKey) => {
      const raw = storage.getItem(lockedKey);
      const record = readRecord(raw);
      const selected = conflict;
      const remote = await request(active, "GET");
      if (connection !== active || storage.getItem(lockedKey) !== raw) return;
      if (!selected || remote.version !== selected.version) {
        conflict = remote;
        status = "Shared trades changed again. Review your choice and try again.";
        return;
      }
      if (useLocal) await write(active, lockedKey, raw, record, remote.version, remote.state);
      else setSynced(lockedKey, remote, record, record.local);
    });
  }
  function view() {
    try {
      const attached = Boolean(tracked());
      const record = attached ? readRecord(storage.getItem(key())) : null;
      return {
        linked: Boolean(connection), attached, busy, conflict: Boolean(conflict), backup: record?.backup,
        status: status || (attached ? "Checking for trade updates…" : "Trades are saved only on this device."),
      };
    } catch {
      return { linked: false, attached: false, busy: false, status: "Trade sync storage is unavailable on this device." };
    }
  }
  return { snapshot, save, setConnection, enable, sync, resolve, view };
}
