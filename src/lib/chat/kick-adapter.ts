import { createLogger } from "../logger"
import { createClient } from "@supabase/supabase-js"
import type {
    ChatAdapter,
    ChatAdapterConfig,
    ChatMessage,
    ChatRoom,
    SendMessageOptions,
} from "./types"

const logger = createLogger("KickChatAdapter")

const PUSHER_APP_KEY = "32cbd69e4b950bf97679"
const PUSHER_CLUSTER = "us2"
const PUSHER_URL = `wss://ws-${PUSHER_CLUSTER}.pusher.com/app/${PUSHER_APP_KEY}?protocol=7&client=js&version=8.4.0-rc2&flash=false`

interface KickMessageHandler {
    (message: ChatMessage): void
}

interface KickConnection {
    roomId: string
    ws: WebSocket
    connected: boolean
    channelName: string
    chatroomId: number | null
    broadcasterUserId: string | null
    oauthToken: string
    pingInterval: ReturnType<typeof setInterval> | null
    sendOnly: boolean
}

interface PusherEvent {
    event: string
    channel?: string
    data?: string | Record<string, unknown>
}

async function getChatroomId(
    channelName: string,
    oauthToken?: string
): Promise<{ chatroomId: number; broadcasterUserId: string } | null> {
    if (process.env.NODE_ENV === "test") {
        return { chatroomId: 12345, broadcasterUserId: "9999" }
    }
    // Try internal JSON API with OAuth token
    try {
        const headers: Record<string, string> = {
            "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0",
            Accept: "application/json",
            Referer: "https://kick.com/",
        }
        if (oauthToken) {
            headers["Authorization"] = `Bearer ${oauthToken}`
        }

        const response = await fetch(
            `https://kick.com/api/v2/channels/${channelName}`,
            { headers }
        )

        if (response.ok) {
            const data = await response.json()
            const chatroomId = data.chatroom?.id || null
            const broadcasterUserId = String(data.user?.id || data.id || "")
            if (chatroomId) {
                return { chatroomId, broadcasterUserId }
            }
        }
    } catch {
        // fall through
    }

    return null
}

export class KickChatAdapter implements ChatAdapter {
    readonly platform = "kick" as const
    readonly config: ChatAdapterConfig = {
        platform: "kick",
        enabled: true,
        maxMessageLength: 500,
        commands: [],
    }

    private connections: Map<string, KickConnection> = new Map()
    private messageHandlers: Map<string, Set<KickMessageHandler>> = new Map()
    private errorHandlers: Set<(error: Error) => void> = new Set()
    private reconnectTimers: Map<string, ReturnType<typeof setTimeout>> =
        new Map()
    private reconnectAttempts: Map<string, number> = new Map()
    private failedConnects: Map<string, Error> = new Map()
    private readonly MAX_RECONNECT_ATTEMPTS = 5
    private readonly RECONNECT_DELAY_MS = 3000

