#!/usr/bin/env python3
"""Replay the 10 Oct 2025 crash from the REAL on-chain swaps of Uniswap v4's ETH/USDC pool on Base mainnet,
and compare what happens to positions guarded by Insomniac versus positions left alone.

Data: every v4 `Swap` event of pool 0x96d4b53a…288c0a (native ETH / USDC, 0.05 %, tick spacing 10, no hook) between
20:21:10 and 21:51:10 UTC, fetched by `node analysis/fetch_crash_swaps.mjs` from a public Base RPC. These are the
exact logs InsomniacReactive subscribes to. Nothing here uses an off-chain price.

    python analysis/replay_crash.py        → results/crash-replay.md (+ results/crash-replay.json)

Model (stated, not hidden):
  * Latency. A rule triggers on the swap that crosses it. Its action lands in the first Base block whose timestamp is
    at least `trigger + L` seconds, and is priced at the pool state at the END of that block, after every swap in it
    (in a falling market, that is the pessimistic choice). Base mainnet made one block every 2 s that day.
    L = 1.4 s is Insomniac's measured median loop on Base Sepolia (7 blocks of 200 ms); on mainnet it means "the
    next block". The derived legacy-Reactive rows use 4.4 s and 7.4 s, as in what-a-second-buys.md.
  * Our own trades are priced by Uniswap's own V4Quoter on Base (0xE1A6C5803e3c44368b171BD680c7D32dfc92CA47,
    developers.uniswap.org v4 deployments), called with eth_call AT the landing block: real tick-by-tick liquidity,
    fee included. Answers are cached in analysis/data/base-v4/quotes.json so the replay reruns offline; delete the file
    to re-ask the chain. Fees earned by an LP position are its share of the in-range liquidity times the fee on each
    swap's input while the position is in range.
  * Not modelled: gas (cents on Base), MEV, and the effect of our liquidity on other traders' swaps.
"""

from __future__ import annotations

import json
import math
import threading
from concurrent.futures import ThreadPoolExecutor
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "analysis" / "data" / "base-v4" / "swaps-2025-10-10.json"
OUT_MD = ROOT / "results" / "crash-replay.md"
OUT_JSON = ROOT / "results" / "crash-replay.json"
QUOTES = ROOT / "analysis" / "data" / "base-v4" / "quotes.json"
# Public Base endpoints that serve historical state (eth_call at an old block). Tried in turn when one rate-limits.
RPCS = ["https://base.drpc.org", "https://base.gateway.tenderly.co", "https://base-mainnet.public.blastapi.io",
        "https://base.api.onfinality.io/public", "https://base-pokt.nodies.app"]
RPC = RPCS[0]
QUOTER = "0xe1a6c5803e3c44368b171bd680c7d32dfc92ca47"
USDC = "833589fcd6edb6e08f4c7c32d4f71b54bda02913"

POOL_ID = "0x96d4b53a38337a5733179751781178a2613306063c511b78cd02684739288c0a"
FEE = 500 / 1e6  # 0.05 %
DEC0, DEC1 = 18, 6  # ETH, USDC
TICK_SPACING = 10
SIZES = [10_000.0, 100_000.0]
# Slippage caps, as deployed: the dashboard's default for rules (CreateRule.tsx) and the vault's constructor argument
# (script/12_DeployVault.s.sol). A trade that would land worse than spot·(1 − fee)·(1 − cap) is REFUSED by the
# contract (RuleSkipped / VaultSkipped, ACTION_FAILED) and retried on a later swap: it never fills at any price.
SLIPPAGE_BPS = 300
# After a refusal the model tries again no sooner than 30 s (15 Base blocks) later, the spacing of v6's cron retry.
# The real contract also re-fires on every crossing swap, so it gets at least as many chances as modelled.
RETRY_BLOCKS = 15

# Latency rows (seconds), same population as results/what-a-second-buys.md.
LATENCIES = [
    (1.4, "Insomniac (measured median)"),
    (4.4, "Legacy Reactive (derived average)"),
    (7.4, "Legacy Reactive (derived worst)"),
]

