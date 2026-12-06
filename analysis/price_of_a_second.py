#!/usr/bin/env python3
"""What does each second of delay cost a stop-loss on a real crash? Measured, not modelled.

Crash days, chosen by a fixed rule before any fill was measured: the 6 days from Feb 2025 to Nov 2026 with the
largest fall from the day's open to its low (Binance ETHUSDT daily candles, SHA-256 checked). We first ranked by
high-low range, saw it picks up-days that a stop-loss never meets, and switched to open-to-low before measuring
anything; both rankings are printed by this script.

For every stop line from -1% below the day's opening price down to the day's low, in 0.5% steps, on Uniswap v4's
ETH/USDC 0.05% pool on Base mainnet:
  * the trigger is the first real swap whose tick reaches the line (analysis/fetch_days.mjs, every Swap of that day)
  * the same sale ($10k or $100k of ETH, sized at the open) is priced by Uniswap's V4Quoter at the end of the block
    1, 2, 3, 4, 8 and 15 blocks after the trigger (Base mainnet: one block per 2 s)
    +1 block  = Insomniac (1.2 s median loop) and also a fast keeper bot (2.0 s): both land in the next block
    +3 / +4   = legacy Reactive, derived (4.4 s average, 7.4 s worst), as in what-a-second-buys.md
    +8 / +15  = 16 s and 30 s: a slow bot, a 15 s polling cron, a person with an alert
The cost of waiting is the proceeds at +1 block minus the proceeds at +N blocks. No slippage cap is applied, so this
measures the market, not our contract (which would refuse some of the slow fills instead of selling).

    node analysis/fetch_days.mjs 2025-02-03 2025-10-10 2026-01-31 2025-03-03 2026-02-05 2025-11-04
    python analysis/price_of_a_second.py        → results/price-of-a-second.md (+ .json)
"""

from __future__ import annotations

import csv
import io
import json
import math
import statistics
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import replay_crash as rc
import replay_days as rd

ROOT = Path(__file__).resolve().parent.parent
BINANCE = ROOT / "analysis" / "data" / "binance-1d"
OUT_MD = ROOT / "results" / "price-of-a-second.md"
OUT_JSON = ROOT / "results" / "price-of-a-second.json"
DAYS = ["2025-02-03", "2025-10-10", "2026-01-31", "2025-03-03", "2026-02-05", "2025-11-04"]
DELAYS = [1, 2, 3, 4, 8, 15]  # blocks after the trigger block
LABEL = {1: "+1 block (2 s): Insomniac, fast bot", 2: "+2 blocks (4 s)", 3: "+3 blocks (6 s): legacy Reactive avg",
         4: "+4 blocks (8 s): legacy Reactive worst", 8: "+8 blocks (16 s): slow bot", 15: "+15 blocks (30 s): a person"}
SIZES = [10_000.0, 100_000.0]
STEP_BPS = 50


def ranked_days():
    import datetime as dt
    rows = []
    for p in sorted(BINANCE.glob("ETHUSDT-1d-*.zip")):
        z = zipfile.ZipFile(p)
        for r in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))):
            t = int(r[0])
            t = t // 1000 if t > 1e14 else t
            o, h, l, c = map(float, r[1:5])
            rows.append((dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc).date().isoformat(), o, h, l, c))
    by_range = sorted(rows, key=lambda x: -(x[2] - x[3]) / x[1])[:8]
    by_fall = sorted(rows, key=lambda x: -(x[1] - x[3]) / x[1])[:8]
    return by_range, by_fall


def run_day(day):
    meta, rows = rd.load_day(rc.ROOT / "analysis" / "data" / "base-v4" / f"day-{day}.json")
    first = rows[0]
    low = min(r["tick"] for r in rows)
    out = {"day": day, "swaps": len(rows), "open": rc.usd(first["s"]), "low": rc.usd(rc.s_at_tick(low)), "stops": []}
    k = 2  # -1%
    while True:
        line = first["tick"] - k * STEP_BPS
        if line <= low:
            break
        trig = next(r for r in rows if r["tick"] <= line)
        stop = {"dropBps": k * STEP_BPS, "triggerBlock": trig["block"], "triggerTx": trig["tx"], "sizes": {}}
        for size in SIZES:
            eth = int(size / rc.usd(first["s"]) * 10**rc.DEC0)
            stop["sizes"][str(int(size))] = {str(d): rc.QUOTE(trig["block"] + d, True, eth) / 10**rc.DEC1 for d in DELAYS}
        out["stops"].append(stop)
        k += 1
    return out


def pct(xs, p):
    xs = sorted(xs)
    return xs[max(0, math.ceil(p * len(xs)) - 1)]


