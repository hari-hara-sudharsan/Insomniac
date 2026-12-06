# Claims and evidence

Every factual claim in the README, with the kind of proof behind it and where to check it. **tx** = a transaction you
can open in an explorer, **test** = a Foundry test, **cmd** = a command you can run, **doc** = our own write-up
(weakest: you are trusting our reading).

**One command checks all of it:** `node verify.mjs` (or `./tw.sh verify`) re-derives every benchmark round from
its receipts and from the executor's own `executions(ruleId)` storage, recomputes every percentile, re-asks Uniswap's
Quoter for every price used in the crash replay, checks that each deployed contract has code and is Sourcify-verified,
resolves every explorer link in the docs, and compares each number with the sentence in the README that claims it.
A claim that is missing or disagrees is a FAIL; an unreachable RPC is a SKIP, never a PASS.

## Speed

| Claim | Proof | Where |
|---|---|---|
| Median **6 Base blocks ≈ 1.2 s** from the crossing swap to the executed sell (358 filled rounds, v3 + v5 + v6) | tx, on-chain record | [`results/SUMMARY.md`](../results/SUMMARY.md): every round with its 3 hashes. Block counts are `executedBlock − originBlock` from the executor's own `Execution` storage. |
| p90 9 blocks ≈ 1.8 s, p99 15, fastest 3 blocks ≈ 0.6 s | tx | same table |
| Unichain: median 2 blocks ≈ 2.0 s (112 rounds, 112 filled) | tx | same table |
| On Unichain a 250 ms keeper bot ties Insomniac at the median (2 blocks) and is one block better at p90 (30 rounds) | tx | `results/keeper-unichain-*.json` |
| Panic Exit closed both chains in 11 of 11 live runs, median 1 s cross-chain | tx | `results/panic-*.json`; table in `deployments/tx-proofs.md` |
| 470 of 481 live rounds filled; the 11 misses are two funding mistakes of ours (v5 lREACT, v6 executor ETH), not protocol failures | tx | "Each run on its own" in `results/SUMMARY.md` |
| A 250 ms-polling keeper bot on the same pool needs 10 blocks ≈ 2.0 s (70 rounds, two runs six days apart, identical p50 / p90 / min) | tx | `results/keeper-base-*.json`, summarised in `results/SUMMARY.md` |
| On legacy Reactive (~7 s blocks) the same loop would take ~4.4 s on average, ~7.4 s at worst | **derived** | `results/SUMMARY.md` ("Why it needs Omni"): our measured loop plus half / one legacy block. Nothing was run on legacy Reactive. |
| In the worst 30 minutes of the 10 Oct 2025 crash, a 1.4 s fill keeps 32.5 bps at the p95 (~$325 per $100k) vs the derived legacy average | cmd | `python analysis/what_a_second_buys.py` → [`results/what-a-second-buys.md`](../results/what-a-second-buys.md). Binance data, SHA-256 checked. |

## What the reactive contract does

| Claim | Proof | Where |
|---|---|---|
| It mirrors every rule on both chains from the executors' events | test, tx | `ParallaxReactive.t.sol`; `RuleMirrored` events on [Reactscan](https://lasna.reactscan.net/address/0xDf554201dec784F0541FA5fc884240c73113e334) |
| It subscribes to a pool's `Swap` events from inside `react()` when the first rule arrives, and unsubscribes when the last one goes | test, tx | `test_ruleCreated_mirrorsRule_andWatchesPool`, `test_cancel_removesRule_andUnwatchesEmptyPool`; `PoolWatched` / `PoolUnwatched` events |
| One reactive contract serves Base Sepolia and Unichain Sepolia | tx | `addChain` txs in [`deployments/addresses.md`](../deployments/addresses.md) |
| It fires each rule once while a callback is in flight | test, tx | `test_pendingRule_notRefiredOnNextSwap`; dedupe row in [`results/REFUSALS.md`](../results/REFUSALS.md) |
| It raises trailing stops, and the executor checks each raise against the live tick | tx | "Week 2, part 2" in [`deployments/tx-proofs.md`](../deployments/tx-proofs.md) |
| It re-arms a rule after a stale trigger | test, tx | `test_skipped_rearmsRule`, `test_pendingTimeout_rearmsByTimestamp`; stale row in `results/REFUSALS.md` |
| One crash swap fired a trailing stop and a re-centring LP guard from one reactive tx | tx | "Week 2 live run" in `deployments/tx-proofs.md` |
| The vault evacuates a crash and re-enters after calm | tx, test | vault runs in `deployments/tx-proofs.md`; `ParallaxVault.t.sol` |

