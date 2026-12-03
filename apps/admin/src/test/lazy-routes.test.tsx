import ErrorPage from "@/error-page"
import "@/lib/i18n"
import {
    installChunkPreloadErrorHandler,
    isChunkLoadError,
    lazyRoute,
    resetChunkReloadMark,
    tryRecoverChunkError,
} from "@/lib/lazy-route"
import Root from "@/routes/root"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { RouterProvider, createMemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

vi.mock("@/hooks/useAuth", () => ({
    useAuth: () => ({
        profile: { id: 1, username: "admin", role: 0 },
        loading: false,
        oauthPending: false,
        login: vi.fn(),
        loginOauth2: vi.fn(),
        logout: vi.fn(),
    }),
}))

vi.mock("@/hooks/useSetting", () => ({
    default: () => ({
        data: {
            config: { site_name: "Lazy Shell Fleet", language: "en" },
            version: "1.0.6",
        },
        error: undefined,
    }),
}))

const originalLocation = window.location

beforeEach(() => {
    resetChunkReloadMark()
    sessionStorage.clear()
})

afterEach(() => {
    cleanup()
    Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
    })
    resetChunkReloadMark()
    sessionStorage.clear()
    vi.restoreAllMocks()
})

describe("lazy routes and stale-chunk recovery", () => {
    test("keeps topbar and sidebar mounted without remounting while a lazy route suspends", async () => {
        let resolveService!: (mod: { default: () => React.JSX.Element }) => void
        const LazyService = lazyRoute(
            () =>
                new Promise<{ default: () => React.JSX.Element }>((resolve) => {
                    resolveService = resolve
                }),
        )

        const router = createMemoryRouter(
            [
                {
                    path: "/dashboard",
                    element: <Root />,
                    errorElement: <ErrorPage />,
                    children: [
                        {
                            index: true,
                            element: <div data-testid="server-view">Servers ready</div>,
                        },
                        { path: "service", element: <LazyService /> },
                    ],
                },
            ],
            { initialEntries: ["/dashboard"] },
        )

        render(<RouterProvider router={router} />)
        expect(await screen.findByTestId("server-view")).toBeTruthy()

        const initialTopbar = document.querySelector(".nk-topbar")
        const initialSidebar = document.querySelector(".nk-sidebar")
        expect(initialTopbar).not.toBeNull()
        expect(initialSidebar).not.toBeNull()

        await act(async () => {
            await router.navigate("/dashboard/service")
        })

        expect(document.querySelector(".nk-topbar")).toBe(initialTopbar)
        expect(document.querySelector(".nk-sidebar")).toBe(initialSidebar)
        expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy()

        await act(async () => {
            resolveService({
                default: () => <div data-testid="service-view">Services ready</div>,
            })
        })

        expect(await screen.findByTestId("service-view")).toBeTruthy()
        expect(document.querySelector(".nk-topbar")).toBe(initialTopbar)
        expect(document.querySelector(".nk-sidebar")).toBe(initialSidebar)
        await router.dispose()
    })

    test("reloads once on first stale-chunk error, avoids reload loops on repeat failure, and renders recoverable ErrorPage", async () => {
        const chunkErr = new TypeError(
            "Failed to fetch dynamically imported module: https://panel.example.com/dashboard/assets/service-old.js",
        )
        expect(isChunkLoadError(chunkErr)).toBe(true)

        const reload = vi.fn()
        window.history.replaceState({}, "", "/dashboard/service")

        // First failure triggers a single reload and records the route key.
        expect(tryRecoverChunkError(chunkErr, reload)).toBe(true)
        expect(reload).toHaveBeenCalledTimes(1)

        // Simulate the new document after reload: reloadScheduled resets, while sessionStorage keeps the route mark.
        const savedKey = sessionStorage.getItem("nkt:chunk-reload")
        resetChunkReloadMark()
        sessionStorage.setItem("nkt:chunk-reload", savedKey!)

        // Repeat failure for the same route must NOT reload again; instead lazyRoute surfaces ErrorPage.
        const BrokenRoute = lazyRoute(() => Promise.reject(chunkErr), reload)
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

        const router = createMemoryRouter(
            [
                {
                    path: "/dashboard",
                    element: <Root />,
                    errorElement: <ErrorPage />,
                    children: [{ path: "service", element: <BrokenRoute /> }],
                },
            ],
            { initialEntries: ["/dashboard/service"] },
        )

        render(<RouterProvider router={router} />)

        expect(await screen.findByRole("button", { name: "Refresh" })).toBeTruthy()
        expect(screen.getByRole("button", { name: "Back to Dashboard" })).toBeTruthy()
        expect(reload).toHaveBeenCalledTimes(1)

        // Manual Refresh clears the guard so a subsequent recovery reload is permitted.
        const locationReload = vi.fn()
        Object.defineProperty(window, "location", {
            configurable: true,
            value: {
                ...window.location,
                pathname: "/dashboard/service",
                search: "",
                reload: locationReload,
                assign: vi.fn(),
            },
        })
        fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
        expect(locationReload).toHaveBeenCalledTimes(1)
        expect(tryRecoverChunkError(chunkErr, reload)).toBe(true)
        expect(reload).toHaveBeenCalledTimes(2)

        consoleError.mockRestore()
        await router.dispose()
    })

    test("handles vite:preloadError once and falls back without looping when storage is unavailable", () => {
        const reload = vi.fn()
        const loc = { pathname: "/dashboard/cron", search: "" }
        const fakeWindow = Object.assign(new EventTarget(), {
            location: loc,
        }) as unknown as Window

        const detach = installChunkPreloadErrorHandler(fakeWindow, reload)
        const firstEvent = new Event("vite:preloadError", { cancelable: true })
        expect(fakeWindow.dispatchEvent(firstEvent)).toBe(false)
        expect(reload).toHaveBeenCalledTimes(1)

        const secondEvent = new Event("vite:preloadError", { cancelable: true })
        const savedPreloadMark = sessionStorage.getItem("nkt:chunk-reload")
        resetChunkReloadMark()
        sessionStorage.setItem("nkt:chunk-reload", savedPreloadMark!)
        expect(fakeWindow.dispatchEvent(secondEvent)).toBe(true)
        expect(reload).toHaveBeenCalledTimes(1)
        detach()

        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
            throw new DOMException("Blocked", "SecurityError")
        })
        expect(
            tryRecoverChunkError(new TypeError("Importing a module script failed."), reload, {
                pathname: "/dashboard/nat",
                search: "",
            }),
        ).toBe(false)
        expect(reload).toHaveBeenCalledTimes(1)
    })

    test("preserves reload mark when vite:preloadError prevents default and resolves importer to undefined", async () => {
        const reload = vi.fn()
        window.history.replaceState({}, "", "/dashboard/ddns")
        const detach = installChunkPreloadErrorHandler(window, reload)

        const PreloadUndefinedRoute = lazyRoute(async () => {
            window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }))
            return undefined as unknown as { default: () => React.JSX.Element }
        }, reload)

        const router = createMemoryRouter(
            [
                {
                    path: "/dashboard",
                    element: <Root />,
                    errorElement: <ErrorPage />,
                    children: [{ path: "ddns", element: <PreloadUndefinedRoute /> }],
                },
            ],
            { initialEntries: ["/dashboard/ddns"] },
        )

        render(<RouterProvider router={router} />)
        await act(async () => {
            await Promise.resolve()
        })

        expect(reload).toHaveBeenCalledTimes(1)
        expect(sessionStorage.getItem("nkt:chunk-reload")).toBe("/dashboard/ddns")
        detach()
        await router.dispose()
    })
})