def main():
    by_range, by_fall = ranked_days()
    with ThreadPoolExecutor(max_workers=2) as ex:
        try:
            days = list(ex.map(run_day, DAYS))
        finally:
            rc.QUOTE.save()

    summary = {}
    for size in SIZES:
        s = str(int(size))
        summary[s] = {}
        for d in DELAYS[1:]:
            costs = [st["sizes"][s]["1"] - st["sizes"][s][str(d)] for day in days for st in day["stops"]]
            summary[s][str(d)] = {
                "n": len(costs), "mean": statistics.fmean(costs), "median": pct(costs, 0.5), "p90": pct(costs, 0.9),
                "worst": max(costs), "best": min(costs), "total": sum(costs),
                "shareWorse": sum(c > 0 for c in costs) / len(costs),
                "lost": sum(c > 0.5 for c in costs), "gained": sum(c < -0.5 for c in costs),
                "p10": pct(costs, 0.1), "p95": pct(costs, 0.95), "stdev": statistics.pstdev(costs),
                "meanAbs": statistics.fmean(abs(c) for c in costs),
            }
    OUT_JSON.write_text(json.dumps({"days": days, "summary": summary, "delays": DELAYS, "stepBps": STEP_BPS}, indent=1))

    def money(v):
        return f"${v:,.0f}"

    md = [
        "# The price of a second: stop-losses on 6 real crash days",
        "",
        "Generated by `python analysis/price_of_a_second.py`. Every Swap of Uniswap v4's ETH/USDC 0.05% pool on Base mainnet"
        " on 6 crash days; every sale priced by Uniswap's V4Quoter at the block it would land in. Method and caveats in the"
        " script's header; the short version: same stop, same crossing swap, filled N blocks later.",
        "",
        "## The days (chosen by rule before measuring)",
        "",
        "Rule: the 6 days from Feb 2025 to Nov 2026 with the largest fall from open to low (Binance ETHUSDT daily candles,"
        " SHA-256 checked). We first ranked by high-low range, which picks up-days a stop never meets, and switched rule"
        " before any fill was measured. Both rankings:",
        "",
        "| # | By fall from open to low (used) | By high-low range (not used) |",
        "|---|---|---|",
    ]
    for i in range(6):
        f, r = by_fall[i], by_range[i]
        md.append(f"| {i + 1} | {f[0]}: −{(f[1] - f[3]) / f[1] * 100:.1f}% | {r[0]}: {(r[2] - r[3]) / r[1] * 100:.1f}% |")
    md += ["", "| Day | Swaps in the pool | Open → low (pool) | Stop lines measured |", "|---|---|---|---|"]
    for d in days:
        md.append(f"| {d['day']} | {d['swaps']:,} | ${d['open']:,.0f} → ${d['low']:,.0f} | {len(d['stops'])} |")
    for size in SIZES:
        s = str(int(size))
        n = summary[s]["3"]["n"]
        md += ["", f"## What waiting cost, {money(size)} of ETH per stop ({n} stops)", "",
               "Cost = proceeds if filled 1 block after the crossing swap minus proceeds if filled later. Positive = waiting"
               " lost money; negative = waiting happened to do better.", "",
               "| Filled | Lost / gained / same | Average miss, either way | Std dev | p10 (better) | p90 / p95 (worse) | Worst | Mean (net) |",
               "|---|---|---|---|---|---|---|---|"]
        for d in DELAYS[1:]:
            x = summary[s][str(d)]
            md.append(f"| {LABEL[d]} | {x['lost']} / {x['gained']} / {n - x['lost'] - x['gained']} | {money(x['meanAbs'])} |"
                      f" {money(x['stdev'])} | {money(x['p10'])} | {money(x['p90'])} / {money(x['p95'])} | {money(x['worst'])} |"
                      f" {money(x['mean'])} |")
    md += [
        "",
        "## Reading it",
        "",
        "- **Waiting is a coin flip, not a sure loss.** At every delay about as many stops did better by waiting as did"
        " worse, and the net mean is close to zero: within seconds a crash bounces about as often as it falls further."
        " Anyone who tells you every second of delay costs money on average is not looking at fills.",
        "- **What waiting costs is control.** At +1 block you get the price that crossed your line. Every extra block"
        " widens the range you can land in: the average miss and the standard deviation grow with the delay, and the bad"
        " tail (p90, p95, worst) is where real money goes: a stop is insurance against the bad tail.",
        "- +1 block is where Insomniac lands, and also where a fast keeper bot lands on Base mainnet's 2 s blocks: on mainnet"
        " the two tie, and the comparison here is with slower executors (legacy Reactive, slow bots, people).",
        "- The V4Quoter was deployed on Base after this pool existed: on 3 Feb and 3 Mar 2025 its address had no code. For"
        " those blocks the call carries a state override that puts the Quoter's own deployed bytecode at its own address"
        " (same code, same immutables) and runs it against that block's real pool state. `verify.mjs` re-asks the same way.",
        "- No slippage cap: these are what the market paid. Insomniac's contract would refuse a fill more than its cap below"
        " spot and retry, rather than sell.",
        "",
        "Per-stop data, with each trigger transaction: [`price-of-a-second.json`](price-of-a-second.json).",
        "",
    ]
    OUT_MD.write_text("\n".join(md) + "\n", encoding="utf8")
    print(f"wrote {OUT_MD.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
