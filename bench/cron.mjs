// Live proof of v6's timer-driven retry: a refused stop is filled by Reactive's cron, with NO trade in between.
//
//   CHAIN=base node cron.mjs          (or: CHAIN=base ./tw.sh cron-proof)   Run it while nothing else trades the pool.
//
//  1. arm a stop-loss too big for the pool's liquidity, with the tightest slippage cap (0.5%)
//  2. crash the price across it: Reactive fires, the executor re-checks, and REFUSES the sale (RuleSkipped ACTION_FAILED)
//  3. add deep liquidity to the pool: a ModifyLiquidity, not a Swap, so nothing a v5 reactive contract would react to
//  4. wait: InsomniacReactive's Cron10 tick re-requests the sale (RuleRetried on Lasna) and it fills (RuleExecuted)
//  5. check on-chain that no Swap happened in the pool between the refusal and the fill, except the fill itself
//  6. remove the extra liquidity again, so the demo pool and the judge tryout behave as before
// Every hash goes to results/cron-<date>.json.

import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, parseAbi, parseUnits, defineChain, parseEventLogs, parseAbiItem } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia, unichainSepolia } from "viem/chains";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CHAINS = {
  base: { chain: baseSepolia, rpc: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org", stateView: "0x571291b572ed32ce6751a2cb2486ebee8defb9b4",
    poolSwapTest: "0x8b5bcc363dde2614281ad875bad385e0a785d3b9", poolManager: "0x05e73354cfdd6745c338b50bcfdfa3aa6fa03408", explorer: "https://sepolia.basescan.org/tx/" },
  unichain: { chain: unichainSepolia, rpc: process.env.UNICHAIN_SEPOLIA_RPC || "https://sepolia.unichain.org", stateView: "0xc199f1072a74d4e905aba1a84d9a45e2546b6222",
    poolSwapTest: "0x9140a78c1a137c7ff1c151ec8231272af78a99a4", poolManager: "0x00b036b58a818b1bc34d502d3fe730db729e62ac", explorer: "https://sepolia.uniscan.xyz/tx/" },
};
const lasna = defineChain({ id: 5318007, name: "Reactive Lasna", nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.LASNA_RPC || "https://lasna-rpc.rnk.dev/"] } } });

const STOP_WETH = parseUnits(process.env.CRON_STOP_WETH || "6", 18);
const PUSH_WETH = parseUnits(process.env.CRON_PUSH_WETH || "2", 18);
const LP_WETH = process.env.CRON_LP_WETH || "1000";
const LP_USDC = process.env.CRON_LP_USDC || "3000000";
const NO_UPPER = 2 ** 23 - 1;
const NO_LOWER = -(2 ** 23);
const MIN_SQRT = 4295128739n + 1n;
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n - 1n;
const POLL = 500;

const executorAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function createRule(PoolKey key, uint8 ruleType, bool zeroForOne, int24 lowerTick, int24 upperTick, uint128 amountIn, uint16 maxSlippageBps) returns (uint256)",
  "event RuleCreated(uint256 indexed ruleId, address indexed owner, bytes32 indexed poolId, uint8 ruleType, int24 lowerTick, int24 upperTick, bool zeroForOne, uint128 amountIn, uint256 positionId, int24 trailTicks)",
  "event RuleExecuted(uint256 indexed ruleId, address indexed owner, int24 tick, uint256 amount0Out, uint256 amount1Out, uint256 originTxHash, uint256 originBlock, uint256 executedAt)",
  "event RuleSkipped(uint256 indexed ruleId, uint8 reason, int24 tick, uint256 originTxHash)",
]);
const reactiveAbi = parseAbi([
  "struct MirrorRule { bytes32 poolId; int24 lowerTick; int24 upperTick; bool exists; uint64 pendingSince; uint32 index; }",
  "function mirror(uint256 chainId, uint256 ruleId) view returns (MirrorRule)",
  "event RuleRetried(uint256 indexed chainId, uint256 indexed ruleId, int24 lastSeenTick, uint8 attempt)",
  "event RuleTriggered(uint256 indexed chainId, uint256 indexed ruleId, bytes32 indexed poolId, int24 tick, uint256 originTxHash)",
]);
const erc20Abi = parseAbi(["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)", "function mint(address,uint256)"]);
const swapAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct SwapParams { bool zeroForOne; int256 amountSpecified; uint160 sqrtPriceLimitX96; }",
  "struct TestSettings { bool takeClaims; bool settleUsingBurn; }",
  "function swap(PoolKey key, SwapParams params, TestSettings testSettings, bytes hookData) payable returns (int256)",
]);
const swapEvent = parseAbiItem("event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)");
const stateViewAbi = parseAbi(["function getSlot0(bytes32 poolId) view returns (uint160, int24, uint24, uint24)"]);