# The deployed vault's tuning (script/11_DeployVaultReactive.s.sol, 12_DeployVault.s.sol).
VAULT_HALF_WIDTH = 300  # ticks, ≈ ±3 %
BREAKER_TICKS = 200  # ≈ 2 %
WINDOW_SECONDS = 60
CALM_SECONDS = 60
OBS = 8


# ── data ────────────────────────────────────────────────────────────────────

def s32(word: int, bits: int) -> int:
    return word - (1 << bits) if word >= 1 << (bits - 1) else word


def load():
    d = json.loads(DATA.read_text())
    rows = []
    for lg in d["logs"]:
        if lg["poolId"].lower() != POOL_ID:
            continue
        h = lg["data"][2:]
        w = [int(h[i:i + 64], 16) for i in range(0, len(h), 64)]
        rows.append({
            "block": lg["block"], "ts": lg["ts"], "logIndex": lg["logIndex"], "tx": lg["txHash"],
            "a0": s32(w[0], 256), "a1": s32(w[1], 256),
            "s": w[2] / 2**96, "L": w[3], "tick": s32(w[4], 256), "fee": w[5],
        })
    rows.sort(key=lambda r: (r["block"], r["logIndex"]))
    return d, rows


def usd(s: float) -> float:
    """USDC per ETH from a raw sqrt price."""
    return s * s * 10 ** (DEC0 - DEC1)


def s_at_tick(t: int) -> float:
    return 1.0001 ** (t / 2)


def floor_spacing(t: int) -> int:
    return (t // TICK_SPACING) * TICK_SPACING


# ── pool math (raw units: wei, USDC base units, s = sqrt(raw price)) ────────

def sell0(x: float, s: float, L: float) -> tuple[float, float]:
    """Sell x token0 into constant liquidity L. Returns (token1 out, new s)."""
    xin = x * (1 - FEE)
    s2 = 1 / (1 / s + xin / L)
    return L * (s - s2), s2


def sell1(y: float, s: float, L: float) -> tuple[float, float]:
    yin = y * (1 - FEE)
    s2 = s + yin / L
    return L * (1 / s - 1 / s2), s2


def amounts(liq: float, s: float, sa: float, sb: float) -> tuple[float, float]:
    if s <= sa:
        return liq * (1 / sa - 1 / sb), 0.0
    if s >= sb:
        return 0.0, liq * (sb - sa)
    return liq * (1 / s - 1 / sb), liq * (s - sa)


def liquidity_for(x: float, y: float, s: float, sa: float, sb: float) -> float:
    if s <= sa:
        return x / (1 / sa - 1 / sb)
    if s >= sb:
        return y / (sb - sa)
    return min(x / (1 / s - 1 / sb), y / (s - sa))


def value(x: float, y: float, s: float) -> float:
    return x / 10**DEC0 * usd(s) + y / 10**DEC1


class Quoter:
    """V4Quoter.quoteExactInputSingle on the ETH/USDC pool, as of the end of a given block (eth_call at that block)."""

    def __init__(self):
        self.cache = json.loads(QUOTES.read_text()) if QUOTES.exists() else {}
        self.asked = 0
        self.lock = threading.Lock()

    def code(self):
        with self.lock:
            if getattr(self, "_code", None) is None:
                req = urllib.request.Request(RPCS[1], json.dumps({"jsonrpc": "2.0", "id": 1, "method": "eth_getCode",
                    "params": [QUOTER, "latest"]}).encode(), {"content-type": "application/json", "user-agent": "insomniac-replay"})
                self._code = json.loads(urllib.request.urlopen(req, timeout=30).read())["result"]
                assert len(self._code) > 1000, "V4Quoter code not found"
            return self._code

    def save(self):
        with self.lock:
            QUOTES.write_text(json.dumps(self.cache, indent=0, sort_keys=True))

    def __call__(self, block: int, zero_for_one: bool, amount_in: int) -> int:
        amount_in = int(amount_in)
        if amount_in <= 0:
            return 0
        k = f"{block}:{int(zero_for_one)}:{amount_in}"
        with self.lock:
            hit = self.cache.get(k)
        if hit is None:
            w = lambda v: format(v, "064x")
            data = ("0xaa9d21cb" + w(0x20) + w(0) + USDC.rjust(64, "0") + w(500) + w(10) + w(0)
                    + w(int(zero_for_one)) + w(amount_in) + w(0x100) + w(0))
            # The V4Quoter was deployed after the pool existed (it has no code on 3 Feb / 3 Mar 2025). A state
            # override puts its exact deployed bytecode at its own address for the call: same code, same
            # immutables, run against that block's real pool state. Harmless when the code is already there.
            body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "eth_call",
                               "params": [{"to": QUOTER, "data": data}, hex(block), {QUOTER: {"code": self.code()}}]}).encode()
            for attempt in range(12):
                try:
                    req = urllib.request.Request(RPCS[attempt % len(RPCS)], body, {"content-type": "application/json", "user-agent": "insomniac-replay"})
                    res = json.loads(urllib.request.urlopen(req, timeout=30).read())
                    if "error" in res and "revert" in json.dumps(res["error"]).lower():
                        hit = 0  # the pool cannot fill this trade at that block: proceeds 0, don't retry
                        break
                    if "error" in res:
                        raise RuntimeError(res["error"])
                    if len(res.get("result") or "") < 66:
                        raise RuntimeError("empty eth_call result (endpoint lacks that state)")
                    hit = int(res["result"][2:66], 16)
                    break
                except Exception:
                    if attempt == 11:
                        raise
                    time.sleep(min(20.0, 0.5 * 2**attempt))  # next endpoint, with a growing pause
            with self.lock:
                self.cache[k] = hit
                self.asked += 1
                if self.asked % 50 == 0:
                    QUOTES.write_text(json.dumps(self.cache, indent=0, sort_keys=True))
        return hit


