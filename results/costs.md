# What a loop costs

Measured 2026-11-21 from 10 filled Base Sepolia benchmark rounds (`results/base-*.json`), using the receipts of each
round's reactive transaction (Lasna) and callback (Base Sepolia). Fee parameters were read live from the chains.

## Fee formula

Reactive bills the contract, not the transaction sender (reactive transactions show a gas price of 0 in receipts):

```
fee = max(gasPrice, baseFee) × coeff / 1000 × (gasUsed + extraGas)
```

| Parameter | Lasna (system contract `0x8888…8888`) | Base Sepolia (callback proxy `0x476F…3585`) |
|---|---|---|
| base fee | 100 gwei | ~0.006 gwei (effective gas price of our callbacks) |
| `coeff` | 1000 | n/a |
| `extraGas` | 100,000 | 80,000 |

## Per transaction

| Leg | Gas used (10 rounds) | Paid by | Cost |
|---|---|---|---|
| Reactive tx for a crossing swap (`react()` decides + requests the callback) | 96,250 – 106,413 | ParallaxReactive, in lREACT | **≈ 0.020 lREACT** |
| Callback that sells the deposit (`execute`) | 213,553 – 229,716 | ParallaxExecutor, in Base Sepolia ETH | **≈ 0.0000016 ETH** (corrected 6 Dec; see below) |

## Per full benchmark loop

A loop produces about three reactive transactions: the `RuleCreated` mirror, the crossing swap, and the
`RuleExecuted` confirmation. So a loop costs **about 0.06–0.08 lREACT** on Lasna and **about 0.0000016 ETH** of callback gas on Base (about 0.0000004 ETH on Unichain).
Swaps in a pool with no armed rules cost nothing, because the reactive contract unsubscribes from a pool when its last
rule is gone.

Budget for a 100-round benchmark: about 6 lREACT, which the official faucet sells for about 0.06 Sepolia ETH
(1 ETH → 100 lREACT).

## Why funding matters

When a reactive contract's reserves cannot cover a bill, it accrues **debt** and Reactive stops delivering events to
it until the debt is paid (`SYSTEM.depositTo` settles debt first). Events that arrive while it is paused are not
replayed. On 2026-11-21 the live v4.1 contract was found in debt (0.0107 lREACT) and revived with
[`0x4e8d90b6…`](https://lasna.reactscan.net/tx/0x4e8d90b6c4d8844857a118f6c2d7086fdb02186be4ab8b7ecd12065ddb0dc81c).
`./tw.sh debts` shows balance, reserves and debt for every contract.

## Correction (2026-12-06)

This file first said a Base callback costs ≈ 0.0000000018 ETH. That was 1,000× too low (≈ 220k gas × 0.006 gwei is
≈ 0.0000013 ETH, plus the proxy's 80k extra gas). We trusted the wrong figure and funded the v6 Base executor with
only 0.0001 ETH. It ran dry after about 60 callbacks: at v6 Base round 61 the executor fell into debt with the
Callback Proxy and five rounds never filled. Measured from the v6 runs instead: **≈ 0.0000016 ETH per callback on
Base Sepolia** (60 callbacks drained 0.0001 ETH) and **≈ 0.0000004 ETH on Unichain Sepolia** (70 callbacks used
0.000028 ETH). The bench now guards the executor's balance and its Callback Proxy debt before every round, as it
already did for the reactive contract.