## Safety

| Claim | Proof | Where |
|---|---|---|
| Only the Callback Proxy, carrying our reactive contract, can call `execute` / `raiseTrail` | test, tx | `test_execute_rejectsDirectCaller`, `test_execute_rejectsOtherReactiveContract`, `test_trailing_raiseAuth`; outsider call reverting with `NotAuthorized` in `results/REFUSALS.md` |
| The executor re-reads the live tick and skips a stale trigger | test, tx | `test_execute_skipsWhenPriceRecovered`, `test_fullLoop_staleCallbackRearms`; stale row in `results/REFUSALS.md` |
| A swap that stops short of the line requests no callback | tx | in-band row in `results/REFUSALS.md` (the Lasna reaction is found by its input, and its receipt has no `CallbackRequest`) |
| Never executes twice | test | `test_execute_noDoubleExecution`, `test_execute_cancelledRule_isSkipped` |
| Slippage-capped | test | `test_execute_slippageExceeded_skipsAndKeepsDeposit` |
| Bounded gas: ≤ 25 rules per pool, ≤ 3 callbacks per swap | test | `test_callbacksPerEventAreCapped`, `test_gas_fullPoolSwapStaysFarBelowReactiveCap`, `test_raiseTrail_fitsTheProxyGasBudget` |
| Timers use `block.timestamp`, not block numbers | code | `PENDING_TIMEOUT` in `ParallaxReactive.sol`; the vault brain's windows |
| 119 tests, 34 of 34 guard mutants killed (93% line / 75% branch coverage measured at v4.1) | cmd | `./tw.sh test`; [`results/coverage.md`](../results/coverage.md); CI on every push |
| Slither: 73 results, none exploitable | cmd, doc | [`results/slither-triage.md`](../results/slither-triage.md) |
| Every live contract is source-verified | cmd | Sourcify table in `deployments/addresses.md` |

## v5 features

| Claim | Proof | Where |
|---|---|---|
| One `panic()` closes all of the caller's rules on that chain in the same tx | test | `test_panic_closesEveryRuleHere`, `test_panic_onlyClosesYourOwnRules`, `test_panic_skipsSettledRules` |
| Reactive relays the panic and the other chain's rules close too | test | `test_fullLoop_panicAcrossTwoChains` (second executor registered as a second chain, real recorded logs), `test_panic_relaysToEveryOtherChain` |
| A sale that can't meet its slippage cap refunds the deposit instead | test | `test_panic_saleFails_refundsDeposit` |
| Panic Exit works across chains live: the other chain closed 3 s after `panic()` | tx | "v5 live: Panic Exit" in `deployments/tx-proofs.md` |
| A debt pause can be repaired live with `resync` | tx | "v5 live: recovering from a debt pause" in `deployments/tx-proofs.md` |
| A panic is bounded and always fits its callback gas (6 closes ≈ 645k of 3M) | test | `test_panic_boundedPerCall_thenFinishes`, `test_panicExit_fitsItsCallbackGas`, `test_panic_continuesWhileRulesRemain_thenStops` |
| `panicExit` is only callable by the Callback Proxy carrying our reactive contract | test | `test_panicExit_auth_andCloses` |
| A brand-new wallet with only gas (no tokens, nonce 0) can run a full loop through `ParallaxTryout` | tx, test | "v5 live" in [`deployments/tx-proofs.md`](../deployments/tx-proofs.md) (filled 6 blocks after the crash); `test_fullLoop_tryout` |
| Vault deposits can't be sandwiched | test | `test_deposit_sandwichGainsNothing`, `test_deposit_pullsOnlyProportionalAmounts` |
| A leaked owner key can be retired | test | `test_ownership_twoStepTransfer` |
| Events lost during a debt pause can't leave a rule firing forever or never | test | `test_debtPause_missedExecuted_staleRuleIsDroppedNotRefired`, `test_debtPause_missedCreated_recoveredByReannounce`, `test_debtPause_missedCancelled_recoveredByRuleSettled`, `test_resync_reannouncesActiveAndSettledRules`; invariant suite with lost logs |
| The reactive contract converges with the executor under random, late, duplicated and lost events | test | `ParallaxReactive.invariant.t.sol` |
| Every guard is actually tested | cmd | `python contracts/mutation/mutants.py` → [`results/mutants.md`](../results/mutants.md) |