QUOTE = Quoter()


class Market:
    """End-of-block pool states and helpers to find 'the block an action lands in'."""

    def __init__(self, rows):
        self.rows = rows
        self.end = {}  # block → (s, L, tick) after its last swap
        for r in rows:
            self.end[r["block"]] = (r["s"], r["L"], r["tick"])
        self.blocks = sorted(self.end)
        self.t0 = rows[0]["ts"] - 2 * (rows[0]["block"] - self.blocks[0]) if rows else 0

    def state_at_block(self, b: int):
        """Pool state at the end of block b (the last block with a swap at or before b)."""
        lo, hi = 0, len(self.blocks) - 1
        best = self.blocks[0]
        while lo <= hi:
            mid = (lo + hi) // 2
            if self.blocks[mid] <= b:
                best = self.blocks[mid]
                lo = mid + 1
            else:
                hi = mid - 1
        return self.end[best]

    @staticmethod
    def landing_block(trigger_row, latency_s: float) -> int:
        # First block whose timestamp >= trigger ts + latency (2 s blocks).
        return trigger_row["block"] + max(1, math.ceil(latency_s / 2))


# ── scenario 1: a stop-loss on ETH ──────────────────────────────────────────

def stop_loss(rows, mkt: Market, drop_bps: int, latency: float, size: float):
    first = rows[0]
    eth = size / usd(first["s"]) * 10**DEC0  # wei
    trigger_tick = first["tick"] - drop_bps  # 1 tick ≈ 1 bp; ETH is currency0, so ETH falls ⇔ tick falls
    crossings = [r for r in rows if r["tick"] <= trigger_tick]
    if not crossings:
        return None
    first_trig = crossings[0]
    attempts, after = 0, -1
    for trig in crossings:
        if trig["block"] <= after:
            continue  # still waiting for the previous attempt's RuleSkipped to re-arm the rule
        attempts += 1
        b = mkt.landing_block(trig, latency)
        s, L, _ = mkt.state_at_block(b)
        out = QUOTE(b, True, eth)  # the real pool, all its ticks, at that block
        floor = eth / 10**DEC0 * usd(s) * (1 - FEE) * (1 - SLIPPAGE_BPS / 1e4) * 10**DEC1
        impact_bps = (1 - (out / 10**DEC1) / (eth / 10**DEC0 * usd(s))) * 1e4  # vs spot, fee included
        if out >= floor:
            return {
                "triggerBlock": first_trig["block"], "triggerTs": first_trig["ts"], "triggerTx": first_trig["tx"],
                "triggerPrice": usd(s_at_tick(trigger_tick)), "fillBlock": b, "fillSpot": usd(s), "attempts": attempts,
                "proceedsUsd": out / 10**DEC1, "impactBps": impact_bps, "eth": eth / 10**DEC0, "filled": True,
            }
        after = b + RETRY_BLOCKS  # refused; see RETRY_BLOCKS
    last = rows[-1]
    return {
        "triggerBlock": first_trig["block"], "triggerTs": first_trig["ts"], "triggerTx": first_trig["tx"],
        "triggerPrice": usd(s_at_tick(trigger_tick)), "fillBlock": None, "fillSpot": None, "attempts": attempts,
        "proceedsUsd": eth / 10**DEC0 * usd(last["s"]), "impactBps": None, "eth": eth / 10**DEC0, "filled": False,
    }


