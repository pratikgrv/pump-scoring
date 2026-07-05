'use client'

import { useChat } from '@ai-sdk/react'
import { useRouter } from 'next/navigation'
import { useState, useEffect, useRef, useCallback } from 'react'
import { Square, Sparkles, ArrowUp, RefreshCw, AlertCircle, Loader2, Plus, MoreVertical, Trash2, Info, X } from 'lucide-react'
import type { UIMessage } from 'ai'
import { useChatStorage } from '@/hooks/use-chat-storage'
import { useAuth } from '@/contexts/auth-context'
import dynamic from 'next/dynamic'

import { ToolRenderer } from '@/features/tools/core/tool-renderer'

// ─── Helpers ────────────────────────────────────────────────────────────────

function getTitleFromMessages(messages: UIMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user')
  if (!firstUser) return 'Untitled'
  const textPart = firstUser.parts?.find((p) => p.type === 'text')
  const text = textPart?.text || 'Untitled'
  return text.length > 40 ? text.slice(0, 40) + '…' : text
}

const SUGGESTIONS = [
  'Explain a concept in simple terms',
  'Help me debug my code',
  'Write a professional email',
  'Brainstorm ideas for my project',
]

// ─── Sub-components ──────────────────────────────────────────────────────────



/**
 * Unified Header for both mobile and desktop.
 * Sits sticky at the top of the messages container.
 * Features: Logo (mobile), New Chat, Chat Title, and Options Menu.
 */
