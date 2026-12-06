# Insomniac

[![Contracts](https://github.com/hari-hara-sudharsan/Insomniac/actions/workflows/test.yml/badge.svg)](https://github.com/hari-hara-sudharsan/Insomniac/actions/workflows/test.yml)

### Keeperless guards for Uniswap v4 LPs and traders, run from a parallel chain. Range guards that re-centre, a self-healing LP vault, one Panic Exit for two chains, and stops that fill in about 1.2 s.

A reactive contract on **Reactive Omni** watches every swap on **Base Sepolia and Unichain Sepolia** and acts on the
official Uniswap v4 contracts the moment a line is crossed. No bot, no server, no hot key, and nothing you run has to
stay online.

> Reactive Omni Buildathon · Track 1 **Every Second Counts** · built Nov 2026 · MIT
>
> **Formerly "Parallax".** Renamed on 30 Nov 2026 because another Track 1 entry uses that name. The code is now
> `Insomniac*`; the contracts deployed before the rename keep their original `Parallax*` names (same code, same ABI,
> Sourcify-verified), as do the app URL and the old proof links.

## Why this is not stop-loss entry #41

About 40 Track 1 entries sell a token when a price is crossed. Insomniac does that too, but that is the floor, not the
pitch:

1. **It guards liquidity providers, not just holders.** A range guard re-opens your v4 position around the new price
   instead of leaving it out of range, and keeps guarding the new one. The `pxLP` vault adds a crash breaker: it pulls
   liquidity out of a fast fall and re-enters when the market calms.
2. **One Panic Exit for two chains.** One transaction on either chain closes everything you hold there, and Reactive
   closes the rest on the other chain.
3. **Proven on real crashes, with our real contracts.** Our reactive contract and executor ran on a **fork of Base
   mainnet** through the 10 Oct 2025 crash, fed the crash's real swap logs, and sold through the real pool; across
   **239 stops on the 6 worst crash days** we measured what each block of delay does to a fill. We publish the
   parts that went against us too.
4. **It does not get stuck, and it does not fill blind.** v6 retries a stuck rule on Reactive's cron with no trade
   needed. Every fill is re-checked on-chain and refused past its slippage cap.
5. **Every number checks itself.** `node verify.mjs` re-reads each figure in this README from public RPCs and prints
   PASS or FAIL.

| | |
|---|---|
| 🌀 **LP that heals itself** | A range guard **re-centres** your v4 position when the price leaves it; the `pxLP` vault re-centres **and** steps out of crashes. On 8 ordinary days of real Base swaps it kept a ±3% position **in range 100% of the time** (passive: 70–100%) for about the same final value as a passive LP ([`results/vault-days.md`](results/vault-days.md)) |
| 🚨 **Panic Exit, two chains** | `panic()` on either chain closes your rules there in the same tx; Reactive relays it and the other chain closes too: over **11 runs** in both directions, every one closed both chains, median **1 s** cross-chain (max 3 s) |
| 💰 **The crash, replayed** | 10 Oct 2025, real Base v4 swaps, Uniswap Quoter prices: a −3% stop on $100k sold for $95,896 while the held ETH was worth $86,216 at the low: **$9,680 kept**. Across **239 stops on the 6 worst crash days** since v4 launched on Base, waiting is a coin flip on average but the misses grow with every block: at 30 s a stop lands **±$1,284 per $100k** away from its price on average, worst case **−$10,192** |
| ⚡ **Speed** | **Median 6 Base blocks ≈ 1.2 s** from the price-crossing swap to the executed sell (p90 1.8 s, fastest 0.6 s) over **481 live rounds** on two chains (470 filled), every tx hash published |
| 🤖 **vs a keeper bot** | Same pool, same crossing swap: on Base a 250 ms-polling bot with a warm RPC needs **10 blocks ≈ 2.0 s**, Insomniac 6. On Unichain's 1 s blocks they tie (2 blocks; the bot's p90 is one block better). Insomniac needs no server, hot key or uptime |
| ⏱️ **Never stuck (v6)** | A rule whose sale was refused is retried by Reactive's `Cron10` tick, **without any trade in the pool** (fork test on real v4) |
| 📈 **No 25-rule ceiling (v6)** | Shards: independent executor + reactive pairs behind `InsomniacRegistry`; 30 rules on one pool across two shards, all filled (fork test) |
| ✅ **Check it yourself** | `node verify.mjs`: every round re-derived from receipts and executor storage, every percentile recomputed, every Quoter price re-asked, every contract and link checked |
| 🎮 **Try it with only gas** | `InsomniacTryout`: `arm()` gives you a funded stop, `crash(id)` crosses it. Reactive does the rest (v6 live run: filled **5 blocks ≈ 1.0 s** after the crash) |
| 🧪 **Tested to break** | **140 Foundry tests** (incl. our contracts on a Base mainnet fork through the real 10 Oct 2025 crash) (fork tests on live v4, invariant fuzzing with lost and reordered events), guards checked by [mutation testing](results/mutants.md), [CI](.github/workflows/test.yml), every deployed contract **Sourcify-verified** |
| 🎬 **Demo video** | **[Watch the live loop on YouTube](https://youtu.be/BcsHh7sqcsM)** (recorded before the rename) |
| 🖥️ **Dashboard** | **[parallax-kappa-six.vercel.app](https://parallax-kappa-six.vercel.app)**: connect MetaMask on Base Sepolia, then **Run a loop yourself → Arm → Crash** (only gas needed) |

### For judges: where each criterion is answered

| Criterion | Look here |
|---|---|
| **Execution** | 481 live rounds (v3, v5 and v6) with every origin → reactive → callback hash: [`results/SUMMARY.md`](results/SUMMARY.md). Live runs (cron retry with no trade, cross-chain Panic Exit, fresh-wallet tryout, debt-pause recovery): [`deployments/tx-proofs.md`](deployments/tx-proofs.md). Re-check them all: `node verify.mjs`. |
| **Integration** | [What the reactive contract decides](#the-reactive-contract-does-the-real-work): the order book for two chains, pool subscriptions from inside `react()`, de-duplication, trailing raises, re-arming, panic relay, and in v6 its own retry clock. Remove it and nothing fires. |
| **Usefulness** | LP guards that re-centre, a crash-breaker vault and cross-chain Panic Exit on real Uniswap v4, measured on the real 10 Oct 2025 crash: [`results/crash-replay.md`](results/crash-replay.md). |
| **Craft** | 140 tests incl. a Base mainnet fork, invariant fuzzing, [mutants](results/mutants.md), [CI](.github/workflows/test.yml), [coverage](results/coverage.md), [Slither triage](results/slither-triage.md), Sourcify, [claims → evidence](docs/CLAIMS.md), one-command [`verify.mjs`](verify.mjs), [copy-paste setup](docs/setup.md). |

---

## Verify it in 60 seconds

You don't have to trust this README. Pick any row of [`results/SUMMARY.md`](results/SUMMARY.md) and click its three links:

1. **Origin swap** on Basescan: the price crosses a user's line.
2. **Reactive tx** on Reactscan (Lasna): `react()` emits `RuleTriggered` and requests the callback. No one sent this transaction.
3. **Callback** on Basescan: `ParallaxExecutor` re-checks the live price, sells, and writes
   `executedBlock − originBlock` into its own storage.

The latency figures come from that on-chain record, not from our stopwatch.

Or check from a terminal, read-only, no wallet or key (needs Foundry's `cast`):

```bash
RPC=https://sepolia.base.org; EXEC=0x2f772766ec926359093FA2d478FBDdcd828304Ff   # v4.1 executor (rule 1 below)
# 1. The executor's own record of rule 1 (the live trailing stop): origin tx, origin block 59074364,
#    executed block 59074376 (12 blocks later), executed timestamp
cast call --rpc-url $RPC $EXEC "executions(uint256)(uint256,uint64,uint64,uint64)" 1
# 2. Nobody but Reactive can fire a rule: a direct call reverts with NotAuthorized(you, callbackProxy)
cast call --rpc-url $RPC --from 0x000000000000000000000000000000000000dEaD $EXEC \
  "execute(address,uint256,int24,uint256,uint256)" 0x000000000000000000000000000000000000dEaD 1 0 0 0
# 3. The reactive contract on Lasna is funded and has no debt (debt > 0 pauses it)
cast call --rpc-url https://lasna-rpc.rnk.dev/ 0x8888888888888888888888888888888888888888 \
  "debt(address)(uint256)" 0x2FCF8025bC42a2902dA7Ddc46A0F1d617B197cf3
# 4. Every transaction linked in these docs exists on its chain
node bench/check-links.mjs
```

**Run a loop yourself, with only gas.** Any Base Sepolia account can do this; `ParallaxTryout` mints the demo tokens:

```bash
T=0x369e1b1D346fF1b8da5AC82e769DC5fF1C79FbB8; RPC=https://sepolia.base.org   # needs Foundry's cast and jq
TX=$(cast send $T "arm()" --rpc-url $RPC --private-key $YOUR_TESTNET_KEY --json | jq -r .transactionHash)
ID=$(cast receipt $TX --rpc-url $RPC --json | jq -r '.logs[] | select(.address == "0x369e1b1d346ff1b8da5ac82e769dc5ff1c79fbb8") | .topics[2]' | cast to-dec)
echo "your stop: rule $ID"   # wait ~5 s for Lasna to mirror it, then cross it:
cast send $T "crash(uint256)" $ID --rpc-url $RPC --private-key $YOUR_TESTNET_KEY
```

Or `CHAIN=base ./tw.sh tryout`, which does the same and prints the origin, reactive and callback hashes with the latency.

Every claim in this README is mapped to its proof (transaction, test or command) in [`docs/CLAIMS.md`](docs/CLAIMS.md).
What Insomniac refuses to do, shown as real transactions: [`results/REFUSALS.md`](results/REFUSALS.md).

---

## Check every number in one command

```bash
node verify.mjs          # or ./tw.sh verify · no keys, no wallet, no npm install · Node 18+
```

It re-derives every benchmark round from its transaction receipts **and** from the executor's own on-chain
`executions(ruleId)` record, recomputes every median and percentile from those, re-asks Uniswap's Quoter on Base
mainnet for every price used in the crash replay, checks that each deployed contract has code and is
Sourcify-verified, resolves every explorer link in the docs, and then compares each result with the sentence in
this README that claims it. A claim that is missing or wrong is a **FAIL**. An unreachable RPC is a **SKIP**,
never a PASS. `--quick` skips the per-round receipts.

Last full run, 6 Dec 2026: **1,104 checks, 1,104 pass, 0 fail, 0 skipped** (470 filled rounds re-derived from receipts
and executor storage, 3,612 Quoter prices re-asked at their blocks, 14 contracts Sourcify-verified, every link resolved).

## Status of v6

| | v5 (deployed as `Parallax*`) | v6 (live since 6 Dec, `Insomniac*`) |
|---|---|---|
| Stuck rule | re-checked on the next swap | also retried by Reactive's `Cron10` tick, no trade needed |
| Rules per pool | 25 | 25 per shard, any number of shards (`InsomniacRegistry`) |
| Callbacks per swap | 3 | 2 (keeps the cron subscription inside the 900k gas cap) |
| Tests | 119 | **140**, incl. our contracts on a Base mainnet fork through the real crash, a fork test where only the timer fills a stuck stop, and 30 rules on one pool across two shards |
| Live rounds | 130 | **307** (237 Base + 70 Unichain), 302 filled |
| Cron retry, live | — | **yes**: a stop refused by its slippage cap was filled by the `Cron10` tick 36 s later, with **zero** swaps in the pool in between ([proof](#v6-live-a-refused-stop-filled-by-the-timer)) |

Every v6 contract is Sourcify-verified (exact match). The results below combine v3, v5 and v6 rounds; v6 changes how
rules are retried and stored, not the swap → react → callback path the latency numbers measure.

## 1. The problem

- **DEXs have no native stop-loss.** An AMM has no order book. A stop-loss on Uniswap is a transaction that *someone*
  has to send at the right moment.
- **That "someone" is a keeper bot,** which a person has to host, fund, secure and keep online. Bots go down, run out
  of gas, skip orders that don't pay them, or arrive late. A late stop in a falling market fills far below its trigger.
- **Concentrated liquidity drifts out of range.** When the price leaves an LP's range, the position stops earning fees
  and becomes a one-sided bag. Individual wallets, which have no managers or bots, are the worst affected.
- **Depegs and crashes punish slow exits.** In the March 2023 USDC depeg, stable pools drained within hours and every
  late exit got a worse price.

All four are **races against time**, and today the only way to win them is to run your own bot.

## 2. Why this needs Reactive Omni

On legacy Reactive, a **single block took ~7 s**. That is longer than Insomniac's *entire* loop on Omni, and reorg risk
came on top of it. A reactive stop-loss was too slow to beat a bot.

**Omni runs on CometBFT with ~1 s blocks and instant finality.** In one second, a swap on Base is seen, decided on and
answered with a callback:

```
Swap on Base ──▶ react() on Lasna ──▶ callback executes on Base
   T0                ~1 s                 T0 + 1.2 s (median, measured over 358 filled Base rounds)
```

With this speed, keeperless protection beats a well-run bot instead of trailing it. And there is nothing for the user
to keep online: no machine, no RPC subscription and no hot key holding funds.

**What a second is worth.** We replayed the worst 30 minutes of the 10 October 2025 crash (ETH −13.9%, Binance
1-second candles, checksum-verified) and asked how far the price fell while a triggered stop waited to fill:

| Fill latency | Loss at the p95 second | vs Insomniac, per $100k |
|---|---|---|
| **1.4 s: Insomniac (measured)** | **25.4 bps** | — |
| 2.0 s: keeper bot (measured) | 33.5 bps | $81 more |
| 4.4 s: legacy Reactive (derived) | 58.0 bps | $325 more |
| 7.4 s: legacy Reactive, worst case (derived) | 77.2 bps | $517 more |

On an average second the differences are small, because falls and bounces cancel. A stop exists for the bad seconds,
and there Omni's speed is worth hundreds of dollars per $100k. Method and both populations:
[`results/what-a-second-buys.md`](results/what-a-second-buys.md) (`python analysis/what_a_second_buys.py`).
The derived legacy rows add half a block (+3 s) and one block (+6 s) of a ~7 s chain to our measured loop; nothing was
run on legacy Reactive.

**The same crash, from the chain itself.** Candles say how far the price moved; they don't say what a sale actually
fetches. So we replayed 90 minutes of the crash from Uniswap v4's own ETH/USDC pool on Base mainnet (**2,336 real
swaps**, the exact `Swap` events `InsomniacReactive` subscribes to) and priced every trade we would have made with
**Uniswap's V4Quoter, called at the block the trade would have landed in**:

| On the real pool | Result |
|---|---|
| −3% stop on $100k of ETH | sold for **$95,896**; held, worth $86,216 at the low: **$9,680 kept** (by the end of the window ETH had bounced, and holding was $225 ahead) |
| −5% stop on $10k, one block after the trigger (Insomniac) vs legacy-Reactive timing | **21 bps** vs **185 bps** cost: the pool's liquidity drained in seconds, and speed alone kept **$228** |
| −5% stop on $100k | refused 54 times by the 3% slippage cap instead of selling into an empty pool |
| LP range guard and vault, $10k, ±3% | 100% / 96% time in range vs 52% passive, ~5× the fees, but **$494 / $625 behind** the passive LP: re-centring during a one-way fall swaps at crash prices |

**Then we ran our real contracts on it.** A Foundry fork of **Base mainnet** at the moment before each real crossing
swap: deploy `InsomniacReactive` and `InsomniacExecutor`, arm the stop on the real ETH/USDC pool (native ETH, the
pool's real key), roll to the block where the real swap crossed and hand `react()` that swap's real log, then roll to
the landing block (every real transaction in between applied by the chain itself) and deliver the callback through
Base's real Callback Proxy address. The executor re-checks the live price and sells through the real PoolManager:

| On a Base mainnet fork, our contracts | Received | Quoter replay said |
|---|---|---|
| −3% stop, $100k, filled the next block | **$95,896.02** | $95,896.02 |
| −5% stop, $10k, 1 block after the crossing | **$9,477.16** | $9,477.16 |
| −5% stop, $10k, 3 blocks after (legacy timing) | **$9,248.68**: **$228 lost to two blocks of waiting** | $9,248.68 |
| −5% stop, $100k | **refused** by the 3% slippage cap; deposit kept as WETH, rule still armed | refused |

`BASE_ARCHIVE_RPC=<archive rpc> forge test --match-contract InsomniacBaseCrashFork -vv`
([`test/InsomniacBaseCrash.fork.t.sol`](contracts/test/InsomniacBaseCrash.fork.t.sol); defaults to a free public
archive endpoint). The model and our contracts agree to the cent, so the replay numbers above are what the deployed
code would have done on that pool that day.

**One stop is an anecdote, so we measured 239.** The $228 above is one stop. To see what speed is really worth, we
took the **6 days since v4 launched on Base with the largest ETH fall from open to low** (a rule fixed before any fill
was measured; we first ranked by high-low range, saw it picks up-days, and switched, and both rankings are
published) and, for every stop line from −1% to each day's low in 0.5% steps (239 stops), priced the same sale with
Uniswap's Quoter 1, 2, 3, 4, 8 and 15 blocks after the real crossing swap
([`results/price-of-a-second.md`](results/price-of-a-second.md), `python analysis/price_of_a_second.py`):

| $100k stop, filled | Lost / gained / same vs 1 block | Average miss, either way | p95 (worse) | Worst |
|---|---|---|---|---|
| +3 blocks, 6 s (legacy Reactive average) | 69 / 59 / 111 | $295 | $649 | **$10,192** |
| +8 blocks, 16 s (a slow bot) | 99 / 93 / 47 | $991 | $1,351 | $6,430 |
| +15 blocks, 30 s (a person with an alert) | 107 / 108 / 24 | **$1,284** | $2,531 | $7,462 |

**What this says, plainly:** within seconds a crash bounces about as often as it falls further, so **waiting is a coin
flip on average, not a sure loss**, and we won't claim otherwise. What waiting costs is control: every block widens
the range of prices your stop can land at, and the bad tail is large. A stop is insurance against that tail, and
Insomniac fills it in the next block, at the price that crossed your line. (On mainnet a fast keeper bot also lands
in the next block; the difference there is that Insomniac needs no bot.)

Method, every action and both position sizes: [`results/crash-replay.md`](results/crash-replay.md)
(`node analysis/fetch_crash_swaps.mjs && python analysis/replay_crash.py`; `node verify.mjs` re-asks the Quoter).
It is a replay of real mainnet data, not a mainnet run.

**And on ordinary days?** A crash is the worst case for re-centring, so we also replayed **8 whole days** of the same
pool, chosen before any result was seen (the 1st and 15th of June to September 2025), and report every one
([`results/vault-days.md`](results/vault-days.md), `node analysis/fetch_days.mjs && python analysis/replay_days.py`):

| $10k, ±3% range | vs passive LP over the 8 days | Time in range | Fees |
|---|---|---|---|
| Range guard (re-centre) | **+$16** in total: ahead on 3 days, behind on 2, level on 3 | 100% every day (passive 70–100%) | up to 65% more on moving days |
| pxLP vault | **+$16**: identical, because its crash breaker never fired on these days | 100% | same |

At $100k the result is −$53: this pool is too thin to rebalance $50k in one swap within the 3% cap, so most
re-centres were refused and the position behaved like a passive one.

**What this says, plainly:** the range guard and the vault keep a position earning instead of sitting out of range,
and step out of a fast crash, but at ±3% in this pool they do **not** make an LP more money than leaving it alone:
each re-centre pays a swap that costs about what the extra fees bring in. Their value is time in range and protection
from a stale position, not extra return. Wider ranges and re-centring without a full swap are the obvious next
experiments; we have not run them.

## 3. What it does

| Rule | Fires when | Action |
|---|---|---|
| **Stop-loss** | the price falls to your level | sells your deposit |
| **Take-profit** | the price rises to your target | sells your deposit |
| **Bracket** | either of the above, whichever comes first | sells your deposit |
| **Trailing stop** | the price falls X% below its best level since you armed it | sells; the stop **only ever tightens** as the price rises |
| **Range guard** | your v4 LP position leaves its range | withdraws liquidity + fees to you, **or re-centres**: re-opens a same-width position around the new price and keeps guarding it |
| **Panic Exit** | you call `panic()` on either chain | closes all your rules there in the same tx (sells at market within each rule's slippage cap, or refunds); Reactive relays it and closes your rules on the other chain too |

Every rule reduces to one test, `tick <= lowerTick || tick >= upperTick`, so one engine covers all five.

### Insomniac Vault: a keeperless managed LP

Deposit both pool tokens once and receive `pxLP` shares. A second reactive contract (the vault's "brain" on Lasna)
watches every swap and keeps a short price history, tracked by timestamp:

| Situation | What the vault does |
|---|---|
| The price drifts out of range | **re-centres** around the new price |
| The price moves ≥ 2% within 60 s (a crash in progress) | **evacuates** all liquidity, so it isn't sold into the move |
| Evacuated, and the market has been calm for 60 s | **re-enters** around the new price |

Honest trade-off: stepping out of a crash avoids being sold into it, but if the price snaps straight back, the vault
re-enters lower. What you gain is time in range and a circuit breaker, not guaranteed profit.

## 4. How it works

```
 Base Sepolia / Unichain Sepolia               Reactive Lasna                        same chain as the origin
 ┌──────────────────────────────┐   Swap   ┌──────────────────────────────┐ callback ┌────────────────────────────────┐
 │ Uniswap v4 PoolManager       │─────────▶│ ParallaxReactive (one, for   │────────▶│ ParallaxExecutor               │
 │                              │  event   │ every chain)                 │         │  • only the Callback Proxy,    │
 │ ParallaxExecutor             │─────────▶│  • mirrors rules per chain   │         │    only our reactive contract  │
 │  RuleCreated / Cancelled /   │  rule    │  • subscribes to a pool's    │         │  • re-reads the live tick      │
 │  Executed / Skipped / Updated│  events  │    Swap events on demand     │         │  • swaps / withdraws /         │
 └──────────────────────────────┘          │  • on each Swap: decide,     │         │    re-centres                  │
                                           │    request the callback      │         │  • stores the Execution record │
                                           └──────────────────────────────┘         └────────────────────────────────┘
```

1. **Arm.** You deposit tokens (or an LP NFT) into `ParallaxExecutor`, which emits `RuleCreated`.
2. **Mirror.** `ParallaxReactive` stores the rule. If it is the pool's first rule, the contract **subscribes to that
   pool's v4 `Swap` events from inside `react()`**. When the pool's last rule is gone it unsubscribes, so idle pools
   cost nothing.
3. **Decide.** Every `Swap` reaches `react()` about a second later. The contract compares the new tick with the pool's
   rules, with fixed limits: at most 25 rules per pool and 3 callbacks per swap in v5 (2 in v6), well under the 900k reactive gas cap.
4. **Act.** `SYSTEM.requestCallbackV_1_0` sends the callback to the executor **on the chain that tripped**. The
   executor re-checks the price itself, acts, and records the latency on-chain.

### The reactive contract does the real work

Take Reactive away and you need a bot again, because these jobs all run on Lasna:

- **It holds the order book.** It mirrors every rule on both chains from the executors' events. Nothing off-chain
  tells it which rule to fire.
- **It decides.** On each swap it determines which rules crossed, and it fires each rule once by marking it pending.
  That matters during a burst of swaps on Base's 200 ms blocks.
- **It manages subscriptions.** It subscribes to a pool when the pool's first rule arrives and unsubscribes when the
  last one goes.
- **It runs trailing stops.** It watches for new highs and requests stop raises, which the executor checks against the
  live tick.
- **It recovers.** When the executor reports a stale trigger (`RuleSkipped`), it re-arms the rule.
- **One contract serves both chains.** A single reactive contract guards Base Sepolia and Unichain Sepolia.
- **It relays panics.** A `PanicRequested` on one chain becomes a `panicExit` callback on every other chain, and it
  keeps asking while rules remain.
- **It heals after a pause.** If the executor answers `NOT_ACTIVE` (the rule was already settled, e.g. while the
  contract was paused for debt), the mirror drops the rule instead of re-arming it, and `resync` re-announces any rule.

Details: [`docs/architecture.md`](docs/architecture.md).

## 5. Proof: the full loop, measured

`bench/bench.mjs` runs real rounds end to end: create a rule 0.5% from spot → wait for Lasna to mirror it → make the
crossing swap → wait for the callback → read the executor's on-chain `Execution` record → find the reactive tx.

| Chain | Block time | Rounds | Filled | Median | p90 | Fastest |
|---|---|---|---|---|---|---|
| **Base Sepolia** | 200 ms | 369 | **358/369** | **6 blocks ≈ 1.2 s** | 9 blocks ≈ 1.8 s (p99 15) | 3 blocks ≈ 0.6 s |
| **Unichain Sepolia** | 1 s | 112 | **112/112** | 2 blocks ≈ 2.0 s | 3 blocks ≈ 3.0 s (p99 3) | 1 blocks ≈ 1.0 s |

Three deployments: 44 rounds on v3 (15 Nov, all filled), 130 on v5 (21 Nov) and **307 on v6 (6 Dec: 237 Base +
70 Unichain, 302 filled)**. The **11 misses are two funding mistakes, both ours**, never the protocol:
- v5, 21 Nov: we funded the reactive contract for about 94 loops and it ran out of lREACT at round 95 (6 misses).
  The pause became a live proof of the v5 recovery path (`resync`, [`deployments/tx-proofs.md`](deployments/tx-proofs.md)).
- v6, 6 Dec: we funded the Base executor's callback gas from a cost figure that was 1,000× too low
  ([`results/costs.md`](results/costs.md), corrected). It fell into debt with the Callback Proxy at round 61 and five
  rounds never filled. Refilled, the run resumed and went 170/170.

The bench now checks both balances (reactive lREACT and executor ETH) before every round and tops up or stops, so a
funding gap can no longer turn into misses. v6 alone: Base median 6 blocks, p90 8; Unichain median 2, p90 2.

Block counts are exact, because they are read from contract storage. Wall-clock figures in the full table are upper
bounds, since they come from polling public RPCs. Every round, with explorer links:
**[`results/SUMMARY.md`](results/SUMMARY.md)**. A first Unichain run broken by a benchmark-script bug is kept, with the
explanation, in [`results/invalid/`](results/invalid/README.md). We don't hide failures.

### Head to head: Insomniac vs a keeper bot

`bench/keeper.mjs` is a *good* bot: it polls every 250 ms over a warm RPC connection and holds a funded hot key. It ran
the same stop on the same pool, triggered by the same crossing swap:

| Who | Rounds | Filled | Blocks p50 / p90 / min | Seconds p50 |
|---|---|---|---|---|
| **Insomniac, Base Sepolia** | 369 | 358/369 | **6 / 9 / 3** | **1.2 s** |
| Keeper bot, Base Sepolia | 70 | 70/70 | 10 / 11 / 8 | 2.0 s |
| **Insomniac, Unichain Sepolia** | 112 | 112/112 | **2 / 3 / 1** | **2.0 s** |
| Keeper bot, Unichain Sepolia | 30 | 30/30 | 2 / 2 / 1 | 2.0 s |

On **Base** (200 ms blocks) Insomniac fills about 4 blocks earlier than the bot. The bot was run twice, six days apart
(20 and 50 rounds), with identical p50 / p90 / min. On **Unichain** (1 s blocks) they tie at the median and the bot is
one block better at p90: with one-second blocks, there is little left to win once both react within the next block.

What Insomniac always removes is the bot itself: the server, the funded hot key and the uptime risk. The benchmark
doesn't model a bot's real-world failures (downtime, gas spikes, skipped orders).

### v6 live: a refused stop filled by the timer

The case v5 could not handle, run live on Base Sepolia (`CHAIN=base ./tw.sh cron-proof`,
[`results/cron-base-2026-12-06-11-08.json`](results/cron-base-2026-12-06-11-08.json)):

| Step | Transaction |
|---|---|
| 1. A 6 WETH stop with the tightest cap (0.5%), too big for the pool | [`0x4a50dbfc…`](https://sepolia.basescan.org/tx/0x4a50dbfc0ef6a2ee9c828b5aea253c38ded425e379c01bebcd7c9d3fd5368e1a) |
| 2. A crash crosses it; Reactive fires | [`0x70b350da…`](https://sepolia.basescan.org/tx/0x70b350dae7050d8cd93448f773bc9b90475de1c707b67199534c58e0752d5ccf) |
| 3. The executor re-checks and **refuses** the sale (`RuleSkipped`, `ACTION_FAILED`) | [`0xefd71276…`](https://sepolia.basescan.org/tx/0xefd712763f6cd7a12a2032623c862565e49cae513cb6ddac64e9df9230a1504b) |
| 4. Deep liquidity is added: a `ModifyLiquidity`, **not a swap** | [`0xb5d44f94…`](https://sepolia.basescan.org/tx/0xb5d44f94e6bdce6232a5a50efe0555232a8e483d6cd3d840eb50cf971072f2fb) |
| 5. Reactive's `Cron10` tick re-requests the sale (`RuleRetried`, attempt 1) | [`0x9a804993…`](https://lasna.reactscan.net/tx/0x9a8049936484d28d1027c3db635ccf933fa89209eb19ac0f9a8eaad55cbd6d9c) |
| 6. **Filled**, 36 s after the refusal; swaps in the pool in between: **0** | [`0x2b2385e3…`](https://sepolia.basescan.org/tx/0x2b2385e3951abeea5edaa33894ab2135e270c3c5647ab3dd861bd282227187d1) |
| 7. The extra liquidity is removed again, so the demo pool behaves as before | [`0x4a5eebdc…`](https://sepolia.basescan.org/tx/0x4a5eebdc047483ae6d1a7ce4eec618d5420b079dfdfbc25c9fca1ce46a0cf599) |

On v5 this stop would have waited for the next trade in the pool.

### One complete loop (a median round, Base Sepolia)

| ① Origin swap | ② Reactive tx (Lasna) | ③ Callback |
|---|---|---|
| [`0xff4b2163…`](https://sepolia.basescan.org/tx/0xff4b216379d1b7cfc068c32dde537ed30f75ce67909a3aa74614ed2e4ce1aa5a) · block 59015912 | [`0xcae7fcd8…`](https://lasna.reactscan.net/tx/0xcae7fcd8e035bb8940085940d42b55a8fb61b6890c7c5adc0e9afdfc1160b40e) | [`0xef98afe1…`](https://sepolia.basescan.org/tx/0xef98afe15fa08397a209e7c30f3dceac688536cc97bd0248c98bd4a451d440a0) · block 59015919 → **7 blocks ≈ 1.4 s** |

### Beyond a simple stop: also proven live

| Run | What happened | Latency |
|---|---|---|
| **Two rules, one crash** | One crash swap fired a trailing stop **and** a re-centring LP guard from a single reactive tx. The LP was withdrawn, re-opened around the new price, and guarded again. | 1.2 s / 1.8 s |
| **Trailing stop that follows the price** | The stop was raised twice as the price climbed, each raise requested by Reactive and checked against the live tick. It then fired at the raised level, ~8% tighter than where it started. | 2.4 s |
| **Vault evacuates a crash** | After 90 quiet seconds, a ~9% crash made the vault pull all liquidity; after 60 calm seconds it re-entered. | 1.8 s / 1.6 s |
| **Single-chain v1/v2** | Stop-loss, take-profit and range-guard withdrawals on Unichain | 2–3 s |

Every tx for each run: [`deployments/tx-proofs.md`](deployments/tx-proofs.md).

## 6. Safety: shown, not just claimed

| Guarantee | How | Evidence |
|---|---|---|
| Only Reactive can trigger execution | `execute` / `raiseTrail` require `msg.sender == Callback Proxy` (`onlyServiceProvider`) **and** that the proxy-injected sender is our reactive contract (`onlyCallbackSender`). The library's sender check alone doesn't verify `msg.sender`, so we use both. | Tests + [live revert](results/REFUSALS.md) |
| A stale trigger can't force a bad sale | The executor re-reads the pool tick and re-evaluates the rule. If the price bounced back, it emits `RuleSkipped` and Reactive re-arms the rule. | Tests + [live skip → re-arm → fill](results/REFUSALS.md) |
| Never executes twice | Rules are single-shot; a repeat emits `RuleSkipped(NOT_ACTIVE)` | Tests + [live: 2 crossing swaps, 1 sale](results/REFUSALS.md) |
| Ignores moves that don't cross | Reactive reacts to every swap but requests a callback only when the tick crosses the line | [Live in-band swap](results/REFUSALS.md) |
| Slippage-capped | Floors come from the live spot price (swaps) or from the exact out-of-range amounts (LP withdrawals) | Tests |
| Trailing stops can't be moved too far | A raise is computed from the **live** tick, so a stop never moves further than the price justifies | Live v4.1 run |
| Benign failures don't revert | A reverted callback is still billed and is invisible to the reactive side, so the executor reports misses as events instead | Design + tests |
| Re-centring is atomic | Self-call wrapped in `try`; balances measured against a baseline, so other users' deposits are never touched | Fork tests on real v4 |
| Bounded gas | ≤ 25 rules per pool per shard, ≤ 2 callbacks per swap or cron tick (v6), ≤ 25 queued retries; the re-centre's gas is asserted to fit its callback budget | Tests |
| Timers use time, not blocks | `block.timestamp` for every window and timeout (Base produces a block every 200 ms) | Code |

**Tests and static analysis:** 140 Foundry tests including random-order invariant fuzzing, **34/34 mutants killed** (on v5)
([`results/mutants.md`](results/mutants.md)), **93% line / 75% branch coverage**
([`results/coverage.md`](results/coverage.md)), run in CI on every push. Slither reports 73 results, none exploitable;
each is triaged in [`results/slither-triage.md`](results/slither-triage.md).

**Bugs we found live, and fixed:**
- On v4, a trailing-stop raise ran out of gas: its 200k limit left only 24,023 gas after the Callback Proxy's reserve.
  v4.1 raises the limit to 500k and adds a regression test that replays that exact budget. Verified live.
- The v1 vault brain re-centred *into* a crash on a quiet pool. It now always compares against the last price it saw
  (`test_crashAfterQuietSpell_stillEvacuates`), and v2 evacuated on the first try.

## 7. Deployed contracts (testnet)

All live contracts are **source-verified on Sourcify with an exact match**:
[verification table](deployments/addresses.md#source-verification-sourcify-exact-match).

| Contract | Chain | Address |
|---|---|---|
| **InsomniacReactive v6** (guards both chains, cron retry, relays Panic Exit) | Reactive Lasna (5318007) | [`0x612129C4E2F8b03FBc9bF7aCa73b25fed5525F06`](https://lasna.reactscan.net/address/0x612129C4E2F8b03FBc9bF7aCa73b25fed5525F06) |
| **InsomniacExecutor v6** | Base Sepolia (84532) | [`0xc49A36eaBA1Ba17b03dEa083dB892e50335DAFe3`](https://sepolia.basescan.org/address/0xc49A36eaBA1Ba17b03dEa083dB892e50335DAFe3) |
| **InsomniacExecutor v6** | Unichain Sepolia (1301) | [`0xEc55Cc5F03146e9120B70dC8df9477E6167e1e3a`](https://sepolia.uniscan.xyz/address/0xEc55Cc5F03146e9120B70dC8df9477E6167e1e3a) |
| **InsomniacTryout v6** (try it with only gas) | Base Sepolia (84532) | [`0x369e1b1D346fF1b8da5AC82e769DC5fF1C79FbB8`](https://sepolia.basescan.org/address/0x369e1b1D346fF1b8da5AC82e769DC5fF1C79FbB8) |
| **InsomniacTryout v6** | Unichain Sepolia (1301) | [`0x2139868149c3F75D769eC4B3566A6edd04F268Fd`](https://sepolia.uniscan.xyz/address/0x2139868149c3F75D769eC4B3566A6edd04F268Fd) |
| **InsomniacRegistry v6** (shards) | Base Sepolia (84532) | [`0x04239C42d65D87Fd51be3C66337A682F9D65eE30`](https://sepolia.basescan.org/address/0x04239C42d65D87Fd51be3C66337A682F9D65eE30) |
| **InsomniacRegistry v6** | Unichain Sepolia (1301) | [`0x528dFbE8e3F11FA539DDe4841C9FbB10648e6868`](https://sepolia.uniscan.xyz/address/0x528dFbE8e3F11FA539DDe4841C9FbB10648e6868) |
| ParallaxReactive v5 (earlier name; the 174-round benchmark, Panic Exit run) | Reactive Lasna (5318007) | [`0x2FCF8025bC42a2902dA7Ddc46A0F1d617B197cf3`](https://lasna.reactscan.net/address/0x2FCF8025bC42a2902dA7Ddc46A0F1d617B197cf3) |
| ParallaxExecutor v5 | Base Sepolia (84532) | [`0x98f96fd0b1cb9B723157D3686446004EcA066982`](https://sepolia.basescan.org/address/0x98f96fd0b1cb9B723157D3686446004EcA066982) |
| ParallaxExecutor v5 | Unichain Sepolia (1301) | [`0x391eecF06CA701b891498040D1CEFed90d500030`](https://sepolia.uniscan.xyz/address/0x391eecF06CA701b891498040D1CEFed90d500030) |
| ParallaxTryout v5 | Base Sepolia (84532) | [`0xb56bf536CB864a4A848F00C1b4ebF27c6f1cAe44`](https://sepolia.basescan.org/address/0xb56bf536CB864a4A848F00C1b4ebF27c6f1cAe44) |
| ParallaxTryout v5 | Unichain Sepolia (1301) | [`0xacD95E9891d4C29871b643e3C5bF99a3D4d20AFA`](https://sepolia.uniscan.xyz/address/0xacD95E9891d4C29871b643e3C5bF99a3D4d20AFA) |
| **ParallaxVaultReactive v3** (vault brain) | Reactive Lasna (5318007) | [`0xca72ebe1E4BD79323EC0bBbc2dd1188999B39a2c`](https://lasna.reactscan.net/address/0xca72ebe1E4BD79323EC0bBbc2dd1188999B39a2c) |
| **ParallaxVault v3** (`pxLP`) | Base Sepolia (84532) | [`0x9c868A6e74a1D00cc0cD1524AED57c35515c4899`](https://sepolia.basescan.org/address/0x9c868A6e74a1D00cc0cD1524AED57c35515c4899) |
| Demo pool mUSDC / mWETH 0.3% (real Uniswap v4) | both | poolId `0xade8c1a3…6f89763c` |
| v4.1 (refusal room, trailing raises) | Lasna / Base / Unichain | `0xDf55…e334` / `0x2f77…04Ff` / `0x5F41…109D` |
| v4 (first live trailing + re-centre run) | Lasna / Base / Unichain | `0x7b8f…e042` / `0x058a…254e` / `0xD83D…Ec9F` |
| v3 (the 44-round benchmark) | Lasna / Base / Unichain | `0x52e2…eC89` / `0x4d4f…Cbf9` / `0x8633…1181` |

Full addresses, deploy transactions and every third-party address with its source:
[`deployments/addresses.md`](deployments/addresses.md).

## 8. Run it yourself

Full copy-paste guide: **[`docs/setup.md`](docs/setup.md)**. In short:

```bash
git clone --recursive https://github.com/hari-hara-sudharsan/Insomniac && cd Insomniac
./tw.sh test                       # 140 Foundry tests (unit + fork tests against real Uniswap v4)
node verify.mjs                    # re-check every README number from public RPCs, no keys
python analysis/replay_crash.py    # the 10 Oct 2025 crash on real Base v4 swaps (cached Quoter answers)
./tw.sh rehearse                   # free local rehearsal on a fork, no wallet needed
cp .env.example .env               # add a testnet-only PRIVATE_KEY
CHAIN=base ./tw.sh demo-pool       # tokens + v4 pool + liquidity
./tw.sh deploy-insomniac           # reactive on Lasna + executors on Base and Unichain
CHAIN=base ./tw.sh deploy-registry # v6 shard registry
CHAIN=base ./tw.sh bench 30        # reproduce the benchmark
CHAIN=base ./tw.sh keeper 20       # reproduce the keeper-bot baseline
cd web && npm install && npm run dev   # dashboard on http://localhost:3000
```

`./tw.sh help` lists every task (`make <task>` works too).

## 9. Known limitations

- **Testnet only, not audited. No real money has gone through Insomniac.** The live loops run on testnets with mock
  tokens in a real Uniswap v4 pool. To measure value on a real market we replayed the 10 Oct 2025 crash from Base
  mainnet's own swaps and priced every trade with Uniswap's Quoter ([`results/crash-replay.md`](results/crash-replay.md)).
  That is a replay of real data, not a mainnet run.
- **Market sells.** A gap through the stop fills at the gapped price, or skips if that is worse than your slippage cap.
  It never fills at a price you didn't allow.
- **No pure cross-chain signal** (Base price → act on Unichain), by design: an executor can't re-validate a remote
  price, so each executor acts only on its own chain's pool. One reactive contract still serves both chains.
- **Funding is real.** The reactive contract pays lREACT per reactive tx and each executor pays ETH per callback. Any
  debt pauses service, which is how Reactive Network is designed. Measured: ≈ 0.020 lREACT per reactive tx, ≈ 0.06 lREACT
  per full loop, a negligible amount of ETH per callback ([`results/costs.md`](results/costs.md)).
- **Events sent during a debt pause are lost, not queued.** Our fuzzing found what that does to v4.1: a missed
  `RuleExecuted` makes a dead rule refire on every swap, and a missed `RuleCreated` means a rule never fires. The fix
  is live in v5 and was exercised on-chain (`deployments/tx-proofs.md`): the reactive contract drops a rule when the executor answers `NOT_ACTIVE`, and
  anyone can call `executor.resync(ruleId)` after a pause to re-announce a rule's state.
- **Vault deposits:** since vault v3, deposits mint shares pro rata to what the vault already holds, so a sandwiched
  deposit can't mint extra shares. Only the very first deposit into an empty vault is priced at spot.
- **Timer retries are bounded.** v6 retries a stuck rule on Reactive's `Cron10` tick every ≥ 30 s, at most 5 times;
  after that only a crossing swap fires it again. Each tick costs lREACT while a rule waits, which is why the
  subscription exists only while the retry queue is non-empty.
- **25 rules per pool, per shard.** Each reactive contract checks at most 25 rules per pool so every `react()` stays
  bounded. v6 scales out instead of up: `InsomniacRegistry` spreads rules over independent shards (tested: 30 rules
  on one pool across two shards, all filled). v6 also fires at most 2 callbacks per swap (v5: 3) to keep the cron
  subscription inside the gas cap; the rest fire on the next swap or tick.
- **Vault scope:** one pool, one range width and fixed tuning (±3%, a 2% breaker, 60 s). A fast round trip can leave it
  behind a passive LP.

## 10. Roadmap

Depeg exits for stable pools · liquidation shield for Aave positions · more pools and chains · gas-sponsored rules ·
mainnet.

---

**Repo map:** `contracts/` (Foundry: `src/ParallaxExecutor.sol`, `src/ParallaxReactive.sol`, the vault) · `web/`
(Next.js dashboard) · `bench/` (live benchmark + keeper baseline) · `results/` · `deployments/` · `docs/` · `tw.sh`
(task runner). MIT licensed.
