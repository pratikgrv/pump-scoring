'use client'

import React from 'react'
import { AlertCircle } from 'lucide-react'
import dynamic from 'next/dynamic'

// Dynamically import the UI components from their feature folders
const PriceChart = dynamic(() => import('../get-token-price-chart').then(mod => mod.PriceChart), { ssr: false })
const PumpCandlestickChart = dynamic(() => import('../get-pumpfun-candles').then(mod => mod.PumpCandlestickChart), { ssr: false })
const RugCheckUI = dynamic(() => import('../get-rugcheck-report').then(mod => mod.RugCheckUI), { ssr: false })

function formatToolError(error: any): string {
  if (typeof error === 'string') return error
  return JSON.stringify(error)
}

interface ToolRendererProps {
  part: any
}

export function ToolRenderer({ part }: ToolRendererProps) {
  // Extract tool name from part.type (e.g., "tool-getTokenPriceChart" -> "getTokenPriceChart")
  // or use part.toolName if available.
  const toolName = part.type?.startsWith('tool-') 
    ? part.type.slice(5) 
    : part.toolName || 'unknown-tool';

  // 1. Handle "input-streaming" or "input-available" (Thinking / Preparing UI)
  if (part.state === 'input-streaming' || part.state === 'input-available') {
    let label = `Using ${toolName}...`
    
    if (toolName === 'getTokenPriceChart') label = `Preparing chart for ${part.input?.token || 'token'}...`
    if (toolName === 'getPumfunCandles') label = `Fetching candlestick data for ${part.input?.tokenAddress || 'token'}...`
    if (toolName === 'getRugCheckReport') label = `Analyzing RugCheck report for ${part.input?.tokenAddress || 'token'}...`

    return (
      <div className="my-3 flex items-center gap-2 rounded-xl bg-muted/30 p-4 text-xs text-muted-foreground border border-border/50">
        <div className="h-2 w-2 animate-bounce rounded-full bg-primary" />
        {label}
      </div>
    )
  }

  // 2. Handle Errors
  if (part.state === 'output-error') {
    return (
      <div className="text-destructive text-xs my-2 flex items-center gap-1.5 font-medium">
        <AlertCircle className="w-3.5 h-3.5" /> 
        {formatToolError(part.errorText)}
      </div>
    )
  }

  // 3. Render the specific component when output is available
  if (part.state === 'output-available') {
    // If the tool returned an error in its output payload
    if (part.output?.error) {
      return (
        <div className="text-destructive text-xs my-2 flex items-center gap-1.5 font-medium">
          <AlertCircle className="w-3.5 h-3.5" /> 
          {formatToolError(part.output.error)}
        </div>
      )
    }

    switch (toolName) {
      case 'getTokenPriceChart':
        return (
          <div className="my-3 min-w-[300px] max-w-full overflow-hidden">
            <PriceChart {...part.output} />
          </div>
        )
      case 'getPumfunCandles':
        return (
          <div className="my-3 min-w-[300px] max-w-full overflow-hidden">
            <PumpCandlestickChart {...part.output} />
          </div>
        )
      case 'getRugCheckReport':
        return (
          <div className="my-3 min-w-[300px] max-w-full overflow-hidden">
            <RugCheckUI {...part.output} />
          </div>
        )
      default:
        return null
    }
  }

  return null
}