# ── scenario 2: LP strategies ───────────────────────────────────────────────

class LP:
    """One liquidity position plus idle tokens, earning its share of fees while in range."""

    def __init__(self, x, y, s, half_width, tick):
        self.idle0, self.idle1 = 0.0, 0.0
        self.fees0, self.fees1 = 0.0, 0.0
        self.liq = 0.0
        self.tl = self.tu = 0
        self.open(x, y, s, tick, half_width)
        self.in_range_s = 0.0
        self.actions = []

    def open(self, x, y, s, tick, half_width):
        c = floor_spacing(tick)
        self.tl, self.tu = c - half_width, c + half_width
        sa, sb = s_at_tick(self.tl), s_at_tick(self.tu)
        self.liq = liquidity_for(x, y, s, sa, sb)
        ux, uy = amounts(self.liq, s, sa, sb)
        self.idle0 += max(0.0, x - ux)
        self.idle1 += max(0.0, y - uy)

    def close(self, s):
        x, y = amounts(self.liq, s, s_at_tick(self.tl), s_at_tick(self.tu))
        self.liq = 0.0
        return x, y

    def holdings_without_fees(self, s):
        x, y = amounts(self.liq, s, s_at_tick(self.tl), s_at_tick(self.tu)) if self.liq else (0.0, 0.0)
        return x + self.idle0, y + self.idle1

    def holdings(self, s):
        x, y = amounts(self.liq, s, s_at_tick(self.tl), s_at_tick(self.tu)) if self.liq else (0.0, 0.0)
        return x + self.idle0 + self.fees0, y + self.idle1 + self.fees1

    def accrue(self, r, prev):
        if not self.liq or not (self.tl <= prev["tick"] < self.tu):
            return
        share = self.liq / (prev["L"] + self.liq)
        token0_in = r["s"] < prev["s"]  # price fell ⇒ ETH went in
        amt_in = abs(r["a0"] if token0_in else r["a1"])
        fee = amt_in * r["fee"] / 1e6 * share
        if token0_in:
            self.fees0 += fee
        else:
            self.fees1 += fee


def split_5050(s, size):
    return size / 2 / usd(s) * 10**DEC0, size / 2 * 10**DEC1


