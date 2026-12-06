#!/usr/bin/env node
// Insomniac claim checker: re-reads every number in the README from public RPCs and says PASS or FAIL.
//
//   node verify.mjs              all checks (about 2–5 minutes on public RPCs)
//   node verify.mjs --quick      skip the per-round receipts, keep aggregates, contracts and the crash replay
//
// No keys, no wallet, no dependencies (Node 18+). Nothing is trusted from our machine: every latency is re-derived
// from transaction receipts and from the executor's own on-chain `executions(ruleId)` record, every percentile is
// recomputed from those, and then compared with the sentence in README.md that claims it. A claim that is missing
// from the README, or that disagrees with the chain, is a FAIL. An RPC that cannot be reached is a SKIP, never a PASS.
//
// Set BASE_SEPOLIA_RPC / UNICHAIN_SEPOLIA_RPC / LASNA_RPC / BASE_MAINNET_RPC to use your own endpoints.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const QUICK = process.argv.includes("--quick");
const RPC = {
  84532: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org",
  1301: process.env.UNICHAIN_SEPOLIA_RPC || "https://sepolia.unichain.org",
  5318007: process.env.LASNA_RPC || "https://lasna-rpc.rnk.dev/",
  8453: process.env.BASE_MAINNET_RPC || "https://base.drpc.org",
};
// Fallbacks when a free endpoint rate-limits (all public, all serve historical state for the crash replay).
const FALLBACK = {
  8453: ["https://base.gateway.tenderly.co", "https://base-mainnet.public.blastapi.io", "https://base.api.onfinality.io/public"],
  84532: ["https://base-sepolia-rpc.publicnode.com"],
  1301: ["https://unichain-sepolia-rpc.publicnode.com"],
};
const CHAIN_NAME = { 84532: "Base Sepolia", 1301: "Unichain Sepolia", 5318007: "Lasna", 8453: "Base" };

// ── tiny helpers ────────────────────────────────────────────────────────────

const results = []; // {group, name, status: PASS|FAIL|SKIP, detail}
const record = (group, name, status, detail = "") => results.push({ group, name, status, detail });
const check = (group, name, ok, detail = "") => record(group, name, ok ? "PASS" : "FAIL", detail);
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const json = (p) => JSON.parse(read(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dead = new Set(); // chains whose RPC failed hard → later checks on them are SKIP

async function rpc(chainId, method, params) {
  if (dead.has(chainId)) throw new Error("unreachable");
  let last;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const urls = [RPC[chainId], ...(FALLBACK[chainId] || [])];
      const res = await fetch(urls[attempt % urls.length], {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 429) throw new Error("rate limited");
      const j = await res.json();
      if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
      return j.result;
    } catch (e) {
      last = e;
      if (String(e?.cause?.code || e).match(/CERT|certificate|ENOTFOUND|ECONNREFUSED/)) break;
      await sleep(800 * (attempt + 1));
    }
  }
  dead.add(chainId);
  throw new Error(`${CHAIN_NAME[chainId]} RPC unreachable (${last?.cause?.code || last?.message})`);
}

/** Run checks with bounded concurrency. */
async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

const hexNum = (h) => Number(BigInt(h));
const word = (data, i) => BigInt("0x" + data.slice(2 + 64 * i, 2 + 64 * (i + 1)));
const pad = (v) => BigInt(v).toString(16).padStart(64, "0");

// Computed with Foundry (`cast keccak` / `cast sig`); a wrong value would make every round FAIL, never PASS.
const TOPIC = {
  // keccak256("RuleExecuted(uint256,address,int24,uint256,uint256,uint256,uint256,uint256)")
  ruleExecuted: "0xedcafbb97bc932d98f3a67c053435c4e4350e464dbb0993ce75ab49167b1c2b6",
};
const SEL = {
  executions: "0xf76c9229", // executions(uint256)
};

/** Nearest-rank percentile, same as bench/summary.mjs. */
function pct(sorted, p) {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

// ════════════════════════════════════════════════════════════════════════════
//  1. Benchmark rounds: every filled round, re-derived from the chain
// ════════════════════════════════════════════════════════════════════════════

const runFiles = readdirSync(join(ROOT, "results")).filter((f) => /^(base|unichain)-\d{4}-.*\.json$/.test(f));
const rounds = runFiles.flatMap((f) => json(`results/${f}`).map((r) => ({ ...r, file: f })));
const keeperRounds = readdirSync(join(ROOT, "results"))
  .filter((f) => /^keeper-(base|unichain)-.*\.json$/.test(f))
  .flatMap((f) => json(`results/${f}`).map((r) => ({ ...r, file: f })));

/** Receipt or null. */
async function receipt(chainId, hash) {
  const r = await rpc(chainId, "eth_getTransactionReceipt", [hash]);
  if (r) return r;
  // Some free endpoints prune old receipts: "missing" only if every endpoint agrees.
  for (const url of FALLBACK[chainId] || []) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }),
        signal: AbortSignal.timeout(20_000),
      });
      const j = await res.json();
      if (j.result) return j.result;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