function UnifiedChatHeader({
  title,
  onNewChat,
  onDelete,
  isNewChat,
}: {
  title: string
  onNewChat: () => void
  onDelete: () => void
  isNewChat: boolean
}) {
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className="pointer-events-none sticky top-0 z-20 flex w-full items-center justify-between gap-4 px-4 pt-4 pb-2">
      {/* Left Group: Logo & New Chat */}
      <div className="pointer-events-auto flex flex-1 items-center justify-start gap-2">
        {!isNewChat && (
          <>
            {/* Logo - Hidden on LG because sidebar already has it */}
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border/60 bg-primary text-[10px] font-bold text-primary-foreground shadow-sm lg:hidden">
              UM
            </div>
            {/* Quick Action: New Chat */}
            <button
              type="button"
              onClick={onNewChat}
              aria-label="Start a new chat"
              className="flex items-center gap-1.5 rounded-full border border-border/60 bg-background/75 px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur-md transition-all hover:bg-background/90 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New Chat</span>
            </button>
          </>
        )}
      </div>

      {/* Center Group: Title Pill */}
      {!isNewChat && (
        <div className="pointer-events-auto flex shrink-1 min-w-0 max-w-sm justify-center">
          <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-border/60 bg-background/75 px-4 py-1.5 text-sm font-medium text-muted-foreground shadow-sm backdrop-blur-md transition-all">
            <span className="truncate">{title}</span>
          </div>
        </div>
      )}

      {/* Right Group: Options */}
      <div className="pointer-events-auto flex flex-1 items-center justify-end gap-2">
        {!isNewChat && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Chat options"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-border/60 bg-background/75 text-muted-foreground shadow-sm backdrop-blur-md transition-all hover:bg-background/90 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <MoreVertical className="h-4 w-4" aria-hidden="true" />
            </button>

            {/* Dropdown Menu */}
            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setMenuOpen(false)}
                  aria-hidden="true"
                />
                <div className="absolute right-0 top-full z-50 mt-2 w-48 overflow-hidden rounded-2xl border border-border bg-popover/95 shadow-xl backdrop-blur-xl animate-in fade-in zoom-in-95 duration-200">
                  <button
                    type="button"
                    onClick={() => setMenuOpen(false)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-sm text-foreground transition hover:bg-muted"
                  >
                    <Info className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    Chat Info
                  </button>
                  <div className="mx-2 border-t border-border/50" />
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false)
                      onDelete()
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-sm text-destructive transition hover:bg-destructive/10"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Delete Chat
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function MessageBubble({ message, isStreaming }: { message: UIMessage; isStreaming?: boolean }) {
  const isUser = message.role === 'user'
  
  // Check if the message has any visible content
  const hasVisibleContent = message.parts.some(part => {
    if (part.type === 'text') return part.text.length > 0
    if (part.type === 'reasoning') return part.text.length > 0
    if (part.type.startsWith('tool-')) {
      // Show tool call if it's not in a state that returns null from ToolCallPart
      return ['input-streaming', 'input-available', 'output-available', 'output-error'].includes((part as any).state)
    }
    return false
  })

  return (
    <div className={`flex w-full ${isUser ? 'justify-end' : 'justify-start'}`}>
      {!isUser && (
        <div className="mr-3 mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
          <Sparkles className="h-4 w-4 text-primary" />
        </div>
      )}
      <div
        className={`max-w-[90%] ${isUser ? 'sm:max-w-[80%]' : 'sm:max-w-[95%]'} rounded-2xl px-4 py-3 text-sm leading-relaxed ${
          isUser
            ? 'bg-primary text-primary-foreground rounded-br-sm'
            : 'bg-muted text-foreground rounded-bl-sm w-full'
        }`}
      >
        {!isUser && !hasVisibleContent && isStreaming ? (
          <div className="flex gap-1 py-1">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/40 [animation-delay:0ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/40 [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground/40 [animation-delay:300ms]" />
          </div>
        ) : (
          message.parts.map((part, i) => {
            if (part.type === 'text') {
              return (
                <span key={i} className="whitespace-pre-wrap">
                  {part.text}
                </span>
              )
            }

            if (part.type === 'reasoning') {
              return (
                <div key={i} className="mb-2 border-l-2 border-primary/20 pl-3 text-muted-foreground italic bg-primary/5 py-1 rounded-r-lg">
                  {part.text}
                </div>
              )
            }

            if (part.type.startsWith('tool-')) {
              return <ToolRenderer key={i} part={part} />
            }

            return null
          })
        )}
      </div>
    </div>
  )
}

function ThinkingIndicator() {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
        <Sparkles className="h-4 w-4 text-primary" />
      </div>
      <div className="flex gap-1 rounded-2xl bg-muted px-4 py-3">
        <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/50 [animation-delay:0ms]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/50 [animation-delay:150ms]" />
        <span className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground/50 [animation-delay:300ms]" />
      </div>
    </div>
  )
}

function ErrorBubble({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div className="flex w-full justify-start">
      <div className="mr-3 mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-destructive/10">
        <AlertCircle className="h-4 w-4 text-destructive" />
      </div>
      <div className="flex max-w-[90%] sm:max-w-[80%] flex-col gap-3 rounded-2xl rounded-bl-sm border border-destructive/20 bg-destructive/5 px-4 py-3">
        <p className="text-sm text-destructive">
          {message || 'Something went wrong. Please try again.'}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="flex w-fit items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive transition hover:bg-destructive/20"
        >
          <RefreshCw className="h-3 w-3" />
          Retry
        </button>
      </div>
    </div>
  )
}

function WelcomeScreen({
  onSuggestionClick,
}: {
  onSuggestionClick: (text: string) => void
}) {
  return (
    <div className="relative flex h-full flex-col items-center justify-center px-6 text-center">
      {/* Mobile-only logo — top-left corner of the home/welcome screen */}
      <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2 lg:hidden">
        <div className="flex h-8 w-8 items-center justify-center rounded border bg-primary text-[10px] font-bold text-primary-foreground shadow">
          UM
        </div>
      </div>

      <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10">
        <Sparkles className="h-8 w-8 text-primary" />
      </div>
      <h1 className="font-heading mb-2 text-3xl text-foreground">
        How can I help you?
      </h1>
      <p className="mb-10 text-muted-foreground">
        Start a conversation or pick a suggestion below.
      </p>
      <div className="grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            onClick={() => onSuggestionClick(s)}
            className="rounded-xl border border-border bg-muted/50 px-4 py-3 text-left text-sm text-muted-foreground transition hover:border-primary/40 hover:bg-muted hover:text-foreground"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  )
}

// ChatHeader component removed - logic moved to UnifiedChatHeader


// ─── Main Component ──────────────────────────────────────────────────────────

interface ChatInterfaceProps {
  /**
   * Always provided:
   *  - Home page  → a fresh UUID generated server-side
   *  - Chat page  → the [id] URL param
   */
  chatId: string
  /** True only when rendered by the home page (/) */
  isNewChat?: boolean
  /** Pre-fetched messages from the server (auth users on /chat/[id]) */
  serverInitialMessages?: UIMessage[]
}

export function ChatInterface({
  chatId,
  isNewChat = false,
  serverInitialMessages,
}: ChatInterfaceProps) {
  const router = useRouter()
  const storage = useChatStorage()
  const { user, isAuth, isLoading: authLoading } = useAuth()
  const [input, setInput] = useState('')

  function handleNewChat() {
    router.push('/')
    router.refresh()
  }

  async function handleDeleteChat() {
    try {
      await storage.deleteChat(chatId)
    } catch {
      // ignore if deleteChat is not implemented
    }
    router.push('/')
    router.refresh()
  }

  const messagesEndRef = useRef<HTMLDivElement>(null)

  /** Tracks previous isAuth value to detect login/logout transitions */
  const prevIsAuth = useRef<boolean | null>(null)

  /**
   * Tracks whether we have already called history.replaceState to update the URL.
   * Using a ref so it doesn't trigger re-renders.
   * - Home page (isNewChat=true): starts false → set to true after first send
   * - Chat page (isNewChat=false): starts true  → never needed
   */
  const hasNavigated = useRef(!isNewChat)

  /**
   * Controls the welcome screen vs. messages pane.
   * Home page starts on WelcomeScreen; hides on first send.
   */
  const [showWelcome, setShowWelcome] = useState(
    isNewChat && !serverInitialMessages?.length,
  )

  /**
   * Chat title shown in the floating pill header.
   * Initialised from server messages (existing chat page) or 'Untitled' (new chat).
   * Updated to the derived title once the first AI response finishes.
   */
  const [chatTitle, setChatTitle] = useState<string>(() =>
    serverInitialMessages?.length
      ? getTitleFromMessages(serverInitialMessages)
      : 'Untitled',
  )

  const [localMessageCount, setLocalMessageCount] = useState<number | null>(null)

  useEffect(() => {
    if (user?.isAnonymous) {
      const lastAt = new Date(user.lastMessageAt)
      const isNewDay = lastAt.toDateString() !== new Date().toDateString()
      setLocalMessageCount(isNewDay ? 0 : user.messageCount || 0)
    } else {
      setLocalMessageCount(null)
    }
  }, [user?.isAnonymous, user?.messageCount, user?.lastMessageAt])

  /**
   * Always-fresh ref for isAuth.
   * Read inside onFinish (which is captured at useChat() call time) to avoid
   * a stale closure where isAuth reflects the value at mount rather than
   * the value when the stream actually completes.
   */
  const isAuthRef = useRef(isAuth)
  useEffect(() => { isAuthRef.current = isAuth }, [isAuth])

  const { messages, setMessages, sendMessage, status, stop, error } = useChat({
    id: chatId,
    messages: serverInitialMessages ?? [],
    onFinish: ({ messages: allMessages }) => {
      // Guests: no persistence — refresh on /chat/[id] redirects to home.
      // Auth users: save to DB via API.
      // Read isAuthRef (not isAuth) so we always have the current value,
      // not the value captured when useChat was first called.
      if (!isAuthRef.current) return
      const title = getTitleFromMessages(allMessages)
      storage.saveChat(chatId, allMessages, title)
      // Update the floating title pill once the full response is in.
      setChatTitle(title)
    },
  })

  /**
   * Always-fresh ref for messages.
   * Read in the login-transition effect below to avoid the stale-closure
   * problem caused by intentionally omitting `messages` from that effect's deps.
   */
  const messagesRef = useRef(messages)
  useEffect(() => { messagesRef.current = messages }, [messages])

  // ── Login / Logout transitions ────────────────────────────────────────────
  // Compares current isAuth against the previously recorded value to detect
  // direction of change (login vs logout) without an extra state variable.
  useEffect(() => {
    if (authLoading) return

    const wasAuth = prevIsAuth.current
    prevIsAuth.current = isAuth

    // Skip the very first render — just record the initial state.
    if (wasAuth === null) return

    if (wasAuth && !isAuth) {
      // ── Logged OUT ────────────────────────────────────────────────────────
      // Guest can't access an auth-owned chat, so redirect home regardless
      // of whether this is a new chat or an existing one.
      router.replace('/')
      return
    }

    if (!wasAuth && isAuth) {
      // ── Logged IN ─────────────────────────────────────────────────────────
      // The conversation existed only in React state (useChat in-memory).
      // Persist it to the DB now so a future refresh works correctly.
      // Use messagesRef so we always read the latest snapshot, not the stale
      // value captured when this effect was last registered.
      if (messagesRef.current.length > 0) {
        const title = getTitleFromMessages(messagesRef.current)
        storage.saveChat(chatId, messagesRef.current, title)
      }
    }
  }, [isAuth, authLoading]) // eslint-disable-line

  // ── Auto-scroll ───────────────────────────────────────────────────────────
  // Only scroll when a new message is added or when streaming begins —
  // not on every status cycle tick, so we don't interrupt a user who has
  // intentionally scrolled up to re-read earlier messages.
  const prevMsgCountRef = useRef(messages.length)
  useEffect(() => {
    const grew = messages.length > prevMsgCountRef.current
    if (grew || status === 'submitted') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMsgCountRef.current = messages.length
  }, [messages.length, status])

  // ─── Derived values ───────────────────────────────────────────────────────

  const isStreaming = status === 'streaming' || status === 'submitted'
  const messagesLeft =
    user?.isAnonymous && localMessageCount !== null
      ? Math.max(0, 10 - localMessageCount)
      : null
  const guestLimitReached = messagesLeft !== null && messagesLeft <= 0

  // ─── Handlers ─────────────────────────────────────────────────────────────

  const handleSend = useCallback(() => {
    const text = input.trim()
    if (!text) return
    if (status !== 'ready' && status !== 'error') return
    // Hard block when the guest daily limit is exhausted.
    if (guestLimitReached) return

    setInput('')
    // Always hide welcome screen — calling this when already false is a no-op.
    setShowWelcome(false)

    if (!hasNavigated.current) {
      // Use history.replaceState (native browser API) instead of router.replace.
      // router.replace triggers a full Next.js server navigation which causes the
      // /chat/[id] server component to run its auth check and redirect guests to /.
      // history.replaceState only updates the URL bar — no server round-trip, no
      // re-render, no redirect. Perfect for this use-case.
      history.replaceState(null, '', `/chat/${chatId}`)
      hasNavigated.current = true
    }

    if (user?.isAnonymous && localMessageCount !== null) {
      setLocalMessageCount((prev) => (prev || 0) + 1)
    }

    sendMessage({ text })
  }, [input, status, chatId, user?.isAnonymous, localMessageCount, guestLimitReached, sendMessage])

  /**
   * Retry the last user message after an error.
   * Before re-sending, we trim any trailing partial/incomplete AI messages
   * from the list so the UI doesn't end up with duplicate bubbles.
   */
  const handleRetry = useCallback(() => {
    // Walk backwards to find the last user message index
    let lastUserIdx = -1
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') { lastUserIdx = i; break }
    }
    if (lastUserIdx === -1) return

    const lastUserMsg = messages[lastUserIdx]
    const textPart = lastUserMsg.parts?.find((p) => p.type === 'text')
    const text = (textPart as { type: 'text'; text: string } | undefined)?.text
    if (!text) return

    // Drop everything after the last user message (partial AI response)
    setMessages(messages.slice(0, lastUserIdx + 1))
    sendMessage({ text })
  }, [messages, setMessages, sendMessage])

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="flex h-full flex-col">
      {/* ── Guest Message Counter ── */}
      {user?.isAnonymous && (
        <div className="flex shrink-0 items-center justify-center border-b border-border bg-muted/20 px-6 py-2">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <Sparkles className="h-3 w-3" />
            <span>Guest Messages Left: {messagesLeft} / 10</span>
          </div>
        </div>
      )}

      {/* ── Messages ── */}
      <div className="flex-1 overflow-y-auto">
        {showWelcome ? (
          <WelcomeScreen onSuggestionClick={(s) => setInput(s)} />
        ) : (
          // Relative container so the sticky title pill sticks to the top of
          // THIS scrolling area, not the viewport.
          <div className="relative mx-auto max-w-3xl px-4 pb-6">
            {/* Unified Floating Header (mobile & desktop) */}
            <UnifiedChatHeader 
              title={chatTitle} 
              onNewChat={handleNewChat} 
              onDelete={handleDeleteChat} 
              isNewChat={isNewChat}
            />

            <div className="mt-2 space-y-6">
              {messages.map((m) => (
                <MessageBubble 
                  key={m.id} 
                  message={m} 
                  isStreaming={status === 'streaming' && m.id === messages[messages.length - 1]?.id} 
                />
              ))}
              {status === 'submitted' && <ThinkingIndicator />}
              {error && (
                <ErrorBubble
                  message={error.message || 'Something went wrong. Please try again.'}
                  onRetry={handleRetry}
                />
              )}
              <div ref={messagesEndRef} />
            </div>
          </div>
        )}
      </div>

      {/* ── Input bar ── */}
      <div className="shrink-0 bg-background">
        <div className="relative mx-auto flex max-w-3xl items-center gap-2 rounded-2xl border border-border bg-muted/30 px-4 py-3 shadow-sm focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/20 transition">
          <textarea
            value={input}
            onChange={(e) => {
              setInput(e.target.value)
              e.target.style.height = 'auto'
              e.target.style.height = Math.min(e.target.scrollHeight, 160) + 'px'
            }}
            onKeyDown={handleKeyDown}
            placeholder={guestLimitReached ? 'Connect your wallet to keep chatting…' : 'Message…'}
            disabled={isStreaming || guestLimitReached}
            rows={1}
            aria-label="Chat message input"
            className="max-h-40 min-h-7 flex-1 resize-none bg-transparent text-md text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50"
          />

          {status === 'submitted' ? (
            <button
              type="button"
              disabled
              title="Sending message..."
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/50 text-primary-foreground cursor-not-allowed"
            >
              <Loader2 className="h-4 w-4 animate-spin" />
            </button>
          ) : isStreaming ? (
            <button
              type="button"
              onClick={() => stop()}
              title="Stop generation"
              aria-label="Stop generation"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-destructive text-destructive-foreground transition hover:bg-destructive/80"
            >
              <Square className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSend}
              disabled={!input.trim() || guestLimitReached}
              title="Send message"
              aria-label="Send message"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* {guestLimitReached ? (
          <p className="mt-2 text-center text-xs font-medium text-destructive/80">
            Daily guest limit reached. Connect your wallet to continue.
          </p>
        ) : (
          <p className="mt-2 text-center text-xs text-muted-foreground/60">
            {isAuth ? 'Chats are saved to your account.' : 'Guest mode — chats are temporary.'}
          </p>
        )} */}
      </div>
    </div>
  )
}
