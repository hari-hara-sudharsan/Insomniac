// Downloads every Uniswap v4 Swap event on BASE MAINNET around the 10 Oct 2025 crash, straight from a public RPC.
//   node analysis/fetch_crash_swaps.mjs            → analysis/data/base-v4/swaps-2025-10-10.json
//
// Source of truth: the official v4 PoolManager on Base (8453), 0x498581fF718922c3f8e6A244956aF099B2652b2b
// (developers.uniswap.org/docs/protocols/v4/deployments). These are the same `Swap` events that
// InsomniacReactive subscribes to, so the replay feeds the contract exactly what Reactive would have delivered.
// The first block of the range is found by binary search on timestamps. Inside the range Base produced one block
// every 2 s, so a block's timestamp is ts(B0) + 2·(b − B0); the script checks that against the RPC at both ends.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RPC = process.env.BASE_MAINNET_RPC || "https://base.drpc.org";
const POOL_MANAGER = "0x498581ff718922c3f8e6a244956af099b2652b2b";
const SWAP_TOPIC0 = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
// 20:21:10 → 21:51:10 UTC: the worst 30 minutes (20:51:10–21:21:10, from what_a_second_buys.py) ± 30 min.
const FROM_TS = 1760127670;
const TO_TS = 1760133070;
const CHUNK = 100; // the free public endpoint's maximum range

async function rpc(method, params) {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const j = await res.json();
      if (j.error) throw new Error(JSON.stringify(j.error));
      return j.result;
    } catch (e) {
      if (attempt === 7) throw e;
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
}

const hex = (n) => "0x" + n.toString(16);
const blockTs = async (b) => Number((await rpc("eth_getBlockByNumber", [hex(b), false])).timestamp);

// Binary search for the first block at or after FROM_TS (block times changed over Base's history).
let lo = 0;
let hi = Number(await rpc("eth_blockNumber", []));
while (lo < hi) {
  const mid = Math.floor((lo + hi) / 2);
  if ((await blockTs(mid)) < FROM_TS) lo = mid + 1;
  else hi = mid;
}
const B0 = lo;
const B1 = B0 + Math.floor((TO_TS - FROM_TS) / 2);
const ts0 = await blockTs(B0);
const ts1 = await blockTs(B1);
if (ts1 - ts0 !== 2 * (B1 - B0)) throw new Error(`blocks are not exactly 2 s apart in range (${ts0}..${ts1})`);
console.log(`Base blocks ${B0}..${B1} (${new Date(ts0 * 1000).toISOString()} → ${new Date(ts1 * 1000).toISOString()})`);

const logs = [];
for (let b = B0; b <= B1; b += CHUNK) {
  const to = Math.min(b + CHUNK - 1, B1);
  const part = await rpc("eth_getLogs", [{ address: POOL_MANAGER, topics: [SWAP_TOPIC0], fromBlock: hex(b), toBlock: hex(to) }]);
  for (const l of part) {
    const block = Number(l.blockNumber);
    logs.push({
      block,
      ts: ts0 + 2 * (block - B0),
      logIndex: Number(l.logIndex),
      txHash: l.transactionHash,
      poolId: l.topics[1],
      data: l.data,
    });
  }
  process.stdout.write(`\r  ${to - B0 + 1}/${B1 - B0 + 1} blocks, ${logs.length} swaps`);
  await new Promise((r) => setTimeout(r, 250));
}
console.log();

const out = join(ROOT, "analysis", "data", "base-v4", "swaps-2025-10-10.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ chainId: 8453, rpc: RPC, poolManager: POOL_MANAGER, fromBlock: B0, toBlock: B1, fromTs: ts0, logs }, null, 0));
console.log(`wrote ${logs.length} swaps → ${out}`);