def swap_to_ratio(x, y, s, block, tl, tu):
    """Swap held tokens to the ratio a centred range needs (InsomniacVault._openCentred and the executor's
    re-centre both do this), priced by the Quoter at `block`. The mint then uses the spot price."""
    sa, sb = s_at_tick(tl), s_at_tick(tu)
    ux, uy = amounts(1.0, s, sa, sb)
    p = usd(s)
    want0 = (ux / 10**DEC0 * p) / (ux / 10**DEC0 * p + uy / 10**DEC1)
    v = value(x, y, s)
    have0 = x / 10**DEC0 * p / v
    keep = (1 - FEE) * (1 - SLIPPAGE_BPS / 1e4)
    if have0 > want0:  # too much ETH: sell some
        sell = int((have0 - want0) * v / p * 10**DEC0)
        out = QUOTE(block, True, sell)
        if out < sell / 10**DEC0 * p * keep * 10**DEC1:
            return None  # the contract's slippage floor refuses the swap; the whole step reverts and is skipped
        return x - sell, y + out, s
    pay = int((want0 - have0) * v * 10**DEC1)
    out = QUOTE(block, False, pay)
    if out < pay / 10**DEC1 / p * keep * 10**DEC0:
        return None
    return x + out, y - pay, s


def run_lp(rows, mkt: Market, policy: str, size: float, latency: float = 1.4):
    """policy: 'passive' | 'guard' (range guard, re-centre, no swap) | 'vault' (pxLP brain + vault)."""
    first = rows[0]
    x, y = split_5050(first["s"], size)
    lp = LP(x, y, first["s"], VAULT_HALF_WIDTH, first["tick"])
    mode = "positioned"
    anchor = first["tick"]
    pending = None  # (landing block, action)
    retry_after = 0  # no new action before this block (after a refused one)
    evacuated_at = 0
    obs = []  # (ts, tick)
    prev = first
    for r in rows[1:]:
        # Time in range is counted per elapsed second, by the tick before this swap.
        if lp.liq and lp.tl <= prev["tick"] < lp.tu:
            lp.in_range_s += r["ts"] - prev["ts"]
        lp.accrue(r, prev)

        # An action whose callback has landed takes effect at the end of its block.
        if pending and r["block"] > pending[0]:
            b, action = pending
            s, L, tick = mkt.state_at_block(b)
            if action == "evacuate":
                cx, cy = lp.close(s)
                lp.idle0 += cx
                lp.idle1 += cy
                mode, evacuated_at = "evacuated", mkt.t0 + 2 * (b - mkt.blocks[0]) + 1
            else:  # rebalance / reenter / guard re-centre: atomic, so a refused swap changes nothing
                hx, hy = lp.holdings_without_fees(s)
                moved = swap_to_ratio(hx, hy, s, b, floor_spacing(tick) - VAULT_HALF_WIDTH,
                                      floor_spacing(tick) + VAULT_HALF_WIDTH)
                if moved is None:
                    action += " (refused: slippage cap)"
                    retry_after = b + RETRY_BLOCKS
                else:
                    lp.liq, lp.idle0, lp.idle1 = 0.0, 0.0, 0.0
                    hx, hy, s = moved
                    lp.open(hx, hy, s, tick, VAULT_HALF_WIDTH)
                    mode, anchor = "positioned", tick
            lp.actions.append({"action": action, "block": b, "price": usd(s)})
            pending = None

        if policy != "passive" and pending is None and r["block"] >= retry_after:
            t = r["tick"]
            if policy == "guard":
                if t <= lp.tl - 1 or t >= lp.tu:
                    pending = (mkt.landing_block(r, latency), "recentre")
            else:
                cutoff = r["ts"] - WINDOW_SECONDS
                move = max([abs(t - ot) for i, (ots, ot) in enumerate(obs) if ots >= cutoff or i == len(obs) - 1] or [0])
                if mode == "positioned":
                    if move >= BREAKER_TICKS and abs(t - anchor) >= BREAKER_TICKS:
                        pending = (mkt.landing_block(r, latency), "evacuate")
                    elif t < lp.tl or t >= lp.tu:
                        pending = (mkt.landing_block(r, latency), "rebalance")
                elif r["ts"] >= evacuated_at + CALM_SECONDS and move < BREAKER_TICKS:
                    pending = (mkt.landing_block(r, latency), "reenter")
        obs = (obs + [(r["ts"], r["tick"])])[-OBS:]
        prev = r

    last = rows[-1]
    hx, hy = lp.holdings(last["s"])
    span = last["ts"] - first["ts"]
    p = usd(last["s"])
    return {
        "policy": policy,
        "finalUsd": value(hx, hy, last["s"]),
        "feesUsd": lp.fees0 / 10**DEC0 * p + lp.fees1 / 10**DEC1,
        "timeInRangePct": 100 * lp.in_range_s / span,
        "ethShareAtEndPct": 100 * (hx / 10**DEC0 * p) / value(hx, hy, last["s"]),
        "actions": lp.actions,
    }


