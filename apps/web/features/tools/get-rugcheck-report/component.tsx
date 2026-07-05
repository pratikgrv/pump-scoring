'use client'

import { useEffect, useState } from 'react'
import { Shield, ShieldAlert, AlertTriangle, Users, Droplets } from 'lucide-react'

interface RugCheckUIProps {
  tokenAddress?: string
  score?: number
  score_normalised?: number
  risks?: Array<{ name: string; value: string; description: string; score: number; level: string }>
  error?: string
}

export function RugCheckUI({ tokenAddress, error, ...initialData }: RugCheckUIProps) {
  const [fullData, setFullData] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)

  useEffect(() => {
    if (!tokenAddress) return

    let isMounted = true
    const fetchFullReport = async () => {
      setLoading(true)
      try {
        const res = await fetch(`https://api.rugcheck.xyz/v1/tokens/${tokenAddress}/report`)
        if (!res.ok) throw new Error(`Failed to fetch report: ${res.status}`)
        const data = await res.json()
        if (isMounted) setFullData(data)
      } catch (err: any) {
        if (isMounted) setFetchError(err.message)
      } finally {
        if (isMounted) setLoading(false)
      }
    }

    fetchFullReport()
    return () => { isMounted = false }
  }, [tokenAddress])

  if (error) {
    return <div className="text-destructive text-sm p-4 bg-destructive/10 rounded-xl border border-destructive/20">{error}</div>
  }

  // Use full data if available, otherwise fallback to initial summary data from LLM
  const score = fullData?.score_normalised ?? initialData.score_normalised ?? 0
  const rawScore = fullData?.score ?? initialData.score ?? 0
  const risks = fullData?.risks ?? initialData.risks ?? []
  
  const isGood = score < 50
  const isWarning = score >= 50 && score < 80
  const isDanger = score >= 80

  const getScoreColor = () => {
    if (isGood) return 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20'
    if (isWarning) return 'text-amber-500 bg-amber-500/10 border-amber-500/20'
    return 'text-red-500 bg-red-500/10 border-red-500/20'
  }

  const getRiskColor = (level: string) => {
    if (level === 'danger') return 'text-red-500'
    if (level === 'warn') return 'text-amber-500'
    return 'text-muted-foreground'
  }

  return (
    <div className="w-full max-w-md bg-card border border-border rounded-xl shadow-sm overflow-hidden flex flex-col font-sans">
      <div className="p-4 border-b border-border bg-muted/30 flex items-start justify-between">
        <div>
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            RugCheck Report
            {isGood && <Shield className="w-4 h-4 text-emerald-500" />}
            {isWarning && <AlertTriangle className="w-4 h-4 text-amber-500" />}
            {isDanger && <ShieldAlert className="w-4 h-4 text-red-500" />}
          </h3>
          <p className="text-xs text-muted-foreground font-mono mt-1 break-all">
            {tokenAddress}
          </p>
        </div>
        <div className={`flex flex-col items-center justify-center px-3 py-1.5 rounded-lg border ${getScoreColor()}`}>
          <span className="text-2xl font-bold leading-none">{score}</span>
          <span className="text-[10px] uppercase font-medium mt-0.5">Risk Score</span>
        </div>
      </div>

      <div className="p-4 flex flex-col gap-4">
        {fullData?.tokenMeta?.name && (
          <div className="flex items-center gap-3 mb-2">
            {fullData.fileMeta?.image && (
               <img src={fullData.fileMeta.image} alt={fullData.tokenMeta.name} className="w-8 h-8 rounded-full bg-muted object-cover" />
            )}
            <div>
              <div className="font-semibold text-sm">{fullData.tokenMeta.name} ({fullData.tokenMeta.symbol})</div>
              <div className="text-xs text-muted-foreground">Raw Score: {rawScore}</div>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <h4 className="text-sm font-medium text-foreground">Top Risks</h4>
          {risks.length > 0 ? (
            <ul className="space-y-2">
              {risks.slice(0, 5).map((risk: any, i: number) => (
                <li key={i} className="bg-muted/50 rounded-lg p-2.5 text-xs flex items-start gap-2 border border-border/50">
                  <AlertTriangle className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${getRiskColor(risk.level)}`} />
                  <div>
                    <span className="font-medium text-foreground block mb-0.5">{risk.name}</span>
                    <span className="text-muted-foreground">{risk.description}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
             <div className="text-xs text-muted-foreground italic p-2">No major risks detected.</div>
          )}
        </div>

        {fullData && fullData.topHolders && (
          <div className="space-y-2 pt-2 border-t border-border">
            <h4 className="text-sm font-medium text-foreground flex items-center gap-1.5">
              <Users className="w-4 h-4 text-muted-foreground" />
              Top Holders
            </h4>
            <div className="bg-muted/30 rounded-lg border border-border/50 overflow-hidden">
              {fullData.topHolders.slice(0, 5).map((holder: any, i: number) => (
                <div key={i} className="flex justify-between items-center p-2 text-xs border-b border-border/50 last:border-0">
                  <span className="font-mono text-muted-foreground truncate max-w-[120px]">{holder.address.slice(0,6)}...{holder.address.slice(-4)}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">{holder.pct.toFixed(2)}%</span>
                    {holder.insider && <span className="bg-red-500/10 text-red-500 px-1.5 py-0.5 rounded text-[10px] font-bold">INSIDER</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {loading && (
           <div className="text-xs text-center text-muted-foreground animate-pulse py-2">
             Loading full report details...
           </div>
        )}
        
        {fetchError && !fullData && (
           <div className="text-xs text-amber-500 bg-amber-500/10 p-2 rounded-md">
             Could not load additional details.
           </div>
        )}
      </div>
    </div>
  )
}
