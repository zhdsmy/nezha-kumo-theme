class TestWorker implements Worker {
    onmessage: ((this: Worker, ev: MessageEvent) => unknown) | null = null
    onmessageerror: ((this: Worker, ev: MessageEvent) => unknown) | null = null
    onerror: ((this: AbstractWorker, ev: ErrorEvent) => unknown) | null = null

    addEventListener(): void {}
    removeEventListener(): void {}
    dispatchEvent(): boolean {
        return true
    }
    postMessage(): void {}
    terminate(): void {}
}

class TestResizeObserver implements ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
}

class TestIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null = null
    readonly rootMargin = ""
    readonly scrollMargin = ""
    readonly thresholds: ReadonlyArray<number> = []

    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
        return []
    }
}

globalThis.Worker = TestWorker
globalThis.ResizeObserver = TestResizeObserver
globalThis.IntersectionObserver = TestIntersectionObserver

const simpleIconLoadersByFile = Object.fromEntries(
    Object.entries(
        import.meta.glob<string>("/node_modules/simple-icons/icons/*.svg", {
            query: "?raw",
            import: "default",
        }),
    ).map(([iconPath, loader]) => [iconPath.slice(iconPath.lastIndexOf("/") + 1), loader]),
)
const baseFetch = globalThis.fetch.bind(globalThis)

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    const parsed = new URL(rawUrl, "http://localhost")
    const marker = "/simple-icons/"
    const markerIdx = parsed.pathname.indexOf(marker)
    if (markerIdx !== -1) {
        const fileName = parsed.pathname.slice(markerIdx + marker.length)
        const loader = simpleIconLoadersByFile[fileName]
        if (loader) {
            return new Response(await loader(), {
                status: 200,
                headers: { "content-type": "image/svg+xml; charset=utf-8" },
            })
        }
        return new Response("Not Found", {
            status: 404,
            headers: { "content-type": "text/plain; charset=utf-8" },
        })
    }
    return baseFetch(input, init)
}

// jsdom has no viewport media queries; existing route tests use the desktop layout.
globalThis.matchMedia = (media: string) => ({
    media,
    matches: media.startsWith("(min-width:") && 1440 >= Number(media.match(/\d+/)?.[0]),
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
})

Element.prototype.getAnimations ??= () => []
Element.prototype.scrollIntoView ??= () => {}
