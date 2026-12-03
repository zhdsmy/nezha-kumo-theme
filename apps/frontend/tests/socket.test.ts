import { afterEach, expect, it, vi } from "vitest"

import { HIDDEN_CLOSE_MS, resilientSocket } from "../src/core/http"

class Socket {
    static instances: Socket[] = []
    readyState = 1
    onopen: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    onerror: (() => void) | null = null
    onclose: (() => void) | null = null
    close = vi.fn(() => {
        this.readyState = 3
        this.onclose?.()
    })
    constructor() {
        Socket.instances.push(this)
    }
}

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    Socket.instances = []
})

it("reconnects a silent open socket, ignores invalid frames, and cancels its timers on stop", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("WebSocket", Socket)
    const status = vi.fn()
    const connection = resilientSocket({
        url: () => "ws://test",
        onMessage: (data) => data === "valid",
        onStatus: status,
    })
    const first = Socket.instances[0]
    first.onopen?.()
    first.onmessage?.({ data: "valid" })
    expect(status).toHaveBeenLastCalledWith("open")
    await vi.advanceTimersByTimeAsync(20_000)
    first.onmessage?.({ data: "invalid" })
    await vi.advanceTimersByTimeAsync(10_001)
    expect(first.close).toHaveBeenCalledOnce()
    expect(status).toHaveBeenLastCalledWith("closed")
    await vi.advanceTimersByTimeAsync(2000)
    expect(Socket.instances).toHaveLength(2)
    Socket.instances[1].onopen?.()
    expect(status).toHaveBeenLastCalledWith("connecting")
    connection.close()
    expect(vi.getTimerCount()).toBe(0)
})

it("adopts an early open socket and replays all buffered frames without opening a second connection", () => {
    vi.useFakeTimers()
    vi.stubGlobal("WebSocket", Socket)
    const earlySocket = new Socket()
    vi.stubGlobal("window", {
        __nktEarlyWs: {
            ws: earlySocket,
            frames: ["first", "second"],
            opened: true,
            closed: false,
            error: false,
        },
    })
    const received: string[] = []
    const onOpen = vi.fn()
    const status = vi.fn()
    const connection = resilientSocket({
        url: () => "ws://test",
        adoptEarly: true,
        onOpen,
        onMessage: (data) => {
            received.push(data)
        },
        onStatus: status,
    })
    expect(Socket.instances).toHaveLength(1)
    expect(onOpen).toHaveBeenCalledOnce()
    expect(received).toEqual(["first", "second"])
    expect(status).toHaveBeenLastCalledWith("open")
    expect((window as Window).__nktEarlyWs).toBeUndefined()
    connection.close()
})

it("discards a closed or errored early socket and opens a fresh connection immediately", () => {
    vi.useFakeTimers()
    vi.stubGlobal("WebSocket", Socket)
    const deadSocket = new Socket()
    deadSocket.readyState = 3
    vi.stubGlobal("window", {
        __nktEarlyWs: {
            ws: deadSocket,
            frames: ["stale"],
            opened: false,
            closed: true,
            error: true,
        },
    })
    const received: string[] = []
    const connection = resilientSocket({
        url: () => "ws://test",
        adoptEarly: true,
        onMessage: (data) => {
            received.push(data)
        },
    })
    expect(Socket.instances).toHaveLength(2)
    expect(received).toEqual([])
    Socket.instances[1].onopen?.()
    Socket.instances[1].onmessage?.({ data: "fresh" })
    expect(received).toEqual(["fresh"])
    connection.close()
})

it("stays open under 30s hidden, closes at 30s, and reconnects silently on return", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("WebSocket", Socket)
    const doc = Object.assign(new EventTarget(), {
        hidden: false,
        visibilityState: "visible" as DocumentVisibilityState,
    })
    vi.stubGlobal("document", doc)
    const status = vi.fn()
    const connection = resilientSocket({
        url: () => "ws://test",
        onMessage: () => true,
        onStatus: status,
    })
    const first = Socket.instances[0]
    first.onopen?.()
    first.onmessage?.({ data: "ok" })
    status.mockClear()

    // Hidden for less than HIDDEN_CLOSE_MS: stays connected
    doc.hidden = true
    doc.visibilityState = "hidden"
    doc.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(15_000)
    first.onmessage?.({ data: "ok" })
    await vi.advanceTimersByTimeAsync(HIDDEN_CLOSE_MS - 15_001)
    expect(first.close).not.toHaveBeenCalled()
    doc.hidden = false
    doc.visibilityState = "visible"
    doc.dispatchEvent(new Event("visibilitychange"))
    expect(Socket.instances).toHaveLength(1)

    // Hidden for full HIDDEN_CLOSE_MS: closes and stays closed while hidden
    status.mockClear()
    doc.hidden = true
    doc.visibilityState = "hidden"
    doc.dispatchEvent(new Event("visibilitychange"))
    await vi.advanceTimersByTimeAsync(HIDDEN_CLOSE_MS)
    expect(first.close).toHaveBeenCalledOnce()
    expect(status).not.toHaveBeenCalledWith("closed")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(Socket.instances).toHaveLength(1)

    // Returning to visible reconnects immediately without flashing closed/connecting status
    doc.hidden = false
    doc.visibilityState = "visible"
    doc.dispatchEvent(new Event("visibilitychange"))
    expect(Socket.instances).toHaveLength(2)
    expect(status).not.toHaveBeenCalledWith("connecting")
    expect(status).not.toHaveBeenCalledWith("closed")
    Socket.instances[1].onopen?.()
    Socket.instances[1].onmessage?.({ data: "resumed" })
    expect(status).toHaveBeenLastCalledWith("open")
    connection.close()
    expect(vi.getTimerCount()).toBe(0)
})

it("waits until visible when opened in a background tab", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("WebSocket", Socket)
    const doc = Object.assign(new EventTarget(), {
        hidden: true,
        visibilityState: "hidden" as DocumentVisibilityState,
    })
    vi.stubGlobal("document", doc)
    const connection = resilientSocket({
        url: () => "ws://test",
        onMessage: () => true,
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(Socket.instances).toHaveLength(0)
    doc.hidden = false
    doc.visibilityState = "visible"
    doc.dispatchEvent(new Event("visibilitychange"))
    expect(Socket.instances).toHaveLength(1)
    connection.close()
})
