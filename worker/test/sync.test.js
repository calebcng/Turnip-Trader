import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import handler from '../src/index.js';

const blank = () => ({ lastPattern: '', firstTime: false, buyPrice: null, prices: Array(12).fill(null) });

function fakeDb() {
  const rows = new Map();
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              if (!sql.startsWith('INSERT')) throw Error(sql);
              const [id, secret_hash, state_json, updated_at] = values;
              rows.set(id, { id, secret_hash, state_json, version: 1, epoch: 0, updated_at });
            },
            async first() {
              if (sql.startsWith('SELECT')) {
                const [id, hash] = values;
                const row = rows.get(id);
                return row && row.secret_hash === hash ? { ...row } : null;
              }
              if (sql.startsWith('UPDATE')) {
                const [state_json, reset, updated_at, id, hash, version, epoch] = values;
                const row = rows.get(id);
                if (!row || row.secret_hash !== hash || row.version !== version || row.epoch !== epoch) return null;
                Object.assign(row, { state_json, version: version + 1, epoch: epoch + reset, updated_at });
                return { ...row };
              }
              throw Error(sql);
            }
          };
        }
      };
    }
  };
}

test('private URL can read and update, and stale writes receive the current version', async () => {
  const env = { DB: fakeDb(), ALLOWED_ORIGINS: 'https://calebcng.github.io' };
  const request = async (path, method = 'GET', body, secret) => {
    const response = await handler.fetch(new Request('https://worker.example/v1/weeks' + path, {
      method,
      headers: { Origin: 'https://calebcng.github.io', ...(secret ? { Authorization: `Bearer ${secret}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    }), env);
    return [response.status, await response.json()];
  };
  const [createdStatus, created] = await request('', 'POST', { state: blank() });
  assert.equal(createdStatus, 201);
  const path = '/' + created.id;
  assert.equal((await request(path, 'GET', undefined, 'wrong')).at(0), 404);
  assert.equal((await request(path, 'GET', undefined, created.secret)).at(0), 200);

  const edited = blank(); edited.prices[0] = 101;
  const [savedStatus, saved] = await request(path, 'PUT', { state: edited, version: 1, epoch: 0, reset: false }, created.secret);
  assert.equal(savedStatus, 200);
  assert.equal(saved.version, 2);
  const [conflictStatus, conflict] = await request(path, 'PUT', { state: blank(), version: 1, epoch: 0, reset: false }, created.secret);
  assert.equal(conflictStatus, 409);
  assert.equal(conflict.state.prices[0], 101);

  const [resetStatus, reset] = await request(path, 'PUT', { state: blank(), version: 2, epoch: 0, reset: true }, created.secret);
  assert.equal(resetStatus, 200);
  assert.equal(reset.epoch, 1);
  assert.equal((await request(path, 'PUT', { state: edited, version: 2, epoch: 0, reset: false }, created.secret)).at(0), 409);
});

test('client merge preserves separate fields and asks about one overlapping field', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const source = html.slice(html.indexOf('function mergeStates('), html.indexOf('function receiveRemote('));
  const prompts = [];
  const context = {
    copyState: value => structuredClone(value),
    sameValue: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    SLOT_LABELS: ['Mon AM', 'Mon PM'],
    confirm: message => { prompts.push(message); return false; }
  };
  runInNewContext(source, context);
  const base = blank(), local = blank(), remote = blank();
  local.prices[0] = 100;
  remote.prices[1] = 110;
  let merged = context.mergeStates(base, local, remote);
  assert.equal(merged.prices[0], 100);
  assert.equal(merged.prices[1], 110);
  assert.equal(prompts.length, 0);
  remote.prices[0] = 120;
  merged = context.mergeStates(base, local, remote);
  assert.equal(merged.prices[0], 120);
  assert.equal(prompts.length, 1);
});