# ── report ──────────────────────────────────────────────────────────────────

def run_all(rows, mkt):
    """Every scenario is independent, so they run in parallel threads (the Quoter calls dominate)."""
    jobs = {}
    with ThreadPoolExecutor(max_workers=4) as ex:
        for size in SIZES:
            for drop in (300, 500):
                for lat, label in LATENCIES:
                    jobs[("stop", size, drop, lat, label)] = ex.submit(stop_loss, rows, mkt, drop, lat, size)
            for p in ("passive", "guard", "vault"):
                jobs[("lp", size, p, 1.4)] = ex.submit(run_lp, rows, mkt, p, size, 1.4)
            for p in ("guard", "vault"):
                jobs[("lp", size, p, 7.4)] = ex.submit(run_lp, rows, mkt, p, size, 7.4)
        try:
            done = {k: f.result() for k, f in jobs.items()}
        finally:
            QUOTE.save()  # keep every answer, even if a call failed
    first, last = rows[0], rows[-1]
    low = min(rows, key=lambda r: r["s"])
    runs = []
    for size in SIZES:
        eth0 = size / usd(first["s"])
        stops = []
        for drop in (300, 500):
            for lat, label in LATENCIES:
                r = done[("stop", size, drop, lat, label)]
                if r:
                    r = dict(r, dropBps=drop, latency=lat, label=label)
                    stops.append(r)
        hx, hy = split_5050(first["s"], size)
        runs.append({
            "size": size,
            "held": {"atLow": eth0 * usd(low["s"]), "atEnd": eth0 * usd(last["s"])},
            "stops": stops,
            "hodl5050End": value(hx, hy, last["s"]),
            "lp": [done[("lp", size, p, 1.4)] for p in ("passive", "guard", "vault")],
            "lpLegacy7_4s": [done[("lp", size, p, 7.4)] for p in ("guard", "vault")],
        })
    return runs