const onchain = new Map(); // `${chainId}:${originTx}` → latency blocks proven on-chain

async function verifyRound(r) {
  const g = `rounds/${r.chain}`;
  const name = `${r.file} #${r.round} (rule ${r.ruleId})`;
  if (!r.ok) return; // failures are reported, not claimed as fills
  try {
    const [o, c] = await Promise.all([receipt(r.chainId, r.originTx), receipt(r.chainId, r.callbackTx)]);
    if (!o || !c) return check(g, name, false, `missing receipt (origin ${!!o}, callback ${!!c})`);
    const ob = hexNum(o.blockNumber);
    const cb = hexNum(c.blockNumber);
    // The callback must emit RuleExecuted for this rule (topic1 = ruleId) from the executor.
    const ex = c.logs.find((l) => l.topics[0] === TOPIC.ruleExecuted && BigInt(l.topics[1]) === BigInt(r.ruleId));
    if (!ex) return check(g, name, false, "callback has no RuleExecuted for this rule");
    // The executor's own storage: executions(ruleId) = (originTxHash, originBlock, executedBlock, executedAt).
    const data = await rpc(r.chainId, "eth_call", [{ to: ex.address, data: SEL.executions + pad(r.ruleId) }, "latest"]);
    const recTx = "0x" + word(data, 0).toString(16).padStart(64, "0");
    const recOrigin = Number(word(data, 1));
    const recExec = Number(word(data, 2));
    const ok =
      o.status === "0x1" && c.status === "0x1" && ob === r.originBlock && cb === r.executedBlock &&
      recTx.toLowerCase() === r.originTx.toLowerCase() && recOrigin === ob && recExec === cb &&
      cb - ob === r.latencyBlocks;
    onchain.set(`${r.chainId}:${r.originTx}`, recExec - recOrigin);
    check(g, name, ok, ok ? `${cb - ob} blocks` : `chain says origin ${ob}/${recOrigin}, executed ${cb}/${recExec}`);
  } catch (e) {
    record(g, name, "SKIP", e.message);
  }
}

async function verifyReactiveTx(r) {
  if (!r.ok || !r.reactiveTx) return;
  try {
    const rc = await receipt(5318007, r.reactiveTx);
    check(`reactive/${r.chain}`, `${r.file} #${r.round}`, rc && rc.status === "0x1", rc ? "" : "not found on Lasna");
  } catch (e) {
    record(`reactive/${r.chain}`, `${r.file} #${r.round}`, "SKIP", e.message);
  }
}

async function verifyKeeper(r) {
  if (!r.ok) return;
  const g = `keeper/${r.chain}`;
  try {
    const [o, c] = await Promise.all([receipt(r.chainId, r.originTx), receipt(r.chainId, r.callbackTx)]);
    const ok = o && c && hexNum(o.blockNumber) === r.originBlock && hexNum(c.blockNumber) === r.executedBlock;
    check(g, `${r.file} #${r.round}`, ok, ok ? `${r.executedBlock - r.originBlock} blocks` : "receipts disagree");
  } catch (e) {
    record(g, `${r.file} #${r.round}`, "SKIP", e.message);
  }
}

// ════════════════════════════════════════════════════════════════════════════
//  2. README claims, recomputed
// ════════════════════════════════════════════════════════════════════════════

const README = read("README.md");

/** Find `re` in the README; returns the capture groups or null. */
function claim(re) {
  const m = README.match(re);
  return m ? m.slice(1) : null;
}

function aggregate(rs) {
  const filled = rs.filter((r) => r.ok);
  const blocks = filled.map((r) => r.latencyBlocks).sort((a, b) => a - b);
  return {
    rounds: rs.length,
    filled: filled.length,
    p50: pct(blocks, 50),
    p90: pct(blocks, 90),
    p99: blocks.length >= 100 ? pct(blocks, 99) : null,
    min: blocks[0],
    max: blocks[blocks.length - 1],
  };
}

