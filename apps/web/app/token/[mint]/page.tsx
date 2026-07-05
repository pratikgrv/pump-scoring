"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  ArrowLeft,
  ExternalLink,
  RefreshCw,
  TrendingUp,
  CheckCircle2,
  XCircle,
  AlertCircle,
  BarChart2,
  Users,
  Zap,
  Activity,
  Wallet,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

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
  solPriceUsd: number | null;
  elapsedSeconds: number | null;
  graduated: boolean;
  features: Record<string, number> | null;
  createdAt: string;
  updatedAt: string;
  sentimentScore: number | null;
  socialMentions: number | null;
}

interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  time: number;
}

// ─── Trigger ordering ─────────────────────────────────────────────────────────

const TRIGGER_ORDER = [
  "time_1m",
  "time_5m",
  "time_15m",
  "sol_50",
  "sol_100",
  "sol_150",
  "sol_200",
  "sol_250",
  "sol_300",
  "sol_350",
  "sol_400",
  "migration",
  "sol_post_500",
  "sol_post_1000",
  "sol_post_2500",
  "sol_post_5000",
  "time_1h_post",
];

function triggerLabel(t: string): string {
  const map: Record<string, string> = {
    time_1m: "1m",
    time_5m: "5m",
    time_15m: "15m",
    sol_50: "50◎",
    sol_100: "100◎",
    sol_150: "150◎",
    sol_200: "200◎",
    sol_250: "250◎",
    sol_300: "300◎",
    sol_350: "350◎",
    sol_400: "400◎",
    migration: "Grad",
    sol_post_500: "500◎↑",
    sol_post_1000: "1K◎↑",
    sol_post_2500: "2.5K◎↑",
    sol_post_5000: "5K◎↑",
    time_1h_post: "1h↑",
  };
  return map[t] ?? t;
}

// ─── Color helpers ────────────────────────────────────────────────────────────

function scoreColor(score: number): string {
  if (score >= 0.9) return "text-emerald-400";
  if (score >= 0.7) return "text-yellow-400";
  if (score >= 0.5) return "text-orange-400";
  return "text-red-400";
}

function scoreHex(score: number): string {
  if (score >= 0.9) return "#10b981";
  if (score >= 0.7) return "#eab308";
  if (score >= 0.5) return "#f97316";
  return "#ef4444";
}

function labelBadgeClass(label: string): string {
  const map: Record<string, string> = {
    strong_buy: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
    watch: "bg-yellow-500/20  text-yellow-300  border-yellow-500/30",
    avoid: "bg-red-500/20     text-red-300     border-red-500/30",
  };
  return map[label] ?? "bg-muted text-muted-foreground border-border";
}

function labelText(label: string): string {
  if (label === "strong_buy") return "🟢 Strong Buy";
  if (label === "watch") return "🟡 Watch";
  if (label === "avoid") return "🔴 Avoid";
  return label;
}

// ─── Format helpers ───────────────────────────────────────────────────────────

