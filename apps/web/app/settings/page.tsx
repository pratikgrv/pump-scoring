"use client"

import React, { useState, useEffect } from "react"
import {
  User,
  Bell,
  Shield,
  Moon,
  Sun,
  LogOut,
  Settings as SettingsIcon,
  Wallet,
  ExternalLink,
  ChevronRight,
  Monitor,
  Check,
} from "lucide-react"
import { useTheme } from "next-themes"
import { useAuth } from "@/contexts/auth-context"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useRouter } from "next/navigation"
import { useWallet, useConnection } from "@solana/wallet-adapter-react"
import { LAMPORTS_PER_SOL } from "@solana/web3.js"

/* ------------------------------ Sub-components ---------------------------- */

/**
 * A premium glassmorphism card for showcasing the wallet.
 */
function WalletCard({ publicKey, balance }: { publicKey: string | null; balance: number | null }) {
  const shortAddress = publicKey ? `${publicKey.slice(0, 4)}...${publicKey.slice(-4)}` : "Not connected"

  return (
    <div className="relative overflow-hidden rounded-3xl border border-border/50 bg-gradient-to-br from-primary/20 via-background to-background p-6 shadow-xl backdrop-blur-md transition-all">
      {/* Decorative background glow */}
      <div className="absolute -top-12 -right-12 h-32 w-32 rounded-full bg-primary/10 blur-3xl" />
      <div className="absolute -bottom-12 -left-12 h-32 w-32 rounded-full bg-primary/5 blur-3xl" />

      <div className="relative flex flex-col gap-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/20">
              <Wallet className="size-5 text-primary" />
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Solana Wallet</p>
              <p className="text-sm font-mono font-bold text-foreground">{shortAddress}</p>
            </div>
          </div>
          {publicKey && (
            <div className="flex h-6 items-center gap-1 rounded-full bg-green-500/10 px-2 py-1 text-[10px] font-bold text-green-500">
              <div className="size-1.5 rounded-full bg-green-500 animate-pulse" />
              Connected
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">Current Balance</p>
          <h2 className="text-4xl font-bold tracking-tight text-foreground">
            {balance !== null ? balance.toFixed(4) : "0.0000"} <span className="text-xl font-medium text-muted-foreground">SOL</span>
          </h2>
        </div>

        <div className="flex gap-2">
          <Button variant="secondary" size="sm" className="h-8 rounded-full text-xs font-semibold bg-primary/10 hover:bg-primary/20 border-none">
            Add Funds
          </Button>
          <Button variant="ghost" size="sm" className="h-8 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground">
            View on Solscan
          </Button>
        </div>
      </div>
    </div>
  )
}

/**
 * A standard row for the settings list.
 */
function SettingRow({ 
  icon: Icon, 
  label, 
  value, 
  onClick,
  showChevron = true
}: { 
  icon: React.ElementType; 
  label: string; 
  value?: string; 
  onClick?: () => void;
  showChevron?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center justify-between py-4 transition-all hover:bg-muted/30 active:scale-[0.98]"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted/50 text-muted-foreground group-hover:text-primary">
          <Icon className="size-4" />
        </div>
        <div className="text-left">
          <p className="text-sm font-semibold text-foreground">{label}</p>
          {value && <p className="text-xs text-muted-foreground">{value}</p>}
        </div>
      </div>
      {showChevron && <ChevronRight className="size-4 text-muted-foreground/50" />}
    </button>
  )
}

/* ------------------------------ Main Page --------------------------------- */

export default function SettingsPage() {
  const { user, signOut, isLoading: authLoading } = useAuth()
  const { setTheme, theme, resolvedTheme } = useTheme()
  const router = useRouter()
  const { publicKey } = useWallet()
  const { connection } = useConnection()
  
  const [balance, setBalance] = useState<number | null>(null)
  const [activeTab, setActiveTab] = useState("appearance")

  // Fetch SOL balance
  useEffect(() => {
    if (!publicKey) {
      setBalance(null)
      return
    }
    connection.getBalance(publicKey).then((b) => setBalance(b / LAMPORTS_PER_SOL))
  }, [publicKey, connection])

  // Redirect if guest/loading
  useEffect(() => {
    if (!authLoading && (!user || user.isAnonymous)) {
      router.push("/")
    }
  }, [user, authLoading, router])

  if (authLoading) {
    return (
      <div className="flex h-svh items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    )
  }

  const handleSignOut = async () => {
    await signOut()
    window.location.href = "/"
  }

  const tabs = [
    { id: "appearance", label: "Appearance", icon: Moon },
    { id: "preferences", label: "Preferences", icon: Bell },
    { id: "security", label: "Security", icon: Shield },
    { id: "account", label: "Account Details", icon: User },
  ]

  return (
    <div className="flex h-full min-h-svh flex-col bg-background lg:flex-row">
      {/* ──────────── Sidebar (Desktop Only) ──────────── */}
      <aside className="hidden h-full w-72 flex-col border-r border-border/50 bg-muted/20 lg:flex">
        <div className="p-8">
          <div className="flex items-center gap-3 mb-10">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-[10px] font-bold text-primary-foreground shadow">
              UM
            </div>
            <h1 className="text-xl font-bold tracking-tight">Settings</h1>
          </div>

          <nav className="flex flex-col gap-1">
            {tabs.map((tab) => {
              const Icon = tab.icon
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all",
                    isActive 
                      ? "bg-primary/10 text-primary shadow-sm" 
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <Icon className="size-4" />
                  {tab.label}
                </button>
              )
            })}
          </nav>

          <div className="mt-auto pt-8 border-t border-border/50">
            <button
              onClick={handleSignOut}
              className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10"
            >
              <LogOut className="size-4" />
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* ──────────── Content Area ──────────── */}
      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-6 py-10 lg:py-16">
          
          {/* Header (Desktop only) */}
          <div className="hidden lg:flex flex-col gap-2 mb-12">
            <h2 className="text-3xl font-bold capitalize">{activeTab.replace("-", " ")}</h2>
            <p className="text-muted-foreground">Manage your account preferences and system settings.</p>
          </div>

          {/* Wallet Section (Universal) */}
          <div className="mb-10">
            <WalletCard publicKey={publicKey?.toBase58() ?? null} balance={balance} />
          </div>

          {/* Settings Sections */}
          <div className="space-y-12">
            
            {/* Appearance (Desktop Content or Mobile List Group) */}
            <section className={cn("space-y-4", activeTab !== "appearance" && "lg:hidden")}>
              <div className="flex items-center justify-between border-b border-border/50 pb-2">
                <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">System</h3>
              </div>
              <div className="divide-y divide-border/30">
                <div className="flex items-center justify-between py-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted/50 text-muted-foreground">
                      {resolvedTheme === "dark" ? <Moon className="size-4" /> : <Sun className="size-4" />}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-foreground">Dark Mode</p>
                      <p className="text-xs text-muted-foreground">Adaptive theme for your eyes</p>
                    </div>
                  </div>
                  <Button 
                    variant="outline" 
                    size="sm" 
                    className="h-8 rounded-full text-[10px] font-bold"
                    onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
                  >
                    {resolvedTheme === "dark" ? "Switch to Light" : "Switch to Dark"}
                  </Button>
                </div>
                <SettingRow icon={Monitor} label="Default System Font" value="Inter Visual Scale" />
              </div>
            </section>

            {/* Preferences Section */}
            <section className={cn("space-y-4", activeTab !== "preferences" && "lg:hidden")}>
              <div className="flex items-center justify-between border-b border-border/50 pb-2">
                <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Preferences</h3>
              </div>
              <div className="divide-y divide-border/30">
                <SettingRow icon={Bell} label="Push Notifications" value="Enabled for replies" />
                <SettingRow icon={ExternalLink} label="Language" value="English (United States)" />
              </div>
            </section>

            {/* Account Section */}
            <section className={cn("space-y-4", activeTab !== "account" && "lg:hidden")}>
              <div className="flex items-center justify-between border-b border-border/50 pb-2">
                <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Account</h3>
              </div>
              <div className="divide-y divide-border/30">
                <div className="flex items-center gap-4 py-4">
                   <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center border border-primary/20">
                      <span className="text-lg font-bold text-primary">{user?.name?.[0]?.toUpperCase()}</span>
                   </div>
                   <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold truncate">{user?.name}</p>
                      <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
                   </div>
                   <Button variant="outline" size="sm" className="h-7 rounded-full text-[10px]">Edit</Button>
                </div>
                <SettingRow icon={Shield} label="Account Security" value="2FA is enabled" />
              </div>
            </section>

            {/* Security Section (mapped to its own tab on desktop if needed, or kept in Account) */}
            <section className={cn("space-y-4", activeTab !== "security" && "lg:hidden")}>
              <div className="flex items-center justify-between border-b border-border/50 pb-2 lg:flex hidden">
                <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">Security</h3>
              </div>
              <div className="divide-y divide-border/30 lg:block hidden">
                 <SettingRow icon={Shield} label="Account Security" value="Two-factor authentication" />
              </div>
            </section>

            {/* Mobile Only: Sign Out Row */}
            <section className="lg:hidden">
              <div className="mt-8 border-t border-border pt-4">
                <SettingRow 
                  icon={LogOut} 
                  label="Sign Out" 
                  onClick={handleSignOut}
                  showChevron={false}
                />
              </div>
            </section>

          </div>
        </div>
      </main>
    </div>
  )
}