function verifyAggregates() {
  const g = "README numbers";
  const base = aggregate(rounds.filter((r) => r.chain === "base"));
  const uni = aggregate(rounds.filter((r) => r.chain === "unichain"));
  const keeperBase = aggregate(keeperRounds.filter((r) => r.chain === "base"));
  const keeperUni = aggregate(keeperRounds.filter((r) => r.chain === "unichain"));

  // Every aggregate must come only from rounds the chain confirmed (section 1), unless --quick.
  if (!QUICK) {
    const unproven = rounds.filter((r) => r.ok && onchain.get(`${r.chainId}:${r.originTx}`) !== r.latencyBlocks);
    check(g, "every filled round in the aggregates is confirmed on-chain", unproven.length === 0,
      unproven.length ? `${unproven.length} not confirmed (see SKIP/FAIL above)` : `${rounds.filter((r) => r.ok).length} rounds`);
  }

  const total = base.rounds + uni.rounds;
  const c1 = claim(/over \*\*([\d,]+) live rounds\*\*/);
  check(g, `headline round count = ${total}`, c1 && Number(c1[0].replace(/,/g, "")) === total, c1 ? `README: ${c1[0]}` : "claim not found");

  // Section 5 table rows: | **Base Sepolia** | 200 ms | 132 | **126/132** | **7 blocks ≈ 1.4 s** | 10 blocks ≈ 2.0 s (p99 15) | 4 blocks ≈ 0.8 s |
  for (const [label, a, bt] of [["Base Sepolia", base, 0.2], ["Unichain Sepolia", uni, 1]]) {
    const row = claim(new RegExp(`\\| \\*\\*${label}\\*\\* \\| [^|]+ \\| (\\d+) \\| \\*{0,2}(\\d+)/(\\d+)\\*{0,2} \\| \\*{0,2}(\\d+) blocks[^|]*\\| (\\d+) blocks[^|]*\\| (\\d+) blocks`));
    if (!row) {
      check(g, `${label} results row`, false, "row not found in README section 5");
      continue;
    }
    const [n, f, n2, p50, p90, min] = row.map(Number);
    check(g, `${label}: ${a.filled}/${a.rounds} filled`, n === a.rounds && f === a.filled && n2 === a.rounds, `README: ${f}/${n2}`);
    check(g, `${label}: median ${a.p50} blocks`, p50 === a.p50, `README: ${p50}`);
    check(g, `${label}: p90 ${a.p90} blocks`, p90 === a.p90, `README: ${p90}`);
    check(g, `${label}: fastest ${a.min} blocks`, min === a.min, `README: ${min}`);
    if (a.p99 !== null) {
      const p99 = claim(new RegExp(`\\| \\*\\*${label}\\*\\*[^\\n]*\\(p99 (\\d+)\\)`));
      check(g, `${label}: p99 ${a.p99} blocks`, p99 && Number(p99[0]) === a.p99, p99 ? `README: ${p99[0]}` : "p99 not stated");
    }
  }

  // Headline speed sentence uses the Base median and p90 converted at 200 ms.
  const hs = claim(/\*\*Median (\d+) Base blocks ≈ ([\d.]+) s\*\*[^|]*?p90 ([\d.]+) s, fastest ([\d.]+) s/);
  check(g, "headline: Base median / p90 / fastest in seconds",
    hs && Number(hs[0]) === base.p50 && Number(hs[1]) === +(base.p50 * 0.2).toFixed(1) &&
      Number(hs[2]) === +(base.p90 * 0.2).toFixed(1) && Number(hs[3]) === +(base.min * 0.2).toFixed(1),
    hs ? `README: ${hs.join(" / ")}` : "headline not found");

  // Keeper comparison rows: | Keeper bot (off-chain) | 70 | 70/70 | 10 / 11 / 8 | 2.0 s |
  for (const [label, a] of [["Base Sepolia", keeperBase], ["Unichain Sepolia", keeperUni]]) {
    if (!a.rounds) continue;
    const row = claim(new RegExp(`\\| Keeper bot, ${label} \\| (\\d+) \\| (\\d+)/(\\d+) \\| (\\d+) / (\\d+) / (\\d+)`));
    if (!row) {
      check(g, `keeper ${label} row`, false, `row "| Keeper bot, ${label} |" not found`);
      continue;
    }
    const [n, f, , p50, p90, min] = row.map(Number);
    check(g, `keeper ${label}: ${a.filled}/${a.rounds}, ${a.p50}/${a.p90}/${a.min} blocks`,
      n === a.rounds && f === a.filled && p50 === a.p50 && p90 === a.p90 && min === a.min,
      `README: ${row.join(" ")}`);
  }
}