def main():
    import datetime as dt

    meta, rows = load()
    mkt = Market(rows)
    first, last = rows[0], rows[-1]
    low = min(rows, key=lambda r: r["s"])
    p0, plow, pend = usd(first["s"]), usd(low["s"]), usd(last["s"])
    runs = run_all(rows, mkt)

    res = {
        "source": {"chainId": 8453, "poolManager": meta["poolManager"], "poolId": POOL_ID, "rpc": meta["rpc"],
                   "quoter": QUOTER, "fromBlock": meta["fromBlock"], "toBlock": meta["toBlock"], "swaps": len(rows)},
        "prices": {"start": p0, "low": plow, "lowBlock": low["block"], "lowTx": low["tx"], "end": pend},
        "slippageCapBps": SLIPPAGE_BPS,
        "runs": runs,
    }
    OUT_JSON.write_text(json.dumps(res, indent=1))

    def tx(h):
        return f"[`{h[:10]}…`](https://basescan.org/tx/{h})"

    def hhmm(ts):
        return dt.datetime.fromtimestamp(ts, dt.timezone.utc).strftime("%H:%M:%S")

    def money(v):
        return f"${v:,.0f}"

    names = {"passive": "Passive LP (no protection)", "guard": "Insomniac range guard (re-centre)",
             "vault": "Insomniac pxLP vault (re-centre + crash breaker)"}
    md = [
        "# The 10 Oct 2025 crash, replayed from real Uniswap v4 swaps",
        "",
        "Generated by `python analysis/replay_crash.py` from the on-chain `Swap` events of Uniswap v4's **ETH/USDC 0.05%**"
        f" pool on **Base mainnet** (`{POOL_ID[:10]}…`: native ETH / USDC, tick spacing 10, no hook; fetched by"
        " `node analysis/fetch_crash_swaps.mjs`). These are the exact events `InsomniacReactive` subscribes to. Every trade"
        f" we make is priced by Uniswap's own V4Quoter (`{QUOTER[:10]}…`) at the block it would have landed in.",
        "",
        f"- Window: blocks {meta['fromBlock']}–{meta['toBlock']} ({hhmm(first['ts'])}–{hhmm(last['ts'])} UTC),"
        f" **{len(rows):,} swaps** in this pool.",
        f"- ETH started at **${p0:,.2f}**, hit **${plow:,.2f}** at {hhmm(low['ts'])} ({tx(low['tx'])},"
        f" {(1 - plow / p0) * 100:.1f}% down) and ended at **${pend:,.2f}**.",
        f"- Slippage cap {SLIPPAGE_BPS / 100:.0f}% (the dashboard default and the deployed vault's setting). A trade that"
        " would land below its floor is **refused** by the contract and retried on a later swap. It never fills at any price.",
        "",
    ]
    # Headlines, computed (the README quotes these; verify.mjs checks the first one).
    big = next(r for r in runs if r["size"] == 100_000)
    small = next(r for r in runs if r["size"] == 10_000)
    s3 = next(x for x in big["stops"] if x["dropBps"] == 300 and x["latency"] == 1.4)
    f5 = next(x for x in small["stops"] if x["dropBps"] == 500 and x["latency"] == 1.4)
    l5 = next(x for x in small["stops"] if x["dropBps"] == 500 and x["latency"] == 4.4)
    pas, grd, vlt = small["lp"]
    md += [
        "## Headlines",
        "",
        f"1. **Loss capped.** The −3% stop on $100,000 of ETH sold for **{money(s3['proceedsUsd'])}**. Held, the same ETH was worth"
        f" {money(big['held']['atLow'])} at the low: **{money(s3['proceedsUsd'] - big['held']['atLow'])} kept**. By the end of the"
        f" window ETH had bounced and holding was worth {money(big['held']['atEnd'])}: a stop caps the loss, it does not call the bottom.",
        f"2. **Seconds, priced on real liquidity.** At the −5% line the pool's liquidity thinned within seconds. A fill one block after"
        f" the trigger (Insomniac) cost **{f5['impactBps']:.0f} bps**; at the derived legacy-Reactive latency it cost"
        f" **{l5['impactBps']:.0f} bps**. On $10,000 that is **{money(f5['proceedsUsd'] - l5['proceedsUsd'])}** kept by speed alone.",
        f"3. **The slippage cap holds.** On $100,000 the −5% sale would have cost more than 3%, so the contract refused it"
        f" {next(x for x in big['stops'] if x['dropBps'] == 500 and x['latency'] == 1.4)['attempts']} times instead of dumping into an empty pool.",
        f"4. **Re-centring is not free in a one-way crash.** On $10,000 the range guard and the vault stayed in range"
        f" {grd['timeInRangePct']:.0f}% and {vlt['timeInRangePct']:.0f}% of the time (passive: {pas['timeInRangePct']:.0f}%) and earned"
        f" {grd['feesUsd'] / max(pas['feesUsd'], 1e-9):.1f}× and {vlt['feesUsd'] / max(pas['feesUsd'], 1e-9):.1f}× the fees, but each"
        f" re-centre during the fall swapped at crash prices, and they ended {money(pas['finalUsd'] - grd['finalUsd'])} and"
        f" {money(pas['finalUsd'] - vlt['finalUsd'])} **behind** the passive LP. We report it as measured.",
        "",
    ]
    for run in runs:
        size = run["size"]
        md += [f"## A {money(size)} position", "", "### Stop-loss on ETH", "",
               "| Stop | Who executes | First trigger | Filled in block | Attempts | Spot at fill | Cost vs spot | Proceeds |",
               "|---|---|---|---|---|---|---|---|"]
        for r in run["stops"]:
            fill = (f"{r['fillBlock']} (+{r['fillBlock'] - r['triggerBlock']})" if r["filled"] else "never (held to the end)")
            md.append(
                f"| −{r['dropBps'] / 100:.0f}% (${r['triggerPrice']:,.0f}) | {r['label']} | {tx(r['triggerTx'])} {hhmm(r['triggerTs'])}"
                f" | {fill} | {r['attempts']} | {f"${r['fillSpot']:,.2f}" if r['filled'] else '—'}"
                f" | {f"{r['impactBps']:.0f} bps" if r['filled'] else '—'} | **{money(r['proceedsUsd'])}** |"
            )
        md += ["", f"Held instead: **{money(run['held']['atLow'])}** at the low, **{money(run['held']['atEnd'])}** at the end.", ""]
        md += ["### Liquidity provider, ±3% range (the deployed vault's width)", "",
               f"Holding the same 50/50 without providing liquidity: **{money(run['hodl5050End'])}** at the end.", "",
               "| Strategy | Value at end | vs passive LP | Fees earned | Time in range | Actions (refused) | Same strategy at 7.4 s |",
               "|---|---|---|---|---|---|---|"]
        passive = run["lp"][0]
        for r in run["lp"]:
            legacy = next((x for x in run["lpLegacy7_4s"] if x["policy"] == r["policy"]), None)
            refused = sum("refused" in a["action"] for a in r["actions"])
            md.append(
                f"| {names[r['policy']]} | **{money(r['finalUsd'])}** |"
                f" {'—' if r['policy'] == 'passive' else f"{r['finalUsd'] - passive['finalUsd']:+,.0f}"}"
                f" | {money(r['feesUsd'])} | {r['timeInRangePct']:.0f}% | {len(r['actions'])} ({refused}) |"
                f" {'—' if legacy is None else money(legacy['finalUsd'])} |"
            )
        md.append("")
        for r in run["lp"]:
            if r["actions"]:
                md.append(f"<details><summary>{names[r['policy']]}: every action</summary>\n")
                md.append("| Action | Block | ETH price |\n|---|---|---|")
                md += [f"| {a['action']} | {a['block']} | ${a['price']:,.2f} |" for a in r["actions"]]
                md.append("\n</details>\n")
    md += [
        "## Method and limits",
        "",
        "- An action lands in the first block at least *L* seconds after the swap that triggered it, and is priced at the"
        " end of that block, after every swap in it. On Base mainnet's 2 s blocks, 1.4 s (our measured median loop on Base"
        " Sepolia) means the next block. The 4.4 s and 7.4 s rows are derived legacy-Reactive latencies, as in"
        " `what-a-second-buys.md`.",
        "- Every trade we make is priced by `V4Quoter.quoteExactInputSingle` with `eth_call` at its landing block: the real"
        " pool, every tick, fee included. Answers are cached in `analysis/data/base-v4/quotes.json`; delete it to re-ask the"
        " chain. Fees are earned pro rata to in-range liquidity on each swap's input while in range.",
        "- The vault and range-guard logic mirror `InsomniacVaultReactive.decide()` and the executor's re-centre: both swap to"
        " the ratio the new range needs, then mint, atomically. A refused swap leaves the old position untouched.",
        "- Not modelled: gas (cents on Base), MEV, and the effect of our trades on everyone else's. Latency is our testnet"
        " measurement, not a mainnet run.",
        "",
    ]
    OUT_MD.write_text("\n".join(md) + "\n", encoding="utf8")
    print(f"wrote {OUT_MD.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
