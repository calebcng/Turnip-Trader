# Turnip Trader

Static ACNH turnip price predictor. Open `index.html` or host the repository on GitHub Pages. Entries are saved locally in the browser.

## Install as a web app

- **iPhone/iPad:** Open the hosted site in Safari, choose **Share → Add to Home Screen**, and leave **Open as Web App** enabled if offered.
- **Android/desktop:** Use your browser’s **Install app** or **Add to Home screen** option.

Visit the hosted site online once before using it offline. The calculator and charts then work offline using this device’s saved entries. Live private-link sync still needs a connection; in the installed app, open **Share → Join existing sync** and paste the existing private link to connect. The service worker does not cache sync API calls or token-bearing URLs.

Installation and offline support need HTTPS (or localhost for development). To test under the GitHub Pages subpath, run `python3 -m http.server` from the directory containing this checkout, then open `http://localhost:8000/Turnip-Trader/` if the checkout is named `Turnip-Trader`.

Chart.js 4.4.1 is bundled locally from the published npm package so charts work offline; its license is in `vendor/Chart.js-LICENSE.md`. When changing the pre-cached assets, bump the cache version in `sw.js`.

## Trade profit

Open **Trades** to log a purchase and any number of sales at different prices. Profit is sale proceeds minus the purchase cost of the turnips sold. Unsold turnips aren’t counted toward profit or loss, even when you close a week.

**Start a new trade week** archives the current purchase and sales without changing lifetime profit. **Reset lifetime profit** keeps the current and past entries, but only sales recorded afterward count toward the lifetime total. **Clear forecast** does not affect trades.

Trades work offline. The same private sync link automatically syncs both Forecast and Trades; there’s no separate Trades setup. Open the device that has trade history online to bring its existing ledger into sync. If two devices already have different trade histories, or edit the shared ledger before receiving the other’s changes, the app asks which version to use and keeps the other as a downloadable backup. It retains the original device-only ledger and won’t upload it to a different private link. Leaving a link switches back to the device-only ledger; rejoin to reopen the shared one. Forecast snapshots don’t include trades, and clearing the forecast does not clear shared trades.

Run `node --test tests/*.test.mjs` for the frontend logic tests.

## Private URL sync

The **Create private sync link** button creates a shared forecast and trade space. Open the full link on another device to read and edit both without an account. The secret stays in the URL fragment, which the browser does not send to GitHub Pages; the app sends it to the sync Worker as a bearer token. Anyone with the full link can view and edit the forecast and trade history. **Leave sync** keeps a local copy of the forecast. **Copy snapshot** makes a fixed, portable copy that does not update later.

The frontend uses the deployed Worker at `https://turnip-trader-sync.little-wave-3b78.workers.dev`. To use a different Worker URL, change `SYNC_ENDPOINT` in `index.html` before publishing.

Deploy the separate Cloudflare Worker and D1 database from `worker/`:

1. Use Node 22.12 or newer, run `npm install`, and run `npx wrangler login` if this machine is not already authenticated.
2. The D1 database ID is already in `wrangler.jsonc`. For a different Cloudflare account, create a database with `npx wrangler d1 create turnip-trader-sync` and replace that ID.
3. For a new database, run `npx wrangler d1 execute turnip-trader-sync --remote --file=schema.sql`.
4. On existing databases run `npx wrangler d1 execute turnip-trader-sync --remote --file=trades-schema.sql` before deploying the updated Worker.
5. Confirm `ALLOWED_ORIGINS` includes the exact GitHub Pages origin, then run `npx wrangler deploy`.
6. Run `npm test`, open the hosted site, create a private link, and open it on another device.

The Worker uses conditional D1 updates to reject stale saves. The browser merges changes to different fields and asks when both devices changed the same field. A manual reset is shared with all linked devices. Offline edits stay in local storage and retry when the connection returns.