// ════════════════════════════════════════════════════════════════════════════
//  3. Panic Exit timings
// ════════════════════════════════════════════════════════════════════════════

async function verifyPanics() {
  const files = readdirSync(join(ROOT, "results")).filter((f) => /^panic-.*\.json$/.test(f));
  const runs = files.flatMap((f) => {
    const j = json(`results/${f}`);
    return (Array.isArray(j) ? j : [j]).map((r) => ({ ...r, file: f }));
  });
  const ids = { base: 84532, unichain: 1301 };
  const seconds = [];
  await pool(runs.filter((r) => r.ok), 3, async (r) => {
    const name = `${r.file} ${r.from}→${r.to}${r.round ? " #" + r.round : ""}`;
    try {
      const [a, b] = await Promise.all([receipt(ids[r.from], r.panicTx), receipt(ids[r.to], r.remoteTx)]);
      if (!a || !b) return check("panic", name, false, "missing receipt");
      const [ba, bb] = await Promise.all([
        rpc(ids[r.from], "eth_getBlockByNumber", [a.blockNumber, false]),
        rpc(ids[r.to], "eth_getBlockByNumber", [b.blockNumber, false]),
      ]);
      const s = hexNum(bb.timestamp) - hexNum(ba.timestamp);
      seconds.push(s);
      check("panic", name, a.status === "0x1" && b.status === "0x1" && s === r.crossChainSecondsByTimestamp, `${s} s cross-chain`);
    } catch (e) {
      record("panic", name, "SKIP", e.message);
    }
  });
  if (seconds.length >= 2) {
    const sorted = [...seconds].sort((x, y) => x - y);
    const c = claim(/Panic Exit[^\n]*?over \*\*(\d+) runs\*\*[^\n]*?median \*\*(\d+) s\*\*/);
    check("README numbers", `Panic Exit: ${seconds.length} runs, median ${pct(sorted, 50)} s`,
      c && Number(c[0]) === seconds.length && Number(c[1]) === pct(sorted, 50), c ? `README: ${c.join(", ")}` : "claim not found");
  }
}

// ════════════════════════════════════════════════════════════════════════════
//  4. Deployed contracts have code; Sourcify verification
// ════════════════════════════════════════════════════════════════════════════

async function verifyContracts() {
  const section = README.split("## 7. Deployed contracts")[1]?.split("\n## ")[0] || "";
  const rows = [...section.matchAll(/\| ([^|]+) \| ([^|]*?)\((\d+)\) \| \[`(0x[0-9a-fA-F]{40})`\]/g)];
  check("contracts", "deployed-contracts table found", rows.length > 0, `${rows.length} addresses`);
  await pool(rows, 3, async ([, label, , chain, addr]) => {
    const chainId = Number(chain);
    const name = `${label.replace(/\*/g, "").trim()} ${addr.slice(0, 10)}… (${CHAIN_NAME[chainId] || chainId})`;
    try {
      const code = await rpc(chainId, "eth_getCode", [addr, "latest"]);
      check("contracts", `${name} has code`, code && code.length > 2);
    } catch (e) {
      record("contracts", `${name} has code`, "SKIP", e.message);
    }
    try {
      const res = await fetch(`https://sourcify.dev/server/v2/contract/${chainId}/${addr}`, { signal: AbortSignal.timeout(20_000) });
      const j = res.ok ? await res.json() : {};
      const m = j.match || j.runtimeMatch;
      check("sourcify", `${name} verified`, m === "exact_match" || m === "match", m || `HTTP ${res.status}`);
    } catch (e) {
      record("sourcify", `${name} verified`, "SKIP", e.message);
    }
  });
}

// ════════════════════════════════════════════════════════════════════════════
//  5. Crash replay: every price we used is re-asked from Uniswap's Quoter on Base mainnet
// ════════════════════════════════════════════════════════════════════════════

