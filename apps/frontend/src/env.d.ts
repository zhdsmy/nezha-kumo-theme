interface EarlyWebSocket {
    ws: WebSocket
    frames: string[]
    opened: boolean
    closed: boolean
    error: boolean
}

interface Window {
    NezhaKumoConfig?: unknown
    __nktEarlyWs?: EarlyWebSocket
}

declare const __KUMO_VERSION__: string
declare const __KUMO_COMMIT__: string
