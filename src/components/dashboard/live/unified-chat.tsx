"use client"

import { useRelayChat } from "@/hooks/use-relay-chat"
import { useChatSSE } from "@/hooks/use-chat-sse"
import { useLocalChat } from "@/hooks/use-local-chat"
import {
    ChatExecutionModeToggle,
    ChatExecutionMode,
} from "./chat-execution-mode-toggle"
import { createLogger } from "@/lib/logger"
import { useCallback, useRef, useEffect, useState, useMemo } from "react"
import { ExternalLink } from "lucide-react"
import { ChatMessageList, RenderableChatMessage } from "./chat-message-list"
import { ChatCommandPalette, CommandItem } from "./chat-command-palette"
import { UserCard } from "./user-card"
import { useChatSettings } from "@/hooks/use-chat-settings"

interface UnifiedChatProps {
    platforms: string[]
    activePlatform?: string
    /** Hide the popout button when rendered inside the popout window itself */
    hidePopout?: boolean
    /** Map of platform -> channel username for local chat mode */
    channels?: Record<string, string>
}

const COMMANDS: CommandItem[] = [
    {
        name: "/timeout",
        description: "Timeout a user",
        usage: "/timeout <username> [duration] [reason]",
    },
    {
        name: "/ban",
        description: "Ban a user",
        usage: "/ban <username> [reason]",
    },
    { name: "/unban", description: "Unban a user", usage: "/unban <username>" },
    {
        name: "/me",
        description: "Send an action message",
        usage: "/me <message>",
    },
    {
        name: "/slow",
        description: "Slow mode on/off",
        usage: "/slow [seconds] | /slow on | /slow off",
    },
    {
        name: "/subscribers",
        description: "Subscribers-only on/off",
        usage: "/subscribers | /subscribersoff",
    },
]

const logger = createLogger("UnifiedChat")

const CHAT_HISTORY_KEY = "unified_chat_history_v2"
const MAX_PERSISTED_MESSAGES = 200

/** Load persisted session chat history */
function loadPersistedHistory(): RenderableChatMessage[] {
    if (typeof window === "undefined") return []
    try {
        const raw = window.sessionStorage.getItem(CHAT_HISTORY_KEY)
        if (!raw) return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        // Filter out garbage from older buggy sessions: messages with no
        // real author (e.g. the "Anonymous" flood from #general) or no content
        return parsed.filter(
            (m: RenderableChatMessage) =>
                !!m.content &&
                !!m.author &&
                m.author !== "Anonymous" &&
                !!m.timestamp
        )
    } catch {
        return []
    }
}

/** Save chat history to sessionStorage (kept per browser session) */
function persistHistory(messages: RenderableChatMessage[]) {
    if (typeof window === "undefined") return
    try {
        const trimmed = messages.slice(-MAX_PERSISTED_MESSAGES)
        window.sessionStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(trimmed))
    } catch {
        // Storage full or unavailable — ignore
    }
}

/** Open the OBS-friendly popout chat in a separate window */
function openChatPopout(url: string) {
    if (typeof window === "undefined") return
    window.open(
        url,
        "ChatPopout",
        "width=420,height=640,resizable=yes,scrollbars=yes"
    )
}

const DUP_WINDOW_MS = 10000

function deduplicateAndGroup(
    all: RenderableChatMessage[]
): (RenderableChatMessage & { duplicateCount: number })[] {
    const groups: RenderableChatMessage[][] = []
    const used = new Set<string>()

    for (const msg of all) {
        if (used.has(msg.id)) continue
        const key = `${msg.author.toLowerCase()}|${msg.content?.trim() || ""}`
        const cluster: RenderableChatMessage[] = [msg]
        used.add(msg.id)

        for (const other of all) {
            if (used.has(other.id)) continue
            const otherKey = `${other.author.toLowerCase()}|${other.content?.trim() || ""}`
            if (
                key === otherKey &&
                Math.abs(other.timestamp - msg.timestamp) < DUP_WINDOW_MS
            ) {
                cluster.push(other)
                used.add(other.id)
            }
        }

        groups.push(cluster)
    }

    return groups
        .map(g => ({
            ...g[0],
            duplicateCount: g.length,
            platformIcons: [...new Set(g.map(m => m.platform))],
        }))
        .sort((a, b) => a.timestamp - b.timestamp)
}

const PLATFORM_COLORS: Record<string, string> = {
    twitch: "bg-purple-600",
    kick: "bg-emerald-600",
    youtube: "bg-red-600",
    facebook: "bg-blue-600",
    instagram: "bg-pink-600",
    tiktok: "bg-neutral-600",
    linkedin: "bg-blue-800",
}

