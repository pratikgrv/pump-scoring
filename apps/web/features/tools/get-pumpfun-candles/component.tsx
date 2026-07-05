'use client'

import React, { useEffect, useState } from 'react'
import {
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Bar,
  Cell
} from 'recharts'
import { 
  ArrowUpRight, 
  ArrowDownRight, 
  Star, 
  Search, 
  Camera, 
  MoreHorizontal, 
  LineChart as LineChartIcon,
  CandlestickChart
} from 'lucide-react'

interface CandlePoint {
  date: string
  timestamp: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

interface PumpCandlestickChartProps {
  tokenAddress?: string
  symbol: string
  data?: CandlePoint[]
  currentPrice: number
  changePercent: number
  period: string
  interval?: string
  limit?: number
  createdTs?: number
}

const Candlestick = (props: any) => {
  const {
    fill, x, y, width, height, payload
  } = props;
  
  if (!payload) return null;

  const { open, close, high, low } = payload;

  const isGrowing = close >= open;
  const color = isGrowing ? '#10b981' : '#ef4444';
  
  const lineX = x + width / 2;

  // Handle edge case where high === low (flat line)
  if (high === low) {
    return <line x1={x} y1={y} x2={x + width} y2={y} stroke={color} strokeWidth={2} />
  }

  // Linear interpolation: y corresponds to high, y + height corresponds to low
  const getPixelY = (val: number) => {
    return y + ((high - val) / (high - low)) * height;
  };

  const yOpen = getPixelY(open);
  const yClose = getPixelY(close);

  const rectY = Math.min(yOpen, yClose);
  const rectHeight = Math.max(Math.abs(yOpen - yClose), 1); // Ensure at least 1px height
  
  return (
    <g>
      {/* Wick */}
      <line x1={lineX} y1={y} x2={lineX} y2={y + height} stroke={color} strokeWidth={1} />
      {/* Body */}
      <rect x={x} y={rectY} width={width} height={rectHeight} fill={color} />
    </g>
  );
};

export function PumpCandlestickChart({
  tokenAddress,
  symbol,
  data: initialData,
  currentPrice,
  changePercent,
  period,
  interval,
  limit,
  createdTs
}: PumpCandlestickChartProps) {
  const hasInitialData = initialData && initialData.length > 0
  const [fetchedData, setFetchedData] = useState<CandlePoint[]>([])
  const [loading, setLoading] = useState(!hasInitialData)

  const displayData = hasInitialData ? (initialData as CandlePoint[]) : fetchedData
  
  useEffect(() => {
    if (hasInitialData) {
      setLoading(false)
      return
    }

    if (!tokenAddress) return

    const fetchCandles = async () => {
      setLoading(true)
      try {
        const url = new URL('/api/candles', window.location.origin)
        url.searchParams.set('tokenAddress', tokenAddress)
        if (interval) url.searchParams.set('interval', interval)
        if (limit) url.searchParams.set('limit', limit.toString())
        if (createdTs) url.searchParams.set('createdTs', createdTs.toString())
        
        const res = await fetch(url.toString())
        if (!res.ok) throw new Error('Failed to fetch')
        const rawData = await res.json()
        
        const formattedData = rawData.map((d: any) => ({
          date: new Date(d.timestamp * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
          timestamp: d.timestamp,
          open: parseFloat(d.open),
          high: parseFloat(d.high),
          low: parseFloat(d.low),
          close: parseFloat(d.close),
          volume: parseFloat(d.volume)
        }))
        
        setFetchedData(formattedData)
      } catch(err) {
        console.error(err)
      } finally {
        setLoading(false)
      }
    }
    
    fetchCandles()
  }, [tokenAddress, hasInitialData, interval, limit, createdTs])

  const isPositive = changePercent >= 0;
  
  // Format current timestamp like in the image
  const formattedTime = new Date().toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZoneName: 'short'
  })

  // Calculate 24h ago price for the reference line
  const startPrice = displayData[0]?.open || 0;
  const priceChange = currentPrice - startPrice;

  // Transform data for the bar chart
  const chartData = displayData.map(d => ({
    ...d,
    // Bar needs an array of [bottom, top] to scale correctly, but our custom shape will handle the actual drawing
    // We provide [min, max] so the Y-axis domain calculates correctly
    candleBounds: [d.low, d.high]
  }));

  // Min and max for domain
  const dataMin = displayData.length > 0 ? Math.min(...displayData.map(d => d.low)) : 0;
  const dataMax = displayData.length > 0 ? Math.max(...displayData.map(d => d.high)) : 0;
  
  // Add some padding to domain
  const padding = (dataMax - dataMin) * 0.1;