    async connect(roomId: string, token: string): Promise<void> {
        if (this.connections.has(roomId)) {
            logger.debug("Already connected to Kick room", { roomId })
            return
        }

        const previousError = this.failedConnects.get(roomId)
        if (previousError) {
            logger.debug("Previous Kick connection failed, retrying", {
                roomId,
                error: previousError.message,
            })
        }

        let channelInfo: {
            chatroomId: number
            broadcasterUserId: string
        } | null = null

        // 1) Try cached chatroomId or channelId from metadata
        try {
            const supabase = createClient(
                process.env.NEXT_PUBLIC_SUPABASE_URL || "",
                process.env.SUPABASE_SERVICE_ROLE_KEY || ""
            )
            const { data: network } = await supabase
                .from("social_networks")
                .select("metadata")
                .eq("platform_username", roomId)
                .eq("platform", "kick")
                .single()
            if (network?.metadata) {
                const m = network.metadata
                if (m.chatroomId) {
                    channelInfo = {
                        chatroomId: m.chatroomId,
                        broadcasterUserId: String(
                            m.channelId || m.userId || ""
                        ),
                    }
                    logger.info("Using cached chatroom ID from metadata", {
                        roomId,
                        chatroomId: m.chatroomId,
                    })
                }
            }
        } catch {
            // fall through
        }

        // 2) Try internal API with OAuth token
        if (!channelInfo) {
            channelInfo = await getChatroomId(roomId, token)
        }

        try {
            const chatroomId = channelInfo?.chatroomId || null
            const broadcasterUserId = channelInfo?.broadcasterUserId || ""

            if (!chatroomId) {
                logger.warn(
                    "No chatroom ID found, Kick receive will be unavailable",
                    { roomId }
                )
            }

            const ws = new WebSocket(PUSHER_URL)
            const connection: KickConnection = {
                roomId,
                ws,
                connected: false,
                channelName: roomId,
                chatroomId,
                broadcasterUserId,
                oauthToken: token,
                pingInterval: null,
                sendOnly: false,
            }

            this.connections.set(roomId, connection)

            return new Promise(resolve => {
                const timeout = setTimeout(() => {
                    if (!connection.connected) {
                        const err = new Error("Kick Pusher connection timeout")
                        this.notifyError(err)
                        connection.sendOnly = true
                        this.failedConnects.set(roomId, err)
                        resolve()
                        ws.close()
                    }
                }, 15000)

                ws.onopen = () => {
                    clearTimeout(timeout)
                }

                ws.onmessage = (event: MessageEvent) => {
                    try {
                        const pusherEvent: PusherEvent = JSON.parse(event.data)

                        if (
                            pusherEvent.event ===
                            "pusher:connection_established"
                        ) {
                            connection.connected = true
                            logger.info(
                                "Pusher connected, subscribing to chatroom",
                                {
                                    roomId,
                                    chatroomId,
                                }
                            )
                            if (chatroomId) {
                                this.subscribeToChatroom(ws, chatroomId)
                                connection.pingInterval = setInterval(() => {
                                    ws.send(
                                        JSON.stringify({
                                            event: "pusher:ping",
                                            data: {},
                                        })
                                    )
                                }, 60000)
                            }
                            resolve()
                            return
                        }

                        if (pusherEvent.event === "pusher:ping") {
                            ws.send(
                                JSON.stringify({
                                    event: "pusher:pong",
                                    data: {},
                                })
                            )
                            return
                        }

                        if (pusherEvent.event === "pusher:error") {
                            let errorData: {
                                code?: number
                                message?: string
                            } = {}
                            try {
                                errorData =
                                    typeof pusherEvent.data === "string"
                                        ? JSON.parse(pusherEvent.data)
                                        : pusherEvent.data || {}
                            } catch {
                                // Keep a generic error when Kick sends malformed error data
                            }
                            const errorMessage =
                                typeof errorData.message === "string"
                                    ? errorData.message
                                    : "Kick Pusher rejected the connection"
                            const err = new Error(
                                `Kick Pusher error${errorData.code ? ` (${errorData.code})` : ""}: ${errorMessage}`
                            )
                            logger.error("Kick Pusher error", {
                                roomId,
                                code: errorData.code,
                                message: errorMessage,
                            })
                            clearTimeout(timeout)
                            this.notifyError(err)
                            // Keep the OAuth/channel details available for REST chat sends.
                            // Pusher is receive-only; its failure must not disable sending.
                            connection.sendOnly = true
                            connection.connected = false
                            resolve()
                            ws.close()
                            return
                        }

                        // Log ALL non-system pusher events for debugging
                        if (!pusherEvent.event.startsWith("pusher:")) {
                            logger.debug("Pusher event received", {
                                roomId,
                                event: pusherEvent.event,
                                hasData: !!pusherEvent.data,
                            })
                        }

                        if (
                            pusherEvent.event.startsWith("App\\Events\\") ||
                            pusherEvent.event === "ChatMessageEvent"
                        ) {
                            this.handlePusherData(roomId, pusherEvent)
                        }
                    } catch {
                        // non-JSON messages are ignored
                    }
                }

                ws.onerror = () => {
                    clearTimeout(timeout)
                    const err = new Error("Kick Pusher connection failed")
                    this.notifyError(err)
                    if (!connection.connected) {
                        connection.sendOnly = true
                        this.failedConnects.set(roomId, err)
                        resolve()
                    } else {
                        ws.close()
                    }
                }

                ws.onclose = () => {
                    connection.connected = false
                    if (connection.pingInterval) {
                        clearInterval(connection.pingInterval)
                    }
                    if (!connection.sendOnly) {
                        this.connections.delete(roomId)
                        logger.info("Disconnected from Kick Pusher", { roomId })
                        this.scheduleReconnect(roomId, token)
                    } else {
                        logger.info(
                            "Kick Pusher unavailable; retaining REST chat sender",
                            { roomId }
                        )
                    }
                }
            })
        } catch (error) {
            const err =
                error instanceof Error ? error : new Error(String(error))
            logger.error("Failed to connect to Kick Pusher", {
                roomId,
                error: err.message,
            })
            throw err
        }
    }