async function verifyReplay() {
  const g = "crash replay";
  if (!existsSync(join(ROOT, "results/crash-replay.json"))) return record(g, "results/crash-replay.json", "SKIP", "not generated");
  const res = json("results/crash-replay.json");
  if (!res.runs) return check(g, "results/crash-replay.json is current", false, "old format: rerun python analysis/replay_crash.py");
  // Read the cache as text: answers exceed 2^53, and JSON.parse would round them.
  const quotes = Object.fromEntries(
    [...read("analysis/data/base-v4/quotes.json").matchAll(/"(\d+:\d:\d+)":\s*(\d+)/g)].map((m) => [m[1], m[2]]),
  );
  const QUOTER = res.source.quoter;
  const USDC = "833589fcd6edb6e08f4c7c32d4f71b54bda02913";
  let quoterCode;
  try {
    quoterCode = await rpc(8453, "eth_getCode", [QUOTER, "latest"]);
  } catch (e) {
    return record(g, "Quoter answers match the cache", "SKIP", e.message);
  }
  // Re-ask a deterministic sample of every cached quote (all of them unless --quick), at its block.
  const keys = Object.keys(quotes).sort();
  const sample = QUICK ? keys.filter((_, i) => i % Math.ceil(keys.length / 12) === 0) : keys;
  let ok = 0;
  let bad = [];
  let skipped = 0;
  await pool(sample, 3, async (k) => {
    const [block, z, amt] = k.split(":");
    const data = "0xaa9d21cb" + pad(0x20) + pad(0) + USDC.padStart(64, "0") + pad(500) + pad(10) + pad(0) + pad(z) + pad(amt) + pad(0x100) + pad(0);
    try {
      // Same state override as the replay: the Quoter's own deployed code at its own address (it was deployed
      // after the pool existed, so early blocks have no code there).
      const out = await rpc(8453, "eth_call", [{ to: QUOTER, data }, "0x" + Number(block).toString(16), { [QUOTER]: { code: quoterCode } }]);
      if (BigInt(out.slice(0, 66)) === BigInt(quotes[k])) ok++;
      else bad.push(k);
    } catch {
      skipped++;
    }
  });
  if (ok + bad.length === 0) record(g, "Quoter answers match the cache", "SKIP", "Base mainnet RPC unreachable");
  else check(g, `Quoter answers match the cache (${ok + bad.length} of ${keys.length} re-asked)`, bad.length === 0, bad.slice(0, 3).join(", "));

  // The trigger swaps and the crash low are real Base transactions.
  const txs = new Set([res.prices.lowTx, ...res.runs.flatMap((r) => r.stops.map((s) => s.triggerTx))]);
  await pool([...txs], 3, async (h) => {
    try {
      const rc = await receipt(8453, h);
      check(g, `swap ${h.slice(0, 10)}… exists on Base`, rc && rc.status === "0x1");
    } catch (e) {
      record(g, `swap ${h.slice(0, 10)}… exists on Base`, "SKIP", e.message);
    }
  });

  // The README headline equals the replay's own numbers.
  const run = res.runs.find((r) => r.size === 100000);
  const stop = run.stops.find((s) => s.dropBps === 300 && s.latency === 1.4);
  const kept = Math.round(stop.proceedsUsd - run.held.atLow);
  if (existsSync(join(ROOT, "results/price-of-a-second.json"))) {
    const ps = json("results/price-of-a-second.json").summary["100000"]["15"];
    const m = Math.round(ps.meanAbs);
    const c3 = claim(/a stop lands \*\*±\$([\d,]+) per \$100k\*\*/);
    check("README numbers", `price of a second: ±$${m.toLocaleString("en-US")} average miss at 30 s on $100k`,
      c3 && Number(c3[0].replace(/,/g, "")) === m, c3 ? `README: ±$${c3[0]}` : "claim not found");
  }
  if (existsSync(join(ROOT, "results/vault-days.json"))) {
    const vd = json("results/vault-days.json").summary.find((x) => x.size === 10000);
    const t = Math.round(vd.guardTotal);
    const c2 = claim(/Range guard \(re-centre\) \| \*\*([+−-]\$[\d,]+)\*\* in total: ahead on (\d+) days/);
    const stated = c2 && Number(c2[0].replace(/[$,]/g, "").replace("−", "-"));
    check("README numbers", `ordinary days: range guard ${t >= 0 ? "+" : ""}${t} vs passive at $10k, ahead on ${vd.guardWins}`,
      c2 && stated === t && Number(c2[1]) === vd.guardWins, c2 ? `README: ${c2[0]}, ${c2[1]} days` : "claim not found");
  }
  const c = claim(/\*\*\$([\d,]+) kept\*\*/);
  check("README numbers", `crash replay headline: $${kept.toLocaleString("en-US")} kept per $100k`,
    c && Math.abs(Number(c[0].replace(/,/g, "")) - kept) <= 1, c ? `README: $${c[0]}` : "claim not found");
}

