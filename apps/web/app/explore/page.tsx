"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  Clock, Flame, TrendingUp, CheckCircle2, Zap,
  ArrowUpRight, RefreshCw, Activity, ExternalLink, ChevronRight,
} from "lucide-react";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Prediction {
  id: string;
  mint: string;
  name: string;
  symbol: string;
  trigger: string;
  score: number;
  label: string;
  mcapSol: number | null;
  mcapUsd: number | null;
  elapsedSeconds: number | null;
  graduated: boolean;
  createdAt: string;
  updatedAt: string;
  sentimentScore: number | null;
  socialMentions: number | null;
}

// ─── Tabs Config ──────────────────────────────────────────────────────────────

const TABS = [
  { id: "time_1m",   label: "1 min",    icon: Zap,         color: "text-violet-400" },
  { id: "time_5m",   label: "5 min",    icon: Clock,       color: "text-blue-400" },
  { id: "time_15m",  label: "15 min",   icon: Activity,    color: "text-cyan-400" },
  { id: "sol_50",    label: "50 SOL",   icon: TrendingUp,  color: "text-indigo-400" },
  { id: "sol_100",   label: "100 SOL",  icon: TrendingUp,  color: "text-purple-400" },
  { id: "sol_250",   label: "250 SOL",  icon: TrendingUp,  color: "text-pink-400" },
  { id: "trending",  label: "Trending", icon: Flame,       color: "text-orange-400" },
  { id: "graduated", label: "Grad 🎓",  icon: CheckCircle2, color: "text-emerald-400" },
] as const;

type TabId = (typeof TABS)[number]["id"];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function scoreColor(score: number): string {
  if (score >= 0.9) return "text-emerald-400";
  if (score >= 0.7) return "text-yellow-400";
  if (score >= 0.5) return "text-orange-400";
  return "text-red-400";
}

function scoreBg(score: number): string {
  if (score >= 0.9) return "bg-emerald-500/15 border-emerald-500/30";
  if (score >= 0.7) return "bg-yellow-500/15 border-yellow-500/30";
  if (score >= 0.5) return "bg-orange-500/15 border-orange-500/30";
  return "bg-red-500/15 border-red-500/30";
}

function labelBadge(label: string) {
  const map: Record<string, string> = {
    strong_buy: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
    watch:      "bg-yellow-500/20  text-yellow-300  border-yellow-500/30",
    avoid:      "bg-red-500/20     text-red-300     border-red-500/30",
  };
  return map[label] ?? "bg-muted text-muted-foreground border-border";
}

function fmtMcap(usd: number | null): string {
  if (!usd) return "—";
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`;
  if (usd >= 1_000)     return `$${(usd / 1_000).toFixed(1)}K`;
  return `$${usd.toFixed(0)}`;
}

function fmtElapsed(secs: number | null): string {
  if (!secs) return "—";
  if (secs < 60)    return `${Math.round(secs)}s`;
  if (secs < 3_600) return `${Math.round(secs / 60)}m`;
  return `${(secs / 3_600).toFixed(1)}h`;
}

function fmtAge(isoStr: string): string {
  const diff = Date.now() - new Date(isoStr).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60)    return `${s}s ago`;
  if (s < 3_600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3_600)}h ago`;
}

function pumpFunUrl(mint: string) {
  return `https://pump.fun/${mint}`;
}

// ─── Score Gauge ──────────────────────────────────────────────────────────────

function ScoreGauge({ score }: { score: number }) {
  const pct = Math.round(score * 100);
  const radius  = 24;
  const stroke  = 4;
  const norm    = radius - stroke / 2;
  const circ    = 2 * Math.PI * norm;
  const dash    = (pct / 100) * circ;

  const colorClass = score >= 0.9 ? "#10b981" : score >= 0.7 ? "#eab308" : score >= 0.5 ? "#f97316" : "#ef4444";

  return (
    <div className="relative flex items-center justify-center w-14 h-14">
      <svg width="56" height="56" className="-rotate-90">
        <circle cx="28" cy="28" r={norm} fill="none" stroke="currentColor"
          strokeWidth={stroke} className="text-border" />
        <circle cx="28" cy="28" r={norm} fill="none"
          stroke={colorClass} strokeWidth={stroke}
          strokeDasharray={`${dash} ${circ - dash}`}
          strokeLinecap="round"
          style={{ transition: "stroke-dasharray 0.5s ease" }} />
      </svg>
      <span className={cn("absolute text-xs font-bold font-mono", scoreColor(score))}>
        {pct}
      </span>
    </div>
  );
}