  return (
    <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-border bg-[#111] shadow-2xl shadow-black/50 transition-all duration-300 hover:border-primary/20">
      {/* Header Section */}
      <div className="flex items-center justify-between border-b border-border/50 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1a1a1a] p-1.5 shadow-inner">
            {/* Pill shape logo to represent pump.fun */}
            <div className="h-full w-full rounded-full bg-gradient-to-br from-green-400 to-emerald-600 shadow-sm" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground leading-tight">
              {symbol} USD
            </h3>
            <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-tight opacity-70">
              PUMPFUN • {period}
            </p>
          </div>
        </div>
        <button className="flex items-center gap-1.5 rounded-lg border border-border/50 bg-[#1a1a1a] px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted">
          <Star className="h-3.5 w-3.5 text-muted-foreground" />
          Follow
        </button>
      </div>

      {/* Price Details */}
      <div className="px-5 py-4">
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-black tracking-tight text-foreground">
            ${currentPrice.toFixed(8)}
          </span>
          <span className={`flex items-center gap-0.5 text-sm font-bold ${isPositive ? 'text-emerald-500' : 'text-red-400'}`}>
            {priceChange > 0 ? '+' : ''}{priceChange.toFixed(8)} 
            <span className="flex items-center ml-1">
               {isPositive ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
               {Math.abs(changePercent).toFixed(2)}%
            </span>
          </span>
        </div>
        <p className="text-[10px] font-medium text-muted-foreground/60 mt-0.5">
          {formattedTime}
        </p>
      </div>

      {/* Controls */}
      <div className="flex items-center justify-between px-5 py-2">
        <div className="flex items-center gap-1">
          <button className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-[11px] font-bold text-foreground">
            {period} <Search className="h-3 w-3 rotate-90 ml-1 opacity-50" />
          </button>
          <div className="h-4 w-px bg-border/50 mx-1" />
          <button className="rounded-md p-1.5 text-muted-foreground hover:bg-muted transition">
            <LineChartIcon className="h-3.5 w-3.5" />
          </button>
          <button className="rounded-md p-1.5 text-primary bg-primary/10">
            <CandlestickChart className="h-3.5 w-3.5" />
          </button>
          <div className="h-4 w-px bg-border/50 mx-1" />
          <button className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold text-muted-foreground hover:bg-muted transition">
            Compare <Search className="h-3 w-3 rotate-90 ml-1 opacity-50" />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button className="rounded-md p-1.5 text-muted-foreground hover:bg-muted transition">
            <Camera className="h-3.5 w-3.5" />
          </button>
          <button className="rounded-md p-1.5 text-muted-foreground hover:bg-muted transition">
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Chart */}
      <div className="relative h-[400px] w-full px-2 pb-2">
        <div className="absolute right-8 top-4 z-10 text-[10px] font-bold text-muted-foreground/40 pointer-events-none uppercase tracking-[0.2em]">
          agentic.ai
        </div>
        {loading ? (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <div className="flex flex-col items-center gap-2">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              <span className="text-xs font-medium">Loading candles...</span>
            </div>
          </div>
        ) : displayData.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground text-sm">
            No chart data available
          </div>
        ) : (
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartData} margin={{ top: 20, right: 30, left: 20, bottom: 20 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(255,255,255,0.03)" />
            <XAxis
              dataKey="date"
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'rgba(255,255,255,0.4)', fontSize: 9, fontWeight: 700 }}
              interval="preserveStartEnd"
              minTickGap={30}
            />
            <YAxis
              domain={[dataMin - padding, dataMax + padding]}
              orientation="left"
              axisLine={false}
              tickLine={false}
              tick={{ fill: 'rgba(255,255,255,0.3)', fontSize: 9, fontWeight: 700 }}
              tickFormatter={(v) => v < 0.001 ? v.toExponential(2) : v.toFixed(6)}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const tooltipData = payload[0].payload;
                  const isGrowing = tooltipData.close >= tooltipData.open;
                  const color = isGrowing ? '#10b981' : '#ef4444';
                  return (
                    <div className="rounded-lg border border-border/50 bg-[#1a1a1a]/95 p-3 text-[11px] shadow-2xl backdrop-blur-xl ring-1 ring-white/5 min-w-[120px]">
                      <p className="text-muted-foreground/80 text-[10px] font-bold mb-1.5 border-b border-border/50 pb-1.5">{tooltipData.date}</p>
                      <div className="space-y-1">
                        <div className="flex justify-between gap-4"><span className="text-muted-foreground">O</span> <span className="font-mono">{tooltipData.open.toFixed(8)}</span></div>
                        <div className="flex justify-between gap-4"><span className="text-muted-foreground">H</span> <span className="font-mono">{tooltipData.high.toFixed(8)}</span></div>
                        <div className="flex justify-between gap-4"><span className="text-muted-foreground">L</span> <span className="font-mono">{tooltipData.low.toFixed(8)}</span></div>
                        <div className="flex justify-between gap-4"><span className="text-muted-foreground">C</span> <span className="font-mono" style={{ color }}>{tooltipData.close.toFixed(8)}</span></div>
                        <div className="flex justify-between gap-4 pt-1 mt-1 border-t border-border/30"><span className="text-muted-foreground">Vol</span> <span className="font-mono">{tooltipData.volume.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span></div>
                      </div>
                    </div>
                  )
                }
                return null
              }}
            />
            <ReferenceLine 
              y={startPrice} 
              stroke="rgba(255,255,255,0.2)" 
              strokeDasharray="4 4"
              label={{ 
                position: 'right', 
                value: `Start: $${startPrice.toFixed(6)}`, 
                fill: 'rgba(255,255,255,0.3)', 
                fontSize: 9,
                fontWeight: 700,
                offset: 10
              }} 
            />
            <Bar
              dataKey="candleBounds"
              shape={(props: any) => {
                return <Candlestick {...props} />;
              }}
            />
          </ComposedChart>
        </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}
