'use client'

import React from 'react'
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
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

import { fetchMockPriceChartData } from './service'

interface PricePoint {
  date: string
  timestamp: number
  price: number
}

interface PriceChartProps {
  symbol: string
  currentPrice: number
  changePercent: number
  period: string
  days?: number
}

export function PriceChart({
  symbol,
  currentPrice,
  changePercent,
  period,
  days = 7,
}: PriceChartProps) {
  const isPositive = changePercent >= 0
  const color = isPositive ? '#10b981' : '#ef4444'
  
  const [data, setData] = React.useState<PricePoint[]>([])
  const [loading, setLoading] = React.useState(true)

  React.useEffect(() => {
    const loadData = async () => {
      setLoading(true)
      try {
        const mockData = await fetchMockPriceChartData(symbol, days)
        setData(mockData)
      } catch (err) {
        console.error(err)
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [symbol, days])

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
  const startPrice = data.length > 0 ? data[0].price : currentPrice
  const priceChange = currentPrice - startPrice

  return (
    <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-[#111] shadow-2xl shadow-black/50 transition-all duration-300 hover:border-primary/20">
      {/* Header Section */}
      <div className="flex items-center justify-between border-b border-border/50 p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1a1a1a] p-1.5 shadow-inner">
            {/* Mock Solana Icon */}
            <svg viewBox="0 0 32 32" className="h-full w-full">
              <path fill="#14F195" d="M26.2 11.2H5.8c-.3 0-.5-.1-.7-.3l-3-3c-.3-.3-.3-.8 0-1.1.2-.2.4-.3.7-.3h20.4c.3 0 .5.1.7.3l3 3c.3.3.3.8 0 1.1-.2.2-.4.3-.7.3zM5.8 20.8h20.4c.3 0 .5.1.7.3l3 3c.3.3.3.8 0 1.1-.2.2-.4.3-.7.3H5.8c-.3 0-.5-.1-.7-.3l-3-3c-.3-.3-.3-.8 0-1.1.2-.2.4-.3.7-.3zM26.2 16H5.8c-.3 0-.5-.1-.7-.3l-3-3c-.3-.3-.3-.8 0-1.1.2-.2.4-.3.7-.3h20.4c.3 0 .5.1.7.3l3 3c.3.3.3.8 0 1.1-.2.2-.4.3-.7.3z"/>
            </svg>
          </div>
          <div>
            <h3 className="text-sm font-bold text-foreground leading-tight">
              {symbol === 'SOL' ? 'Solana USD' : `${symbol} USD`}
            </h3>
            <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-tight opacity-70">
              {symbol}USD • CRYPTO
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
            ${currentPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
          <span className={`flex items-center gap-0.5 text-sm font-bold ${isPositive ? 'text-emerald-500' : 'text-red-400'}`}>
            {priceChange > 0 ? '+' : ''}{priceChange.toFixed(2)} 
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
            1D <Search className="h-3 w-3 rotate-90 ml-1 opacity-50" />
          </button>
          <div className="h-4 w-px bg-border/50 mx-1" />
          <button className="rounded-md p-1.5 text-primary bg-primary/10">
            <LineChartIcon className="h-3.5 w-3.5" />
          </button>
          <button className="rounded-md p-1.5 text-muted-foreground hover:bg-muted transition">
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
      <div className="relative h-[240px] w-full px-2 pb-2">
        <div className="absolute right-8 top-4 z-10 text-[10px] font-bold text-muted-foreground/40 pointer-events-none uppercase tracking-[0.2em]">
          agentic.ai
        </div>
        {loading ? (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <div className="flex flex-col items-center gap-2">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              <span className="text-xs font-medium">Loading chart...</span>
            </div>
          </div>
        ) : data.length === 0 ? (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground text-sm">
            No chart data available
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 20, right: 30, left: 10, bottom: 20 }}>
              <defs>
                <linearGradient id="colorPrice" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={color} stopOpacity={0.2} />
                  <stop offset="95%" stopColor={color} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(255,255,255,0.03)" />
              <XAxis
                dataKey="date"
                axisLine={false}
                tickLine={false}
                tick={{ fill: 'rgba(255,255,255,0.4)', fontSize: 9, fontWeight: 700 }}
                interval={Math.floor(data.length / 4)}
                padding={{ left: 10, right: 10 }}
              />
              <YAxis
                domain={['auto', 'auto']}
                orientation="left"
                axisLine={false}
                tickLine={false}
                tick={{ fill: 'rgba(255,255,255,0.3)', fontSize: 9, fontWeight: 700 }}
                tickFormatter={(v) => `${v.toFixed(1)}`}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    return (
                      <div className="rounded-lg border border-border/50 bg-[#1a1a1a]/95 p-2.5 text-[11px] shadow-2xl backdrop-blur-xl ring-1 ring-white/5">
                        <p className="font-black text-foreground">${(payload[0]?.value ?? 0).toLocaleString()}</p>
                        <p className="text-muted-foreground/60 text-[9px] font-bold uppercase mt-0.5">{payload[0].payload.date}</p>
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
                  value: `24h ago: $${startPrice.toFixed(2)}`, 
                  fill: 'rgba(255,255,255,0.3)', 
                  fontSize: 9,
                  fontWeight: 700,
                  offset: 10
                }} 
              />
              <Area
                type="monotone"
                dataKey="price"
                stroke={color}
                strokeWidth={1.5}
                fillOpacity={1}
                fill="url(#colorPrice)"
                animationDuration={1000}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}