function fmtMcap(usd: number | null): string {
  if (!usd) return "—";
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`;
  if (usd >= 1_000) return `$${(usd / 1_000).toFixed(1)}K`;
  return `$${usd.toFixed(0)}`;
}

function fmtElapsed(secs: number | null): string {
  if (!secs) return "—";
  if (secs < 60) return `${Math.round(secs)}s`;
  if (secs < 3_600) return `${Math.round(secs / 60)}m`;
  return `${(secs / 3_600).toFixed(1)}h`;
}

function shortMint(mint: string): string {
  return `${mint.slice(0, 6)}...${mint.slice(-4)}`;
}

function fmtTime(isoStr: string): string {
  return new Date(isoStr).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ─── Score Gauge (large version) ─────────────────────────────────────────────

function ScoreGaugeLarge({ score }: { score: number }) {
  const pct = Math.round(score * 100);
  const radius = 44;
  const stroke = 6;
  const norm = radius - stroke / 2;
  const circ = 2 * Math.PI * norm;
  const dash = (pct / 100) * circ;

  return (
    <div className="relative flex items-center justify-center w-24 h-24">
      <svg width="96" height="96" className="-rotate-90">
        <circle
          cx="48"
          cy="48"
          r={norm}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-border"
        />
        <circle
          cx="48"
          cy="48"
          r={norm}
          fill="none"
          stroke={scoreHex(score)}
          strokeWidth={stroke}
          strokeDasharray={`${dash} ${circ - dash}`}
          strokeLinecap="round"
          style={{ transition: "stroke-dasharray 0.6s ease" }}
        />
      </svg>
      <div className="absolute text-center">
        <span
          className={cn("text-2xl font-bold font-mono", scoreColor(score))}
        >
          {pct}
        </span>
        <span className="block text-[10px] text-muted-foreground font-mono">
          /100
        </span>
      </div>
    </div>
  );
}

// ─── Score Timeline ───────────────────────────────────────────────────────────

function ScoreTimeline({ snapshots }: { snapshots: Prediction[] }) {
  const fired = new Map(snapshots.map((s) => [s.trigger, s]));

  // Build display list: known triggers ordered, plus any unknown extras
  const knownFired = new Set(TRIGGER_ORDER);
  const extraTriggers = snapshots
    .map((s) => s.trigger)
    .filter((t) => !knownFired.has(t));
  const displayTriggers = [...TRIGGER_ORDER, ...extraTriggers];

  // Find which triggers actually appear in data (for showing the line only up to last fired)
  const lastFiredIdx = displayTriggers.reduce(
    (max, t, i) => (fired.has(t) ? i : max),
    -1,
  );

  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex items-center gap-0 min-w-max px-4">
        {displayTriggers.map((trigger, idx) => {
          const snap = fired.get(trigger);
          const isFired = !!snap;
          const isLast = idx === lastFiredIdx;
          const showLine = idx < displayTriggers.length - 1;

          const dotColor = isFired ? scoreHex(snap!.score) : undefined;

          return (
            <div key={trigger} className="flex items-center">
              {/* Dot + label */}
              <div className="flex flex-col items-center gap-1.5 group relative">
                {/* Score label above */}
                <div className="h-5 flex items-end justify-center">
                  {isFired && (
                    <span
                      className="text-[10px] font-mono font-semibold"
                      style={{ color: dotColor }}
                    >
                      {Math.round(snap!.score * 100)}
                    </span>
                  )}
                </div>

                {/* Dot */}
                <div
                  className={cn(
                    "w-3 h-3 rounded-full border-2 transition-all duration-200",
                    isFired
                      ? "shadow-[0_0_8px_2px_currentColor]"
                      : "border-border bg-background opacity-30",
                  )}
                  style={
                    isFired
                      ? {
                          backgroundColor: dotColor,
                          borderColor: dotColor,
                          color: dotColor,
                        }
                      : undefined
                  }
                />

                {/* Trigger name below */}
                <span
                  className={cn(
                    "text-[9px] font-mono whitespace-nowrap",
                    isFired ? "text-foreground" : "text-muted-foreground/40",
                  )}
                >
                  {triggerLabel(trigger)}
                </span>

                {/* Tooltip on hover */}
                {isFired && (
                  <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-10 hidden group-hover:flex flex-col items-center pointer-events-none">
                    <div className="bg-popover border border-border rounded-lg px-3 py-2 text-xs shadow-xl whitespace-nowrap">
                      <p className="font-semibold text-foreground">
                        {trigger}
                      </p>
                      <p className={cn("font-mono", scoreColor(snap!.score))}>
                        Score: {Math.round(snap!.score * 100)}/100
                      </p>
                      <p className="text-muted-foreground">
                        {fmtMcap(snap!.mcapUsd)}
                      </p>
                      <p className="text-muted-foreground">
                        {fmtTime(snap!.updatedAt)}
                      </p>
                    </div>
                    <div className="w-2 h-2 bg-popover border-b border-r border-border rotate-45 -mt-1" />
                  </div>
                )}
              </div>

              {/* Connecting line */}
              {showLine && (
                <div
                  className={cn(
                    "h-px w-8 flex-shrink-0 transition-colors",
                    idx < lastFiredIdx
                      ? "bg-primary/40"
                      : "bg-border/30",
                  )}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Price Chart ──────────────────────────────────────────────────────────────

function PriceChart({ mint }: { mint: string }) {
  const [candles, setCandles] = useState<Candle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    async function fetchCandles() {
      setLoading(true);
      setError(false);
      try {
        const res = await fetch(
          `/api/candles?tokenAddress=${mint}&interval=15m&limit=100`,
        );
        if (!res.ok) throw new Error("Failed");
        const data = await res.json();
        // data might be array directly or nested under a key
        const arr = Array.isArray(data)
          ? data
          : Array.isArray(data?.candles)
            ? data.candles
            : [];
        setCandles(arr);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    }
    fetchCandles();
  }, [mint]);

  const chartData = candles.map((c) => ({
    time: new Date(c.time * 1000).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    }),
    close: c.close,
    high: c.high,
    low: c.low,
    volume: c.volume,
  }));

  if (loading) {
    return (
      <div className="flex flex-col gap-3">
        <div className="h-4 bg-muted rounded animate-pulse w-1/3" />
        <div className="h-[280px] bg-muted/50 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || candles.length === 0) {
    return (
      <div className="h-[280px] flex flex-col items-center justify-center rounded-xl border border-border/50 bg-muted/20">
        <BarChart2 className="w-10 h-10 text-muted-foreground/30 mb-3" />
        <p className="text-sm text-muted-foreground">No chart data available</p>
        <p className="text-xs text-muted-foreground/60 mt-1">
          Price history may not yet be indexed
        </p>
      </div>
    );
  }

  const minPrice = Math.min(...chartData.map((d) => d.low)) * 0.99;
  const maxPrice = Math.max(...chartData.map((d) => d.high)) * 1.01;

  return (
    <ResponsiveContainer width="100%" height={280}>
      <AreaChart
        data={chartData}
        margin={{ top: 4, right: 8, left: 0, bottom: 0 }}
      >
        <defs>
          <linearGradient id="priceGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
        <XAxis
          dataKey="time"
          tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
        />
        <YAxis
          domain={[minPrice, maxPrice]}
          tick={{ fontSize: 9, fill: "var(--muted-foreground)" }}
          tickLine={false}
          axisLine={false}
          tickFormatter={(v: number) =>
            v >= 1 ? `$${v.toFixed(2)}` : `$${v.toFixed(6)}`
          }
          width={72}
        />
        <Tooltip
          contentStyle={{
            background: "var(--popover)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            fontSize: "11px",
            color: "var(--popover-foreground)",
          }}
          formatter={(value) => {
            const num = Number(value ?? 0);
            return [num >= 1 ? `$${num.toFixed(4)}` : `$${num.toFixed(8)}`, "Price"];
          }}
        />
        <Area
          type="monotone"
          dataKey="close"
          stroke="#10b981"
          strokeWidth={2}
          fill="url(#priceGrad)"
          dot={false}
          activeDot={{ r: 3, fill: "#10b981" }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ─── Feature Breakdown ────────────────────────────────────────────────────────

interface FeatureDef {
  key: string;
  label: string;
  max: number;
  good: "high" | "low" | "neutral";
  format?: (v: number) => string;
}

const FEATURE_GROUPS: {
  id: string;
  label: string;
  icon: React.ElementType;
  features: FeatureDef[];
}[] = [
  {
    id: "market",
    label: "Market Context",
    icon: TrendingUp,
    features: [
      {
        key: "init_mcap_sol",
        label: "Init Mcap (SOL)",
        max: 100,
        good: "neutral",
        format: (v) => `${v.toFixed(1)} ◎`,
      },
      {
        key: "current_mcap_sol",
        label: "Current Mcap (SOL)",
        max: 500,
        good: "high",
        format: (v) => `${v.toFixed(1)} ◎`,
      },
      {
        key: "virtual_sol_in_pool",
        label: "Virtual SOL in Pool",
        max: 115,
        good: "high",
        format: (v) => `${v.toFixed(2)} ◎`,
      },
      {
        key: "init_creator_buy_pct",
        label: "Creator Buy %",
        max: 0.3,
        good: "low",
        format: (v) => `${(v * 100).toFixed(2)}%`,
      },
      {
        key: "elapsed_seconds",
        label: "Age at Snapshot",
        max: 900,
        good: "neutral",
        format: (v) => fmtElapsed(v),
      },
    ],
  },
  {
    id: "holders",
    label: "Holder Concentration",
    icon: Users,
    features: [
      {
        key: "top_1_holder_pct",
        label: "Top 1 Holder",
        max: 1,
        good: "low",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "top_5_holder_pct",
        label: "Top 5 Holders",
        max: 1,
        good: "low",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "top_10_holder_pct",
        label: "Top 10 Holders",
        max: 1,
        good: "low",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "top_20_holder_pct",
        label: "Top 20 Holders",
        max: 1,
        good: "low",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
    ],
  },
  {
    id: "bundles",
    label: "Bundle / Early Buyers",
    icon: Zap,
    features: [
      {
        key: "total_bundled_pct",
        label: "Total Bundled %",
        max: 0.5,
        good: "low",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "num_bundled_buyers",
        label: "# Bundled Buyers",
        max: 20,
        good: "low",
        format: (v) => v.toFixed(0),
      },
      {
        key: "bundled_still_holding_pct",
        label: "Bundled Still Holding",
        max: 0.5,
        good: "low",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "non_bundled_still_holding_pct",
        label: "Non-Bundled Holding",
        max: 1,
        good: "high",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "bundled_transferred_out_pct",
        label: "Bundled Transferred Out",
        max: 0.5,
        good: "low",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "first_70_completed",
        label: "First 70 Complete",
        max: 1,
        good: "high",
        format: (v) => (v >= 1 ? "Yes" : "No"),
      },
    ],
  },
  {
    id: "trading",
    label: "Trading Activity",
    icon: Activity,
    features: [
      {
        key: "total_buys",
        label: "Total Buys",
        max: 500,
        good: "high",
        format: (v) => v.toFixed(0),
      },
      {
        key: "total_sells",
        label: "Total Sells",
        max: 200,
        good: "neutral",
        format: (v) => v.toFixed(0),
      },
      {
        key: "total_trades",
        label: "Total Trades",
        max: 700,
        good: "high",
        format: (v) => v.toFixed(0),
      },
      {
        key: "buy_volume_sol",
        label: "Buy Volume (SOL)",
        max: 500,
        good: "high",
        format: (v) => `${v.toFixed(1)} ◎`,
      },
      {
        key: "sell_volume_sol",
        label: "Sell Volume (SOL)",
        max: 200,
        good: "low",
        format: (v) => `${v.toFixed(1)} ◎`,
      },
      {
        key: "buy_vol_to_sell_vol_ratio",
        label: "Buy/Sell Vol Ratio",
        max: 10,
        good: "high",
        format: (v) => v.toFixed(2),
      },
      {
        key: "avg_trade_size_sol",
        label: "Avg Trade Size",
        max: 5,
        good: "high",
        format: (v) => `${v.toFixed(3)} ◎`,
      },
      {
        key: "unique_wallets_trading",
        label: "Unique Wallets",
        max: 200,
        good: "high",
        format: (v) => v.toFixed(0),
      },
      {
        key: "total_transfers",
        label: "Total Transfers",
        max: 50,
        good: "low",
        format: (v) => v.toFixed(0),
      },
    ],
  },
  {
    id: "reputation",
    label: "Wallet Reputation",
    icon: Wallet,
    features: [
      {
        key: "top_holders_avg_win_rate",
        label: "Top Holders Win Rate",
        max: 1,
        good: "high",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "top_holders_total_pnl_sol",
        label: "Top Holders PnL (SOL)",
        max: 500,
        good: "high",
        format: (v) => `${v.toFixed(1)} ◎`,
      },
      {
        key: "num_smart_money_holders",
        label: "# Smart Money Holders",
        max: 10,
        good: "high",
        format: (v) => v.toFixed(0),
      },
      {
        key: "num_toxic_sniper_holders",
        label: "# Toxic Sniper Holders",
        max: 10,
        good: "low",
        format: (v) => v.toFixed(0),
      },
      {
        key: "first_70_avg_win_rate",
        label: "Early Buyers Win Rate",
        max: 1,
        good: "high",
        format: (v) => `${(v * 100).toFixed(1)}%`,
      },
      {
        key: "first_70_total_pnl_sol",
        label: "Early Buyers PnL (SOL)",
        max: 500,
        good: "high",
        format: (v) => `${v.toFixed(1)} ◎`,
      },
      {
        key: "num_smart_money_buyers",
        label: "# Smart Money Buyers",
        max: 10,
        good: "high",
        format: (v) => v.toFixed(0),
      },
      {
        key: "num_toxic_sniper_buyers",
        label: "# Toxic Sniper Buyers",
        max: 10,
        good: "low",
        format: (v) => v.toFixed(0),
      },
    ],
  },
];

function FeatureBar({
  feature,
  value,
}: {
  feature: FeatureDef;
  value: number | undefined;
}) {
  if (value === undefined || value === null) {
    return (
      <div className="flex items-center justify-between py-1.5 border-b border-border/30 last:border-0">
        <span className="text-xs text-muted-foreground">{feature.label}</span>
        <span className="text-xs font-mono text-muted-foreground/50">—</span>
      </div>
    );
  }

  const pct = Math.min(Math.max((value / feature.max) * 100, 0), 100);
  const displayVal = feature.format ? feature.format(value) : value.toFixed(4);

  // Determine bar color based on "good" direction
  let barColor: string;
  if (feature.good === "neutral") {
    barColor = "bg-blue-500/60";
  } else if (feature.good === "high") {
    // More = greener
    if (pct >= 70) barColor = "bg-emerald-500/70";
    else if (pct >= 40) barColor = "bg-yellow-500/60";
    else barColor = "bg-red-500/50";
  } else {
    // low = less is better
    if (pct <= 20) barColor = "bg-emerald-500/70";
    else if (pct <= 50) barColor = "bg-yellow-500/60";
    else barColor = "bg-red-500/60";
  }

  return (
    <div className="py-1.5 border-b border-border/30 last:border-0">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-muted-foreground">{feature.label}</span>
        <span className="text-xs font-mono text-foreground">{displayVal}</span>
      </div>
      <div className="h-1 bg-muted rounded-full overflow-hidden">
        <div
          className={cn("h-full rounded-full transition-all duration-500", barColor)}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function FeatureBreakdown({
  features,
}: {
  features: Record<string, number> | null;
}) {
  if (!features) {
    return (
      <div className="flex flex-col items-center justify-center h-48 text-muted-foreground">
        <AlertCircle className="w-8 h-8 mb-2 opacity-30" />
        <p className="text-sm">No feature data for this snapshot</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {FEATURE_GROUPS.map((group) => {
        const Icon = group.icon;
        const hasData = group.features.some(
          (f) => features[f.key] !== undefined,
        );
        if (!hasData) return null;

        return (
          <div key={group.id}>
            <div className="flex items-center gap-2 mb-2">
              <Icon className="w-3.5 h-3.5 text-primary" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {group.label}
              </h3>
            </div>
            <div className="rounded-lg border border-border/50 bg-muted/10 px-3 py-1">
              {group.features.map((f) => (
                <FeatureBar key={f.key} feature={f} value={features[f.key]} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div className={cn("animate-pulse bg-muted rounded-lg", className)} />
  );
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-6 p-6 max-w-7xl mx-auto">
      <SkeletonBlock className="h-8 w-32" />
      <div className="flex gap-6 items-start">
        <SkeletonBlock className="w-24 h-24 rounded-full" />
        <div className="flex flex-col gap-3 flex-1">
          <SkeletonBlock className="h-8 w-64" />
          <SkeletonBlock className="h-5 w-40" />
          <SkeletonBlock className="h-5 w-48" />
        </div>
      </div>
      <SkeletonBlock className="h-28 w-full rounded-xl" />
      <div className="grid grid-cols-5 gap-4">
        <div className="col-span-3">
          <SkeletonBlock className="h-80 w-full rounded-xl" />
        </div>
        <div className="col-span-2">
          <SkeletonBlock className="h-80 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function TokenDetailPage() {
  const params = useParams();
  const router = useRouter();
  const mint = params?.mint as string;

  const [snapshots, setSnapshots] = useState<Prediction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const lastFetchRef = useRef(0);

  const fetchData = useCallback(
    async (showRefreshing = false) => {
      if (!mint) return;
      if (showRefreshing) setRefreshing(true);
      else setLoading(true);

      setError(false);
      lastFetchRef.current = Date.now();

      try {
        const res = await fetch(`/api/predictions/${mint}`, {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Failed");
        const data: Prediction[] = await res.json();
        setSnapshots(data);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [mint],
  );

  useEffect(() => {
    fetchData(false);
  }, [fetchData]);

  if (loading) return <PageSkeleton />;

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 p-6">
        <AlertCircle className="w-12 h-12 text-destructive/60" />
        <p className="text-lg font-medium">Failed to load token data</p>
        <p className="text-sm text-muted-foreground">
          {mint ? shortMint(mint) : "Unknown token"}
        </p>
        <button
          onClick={() => fetchData(false)}
          className="px-4 py-2 bg-primary/10 text-primary border border-primary/30 rounded-lg text-sm hover:bg-primary/20 transition-colors"
        >
          Try Again
        </button>
      </div>
    );
  }

  if (snapshots.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 p-6">
        <Activity className="w-12 h-12 text-muted-foreground/30" />
        <p className="text-lg font-medium text-muted-foreground">
          No predictions found for this token
        </p>
        <p className="text-xs font-mono text-muted-foreground/60">{mint}</p>
        <button
          onClick={() => router.push("/explore")}
          className="flex items-center gap-2 px-4 py-2 bg-muted rounded-lg text-sm hover:bg-muted/70 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Explore
        </button>
      </div>
    );
  }

  // Most recent snapshot = highest updatedAt
  const latest = snapshots[snapshots.length - 1];
  const token = { name: latest.name, symbol: latest.symbol };

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="flex flex-col gap-6 p-6 max-w-7xl mx-auto w-full pb-12">
        {/* ── Back button ── */}
        <div className="flex items-center justify-between">
          <button
            onClick={() => router.push("/explore")}
            className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors group"
          >
            <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-0.5" />
            Explore
          </button>
          <button
            onClick={() => fetchData(true)}
            title="Refresh"
            className="p-1.5 rounded-md hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
          >
            <RefreshCw
              className={cn("w-4 h-4", refreshing && "animate-spin")}
            />
          </button>
        </div>

        {/* ── Hero / Header ── */}
        <div className="flex flex-col sm:flex-row gap-6 items-start bg-card border border-border/60 rounded-2xl p-5 shadow-sm">
          {/* Gauge */}
          <div className="shrink-0">
            <ScoreGaugeLarge score={latest.score} />
          </div>

          {/* Token info */}
          <div className="flex flex-col gap-3 flex-1 min-w-0">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight">
                  {token.symbol || "???"}
                </h1>
                {token.name && (
                  <span className="text-muted-foreground text-base font-normal">
                    {token.name}
                  </span>
                )}
              </div>
              <p className="text-xs font-mono text-muted-foreground/70 mt-0.5 flex items-center gap-2">
                {shortMint(mint)}
                <button
                  onClick={() => navigator.clipboard.writeText(mint)}
                  className="text-primary/60 hover:text-primary transition-colors text-[10px]"
                  title="Copy full address"
                >
                  copy
                </button>
              </p>
            </div>

            {/* Badges row */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Signal label */}
              <span
                className={cn(
                  "inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold border",
                  labelBadgeClass(latest.label),
                )}
              >
                {labelText(latest.label)}
              </span>

              {/* Graduation status */}
              {latest.graduated ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Graduated
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-muted text-muted-foreground border border-border/50">
                  <XCircle className="w-3.5 h-3.5" />
                  Not Graduated
                </span>
              )}

              {/* Latest trigger */}
              <span className="text-xs font-mono bg-muted px-2 py-1 rounded-md text-muted-foreground">
                Latest: {latest.trigger}
              </span>
            </div>

            {/* Stats row */}
            <div className="flex flex-wrap gap-4 text-sm">
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">Mcap</p>
                <p className="font-mono font-semibold">
                  {fmtMcap(latest.mcapUsd)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">
                  Mcap (SOL)
                </p>
                <p className="font-mono font-semibold">
                  {latest.mcapSol ? `${latest.mcapSol.toFixed(1)} ◎` : "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">Age</p>
                <p className="font-mono font-semibold">
                  {fmtElapsed(latest.elapsedSeconds)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-0.5">
                  Snapshots
                </p>
                <p className="font-mono font-semibold">{snapshots.length}</p>
              </div>
            </div>

            {/* pump.fun link */}
            <a
              href={`https://pump.fun/${mint}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline w-fit"
            >
              View on pump.fun <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {/* ── Score Timeline ── */}
        <div className="bg-card border border-border/60 rounded-2xl p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">
            Score Timeline
          </h2>
          {snapshots.length > 0 ? (
            <ScoreTimeline snapshots={snapshots} />
          ) : (
            <p className="text-sm text-muted-foreground">
              No snapshots to display
            </p>
          )}
        </div>

        {/* ── Chart + Features ── */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
          {/* Price Chart — 60% */}
          <div className="lg:col-span-3 bg-card border border-border/60 rounded-2xl p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
                Price Chart
              </h2>
              <span className="text-xs text-muted-foreground/60 font-mono">
                15m candles
              </span>
            </div>
            <PriceChart mint={mint} />
          </div>

          {/* Feature Breakdown — 40% */}
          <div className="lg:col-span-2 bg-card border border-border/60 rounded-2xl p-5 shadow-sm overflow-y-auto max-h-[640px]">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
                Feature Breakdown
              </h2>
              <span className="text-xs text-muted-foreground/60 font-mono">
                {latest.trigger}
              </span>
            </div>
            <FeatureBreakdown features={latest.features ?? null} />
          </div>
        </div>

        {/* ── All Snapshots List ── */}
        <div className="bg-card border border-border/60 rounded-2xl p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-4">
            All Snapshots ({snapshots.length})
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[600px]">
              <thead>
                <tr className="border-b border-border/50">
                  <th className="text-left text-xs text-muted-foreground font-medium pb-2 pr-4">
                    Trigger
                  </th>
                  <th className="text-left text-xs text-muted-foreground font-medium pb-2 pr-4">
                    Score
                  </th>
                  <th className="text-left text-xs text-muted-foreground font-medium pb-2 pr-4">
                    Signal
                  </th>
                  <th className="text-left text-xs text-muted-foreground font-medium pb-2 pr-4">
                    Mcap
                  </th>
                  <th className="text-left text-xs text-muted-foreground font-medium pb-2 pr-4">
                    Age
                  </th>
                  <th className="text-left text-xs text-muted-foreground font-medium pb-2">
                    Time
                  </th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-border/30 last:border-0 hover:bg-muted/20 transition-colors"
                  >
                    <td className="py-2.5 pr-4">
                      <span className="text-xs font-mono bg-muted px-1.5 py-0.5 rounded text-muted-foreground">
                        {s.trigger}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={cn(
                          "text-sm font-bold font-mono",
                          scoreColor(s.score),
                        )}
                      >
                        {Math.round(s.score * 100)}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={cn(
                          "inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border",
                          labelBadgeClass(s.label),
                        )}
                      >
                        {labelText(s.label)}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs">
                      {fmtMcap(s.mcapUsd)}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-muted-foreground">
                      {fmtElapsed(s.elapsedSeconds)}
                    </td>
                    <td className="py-2.5 text-xs text-muted-foreground">
                      {fmtTime(s.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