## Costs

| Claim | Proof | Where |
|---|---|---|
| ≈ 0.020 lREACT per reactive tx, ≈ 0.06 lREACT per full loop | tx, cmd | [`results/costs.md`](../results/costs.md), from 10 round receipts and live fee parameters |

## v6 (live since 2026-12-06)

| Claim | Proof | Where |
|---|---|---|
| A stuck rule is retried by Reactive's cron, with no trade in its pool | **tx**, test (fork of real v4) | Live: "v6 live" in [`deployments/tx-proofs.md`](../deployments/tx-proofs.md) (refused, then filled by `RuleRetried` 36 s later, 0 swaps in between). Fork: `test_fullLoop_cronRetriesAStuckStop_withoutAnyTrade`: a 60 WETH stop is refused by its slippage cap during a crash, deep liquidity arrives with no swap, a `Cron10` tick alone re-requests the sale and it fills |
| The cron subscription exists only while a rule waits for a retry | test | `test_cron_subscribedOnlyWhileARuleAwaitsSettlement`, `test_cron_priceCameBack_dropsRetryAndUnsubscribes` |
| Retries are bounded: ≥ 30 s apart, ≤ 5 per rule, ≤ 2 per tick, ≤ 25 queued | test | `test_cron_actionFailed_retriesEvery30s_thenGivesUp`, `test_cron_queueIsBounded_andTickCallbacksCapped` |
| Fake cron ticks (wrong chain, emitter or interval) are ignored | test | `test_cron_spoofedTicksIgnored` |
| The cron topic is `keccak256("Cron10(uint256)")`, the value in Reactive's docs | test, doc | `test_cron_topicIsCron10`; dev.reactive.network/reactive-contracts "Subscribing To CRON Events" |
| More than 25 rules on one pool: 30 stops across two shards all fire, both shards in parallel on one crash | test (fork of real v4) | `test_shards_30RulesOnOnePool_allFire` |
| The registry routes to the first shard with room and knows every shard holding a user's rules | test | `test_shards_30RulesOnOnePool_allFire`, `test_registry_pickRevertsWhenAllFull_andOnlyOwnerAdds` |
| Worst-case `react()` (25 rules, 2 callbacks, cron subscription) stays under the 900k cap with a pessimistic mock | test | `test_gas_fullPoolSwapStaysFarBelowReactiveCap` (≈ 738k) |

## The 10 Oct 2025 crash, replayed from real Uniswap v4 swaps

| Claim | Proof | Where |
|---|---|---|
| The replay uses every `Swap` of the v4 ETH/USDC 0.05% pool on Base mainnet in the window | cmd, tx | `node analysis/fetch_crash_swaps.mjs` (public RPC); pool id recomputed from its key (native ETH, USDC `0x8335…2913`, 500, 10, no hook) |
| Every trade we model is priced by Uniswap's V4Quoter at the block it would land in | cmd | `python analysis/replay_crash.py`; `node verify.mjs` re-asks the Quoter for every cached answer |
| Headline numbers | cmd | [`results/crash-replay.md`](../results/crash-replay.md) |
| Our real contracts, on a Base mainnet fork with the crash's real Swap logs, get exactly the replay's numbers ($95,896.02; $9,477.16 vs $9,248.68) and refuse the $100k −5% sale | test (Base mainnet fork) | `InsomniacBaseCrashFork` (3 tests) |
| Across 239 stops on the 6 worst crash days (rule fixed in advance), waiting is a coin flip on average but the miss grows with each block ($1,284 average either way at 30 s on $100k; worst $10,192) | cmd | `python analysis/price_of_a_second.py` → [`results/price-of-a-second.md`](../results/price-of-a-second.md) |
| Native-ETH pools: deposits held as WETH (never in the callback-gas balance); ETH payouts fall back to WETH | test | `test_native_*` (5 tests) |
| On 8 ordinary days (fixed in advance) the range guard and vault keep a ±3% LP in range 100% of the time and end about level with a passive LP (+$16 total at $10k, −$53 at $100k) | cmd | `python analysis/replay_days.py` → [`results/vault-days.md`](../results/vault-days.md) |

## Known gaps (stated, not hidden)

Vault deposits use the spot price; the reactive contracts cannot change owner; fills are market sells; testnet only,
not audited. Details: README "Known limitations" and `results/slither-triage.md`.