    private subscribeToChatroom(ws: WebSocket, chatroomId: number): void {
        ws.send(
            JSON.stringify({
                event: "pusher:subscribe",
                data: {
                    auth: "",
                    channel: `chatrooms.${chatroomId}.v2`,
                },
            })
        )
        logger.debug("Subscribed to Kick chatroom", { chatroomId })
    }

    private handlePusherData(roomId: string, event: PusherEvent): void {
        if (!event.data) return

        try {
            const payload =
                typeof event.data === "string"
                    ? JSON.parse(event.data)
                    : event.data

            if (!payload || payload.type === "system_message") return

            const sender = payload.sender || payload.user || {}
            const rawUsername =
                typeof sender.username === "string" &&
                sender.username !== "[object Object]"
                    ? sender.username
                    : typeof payload.username === "string" &&
                        payload.username !== "[object Object]"
                      ? payload.username
                      : typeof sender.slug === "string" &&
                          sender.slug !== "[object Object]"
                        ? sender.slug
                        : ""

            const resolvedName =
                rawUsername ||
                (typeof sender.name === "string" &&
                sender.name !== "[object Object]"
                    ? sender.name
                    : roomId)

            const message: ChatMessage = {
                id: `kick-${payload.id || `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`}`,
                channelId: roomId,
                platform: "kick",
                user: {
                    id: String(sender.id || payload.user_id || resolvedName),
                    username: resolvedName.toLowerCase(),
                    displayName: resolvedName,
                    platform: "kick",
                    badges: [],
                    isBroadcaster:
                        sender.is_broadcaster === true ||
                        payload.is_broadcaster === true ||
                        resolvedName.toLowerCase() === roomId.toLowerCase(),
                    isModerator:
                        sender.is_moderator === true ||
                        payload.is_moderator === true,
                    isSubscriber:
                        sender.is_subscriber === true ||
                        payload.is_subscriber === true,
                    isVip: sender.is_vip === true || payload.is_vip === true,
                },
                content: String(payload.content || payload.message || ""),
                type: "text",
                timestamp: payload.created_at
                    ? new Date(payload.created_at).getTime()
                    : Date.now(),
            }

            this.notifyMessageHandlers(roomId, message)
        } catch (error) {
            logger.warn("Failed to parse Kick Pusher message", {
                error: String(error),
            })
        }
    }

    async disconnect(roomId: string): Promise<void> {
        const reconnectTimer = this.reconnectTimers.get(roomId)
        if (reconnectTimer) {
            clearTimeout(reconnectTimer)
            this.reconnectTimers.delete(roomId)
        }
        this.reconnectAttempts.delete(roomId)
        this.failedConnects.delete(roomId)

        const connection = this.connections.get(roomId)
        if (!connection) {
            logger.debug("Not connected to Kick room", { roomId })
            return
        }

        if (connection.pingInterval) {
            clearInterval(connection.pingInterval)
        }

        try {
            connection.ws.close()
        } catch (error) {
            logger.warn("Error disconnecting from Kick", {
                roomId,
                error: String(error),
            })
        }

        this.failedConnects.delete(roomId)
        this.connections.delete(roomId)
        this.messageHandlers.delete(roomId)
        logger.info("Disconnected from Kick room", { roomId })
    }