// ════════════════════════════════════════════════════════════════════════════
//  6. Every explorer link in the docs points at a real transaction
// ════════════════════════════════════════════════════════════════════════════

async function verifyLinks() {
  const hosts = { "sepolia.basescan.org": 84532, "sepolia.uniscan.xyz": 1301, "lasna.reactscan.net": 5318007, "basescan.org": 8453 };
  const files = ["README.md", ...["deployments", "docs", "results"].flatMap((d) =>
    readdirSync(join(ROOT, d)).filter((f) => f.endsWith(".md")).map((f) => `${d}/${f}`))];
  const links = new Map();
  for (const f of files) {
    for (const m of read(f).matchAll(/https:\/\/((?:sepolia\.)?basescan\.org|sepolia\.uniscan\.xyz|lasna\.reactscan\.net)\/tx\/(0x[0-9a-fA-F]{64})/g)) {
      links.set(`${m[1]} ${m[2].toLowerCase()}`, f);
    }
  }
  const missing = [];
  let found = 0;
  let skipped = 0;
  await pool([...links.keys()], 4, async (k) => {
    const [host, hash] = k.split(" ");
    try {
      (await receipt(hosts[host], hash)) ? found++ : missing.push(`${host}/tx/${hash} (${links.get(k)})`);
    } catch {
      skipped++;
    }
  });
  check("links", `${links.size} explorer links in the docs resolve`, missing.length === 0,
    `${found} found, ${missing.length} missing${skipped ? `, ${skipped} not checkable (RPC down)` : ""}${missing.length ? ": " + missing.slice(0, 3).join("; ") : ""}`);
  if (skipped) record("links", `${skipped} links on an unreachable chain`, "SKIP");
}

// ════════════════════════════════════════════════════════════════════════════
//  main
// ════════════════════════════════════════════════════════════════════════════

async function main() {
  console.log(`Insomniac claim checker${QUICK ? " (--quick)" : ""}\n`);

  if (!QUICK) {
    process.stdout.write(`Re-deriving ${rounds.filter((r) => r.ok).length} filled rounds from receipts and executor storage…`);
    await pool(rounds, 4, verifyRound);
    await pool(rounds, 4, verifyReactiveTx);
    await pool(keeperRounds, 4, verifyKeeper);
    console.log(" done");
  }
  // Each section is isolated: a crash in one is reported as a FAIL, never hides the others.
  for (const [name, fn] of [["README numbers", verifyAggregates], ["panic", verifyPanics], ["contracts", verifyContracts],
    ["crash replay", verifyReplay], ["links", verifyLinks]]) {
    try {
      await fn();
    } catch (e) {
      check(name, "section ran", false, String(e?.stack || e).split(String.fromCharCode(10)).slice(0, 2).join(" "));
    }
  }

  // ── report ──
  const groups = [...new Set(results.map((r) => r.group))];
  for (const g of groups) {
    const rs = results.filter((r) => r.group === g);
    const pass = rs.filter((r) => r.status === "PASS").length;
    const fail = rs.filter((r) => r.status === "FAIL");
    const skip = rs.filter((r) => r.status === "SKIP");
    const many = rs.length > 12;
    console.log(`\n${g}: ${pass}/${rs.length} pass${fail.length ? `, ${fail.length} FAIL` : ""}${skip.length ? `, ${skip.length} skipped` : ""}`);
    for (const r of rs) {
      if (many && r.status === "PASS") continue; // per-round passes are summarised, failures always shown
      console.log(`  ${r.status === "PASS" ? "PASS" : r.status === "FAIL" ? "FAIL" : "skip"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`);
    }
    if (many && skip.length > 3) console.log(`  … ${skip.length} skipped: ${skip[0].detail}`);
  }
  const pass = results.filter((r) => r.status === "PASS").length;
  const fail = results.filter((r) => r.status === "FAIL").length;
  const skip = results.filter((r) => r.status === "SKIP").length;
  console.log(`\n${results.length} checks: ${pass} pass, ${fail} fail, ${skip} skipped${dead.size ? ` (unreachable: ${[...dead].map((c) => CHAIN_NAME[c]).join(", ")})` : ""}`);
  process.exitCode = fail ? 1 : 0; // not process.exit(): let piped output flush
}

main();
