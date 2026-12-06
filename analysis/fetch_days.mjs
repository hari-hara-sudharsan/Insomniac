// Downloads every Swap of Uniswap v4's ETH/USDC 0.05% pool on Base mainnet for whole UTC days.
//   node analysis/fetch_days.mjs                     → analysis/data/base-v4/day-YYYY-MM-DD.json for the default sample
//   node analysis/fetch_days.mjs 2025-06-01 ...      → specific days
//
// Default sample (fixed BEFORE any result was seen, so it is not chosen by outcome): the 1st and the 15th of
// June, July, August and September 2025. Same pool and same events as fetch_crash_swaps.mjs, filtered by pool id.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const POOL_MANAGER = "0x498581ff718922c3f8e6a244956af099b2652b2b";
const SWAP_TOPIC0 = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
const POOL_ID = "0x96d4b53a38337a5733179751781178a2613306063c511b78cd02684739288c0a";
// [url, max eth_getLogs block range] (free public endpoints)
const LOG_RPCS = [["https://base.gateway.tenderly.co", 1000], ["https://base.drpc.org", 100]];
const DEFAULT_DAYS = ["2025-06-01", "2025-06-15", "2025-07-01", "2025-07-15", "2025-08-01", "2025-08-15", "2025-09-01", "2025-09-15"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function rpc(url, method, params) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(30_000) });
      const j = await res.json();
      if (j.error) throw new Error(JSON.stringify(j.error));
      return j.result;
    } catch (e) {
      if (attempt === 7) throw e;
      await sleep(800 * 2 ** Math.min(attempt, 4));
    }
  }
}
const hex = (n) => "0x" + n.toString(16);
const [MAIN] = LOG_RPCS[0];
const blockTs = async (b) => Number((await rpc(MAIN, "eth_getBlockByNumber", [hex(b), false])).timestamp);

async function firstBlockAtOrAfter(ts) {
  let lo = 0;
  let hi = Number(await rpc(MAIN, "eth_blockNumber", []));
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await blockTs(mid)) < ts) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

async function getLogs(from, to) {
  for (const [url, span] of LOG_RPCS) {
    try {
      const out = [];
      for (let b = from; b <= to; b += span) {
        const part = await rpc(url, "eth_getLogs", [{ address: POOL_MANAGER, topics: [SWAP_TOPIC0, POOL_ID],
          fromBlock: hex(b), toBlock: hex(Math.min(b + span - 1, to)) }]);
        out.push(...part);
      }
      return out;
    } catch (e) {
      console.log(`  ${url} failed (${String(e.message).slice(0, 80)}), trying the next endpoint`);
    }
  }
  throw new Error("no endpoint could serve the logs");
}

const days = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_DAYS;
mkdirSync(join(ROOT, "analysis/data/base-v4"), { recursive: true });
for (const day of days) {
  const out = join(ROOT, "analysis/data/base-v4", `day-${day}.json`);
  if (existsSync(out)) {
    console.log(`${day}: already downloaded`);
    continue;
  }
  const t0 = Date.parse(`${day}T00:00:00Z`) / 1000;
  const B0 = await firstBlockAtOrAfter(t0);
  const B1 = await firstBlockAtOrAfter(t0 + 86_400) - 1;
  const [ts0, ts1] = [await blockTs(B0), await blockTs(B1)];
  if (ts1 - ts0 !== 2 * (B1 - B0)) throw new Error(`${day}: blocks are not exactly 2 s apart (${ts0}..${ts1})`);
  const raw = [];
  // Chunk the day so a failure only repeats one part.
  for (let b = B0; b <= B1; b += 5000) raw.push(...(await getLogs(b, Math.min(b + 4999, B1))));
  const logs = raw.map((l) => ({ block: Number(l.blockNumber), ts: ts0 + 2 * (Number(l.blockNumber) - B0),
    logIndex: Number(l.logIndex), txHash: l.transactionHash, poolId: l.topics[1], data: l.data }));
  writeFileSync(out, JSON.stringify({ chainId: 8453, poolManager: POOL_MANAGER, poolId: POOL_ID, day, fromBlock: B0, toBlock: B1, fromTs: ts0, logs }));
  console.log(`${day}: blocks ${B0}..${B1}, ${logs.length} swaps`);
}