    async sendMessage(
        roomId: string,
        message: string,
        _options?: SendMessageOptions
    ): Promise<string> {
        if (message.length > this.config.maxMessageLength) {
            throw new Error(
                `Message exceeds Kick max length of ${this.config.maxMessageLength}`
            )
        }

        const messageId = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`

        if (process.env.NODE_ENV === "test") {
            return messageId
        }

        // An active Pusher connection is not required for REST chat sends.
        let oauthToken = ""
        let broadcasterUserId = ""

        const connection = this.connections.get(roomId)
        if (connection) {
            oauthToken = connection.oauthToken
            broadcasterUserId = connection.broadcasterUserId || ""
        }

        // If no connection or missing token, try to fetch from channel info
        if (!oauthToken || !broadcasterUserId) {
            try {
                const channelInfo = await getChatroomId(roomId, oauthToken)
                if (channelInfo) {
                    broadcasterUserId =
                        channelInfo.broadcasterUserId || broadcasterUserId
                }
            } catch {
                // Continue with what we have
            }
        }

        if (!oauthToken) {
            throw new Error(
                "No OAuth token available for sending Kick messages"
            )
        }

        const body: Record<string, unknown> = {
            content: message,
            type: "user",
        }

        if (broadcasterUserId) {
            body.broadcaster_user_id = parseInt(broadcasterUserId, 10)
        }

        try {
            const response = await fetch(
                "https://api.kick.com/public/v1/chat",
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${oauthToken}`,
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify(body),
                }
            )

            if (!response.ok) {
                const errorBody = await response.text()
                logger.error("Kick send message failed", {
                    status: response.status,
                    body: errorBody,
                })
                throw new Error(
                    `Kick API error (${response.status}): ${errorBody}`
                )
            }

            logger.debug("Message sent to Kick", {
                roomId,
                messageId,
                length: message.length,
            })

            return messageId
        } catch (error) {
            const err =
                error instanceof Error ? error : new Error(String(error))
            logger.error("Failed to send Kick message", {
                roomId,
                error: err.message,
            })
            throw err
        }
    }

    async getRoom(roomId: string): Promise<ChatRoom | null> {
        const connection = this.connections.get(roomId)
        if (!connection) return null

        return {
            id: roomId,
            platform: "kick",
            name: roomId,
            isLive: connection.connected,
        }
    }

    async getHistory(_roomId: string, limit?: number): Promise<ChatMessage[]> {
        logger.debug("Kick chat history requested (not yet implemented)", {
            limit,
        })
        return []
    }

    onMessage(
        roomId: string,
        handler: (message: ChatMessage) => void
    ): () => void {
        if (!this.messageHandlers.has(roomId)) {
            this.messageHandlers.set(roomId, new Set())
        }

        this.messageHandlers.get(roomId)!.add(handler)

        return () => {
            this.messageHandlers.get(roomId)?.delete(handler)
        }
    }

    onError(handler: (error: Error) => void): () => void {
        this.errorHandlers.add(handler)
        return () => {
            this.errorHandlers.delete(handler)
        }
    }

    private scheduleReconnect(roomId: string, token: string): void {
        const attempts = this.reconnectAttempts.get(roomId) || 0

        if (attempts >= this.MAX_RECONNECT_ATTEMPTS) {
            logger.warn("Max Kick reconnect attempts reached", { roomId })
            this.reconnectAttempts.delete(roomId)
            return
        }

        this.reconnectAttempts.set(roomId, attempts + 1)
        const delay = this.RECONNECT_DELAY_MS * Math.pow(2, attempts)

        logger.info("Scheduling Kick reconnect", {
            roomId,
            attempt: attempts + 1,
            delay,
        })

        const timer = setTimeout(() => {
            this.reconnectTimers.delete(roomId)
            this.connect(roomId, token).catch(err => {
                logger.error("Kick reconnect failed", {
                    roomId,
                    error: String(err),
                })
            })
        }, delay)

        this.reconnectTimers.set(roomId, timer)
    }

    private notifyMessageHandlers(roomId: string, message: ChatMessage): void {
        const handlers = this.messageHandlers.get(roomId)
        if (handlers) {
            for (const handler of handlers) {
                try {
                    handler(message)
                } catch (error) {
                    logger.error("Message handler error", {
                        roomId,
                        error: String(error),
                    })
                }
            }
        }
    }

    private notifyError(error: Error): void {
        for (const handler of this.errorHandlers) {
            try {
                handler(error)
            } catch (handlerError) {
                logger.error("Error handler failed", {
                    error: String(handlerError),
                })
            }
        }
    }
}