const chainName = process.env.CHAIN || "base";
const C = CHAINS[chainName];
const key0 = process.env.PRIVATE_KEY ?? readFileSync(join(ROOT, ".env"), "utf8").match(/^PRIVATE_KEY=(0x[0-9a-fA-F]{64})\s*$/m)?.[1];
const account = privateKeyToAccount(key0);
const depPath = join(ROOT, "contracts/deployments", `${C.chain.id}.json`);
const dep = JSON.parse(readFileSync(depPath, "utf8"));
const reactive = JSON.parse(readFileSync(join(ROOT, "contracts/deployments/5318007.json"), "utf8")).insomniacReactive;
const executor = dep.insomniacExecutor;
const { mockWETH: weth, mockUSDC: usdc, poolId } = dep;
const wethIs0 = weth.toLowerCase() < usdc.toLowerCase();
const poolKey = { currency0: wethIs0 ? weth : usdc, currency1: wethIs0 ? usdc : weth, fee: 3000, tickSpacing: 60, hooks: "0x0000000000000000000000000000000000000000" };
const pub = createPublicClient({ chain: C.chain, transport: http(C.rpc, { retryCount: 6 }) });
const wallet = createWalletClient({ account, chain: C.chain, transport: http(C.rpc, { retryCount: 6 }) });
const lpub = createPublicClient({ chain: lasna, transport: http(undefined, { retryCount: 6 }) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(req) {
  const hash = await wallet.writeContract(req);
  const rc = await pub.waitForTransactionReceipt({ hash, pollingInterval: POLL });
  if (rc.status !== "success") throw new Error(`reverted: ${hash}`);
  return rc;
}
async function until(what, fn, ms = 300_000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`);
    await sleep(POLL);
  }
}
function tw(args, env) {
  const out = execFileSync("bash", [join(ROOT, "tw.sh"), ...args], { cwd: ROOT, env: { ...process.env, CHAIN: chainName, ...env }, encoding: "utf8" });
  return out;
}

const out = { chain: chainName, ranAt: new Date().toISOString(), executor, reactive, stopWeth: Number(STOP_WETH) / 1e18, slippageBps: 50 };
console.log(`Cron proof · ${C.chain.name} · executor ${executor} · reactive ${reactive}`);

// Tokens: the stop's deposit + the crash swap now; the liquidity is minted by the forge script's wallet (same key).
for (const [t, amt] of [[weth, 2000n * 10n ** 18n], [usdc, 9_000_000n * 10n ** 6n]]) {
  const bal = await pub.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
  if (bal < amt) {
    let left = amt - bal;
    const cap = t === weth ? 10_000_000n * 10n ** 18n : 9_000_000n * 10n ** 6n;
    while (left > 0n) {
      const m = left > cap ? cap : left;
      await send({ address: t, abi: erc20Abi, functionName: "mint", args: [account.address, m] });
      left -= m;
    }
  }
}
for (const [t, s] of [[weth, executor], [weth, C.poolSwapTest]]) {
  if ((await pub.readContract({ address: t, abi: erc20Abi, functionName: "allowance", args: [account.address, s] })) < 10n ** 30n)
    await send({ address: t, abi: erc20Abi, functionName: "approve", args: [s, 2n ** 255n] });
}

// 1. The stop: 0.5% below spot, tightest slippage cap.
const t = (await pub.readContract({ address: C.stateView, abi: stateViewAbi, functionName: "getSlot0", args: [poolId] }))[1];
const [lower, upper] = wethIs0 ? [t - 50, NO_UPPER] : [NO_LOWER, t + 50];
const created = await send({ address: executor, abi: executorAbi, functionName: "createRule", args: [poolKey, 0, wethIs0, lower, upper, STOP_WETH, 50] });
const ruleId = parseEventLogs({ abi: executorAbi, eventName: "RuleCreated", logs: created.logs })[0].args.ruleId;
Object.assign(out, { ruleId: Number(ruleId), createTx: created.transactionHash });
await until("mirror", async () => (await lpub.readContract({ address: reactive, abi: reactiveAbi, functionName: "mirror", args: [BigInt(C.chain.id), ruleId] })).exists);
console.log(`1. stop #${ruleId} for ${out.stopWeth} WETH, 0.5% cap, mirrored on Lasna`);

// 2. The crash. The executor must REFUSE the sale.
const lasnaFrom = await lpub.getBlockNumber();
const origin = await send({ address: C.poolSwapTest, abi: swapAbi, functionName: "swap", args: [poolKey,
  { zeroForOne: wethIs0, amountSpecified: -PUSH_WETH, sqrtPriceLimitX96: wethIs0 ? MIN_SQRT : MAX_SQRT }, { takeClaims: false, settleUsingBurn: false }, "0x"] });
out.originTx = origin.transactionHash;
out.originBlock = Number(origin.blockNumber);
const first = await until("first callback", async () => {
  const logs = await pub.getContractEvents({ address: executor, abi: executorAbi, args: { ruleId }, fromBlock: origin.blockNumber });
  return logs.find((l) => l.eventName === "RuleSkipped" || l.eventName === "RuleExecuted");
}, 120_000);
if (first.eventName !== "RuleSkipped" || first.args.reason !== 2) {
  throw new Error(`expected RuleSkipped(ACTION_FAILED), got ${first.eventName} ${first.args.reason ?? ""}: raise CRON_STOP_WETH and rerun`);
}
Object.assign(out, { refusedTx: first.transactionHash, refusedBlock: Number(first.blockNumber) });
console.log(`2. crash ${C.explorer}${out.originTx}\n   sale REFUSED by the slippage cap ${C.explorer}${out.refusedTx}`);

// 3. Deep liquidity, no swap.
const prevLp = dep.lpTokenId;
const lpLog = tw(["add-liquidity"], { LP_WETH, LP_USDC });
const tokenId = lpLog.match(/position tokenId:\s*(\d+)/)?.[1];
const lastHash = (script) => JSON.parse(readFileSync(join(ROOT, "contracts/broadcast", script, String(C.chain.id), "run-latest.json"), "utf8"))
  .transactions.filter((x) => x.hash).pop()?.hash;
const lpTx = lastHash("03_AddLiquidity.s.sol");
Object.assign(out, { liquidityTokenId: Number(tokenId), liquidityTx: lpTx });
console.log(`3. added ${LP_WETH} WETH + ${LP_USDC} USDC of liquidity (position ${tokenId}) ${lpTx ? C.explorer + lpTx : ""}`);

try {
  // 4. The cron tick fills it.
  const exec = await until("RuleExecuted (cron retry)", async () => {
    const logs = await pub.getContractEvents({ address: executor, abi: executorAbi, eventName: "RuleExecuted", args: { ruleId }, fromBlock: BigInt(out.refusedBlock) });
    return logs[0];
  }, 600_000);
  const retried = await lpub.getContractEvents({ address: reactive, abi: reactiveAbi, eventName: "RuleRetried", args: { ruleId }, fromBlock: lasnaFrom });
  const execBlock = await pub.getBlock({ blockNumber: exec.blockNumber });
  const refusedBlock = await pub.getBlock({ blockNumber: BigInt(out.refusedBlock) });
  Object.assign(out, {
    retryReactiveTx: retried[0]?.transactionHash, retryAttempt: retried[0] ? Number(retried[0].args.attempt) : null,
    executedTx: exec.transactionHash, executedBlock: Number(exec.blockNumber),
    secondsFromRefusalToFill: Number(execBlock.timestamp - refusedBlock.timestamp),
  });

  // 5. No other swap in the pool between the refusal and the fill.
  const swaps = await pub.getLogs({ address: C.poolManager, event: swapEvent, args: { id: poolId }, fromBlock: BigInt(out.refusedBlock), toBlock: exec.blockNumber });
  out.swapsBetween = swaps.filter((s) => s.transactionHash !== exec.transactionHash).map((s) => s.transactionHash);
  out.ok = !!out.retryReactiveTx && out.swapsBetween.length === 0;
  console.log(`4. Reactive cron retry https://lasna.reactscan.net/tx/${out.retryReactiveTx}\n   FILLED ${C.explorer}${out.executedTx} (${out.secondsFromRefusalToFill} s after the refusal)`);
  console.log(`5. swaps in the pool between refusal and fill, other than the fill: ${out.swapsBetween.length}`);
} finally {
  // 6. Put the pool back the way it was.
  if (tokenId) {
    const rm = tw(["remove-liquidity"], { LP_TOKEN_ID: tokenId });
    out.removeLiquidityTx = rm && lastHash("17_RemoveLiquidity.s.sol");
    const d = JSON.parse(readFileSync(depPath, "utf8"));
    d.lpTokenId = prevLp; // add-liquidity overwrote the demo position id
    writeFileSync(depPath, JSON.stringify(d, null, 2) + "\n");
    console.log(`6. removed the extra liquidity ${out.removeLiquidityTx ? C.explorer + out.removeLiquidityTx : ""}`);
  }
  const file = join(ROOT, "results", `cron-${chainName}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(out.ok ? "OK: filled by the timer, no trade needed" : "NOT OK (see the json)");
}
