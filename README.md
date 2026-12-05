# Turnip Trader

Static ACNH turnip price predictor. Open `index.html` or host the repository on GitHub Pages. Entries are saved locally in the browser.

## Private URL sync

The **Create private sync link** button creates a shared week. Open the full link on another device to read and edit the same data without an account. The secret stays in the URL fragment, which the browser does not send to GitHub Pages; the app sends it to the sync Worker as a bearer token. Anyone with the full link can edit the week. **Leave sync** keeps a local copy. **Copy snapshot** makes a fixed, portable copy that does not update later.

The frontend uses the deployed Worker at `https://turnip-trader-sync.little-wave-3b78.workers.dev`. To use a different Worker URL, change `SYNC_ENDPOINT` in `index.html` before publishing.

Deploy the separate Cloudflare Worker and D1 database from `worker/`:

1. Use Node 22.12 or newer, run `npm install`, and run `npx wrangler login` if this machine is not already authenticated.
2. The D1 database ID is already in `wrangler.jsonc`. For a different Cloudflare account, create a database with `npx wrangler d1 create turnip-trader-sync` and replace that ID.
3. For a new database, run `npx wrangler d1 execute turnip-trader-sync --remote --file=schema.sql`.
4. Confirm `ALLOWED_ORIGINS` includes the exact GitHub Pages origin, then run `npx wrangler deploy`.
5. Run `npm test`, open the hosted site, create a private link, and open it on another device.

The Worker uses conditional D1 updates to reject stale saves. The browser merges changes to different fields and asks when both devices changed the same field. A manual reset is shared with all linked devices. Offline edits stay in local storage and retry when the connection returns.