// ─── Token Row ────────────────────────────────────────────────────────────────

function TokenRow({ p, rank }: { p: Prediction; rank: number }) {
  const [expanded, setExpanded] = useState(false);
  const router = useRouter();

  return (
    <>
      <tr
        onClick={() => setExpanded((v) => !v)}
        className={cn(
          "border-b border-border/50 cursor-pointer transition-colors duration-150",
          "hover:bg-muted/40 active:bg-muted/60",
          expanded && "bg-muted/30"
        )}
      >
        {/* Rank */}
        <td className="px-4 py-3 text-muted-foreground text-sm font-mono w-10">
          {rank}
        </td>

        {/* Token */}
        <td className="px-4 py-3">
          <div className="flex flex-col">
            <span className="font-semibold text-sm leading-tight">
              {p.symbol || "???"}{" "}
              <span className="text-muted-foreground font-normal text-xs">{p.name}</span>
            </span>
            <span className="text-xs text-muted-foreground font-mono mt-0.5">
              {p.mint.slice(0, 6)}...{p.mint.slice(-4)}
            </span>
          </div>
        </td>

        {/* Score gauge */}
        <td className="px-4 py-3">
          <ScoreGauge score={p.score} />
        </td>

        {/* Label badge */}
        <td className="px-4 py-3">
          <span className={cn(
            "inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border",
            labelBadge(p.label)
          )}>
            {p.label === "strong_buy" ? "🟢 Strong Buy" :
             p.label === "watch"      ? "🟡 Watch"      :
             p.label === "avoid"      ? "🔴 Avoid"      : p.label}
          </span>
        </td>

        {/* Market Cap */}
        <td className="px-4 py-3 text-sm font-mono">
          {fmtMcap(p.mcapUsd)}
        </td>

        {/* Elapsed */}
        <td className="px-4 py-3 text-sm text-muted-foreground">
          {fmtElapsed(p.elapsedSeconds)}
        </td>

        {/* Trigger */}
        <td className="px-4 py-3">
          <span className="text-xs font-mono bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
            {p.trigger}
          </span>
        </td>

        {/* Updated */}
        <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
          {fmtAge(p.updatedAt)}
        </td>

        {/* External link */}
        <td className="px-4 py-3">
          <a
            href={pumpFunUrl(p.mint)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            pump.fun <ExternalLink className="w-3 h-3" />
          </a>
        </td>
      </tr>

      {/* Expanded row */}
      {expanded && (
        <tr className="bg-muted/20 border-b border-border/50">
          <td colSpan={9} className="px-6 py-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <Stat label="SOL Mcap"    value={p.mcapSol ? `${p.mcapSol.toFixed(1)} SOL` : "—"} />
              <Stat label="USD Mcap"    value={fmtMcap(p.mcapUsd)} />
              <Stat label="Elapsed"     value={fmtElapsed(p.elapsedSeconds)} />
              <Stat label="Graduated"   value={p.graduated ? "✅ Yes" : "❌ No"} />
              {p.sentimentScore != null && (
                <Stat label="Sentiment" value={p.sentimentScore.toFixed(2)} />
              )}
              {p.socialMentions != null && (
                <Stat label="Mentions"  value={String(p.socialMentions)} />
              )}
              <div className="col-span-2 sm:col-span-4 flex flex-wrap items-center gap-3">
                <a
                  href={pumpFunUrl(p.mint)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline mt-1"
                >
                  View on pump.fun <ArrowUpRight className="w-3.5 h-3.5" />
                </a>
                <button
                  onClick={(e) => { e.stopPropagation(); router.push(`/token/${p.mint}`); }}
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-primary/10 text-primary border border-primary/25 hover:bg-primary/20 transition-colors mt-1 font-medium"
                >
                  View Details <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground mb-0.5">{label}</p>
      <p className="font-mono text-sm font-medium">{value}</p>
    </div>
  );
}

// ─── Empty State ──────────────────────────────────────────────────────────────

function EmptyState({ tab }: { tab: TabId }) {
  const messages: Partial<Record<TabId, string>> = {
    time_1m:   "Waiting for 1-minute snapshots from live stream...",
    time_5m:   "Waiting for 5-minute snapshots from live stream...",
    time_15m:  "Waiting for 15-minute snapshots from live stream...",
    sol_50:    "Waiting for 50 SOL mcap snapshots from live stream...",
    sol_100:   "Waiting for 100 SOL mcap snapshots from live stream...",
    sol_250:   "Waiting for 250 SOL mcap snapshots from live stream...",
    trending:  "No high-scoring tokens in the last 30 minutes yet.",
    graduated: "No graduated tokens captured yet.",
  };
  return (
    <tr>
      <td colSpan={9} className="py-24 text-center text-muted-foreground text-sm">
        <Activity className="w-8 h-8 mx-auto mb-3 opacity-30" />
        {messages[tab] ?? "No data yet."}
      </td>
    </tr>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function ExplorePage() {
  const [activeTab, setActiveTab] = useState<TabId>("time_15m");
  const [rows, setRows]           = useState<Prediction[]>([]);
  const [loading, setLoading]     = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());
  const [autoRefresh, setAutoRefresh] = useState(true);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchData = useCallback(async (tab: TabId) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/predictions?tab=${tab}&limit=50`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setRows(data);
        setLastRefresh(new Date());
      }
    } catch (_) {
      // silently handle network errors
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch on tab change
  useEffect(() => {
    fetchData(activeTab);
  }, [activeTab, fetchData]);

  // Auto-refresh every 8 seconds
  useEffect(() => {
    if (!autoRefresh) {
      if (intervalRef.current) clearInterval(intervalRef.current);
      return;
    }
    intervalRef.current = setInterval(() => fetchData(activeTab), 8_000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [autoRefresh, activeTab, fetchData]);

  const tabCfg = TABS.find((t) => t.id === activeTab)!;
  const TabIcon = tabCfg.icon;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* ── Header ── */}
      <div className="shrink-0 px-6 pt-5 pb-4 border-b border-border/60">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-primary" />
              Explore Tokens
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live ML predictions — updated every 8 seconds
            </p>
          </div>

          <div className="flex items-center gap-3">
            {/* Live indicator */}
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn(
                "w-2 h-2 rounded-full",
                autoRefresh ? "bg-emerald-400 animate-pulse" : "bg-muted-foreground"
              )} />
              {autoRefresh ? "Live" : "Paused"}
            </div>

            {/* Manual refresh */}
            <button
              onClick={() => fetchData(activeTab)}
              className="p-1.5 rounded-md hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
              title="Refresh now"
            >
              <RefreshCw className={cn("w-4 h-4", loading && "animate-spin")} />
            </button>

            {/* Auto-refresh toggle */}
            <button
              onClick={() => setAutoRefresh((v) => !v)}
              className={cn(
                "text-xs px-3 py-1.5 rounded-md border transition-colors",
                autoRefresh
                  ? "border-primary/50 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted"
              )}
            >
              {autoRefresh ? "Auto On" : "Auto Off"}
            </button>
          </div>
        </div>

        {/* ── Tabs ── */}
        <div className="flex gap-1 mt-4 overflow-x-auto pb-1 scrollbar-none">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all duration-150",
                  active
                    ? "bg-muted text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                )}
              >
                <Icon className={cn("w-3.5 h-3.5", active && tab.color)} />
                {tab.label}
                {active && rows.length > 0 && (
                  <span className="ml-1 text-xs bg-primary/15 text-primary px-1.5 py-0.5 rounded-full">
                    {rows.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Table ── */}
      <div className="flex-1 overflow-auto">
        <table className="w-full text-sm min-w-[800px]">
          <thead className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border/60">
            <tr>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground w-10">#</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Token</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Score</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Signal</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Mcap</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Age</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Trigger</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Updated</th>
              <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">Link</th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              /* Skeleton rows */
              Array.from({ length: 8 }).map((_, i) => (
                <tr key={i} className="border-b border-border/50">
                  {Array.from({ length: 9 }).map((_, j) => (
                    <td key={j} className="px-4 py-3">
                      <div className="h-4 bg-muted rounded animate-pulse"
                        style={{ width: `${40 + Math.random() * 50}%` }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <EmptyState tab={activeTab} />
            ) : (
              rows.map((p, i) => (
                <TokenRow key={`${p.mint}-${p.trigger}`} p={p} rank={i + 1} />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* ── Footer ── */}
      <div className="shrink-0 px-6 py-2 border-t border-border/60 flex items-center justify-between">
        <p className="text-xs text-muted-foreground">
          {rows.length} token{rows.length !== 1 ? "s" : ""} •{" "}
          <TabIcon className="inline w-3 h-3 mr-0.5" />
          {tabCfg.label}
        </p>
        <p className="text-xs text-muted-foreground">
          Last updated {lastRefresh.toLocaleTimeString()}
        </p>
      </div>
    </div>
  );
}
