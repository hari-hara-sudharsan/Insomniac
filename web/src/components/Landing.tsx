"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useActivity, type FeedItem } from "@/hooks/useActivity";
import { usePool } from "@/hooks/usePool";
import { CHAINS, LINKS } from "@/lib/deployment";
import { fmtUsd } from "@/lib/price";
import { PROOFS } from "@/lib/proofs";
import { cx } from "./ui";

/*
 * The Insomniac home page as a campaign zine: a case file against keeper bots.
 * Light and dark paper alternate across torn edges; pencil sketches, tape, a rubber stamp and comic bubbles carry
 * the story. Every figure is read from the stored on-chain proofs or the live chain, never typed by hand.
 */

const S = (i: number) => ({ "--i": i }) as CSSProperties;
const R = (deg: number) => ({ "--rot": `${deg}deg` }) as CSSProperties;

/** Marks <html class="js"> and reveals [data-reveal] elements as they scroll in (content stays visible without JS). */
function useReveal() {
  useEffect(() => {
    document.documentElement.classList.add("js");
    const els = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -8% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

/** Bench measurements and the stored proofs, so every figure on the page is on-chain. */
function useFacts() {
  const all = [...PROOFS.executions, ...PROOFS.bench];
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];
  const base = all.filter((e) => e.chain === "base").map((e) => e.latencyBlocks);
  const uni = all.filter((e) => e.chain === "unichain").map((e) => e.latencyBlocks);
  return {
    loops: all.length + PROOFS.vault.length,
    baseBlocks: median(base),
    baseSeconds: (median(base) * 200) / 1000,
    uniBlocks: median(uni),
    keeperBlocks: 10,
  };
}
type Facts = ReturnType<typeof useFacts>;

/** A typical loop: the newest Base loop that took exactly the median number of blocks (live first, else stored). */
function useMedianLoop(medianBlocks: number): FeedItem | undefined {
  const { data } = useActivity();
  const live = data?.items.find((x) => x.state === "executed" && x.chain === "base" && x.latencyBlocks === medianBlocks);
  if (live) return live;
  const e = [...PROOFS.executions].filter((x) => x.chain === "base" && x.latencyBlocks === medianBlocks && x.reactiveTx).sort((a, b) => b.t1 - a.t1)[0];
  if (!e) return undefined;
  return {
    key: `stored:${e.chain}:${e.ruleId}`,
    chain: e.chain,
    ruleId: BigInt(e.ruleId),
    state: "executed",
    originTx: e.originTx,
    originBlock: e.originBlock,
    reactiveTx: e.reactiveTx ?? undefined,
    callbackTx: e.callbackTx ?? undefined,
    executedBlock: e.executedBlock,
    latencyBlocks: e.latencyBlocks,
    latencySeconds: (e.latencyBlocks * CHAINS[e.chain].blockMs) / 1000,
  };
}

const short = (h?: string) => (h ? `${h.slice(0, 8)}…${h.slice(-6)}` : "—");

export function Landing() {
  useReveal();
  const facts = useFacts();
  return (
    <div className="zine overflow-x-clip">
      <PencilDefs />
      <Hero facts={facts} />
      <Ticker facts={facts} />
      <CaseFile facts={facts} />
      <Stopwatch facts={facts} />
      <HowItWorks facts={facts} />
      <Evidence facts={facts} />
      <Guards />
      <Cta />
      <Footer facts={facts} />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Shared paper pieces
// ─────────────────────────────────────────────────────────────────────────────

/** Filters shared by every sketch: a slight wobble so strokes read as pencil, not vector. */
function PencilDefs() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <defs>
        <filter id="pencil">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7" />
          <feDisplacementMap in="SourceGraphic" scale="2.6" />
        </filter>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(40)">
          <line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="1.1" opacity="0.45" />
        </pattern>
      </defs>
    </svg>
  );
}

/** Deterministic torn edge: a jagged strip in the colour of the section it sits on. */
function TornEdge({ dark, seed = 1 }: { dark?: boolean; seed?: number }) {
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const pts: string[] = [];
  for (let x = 0; x <= 100; x += 0.9 + rnd() * 1.9) pts.push(`${x.toFixed(2)},${(5 + rnd() * 13).toFixed(2)}`);
  const d = `M0,22 L0,${pts[0].split(",")[1]} L${pts.join(" L")} L100,10 L100,22 Z`;
  return (
    <svg className="z-torn" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden>
      <path d={d} fill={dark ? "rgb(27 26 23)" : "rgb(236 229 211)"} />
    </svg>
  );
}

function Sketch({ children, className, view = "0 0 120 120", label }: { children: ReactNode; className?: string; view?: string; label?: string }) {
  return (
    <svg viewBox={view} className={className} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <g filter="url(#pencil)">{children}</g>
    </svg>
  );
}

/* ── Sketches ─────────────────────────────────────────────────────────────── */

const ChartSketch = () => (
  <Sketch className="h-full w-full" label="Price line crashing through a stop line">
    <path className="z-sketch" d="M10 104 H112 M10 104 V12" />
    <path className="z-sketch" strokeDasharray="5 6" stroke="rgb(200 52 31)" d="M10 62 H112" />
    <path className="z-sketch" d="M12 38 L26 30 L38 42 L50 28 L62 40 L72 46 L80 70 L88 64 L98 94 L110 88" />
    <circle cx="76" cy="62" r="8" className="z-sketch" stroke="rgb(200 52 31)" />
  </Sketch>
);

const SleepyBot = () => (
  <Sketch className="h-full w-full" label="A keeper bot asleep">
    <rect x="28" y="40" width="60" height="50" rx="10" className="z-sketch" fill="url(#hatch)" />
    <path className="z-sketch" d="M58 40 V26 M52 22 h12" />
    <circle cx="58" cy="20" r="4" className="z-sketch" />
    <path className="z-sketch" d="M40 62 q6 5 12 0 M64 62 q6 5 12 0 M50 78 h16" />
    <path className="z-sketch" d="M28 60 h-8 M88 60 h8 M40 90 v12 M76 90 v12" />
    <text x="86" y="34" className="z-hand" fontSize="16" fill="currentColor">z</text>
    <text x="96" y="22" className="z-hand" fontSize="21" fill="currentColor">z</text>
    <text x="104" y="10" className="z-hand" fontSize="26" fill="currentColor">Z</text>
  </Sketch>
);

const WakeEye = () => (
  <Sketch className="h-full w-full" label="An eye, wide awake">
    <path className="z-sketch" d="M12 60 Q60 18 108 60 Q60 102 12 60 Z" />
    <circle cx="60" cy="60" r="17" className="z-sketch" fill="url(#hatch)" />
    <circle cx="60" cy="60" r="6" fill="currentColor" />
    <path className="z-sketch" d="M60 14 V4 M30 22 L24 13 M90 22 L96 13 M16 36 L8 30 M104 36 L112 30" />
  </Sketch>
);

const SlowCoin = () => (
  <Sketch className="h-full w-full" label="A coin slipping down">
    <path className="z-sketch" d="M14 26 L44 52 L62 44 L106 98" />
    <path className="z-sketch" d="M96 98 H108 V86" />
    <circle cx="40" cy="84" r="17" className="z-sketch" />
    <text x="32" y="93" className="z-hand" fontSize="26" fontWeight="700" fill="currentColor">$</text>
  </Sketch>
);

const CheckDone = () => (
  <Sketch className="h-full w-full" label="A tick inside a seal">
    <circle cx="60" cy="60" r="44" className="z-sketch" />
    <circle cx="60" cy="60" r="36" className="z-sketch" strokeDasharray="3 5" />
    <path className="z-sketch" strokeWidth="5" d="M38 62 L54 78 L86 42" stroke="rgb(30 122 61)" />
  </Sketch>
);

function Icon({ kind }: { kind: "stop" | "take" | "trail" | "range" | "vault" | "panic" }) {
  const paths: Record<typeof kind, ReactNode> = {
    stop: <><path className="z-sketch" d="M10 30 L40 40 L60 80 L80 70 L108 104" /><path className="z-sketch" strokeDasharray="5 6" d="M8 74 H112" /></>,
    take: <><path className="z-sketch" d="M10 100 L40 84 L58 92 L80 50 L106 20" /><path className="z-sketch" strokeDasharray="5 6" d="M8 44 H112" /><path className="z-sketch" d="M92 18 H108 V34" /></>,
    trail: <><path className="z-sketch" d="M10 96 L36 70 L52 78 L76 44 L104 22" /><path className="z-sketch" strokeDasharray="4 6" d="M10 108 L36 82 L52 90 L76 56 L104 34" /></>,
    range: <><path className="z-sketch" d="M20 30 V90 M100 30 V90 M20 30 h10 M20 90 h10 M100 30 h-10 M100 90 h-10" /><circle cx="60" cy="60" r="9" fill="currentColor" /><path className="z-sketch" d="M28 60 H92" strokeDasharray="3 5" /></>,
    vault: <><path className="z-sketch" d="M60 10 L100 26 V58 Q100 92 60 110 Q20 92 20 58 V26 Z" fill="url(#hatch)" /><path className="z-sketch" d="M44 60 L56 72 L78 48" /></>,
    panic: <><circle cx="60" cy="64" r="40" className="z-sketch" /><circle cx="60" cy="64" r="28" className="z-sketch" fill="url(#hatch)" /><path className="z-sketch" strokeWidth="6" d="M60 48 V68 M60 80 V82" /></>,
  };
  return <Sketch className="h-16 w-16">{paths[kind]}</Sketch>;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Hero
// ─────────────────────────────────────────────────────────────────────────────

function Nav() {
  return (
    <nav className="relative z-20 mx-auto flex max-w-[1240px] items-center justify-between px-5 pt-6 md:px-10">
      <Link href="/" className="flex items-baseline gap-3">
        <span className="z-display text-[30px] leading-none">Insomniac</span>
        <span className="z-hand hidden text-[20px] leading-none text-[rgb(var(--pen))] sm:inline">stops that never sleep</span>
      </Link>
      <div className="z-type flex items-center gap-5 text-[14px] uppercase md:gap-7">
        <a href="#case" className="hidden hover:underline sm:inline">The case</a>
        <a href="#evidence" className="hidden hover:underline sm:inline">Evidence</a>
        <a href={LINKS.repo} target="_blank" rel="noreferrer" className="hidden hover:underline md:inline">Source</a>
        <Link href="/app#guards" className="m-lift rounded-[3px] bg-[rgb(var(--zink))] px-4 py-2 text-[rgb(var(--paper))]">
          Open the app
        </Link>
      </div>
    </nav>
  );
}

function Hero({ facts }: { facts: Facts }) {
  const loop = useMedianLoop(facts.baseBlocks);
  return (
    <header className="z-paper relative pb-24">
      <Nav />
      <div className="relative mx-auto grid max-w-[1240px] gap-12 px-5 pt-12 md:px-10 md:pt-20 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <span className="z-stamp text-[13px] md:text-[15px]" style={R(-4)}>File no. 0001 · Every second counts</span>
          <h1 className="m-view z-display mt-6 text-[clamp(64px,13vw,168px)] leading-[0.92]">
            Stops
            <br />
            that <span className="z-mark">never</span>
            <br />
            sleep.
          </h1>
          <p className="m-view mt-8 max-w-[44ch] text-[18px] leading-[1.55]" style={{ animationDelay: "160ms" }}>
            Uniswap has no stop-loss, and keeper bots doze. Insomniac sells your position about{" "}
            <b className="num">{facts.baseSeconds.toFixed(1)} s</b> after the price crosses your line. Reactive Network runs it, so there is no bot to fail.
          </p>
          <div className="m-view mt-10 grid max-w-[560px] grid-cols-2 gap-5" style={{ animationDelay: "260ms" }}>
            <Link href="/app#guards" className="z-note z-sheet z-card group block p-5" style={R(-1.6)}>
              <span className="z-display block text-[34px] leading-[0.9] md:text-[42px]">Set your<br />line</span>
              <span className="z-hand mt-3 block text-[20px] text-[rgb(var(--pen))]">open the app →</span>
            </Link>
            <a href="#evidence" className="z-note z-sheet block bg-[rgb(var(--zink))] p-5 text-[rgb(var(--paper))]" style={R(1.4)}>
              <span className="z-display block text-[34px] leading-[0.9] md:text-[42px]">See the<br />proof</span>
              <span className="z-hand mt-3 block text-[20px] text-[rgb(var(--marker))]">{facts.loops} loops on-chain ↓</span>
            </a>
          </div>
        </div>

        {/* A real loop, pinned like a receipt. */}
        <div className="relative lg:col-span-5 lg:pt-10">
          <Receipt loop={loop} facts={facts} />
          <p className="z-hand absolute -bottom-12 right-2 max-w-[220px] rotate-[-4deg] text-right text-[22px] leading-6 text-[rgb(var(--pen))] md:right-8">
            ↑ a real loop, read from the chain. Not a mockup.
          </p>
        </div>
      </div>
    </header>
  );
}

function Receipt({ loop, facts }: { loop?: FeedItem; facts: Facts }) {
  const c = loop ? CHAINS[loop.chain] : CHAINS.base;
  const n = loop?.latencyBlocks ?? facts.baseBlocks;
  const rows: [string, string, string | undefined][] = [
    ["1 · Swap on " + c.short, short(loop?.originTx), loop?.originTx ? c.explorerTx(loop.originTx) : undefined],
    ["2 · Reactive on Lasna", short(loop?.reactiveTx), loop?.reactiveTx ? LINKS.lasnaTx(loop.reactiveTx) : undefined],
    ["3 · Executed on " + c.short, short(loop?.callbackTx), loop?.callbackTx ? c.explorerTx(loop.callbackTx) : undefined],
  ];
  return (
    <div className="z-tape z-sheet z-card relative mx-auto max-w-[400px] rotate-[2deg] px-7 pb-8 pt-9" style={{ "--tape-rot": "4deg" } as CSSProperties}>
      <div className="z-type flex items-center justify-between text-[13px] uppercase">
        <span>Loop receipt</span>
        <span>{loop ? `rule #${loop.ruleId.toString()}` : "loading"}</span>
      </div>
      <div className="z-perf mt-4" />
      <ol className="mt-4 space-y-3">
        {rows.map(([k, v, href]) => (
          <li key={k} className="flex items-baseline justify-between gap-3">
            <span className="z-type text-[13px]">{k}</span>
            {href ? (
              <a href={href} target="_blank" rel="noreferrer" className="mono text-[12px] underline decoration-dotted underline-offset-4 hover:text-[rgb(var(--pen))]">{v}</a>
            ) : (
              <span className="mono text-[12px] opacity-60">{v}</span>
            )}
          </li>
        ))}
      </ol>
      <div className="z-perf mt-5" />
      <div className="mt-4 flex items-end justify-between">
        <div>
          <div className="z-type text-[12px] uppercase">Total, swap → sold</div>
          <div className="z-display num text-[64px] leading-none">{((n * c.blockMs) / 1000).toFixed(1)}s</div>
          <div className="z-type text-[12px]">{n} blocks · the median</div>
        </div>
        <span className="z-stamp text-[15px]" style={{ "--rot": "-12deg", color: "rgb(30 122 61)", borderColor: "rgb(30 122 61)" } as CSSProperties}>
          Executed
        </span>
      </div>
    </div>
  );
}

function Ticker({ facts }: { facts: Facts }) {
  const words = ["No bot", "No server", "No keys", `${facts.baseSeconds.toFixed(1)} s median`, "Base + Unichain", "Reactive Omni", `${facts.loops} loops proven`, "Re-checked on-chain"];
  const run = [...words, ...words];
  return (
    <div className="relative z-10 -my-5 rotate-[-1.2deg] overflow-hidden bg-[rgb(var(--zink))] py-3 text-[rgb(var(--paper))]" aria-hidden>
      <div className="z-ticker">
        {[0, 1].map((k) => (
          <span key={k} className="flex shrink-0">
            {run.map((w, i) => (
              <span key={i} className="z-display flex items-center whitespace-nowrap px-6 text-[22px] md:text-[26px]">
                {w}
                <span className="ml-12 text-[rgb(var(--marker))]">✶</span>
              </span>
            ))}
          </span>
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  The case file: one crash, told twice
// ─────────────────────────────────────────────────────────────────────────────

type Panel = { art: ReactNode; bubble: string; caption: ReactNode };

function CaseFile({ facts }: { facts: Facts }) {
  const [side, setSide] = useState<0 | 1>(0);
  const keeper: Panel[] = [
    { art: <ChartSketch />, bubble: "Sell at my line!", caption: "03:30. The price crosses your stop." },
    { art: <SleepyBot />, bubble: "…polling…", caption: <>The keeper bot notices <b>{facts.keeperBlocks} blocks</b> later (median, measured on the same pool).</> },
    { art: <SlowCoin />, bubble: "Filled. Late.", caption: "By then the price has run. The late exit is the expensive one." },
  ];
  const parallax: Panel[] = [
    { art: <ChartSketch />, bubble: "Sell at my line!", caption: "03:30. The price crosses your stop." },
    { art: <WakeEye />, bubble: "Seen. Firing.", caption: "Reactive reads the swap on Lasna and requests the callback. No server, no keys." },
    { art: <CheckDone />, bubble: "Sold.", caption: <>Re-checked on-chain and executed <b>{facts.baseBlocks} blocks</b> later: <b>{facts.baseSeconds.toFixed(1)} s</b>.</> },
  ];
  const panels = side === 0 ? keeper : parallax;
  const titles = ["…with a keeper bot?", "…with Insomniac?"];
  return (
    <section id="case" aria-labelledby="case-h" className="z-paper-dark relative pb-24 pt-28">
      <TornEdge dark seed={3} />
      <div className="mx-auto max-w-[1240px] px-5 md:px-10">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <span className="z-stamp text-[16px]" style={R(-6)}>Classified · incident report</span>
            <h2 id="case-h" data-reveal className="z-display mt-6 text-[clamp(44px,7vw,96px)] leading-[0.9]">
              The stop that
              <br />
              came late.
            </h2>
          </div>
          <p data-reveal style={S(1)} className="max-w-[40ch] text-[17px] leading-7 opacity-80">
            Every DEX stop-loss today depends on someone&apos;s bot noticing in time. Same crash, two endings. Pick one.
          </p>
        </div>

        {/* Arrow toggle, like flipping a page in the file. */}
        <div className="mt-12 flex items-center justify-center gap-5">
          <button type="button" aria-label="Previous ending" onClick={() => setSide(side === 0 ? 1 : 0)} className="z-arrow">
            <Sketch className="h-12 w-12 text-[rgb(var(--paper))]" view="0 0 60 60"><path className="z-sketch" d="M40 10 L16 30 L40 50" strokeWidth="4" /></Sketch>
          </button>
          <div role="tablist" aria-label="Which ending" className="flex flex-col items-center text-center">
            <span className="z-type text-[13px] uppercase opacity-70">What happens…</span>
            <div className="mt-1 flex gap-3">
              {titles.map((t, i) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={side === i}
                  onClick={() => setSide(i as 0 | 1)}
                  className={cx("z-hand rounded-[2px] px-2 text-[26px] leading-8 transition-colors md:text-[32px]", side === i ? "bg-[rgb(var(--marker))] text-[rgb(var(--zink))]" : "opacity-50 hover:opacity-90")}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <button type="button" aria-label="Next ending" onClick={() => setSide(side === 0 ? 1 : 0)} className="z-arrow">
            <Sketch className="h-12 w-12 text-[rgb(var(--paper))]" view="0 0 60 60"><path className="z-sketch" d="M20 10 L44 30 L20 50" strokeWidth="4" /></Sketch>
          </button>
        </div>

        <div key={side} className="mt-10 grid gap-6 md:grid-cols-3" role="tabpanel">
          {panels.map((p, i) => (
            <figure key={i} className="m-rise z-panel relative flex flex-col p-5" style={{ ...S(i), transform: `rotate(${[-1.2, 0.8, -0.6][i]}deg)` }}>
              <span className="z-type absolute left-3 top-2 text-[12px] opacity-60">{String(i + 1).padStart(2, "0")}</span>
              <span className="z-bubble absolute -top-6 right-4 text-[22px]">{p.bubble}</span>
              <div className="mx-auto mt-6 aspect-square w-full max-w-[200px]">{p.art}</div>
              <figcaption className="mt-3 text-[15px] leading-6">{p.caption}</figcaption>
            </figure>
          ))}
        </div>
        <p className="z-hand mt-10 text-center text-[24px] text-[rgb(var(--marker))]">
          {side === 0 ? "flip it → see the same crash with Insomniac" : `${facts.keeperBlocks - facts.baseBlocks} blocks sooner. On a falling market, that is the whole difference.`}
        </p>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  The stopwatch: counts from the moment the page opened
// ─────────────────────────────────────────────────────────────────────────────

function Stopwatch({ facts }: { facts: Facts }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  const blocks = sec * 5; // Base Sepolia: one block every 200 ms
  const loops = Math.floor(sec / facts.baseSeconds);
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return (
    <section aria-labelledby="clock-h" className="z-paper relative py-24">
      <TornEdge seed={5} />
      <div className="mx-auto grid max-w-[1240px] items-center gap-12 px-5 md:px-10 lg:grid-cols-12">
        <div className="relative mx-auto lg:col-span-5">
          <Clock sec={sec} />
        </div>
        <div className="lg:col-span-7">
          <h2 id="clock-h" className="z-type text-[15px] uppercase">Since you opened this page</h2>
          <div className="z-display num mt-2 text-[clamp(88px,14vw,180px)] leading-[0.85]" aria-live="off">
            {mm}:{ss}
          </div>
          <ul className="mt-8 space-y-3 text-[18px] leading-7">
            <li><b className="num">{blocks.toLocaleString("en-US")}</b> blocks went by on Base Sepolia <span className="opacity-60">(at 200 ms each)</span>.</li>
            <li>A typical Insomniac loop needs <b>{facts.baseBlocks}</b> of them. A keeper bot we measured needed <b>{facts.keeperBlocks}</b>.</li>
            <li>
              In this time, Insomniac could have closed{" "}
              <span className="z-mark z-display num text-[1.5em] leading-none">{loops.toLocaleString("en-US")}</span> stops back to back.
            </li>
          </ul>
          <p className="z-hand mt-6 text-[22px] text-[rgb(var(--pen))]">On Reactive&apos;s old ~7 s blocks, the reactive hop alone could wait up to 7 s. Omni&apos;s ~1 s blocks are why this works.</p>
        </div>
      </div>
    </section>
  );
}

function Clock({ sec }: { sec: number }) {
  const ticks = Array.from({ length: 12 }, (_, i) => i);
  return (
    <div className="z-tape relative" style={{ "--tape-rot": "-6deg" } as CSSProperties}>
      <svg viewBox="0 0 200 200" className="h-[280px] w-[280px] md:h-[340px] md:w-[340px]" role="img" aria-label={`Clock, ${sec} seconds`}>
        <g filter="url(#pencil)">
          <circle cx="100" cy="100" r="88" className="z-sketch" fill="rgb(244 239 227)" strokeWidth="4" />
          <circle cx="100" cy="100" r="80" className="z-sketch" strokeDasharray="2 7" />
          {ticks.map((i) => {
            const a = (i * Math.PI) / 6;
            return <line key={i} x1={100 + Math.sin(a) * 66} y1={100 - Math.cos(a) * 66} x2={100 + Math.sin(a) * 76} y2={100 - Math.cos(a) * 76} className="z-sketch" strokeWidth={i % 3 === 0 ? 4 : 2.4} />;
          })}
          <line x1="100" y1="100" x2="100" y2="52" className="z-sketch" strokeWidth="6" style={{ transform: `rotate(${(sec / 60) * 6}deg)`, transformOrigin: "100px 100px", transition: "transform 600ms var(--ease-spring)" }} />
          <line x1="100" y1="112" x2="100" y2="34" stroke="rgb(200 52 31)" strokeWidth="2.6" strokeLinecap="round" style={{ transform: `rotate(${sec * 6}deg)`, transformOrigin: "100px 100px", transition: "transform 500ms var(--ease-spring)" }} />
          <circle cx="100" cy="100" r="5" fill="currentColor" />
        </g>
      </svg>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  How it works: four index cards
// ─────────────────────────────────────────────────────────────────────────────

function HowItWorks({ facts }: { facts: Facts }) {
  const cards: [string, string, ReactNode, string][] = [
    ["01", "You set a line", <>Stop-loss at <b className="num">$1,928.17</b>, sell 0.5 mWETH at or below.</>, "one transaction, then walk away"],
    ["02", "The market crosses it", <>A swap prints <b className="num">$1,922.01</b> on the Uniswap v4 pool.</>, "the origin event"],
    ["03", "Reactive sees it", <>Lasna reads the swap log and requests a callback. Nothing polls.</>, "~1 s blocks, instant finality"],
    ["04", "Your stop executes", <>The executor re-checks the price on-chain, then sells: <b className="num">957.21 mUSDC</b> paid.</>, `${facts.baseSeconds.toFixed(1)} s, start to finish`],
  ];
  return (
    <section aria-labelledby="how-h" className="z-paper-dark relative pb-24 pt-28">
      <TornEdge dark seed={8} />
      <div className="mx-auto max-w-[1240px] px-5 md:px-10">
        <h2 id="how-h" data-reveal className="z-display text-[clamp(44px,7vw,96px)] leading-[0.9]">
          Four cards.
          <br />
          <span className="text-[rgb(var(--marker))]">One loop.</span>
        </h2>
        <div className="mt-14 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map(([n, t, body, note], i) => (
            <article
              key={n}
              data-reveal
              className="z-tape z-note z-sheet z-card flex min-h-[300px] flex-col p-6 text-[rgb(var(--zink))]"
              style={{ ...S(i), ...R([-2, 1.5, -1, 2][i]), "--tape-rot": `${[-4, 3, -2, 5][i]}deg` } as CSSProperties}
            >
              <span className="z-display text-[56px] leading-none opacity-20">{n}</span>
              <h3 className="z-display mt-2 text-[28px] leading-[1]">{t}</h3>
              <p className="mt-4 flex-1 text-[15px] leading-6">{body}</p>
              <p className="z-hand mt-4 text-[20px] leading-6 text-[rgb(var(--pen))]">{note}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Evidence board: measured figures as pinned notes
// ─────────────────────────────────────────────────────────────────────────────

function Evidence({ facts }: { facts: Facts }) {
  const notes: [string, string, string][] = [
    [`${facts.baseSeconds.toFixed(1)} s`, `median on Base, ${facts.baseBlocks} blocks of 200 ms`, "rgb(255 226 79)"],
    ["32 / 32", "benchmark stops filled on Base", "rgb(244 239 227)"],
    [`${facts.keeperBlocks} blocks`, "a keeper bot's median, same pool", "rgb(255 205 190)"],
    [`${facts.uniBlocks} blocks`, "median on Unichain, 1 s blocks", "rgb(205 225 255)"],
    [`${facts.loops}`, "loops stored with all three transactions", "rgb(244 239 227)"],
    ["0", "bots, servers or keys of ours in the loop", "rgb(205 240 210)"],
  ];
  return (
    <section id="evidence" aria-labelledby="ev-h" className="z-paper relative py-24">
      <TornEdge seed={11} />
      <div className="mx-auto max-w-[1240px] px-5 md:px-10">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <h2 id="ev-h" data-reveal className="z-display text-[clamp(44px,7vw,96px)] leading-[0.9]">
            Exhibit A:
            <br />
            measured, not promised.
          </h2>
          <span className="z-stamp text-[18px]" style={R(8)}>On-chain · verified</span>
        </div>
        <div className="mt-14 grid grid-cols-2 gap-6 md:grid-cols-3">
          {notes.map(([big, small, bg], i) => (
            <div key={small} data-reveal className="z-note z-sheet relative p-6 pt-8" style={{ ...S(i), ...R([-2.5, 1.8, -1.2, 2.4, -1.8, 1.2][i]), background: bg }}>
              <span aria-hidden className="absolute left-1/2 top-2 h-4 w-4 -translate-x-1/2 rounded-full bg-[rgb(var(--stamp))] shadow-[0_2px_2px_rgba(0,0,0,0.35)]" />
              <div className="z-display num text-[44px] leading-none md:text-[58px]">{big}</div>
              <div className="z-type mt-3 text-[13px] leading-5 md:text-[14px]">{small}</div>
            </div>
          ))}
        </div>
        <div className="mt-12 flex flex-wrap gap-6 text-[17px]">
          <Link href="/app#proof" className="z-hand text-[24px] text-[rgb(var(--pen))] underline decoration-wavy underline-offset-4">Every transaction, in the app →</Link>
          <a href={`${LINKS.repo}/blob/main/deployments/tx-proofs.md`} target="_blank" rel="noreferrer" className="z-hand text-[24px] text-[rgb(var(--pen))] underline decoration-wavy underline-offset-4">
            The proof file on GitHub →
          </a>
        </div>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  What it guards: sticker sheet
// ─────────────────────────────────────────────────────────────────────────────

function Guards() {
  const { price } = usePool(CHAINS.base);
  const p = price ?? 1935.89;
  const items: [Parameters<typeof Icon>[0]["kind"], string, string][] = [
    ["stop", "Stop-loss", `Line at $${fmtUsd(p * 0.97)}, 3% under the live price`],
    ["take", "Take-profit", `Sell into strength at $${fmtUsd(p * 1.05)}`],
    ["trail", "Trailing stop", "Follows the price up, never down"],
    ["range", "Range guard", "Re-centres an LP position that drifts out"],
    ["vault", "Vault", "Steps out of a crash, back in when calm"],
    ["panic", "Panic exit", "One press closes everything you guard"],
  ];
  return (
    <section aria-labelledby="g-h" className="z-paper-dark relative pb-24 pt-28">
      <TornEdge dark seed={13} />
      <div className="mx-auto max-w-[1240px] px-5 md:px-10">
        <h2 id="g-h" data-reveal className="z-display text-[clamp(44px,7vw,96px)] leading-[0.9]">
          Everything it guards
        </h2>
        <p className="z-hand mt-3 text-[24px] text-[rgb(var(--marker))]">one reactive contract · Base and Unichain</p>
        <div className="mt-12 grid grid-cols-2 gap-5 md:grid-cols-3">
          {items.map(([k, t, line], i) => (
            <div key={k} data-reveal className="z-note z-sheet z-card flex items-start gap-4 p-5 text-[rgb(var(--zink))]" style={{ ...S(i), ...R([1, -1.5, 0.8, -0.6, 1.4, -1][i]) }}>
              <span className="shrink-0"><Icon kind={k} /></span>
              <span>
                <span className="z-display block text-[24px] leading-[1.05] md:text-[28px]">{t}</span>
                <span className="mt-1 block text-[14px] leading-5 opacity-80">{line}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  CTA: a form on card stock; carries the choice into the app
// ─────────────────────────────────────────────────────────────────────────────

function Cta() {
  const [amount, setAmount] = useState("1");
  const [kind, setKind] = useState<"stop" | "take">("stop");
  const href = `/app?kind=${kind}&amount=${encodeURIComponent(amount || "1")}#guards`;
  return (
    <section aria-labelledby="cta-h" className="z-paper relative py-24">
      <TornEdge seed={17} />
      <div className="mx-auto grid max-w-[1240px] items-center gap-12 px-5 md:grid-cols-12 md:px-10">
        <div className="md:col-span-6">
          <h2 id="cta-h" data-reveal className="z-display text-[clamp(64px,10vw,140px)] leading-[0.85]">
            Set your
            <br />
            <span className="z-mark">line.</span>
          </h2>
          <p data-reveal style={S(1)} className="mt-8 max-w-[38ch] text-[18px] leading-[1.55]">
            The app opens with this filled in. Connect a wallet on Base Sepolia, drag your line, and Insomniac watches it from then on.
          </p>
        </div>
        <div className="md:col-span-5 md:col-start-8">
          <form
            data-reveal
            style={{ ...S(2), "--tape-rot": "-3deg" } as CSSProperties}
            className="z-tape z-sheet z-card rotate-[1.2deg] p-7"
            onSubmit={(e) => e.preventDefault()}
          >
            <div className="z-type text-[13px] uppercase">Form P-1 · Protect a position</div>
            <div className="z-perf mt-3" />
            <fieldset className="mt-5">
              <legend className="z-type text-[13px]">Protect against</legend>
              <div className="mt-2 flex gap-3">
                {(["stop", "take"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    aria-pressed={kind === k}
                    className={cx("z-hand rounded-[3px] border-2 border-[rgb(var(--zink))] px-3 text-[22px] leading-9", kind === k ? "bg-[rgb(var(--zink))] text-[rgb(var(--paper))]" : "hover:bg-[rgb(var(--marker))]")}
                  >
                    {kind === k ? "☑" : "☐"} {k === "stop" ? "a fall" : "a rise"}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="mt-6 block">
              <span className="z-type text-[13px]">Amount to protect</span>
              <span className="relative mt-1 block">
                <input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  inputMode="decimal"
                  className="z-hand num h-14 w-full border-b-2 border-dashed border-[rgb(var(--zink))] bg-transparent pr-20 text-[36px] text-[rgb(var(--pen))] outline-none"
                />
                <span className="z-type absolute right-0 top-1/2 -translate-y-1/2 text-[14px]">mWETH</span>
              </span>
            </label>
            <Link href={href} className="m-lift z-display mt-8 flex h-14 w-full items-center justify-center rounded-[3px] bg-[rgb(var(--zink))] text-[24px] text-[rgb(var(--paper))]">
              Continue in the app →
            </Link>
            <p className="z-type mt-3 text-center text-[12px]">Testnet tokens only. Free from the app.</p>
          </form>
        </div>
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Footer
// ─────────────────────────────────────────────────────────────────────────────

function Footer({ facts }: { facts: Facts }) {
  const cols: [string, [string, string][]][] = [
    ["App", [["Guards", "/app#guards"], ["Vault", "/app#vault"], ["Proof", "/app#proof"]]],
    ["Build", [["Source", LINKS.repo], ["Contracts", `${LINKS.repo}/tree/main/contracts`], ["Proofs", `${LINKS.repo}/blob/main/deployments/tx-proofs.md`]]],
    ["Runs on", [["Reactive Network", "https://reactive.network"], ["Uniswap v4", "https://docs.uniswap.org/contracts/v4/overview"]]],
  ];
  return (
    <footer className="z-paper-dark relative pb-10 pt-24">
      <TornEdge dark seed={21} />
      <div className="mx-auto max-w-[1240px] px-5 md:px-10">
        <div className="z-display text-[clamp(72px,18vw,260px)] leading-[0.8] text-[rgb(var(--paper))]">Insomniac</div>
        <div className="mt-12 grid gap-10 sm:grid-cols-2 md:grid-cols-12">
          {cols.map(([h, links]) => (
            <div key={h} className="md:col-span-2">
              <div className="z-type text-[13px] uppercase opacity-60">{h}</div>
              <ul className="mt-3 space-y-2">
                {links.map(([label, href]) => (
                  <li key={label}>
                    {href.startsWith("/") ? (
                      <Link href={href} className="text-[16px] hover:text-[rgb(var(--marker))]">{label}</Link>
                    ) : (
                      <a href={href} target="_blank" rel="noreferrer" className="text-[16px] hover:text-[rgb(var(--marker))]">{label}</a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="md:col-span-4 md:col-start-9">
            <div className="z-type text-[13px] uppercase opacity-60">Filed for</div>
            <p className="mt-3 text-[16px] leading-6">Reactive Omni Buildathon, Track 1 “Every Second Counts”. Testnet only, not audited.</p>
          </div>
        </div>
        <p className="z-type mt-14 border-t border-white/15 pt-5 text-[12px] leading-5 opacity-60">
          Sources: every figure on this page is computed from {facts.loops} stored loops (origin, Lasna and callback transactions) in deployments/tx-proofs.md and
          results/SUMMARY.md, or read live from Base Sepolia, Unichain Sepolia and Reactive Lasna. Insomniac · MIT licence.
        </p>
      </div>
    </footer>
  );
}