export function UnifiedChat({
    platforms,
    activePlatform,
    hidePopout = false,
    channels = {},
}: UnifiedChatProps) {
    const [executionMode, setExecutionMode] =
        useState<ChatExecutionMode>("cloud")
    const isCloud = executionMode === "cloud"
    // Only ONE cloud pipeline may poll the YouTube API at a time:
    // relay + SSE simultaneously double-burn quota (search.list = 100u).
    // SSE is the built-in default pipeline (/api/live/chat/stream);
    // the external relay is kept disabled to avoid duplicate consumption.
    const useRelayPipeline = false
    const relay = useRelayChat(useRelayPipeline)
    const sse = useChatSSE(platforms, isCloud)
    const local = useLocalChat(platforms, executionMode === "local", channels)
    const [enabledPlatforms, setEnabledPlatforms] = useState<Set<string>>(
        new Set(platforms)
    )
    const [sendMode, setSendMode] = useState<string>(platforms[0] || "twitch")
    const [persistedHistory] = useState<RenderableChatMessage[]>(() =>
        loadPersistedHistory()
    )
    const [selectedUser, setSelectedUser] = useState<
        (RenderableChatMessage & { duplicateCount: number }) | null
    >(null)
    const { settings, updateSettings } = useChatSettings()
    const [showSettingsModal, setShowSettingsModal] = useState(false)

    useEffect(() => {
        const saved = localStorage.getItem(
            "chat_execution_mode"
        ) as ChatExecutionMode
        if (saved === "cloud" || saved === "local") {
            setExecutionMode(saved)
        }
    }, [])

    const handleModeChange = (mode: ChatExecutionMode) => {
        setExecutionMode(mode)
        localStorage.setItem("chat_execution_mode", mode)
    }

    useEffect(() => {
        setEnabledPlatforms(new Set(platforms))
        if (!platforms.includes(sendMode) && sendMode !== "all") {
            setSendMode(platforms[0] || "twitch")
        }
    }, [platforms, sendMode])

    const allMessages: RenderableChatMessage[] = useMemo(() => {
        if (executionMode === "local") {
            return local.messages.map(m => ({
                id: m.id,
                author: m.user?.displayName || m.user?.username || "Anonymous",
                content: m.content,
                platform: m.platform,
                timestamp: m.timestamp,
                userId: m.user?.id,
                displayName: m.user?.displayName,
            }))
        }

        const relayMsgs: RenderableChatMessage[] = relay.messages.map(m => ({
            id: m.id,
            author: m.user?.displayName || m.user?.username || "Anonymous",
            content: m.content,
            platform: m.platform,
            timestamp: m.timestamp,
            userId: m.user?.id,
            displayName: m.user?.displayName,
            isBroadcaster: m.user?.isBroadcaster,
            isModerator: m.user?.isModerator,
            isSubscriber: m.user?.isSubscriber,
            isVip: (m.user as { isVip?: boolean })?.isVip,
        }))

        const sseMsgs: RenderableChatMessage[] = sse.messages.map(m => ({
            id: m.id,
            author: m.user?.displayName || m.user?.username || "Anonymous",
            content: m.content,
            platform: m.platform,
            timestamp: m.timestamp,
            userId: m.user?.id,
            displayName: m.user?.displayName,
            isBroadcaster: m.user?.isBroadcaster,
            isModerator: m.user?.isModerator,
            isSubscriber: m.user?.isSubscriber,
            isVip: m.user?.isVip,
        }))

        return [...relayMsgs, ...sseMsgs]
    }, [executionMode, local.messages, relay.messages, sse.messages])

    // Merge persisted session history so chat survives F5 / page navigation.
    const mergedMessages = useMemo(() => {
        if (persistedHistory.length === 0) return allMessages
        const byId = new Set(allMessages.map(m => m.id))
        const uniqPersisted = persistedHistory.filter(m => !byId.has(m.id))
        return [...allMessages, ...uniqPersisted].sort(
            (a, b) => a.timestamp - b.timestamp
        )
    }, [allMessages, persistedHistory])

    // Keep sessionStorage in sync with the live + persisted message stream
    useEffect(() => {
        persistHistory(mergedMessages)
    }, [mergedMessages])

    const groupedMessages = useMemo(() => {
        const filtered = mergedMessages.filter(m =>
            enabledPlatforms.has(m.platform)
        )
        return deduplicateAndGroup(filtered)
    }, [mergedMessages, enabledPlatforms])

    const platformCounts = useMemo(() => {
        const counts: Record<string, number> = {}
        for (const m of mergedMessages) {
            counts[m.platform] = (counts[m.platform] || 0) + 1
        }
        return counts
    }, [mergedMessages])

    const statusText =
        executionMode === "local"
            ? local.isConnected
                ? "Connected"
                : "Disconnected"
            : sse.isConnected
              ? "Connected"
              : "Disconnected"

    const [input, setInput] = useState("")
    const [_historyIndex, setHistoryIndex] = useState(-1)
    const [showCommands, setShowCommands] = useState(false)
    const [selectedCmd, setSelectedCmd] = useState(0)
    const historyRef = useRef<string[]>([])
    const messagesEndRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!selectedUser) {
            messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
        }
    }, [groupedMessages, selectedUser])

    const filteredCommands = useMemo(() => {
        if (!input.startsWith("/")) return []
        const query = input.slice(1).toLowerCase()
        return COMMANDS.filter(cmd =>
            cmd.name.slice(1).toLowerCase().startsWith(query)
        )
    }, [input])

    useEffect(() => {
        if (input.startsWith("/") && filteredCommands.length > 0) {
            setShowCommands(true)
            setSelectedCmd(0)
        } else {
            setShowCommands(false)
        }
    }, [input, filteredCommands.length])

    const togglePlatform = useCallback((p: string) => {
        setEnabledPlatforms(prev => {
            const next = new Set(prev)
            if (next.has(p)) {
                if (next.size > 1) next.delete(p)
            } else next.add(p)
            return next
        })
    }, [])

    const [sendError, setSendError] = useState<string | null>(null)
    const [sendingPlatforms, setSendingPlatforms] = useState<Set<string>>(
        () => new Set()
    )
    const sendingPlatformsRef = useRef(new Set<string>())

    const handleSend = useCallback(async () => {
        const text = input.trim()
        if (!text) return

        const targetPlatforms = sendMode === "all" ? platforms : [sendMode]
        const availablePlatforms = targetPlatforms.filter(
            platform => !sendingPlatformsRef.current.has(platform)
        )
        if (availablePlatforms.length === 0) return

        for (const platform of availablePlatforms) {
            sendingPlatformsRef.current.add(platform)
        }
        setSendingPlatforms(new Set(sendingPlatformsRef.current))
        setSendError(null)

        if (!historyRef.current.includes(text)) {
            historyRef.current.push(text)
        }
        setHistoryIndex(-1)

        try {
            const results = await Promise.all(
                availablePlatforms.map(async platform => {
                    try {
                        const res = await fetch("/api/live/chat/send", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                platform,
                                message: text,
                            }),
                            signal: AbortSignal.timeout(25_000),
                        })
                        const data = await res.json().catch(() => ({}))
                        return {
                            platform,
                            ok: res.ok && data.success !== false,
                            error:
                                data.message ||
                                data.error ||
                                `HTTP ${res.status}`,
                        }
                    } catch (error) {
                        return {
                            platform,
                            ok: false,
                            error:
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                        }
                    }
                })
            )

            const failures = results.filter(result => !result.ok)
            if (failures.length > 0) {
                setSendError(
                    failures
                        .map(failure => {
                            const platform = failure.platform.toUpperCase()
                            const details = failure.error
                            const friendlyDetails =
                                failure.platform === "kick" &&
                                /4001|pusher|cluster/i.test(details)
                                    ? "Kick está indisponível para o chat no momento. Tente novamente mais tarde ou escolha outra plataforma."
                                    : /timed out|timeout|abort/i.test(details)
                                      ? "A plataforma demorou para responder. Sua mensagem não foi confirmada; tente novamente."
                                      : details
                            return `${platform}: ${friendlyDetails}`
                        })
                        .join(" | ")
                )
                logger.error("Failed to send message to platform(s)", {
                    failures,
                })
            } else {
                setInput(current => (current === text ? "" : current))
                setShowCommands(false)
            }
        } finally {
            for (const platform of availablePlatforms) {
                sendingPlatformsRef.current.delete(platform)
            }
            setSendingPlatforms(new Set(sendingPlatformsRef.current))
        }
    }, [input, sendMode, platforms])

    const handleModerate = useCallback(
        (action: string, duration?: number) => {
            if (!selectedUser) return
            // Moderation goes through the REST chat-send route (works with
            // the SSE pipeline; the relay WebSocket is disabled by default):
            // Twitch maps /ban /timeout /unban to Helix moderation calls.
            const target = selectedUser.author
            const commands: Record<string, string> = {
                timeout: `/timeout ${target} ${duration || 600}`,
                ban: `/ban ${target}`,
                unban: `/unban ${target}`,
            }
            const command = commands[action]
            if (!command) {
                logger.warn("Unsupported moderation action", { action })
                return
            }
            fetch("/api/live/chat/send", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    platform: selectedUser.platform,
                    message: command,
                }),
            }).catch(err => {
                logger.error("Moderation REST request failed", { err })
            })
        },
        [selectedUser]
    )

    const getPlatformBadge = (platform: string) => {
        const lower = platform.toLowerCase()
        const labels: Record<string, string> = {
            twitch: "TW",
            kick: "KC",
            youtube: "YT",
            facebook: "FB",
            instagram: "IG",
            tiktok: "TK",
            linkedin: "LI",
        }
        return {
            label: labels[lower] || lower.slice(0, 2).toUpperCase(),
            bgClass: PLATFORM_COLORS[lower] || "bg-neutral-600",
        }
    }

    return (
        <div className="flex flex-col h-[500px]">
            <div className="flex items-center justify-between mb-2 border-b border-neutral-800 pb-2 flex-wrap gap-2">
                <div className="flex gap-1 flex-wrap items-center">
                    {platforms.map(p => {
                        const badge = getPlatformBadge(p)
                        const isEnabled = enabledPlatforms.has(p)
                        return (
                            <button
                                key={p}
                                onClick={() => togglePlatform(p)}
                                className={`px-2 py-1 rounded text-xs font-medium transition flex items-center gap-1 ${
                                    isEnabled
                                        ? `${badge.bgClass} text-white`
                                        : "bg-card text-neutral-500 line-through"
                                }`}
                                title={`${isEnabled ? "Click to hide" : "Click to show"} ${p}`}
                            >
                                {p.toUpperCase()}
                                {platformCounts[p]
                                    ? ` (${platformCounts[p]})`
                                    : ""}
                            </button>
                        )
                    })}
                </div>
                <div className="flex items-center gap-2">
                    <ChatExecutionModeToggle
                        mode={executionMode}
                        onChange={handleModeChange}
                    />
                    {activePlatform && !hidePopout && (
                        <button
                            type="button"
                            onClick={() =>
                                openChatPopout(
                                    `/dashboard/live/chat-popout${activePlatform ? `?platform=${encodeURIComponent(activePlatform)}` : ""}`
                                )
                            }
                            title="Abrir chat em popup (OBS / Browser Source)"
                            className="inline-flex items-center gap-1 rounded-full border border-neutral-700 bg-card px-2.5 py-1 text-xs font-medium text-neutral-200 transition hover:bg-neutral-700"
                        >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Popout
                        </button>
                    )}
                    <div className="flex items-center gap-1.5 text-[10px] text-neutral-400 shrink-0">
                        <span
                            className={`h-2 w-2 rounded-full ${statusText === "Disconnected" ? "bg-red-500" : "bg-emerald-500"}`}
                        />
                        {statusText}
                    </div>
                </div>
            </div>

            <div className="flex-1 flex gap-3 min-h-0 relative">
                <div className="flex-1 flex flex-col min-w-0">
                    {showSettingsModal && (
                        <div className="mb-2 rounded-xl border border-neutral-700 bg-neutral-900/95 p-3 text-xs text-neutral-200 shadow-xl backdrop-blur-md">
                            <div className="flex items-center justify-between border-b border-neutral-800 pb-2 mb-3">
                                <span className="font-semibold text-neutral-100 flex items-center gap-1">
                                    ⚙️ Chat Configuration
                                </span>
                                <button
                                    onClick={() => setShowSettingsModal(false)}
                                    className="text-neutral-400 hover:text-white"
                                >
                                    ✕
                                </button>
                            </div>
                            <div className="space-y-3">
                                <label className="flex items-center justify-between cursor-pointer">
                                    <span>Show Message Timestamps</span>
                                    <input
                                        type="checkbox"
                                        checked={settings.showTimestamps}
                                        onChange={e =>
                                            updateSettings({
                                                showTimestamps:
                                                    e.target.checked,
                                            })
                                        }
                                        className="rounded border-neutral-700 bg-neutral-800 text-indigo-600 focus:ring-indigo-500"
                                    />
                                </label>
                                <label className="flex items-center justify-between cursor-pointer">
                                    <span>
                                        Unify Creator Display Name Across
                                        Platforms
                                    </span>
                                    <input
                                        type="checkbox"
                                        checked={settings.useUniversalNickname}
                                        onChange={e =>
                                            updateSettings({
                                                useUniversalNickname:
                                                    e.target.checked,
                                            })
                                        }
                                        className="rounded border-neutral-700 bg-neutral-800 text-indigo-600 focus:ring-indigo-500"
                                    />
                                </label>
                                <label className="flex items-center justify-between cursor-pointer">
                                    <span>Show Platform Badges</span>
                                    <input
                                        type="checkbox"
                                        checked={settings.showBadges}
                                        onChange={e =>
                                            updateSettings({
                                                showBadges: e.target.checked,
                                            })
                                        }
                                        className="rounded border-neutral-700 bg-neutral-800 text-indigo-600 focus:ring-indigo-500"
                                    />
                                </label>
                                <div className="flex items-center justify-between">
                                    <span>Font Size</span>
                                    <select
                                        value={settings.fontSize}
                                        onChange={e =>
                                            updateSettings({
                                                fontSize: e.target.value as
                                                    | "xs"
                                                    | "sm"
                                                    | "md"
                                                    | "lg",
                                            })
                                        }
                                        className="rounded border border-neutral-700 bg-neutral-800 px-2 py-1 text-xs text-neutral-200"
                                    >
                                        <option value="xs">Small</option>
                                        <option value="sm">Medium</option>
                                        <option value="md">Large</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                    )}
                    <ChatMessageList
                        messages={groupedMessages}
                        getPlatformBadge={getPlatformBadge}
                        messagesEndRef={messagesEndRef}
                        onUserClick={msg => setSelectedUser(msg)}
                        showTimestamps={settings.showTimestamps}
                        fontSize={settings.fontSize}
                    />
                </div>

                {selectedUser && (
                    <div className="w-60 shrink-0">
                        <UserCard
                            username={selectedUser.author}
                            displayName={
                                selectedUser.displayName || selectedUser.author
                            }
                            platform={selectedUser.platform}
                            userId={selectedUser.userId || selectedUser.author}
                            platformBadge={getPlatformBadge(
                                selectedUser.platform
                            )}
                            isBroadcaster={selectedUser.isBroadcaster}
                            isModerator={selectedUser.isModerator}
                            isSubscriber={selectedUser.isSubscriber}
                            isVip={selectedUser.isVip}
                            onClose={() => setSelectedUser(null)}
                            onModerate={handleModerate}
                        />
                    </div>
                )}
            </div>

            <div className="relative mt-auto">
                {(sendError ||
                    (executionMode === "cloud" ? sse.error : null)) && (
                    <div className="mb-2 flex items-center justify-between rounded-lg border border-red-500/30 bg-red-950/80 px-3 py-1.5 text-xs text-red-200 backdrop-blur-sm">
                        <span>
                            ⚠️{" "}
                            {sendError ||
                                `${(sse.error?.platform || "Chat").toUpperCase()}: ${sse.error?.error || "Connection failed"}`}
                        </span>
                        <button
                            onClick={() => {
                                setSendError(null)
                                sse.clearError()
                            }}
                            className="ml-2 font-bold hover:text-white"
                        >
                            ✕
                        </button>
                    </div>
                )}
                {showCommands && (
                    <ChatCommandPalette
                        commands={filteredCommands}
                        selectedIndex={selectedCmd}
                        onSelect={cmd => {
                            setInput(cmd.name + " ")
                            setShowCommands(false)
                        }}
                    />
                )}
                <div className="flex gap-2">
                    <select
                        value={sendMode}
                        onChange={e => setSendMode(e.target.value)}
                        className="rounded-lg border border-neutral-700 bg-card px-2 py-2 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-none"
                    >
                        {platforms.map(p => (
                            <option key={p} value={p}>
                                {p.toUpperCase()}
                            </option>
                        ))}
                        {platforms.length > 1 && (
                            <option value="all">ALL</option>
                        )}
                    </select>
                    <input
                        type="text"
                        value={input}
                        onChange={e => setInput(e.target.value)}
                        onKeyDown={e => {
                            if (e.key === "Enter") {
                                e.preventDefault()
                                handleSend()
                            }
                        }}
                        placeholder={
                            sendMode === "all"
                                ? "Message all platforms..."
                                : `Message #${sendMode}...`
                        }
                        className="flex-1 rounded-lg border border-neutral-700 bg-card px-3 py-2 text-xs text-neutral-100 placeholder-neutral-500 focus:border-neutral-500 focus:outline-none"
                    />
                    <button
                        onClick={handleSend}
                        disabled={
                            !input.trim() ||
                            (sendMode !== "all" &&
                                sendingPlatforms.has(sendMode))
                        }
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                    >
                        {sendMode === "all"
                            ? platforms.some(platform =>
                                  sendingPlatforms.has(platform)
                              )
                                ? "Sending..."
                                : "Send"
                            : sendingPlatforms.has(sendMode)
                              ? "Sending..."
                              : "Send"}
                    </button>
                </div>
            </div>
        </div>
    )
}
