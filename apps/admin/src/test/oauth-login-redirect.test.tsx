import Login from "@/routes/login"
import { recallOAuthProvider } from "@nezha-kumo/ui"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { SWRConfig } from "swr"
import { afterEach, expect, test, vi } from "vitest"

const getOauth2RedirectURL = vi.fn()
vi.mock("@/api/oauth2", () => ({
    Oauth2RequestType: { LOGIN: 1, BIND: 2 },
    getOauth2RedirectURL: (...args: unknown[]) => getOauth2RedirectURL(...args),
}))
vi.mock("@/hooks/useAuth", () => ({
    useAuth: () => ({ login: vi.fn(), loginOauth2: vi.fn(), oauthPending: false }),
}))
vi.mock("@/hooks/useSetting", () => ({
    default: () => ({
        data: { config: { site_name: "Redirect test", oauth2_providers: ["GitHub"] } },
    }),
}))

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    sessionStorage.clear()
    getOauth2RedirectURL.mockReset()
})

function controls() {
    return [
        screen.getByRole("textbox", { name: /username|用户名/i }),
        document.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!,
        screen.getByRole("button", { name: /^(log in|登录)$/i }),
        screen.getByRole("button", { name: /github/i }),
    ] as HTMLInputElement[]
}

function renderLogin() {
    render(
        <SWRConfig value={{ provider: () => new Map() }}>
            <MemoryRouter>
                <Login />
            </MemoryRouter>
        </SWRConfig>,
    )
}

test("OAuth sign-in disables the login form until the provider page loads", async () => {
    let resolve!: (value: { redirect: string }) => void
    getOauth2RedirectURL.mockReturnValue(new Promise((r) => (resolve = r)))
    const assign = vi.fn()
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign })
    renderLogin()
    expect(controls().map((c) => c.disabled)).toEqual([false, false, false, false])

    fireEvent.click(screen.getByRole("button", { name: /github/i }))
    await waitFor(() => expect(controls().every((c) => c.disabled)).toBe(true))
    expect(screen.getByText("Going to GitHub…")).toBeTruthy()
    // Kumo draws its loading spinner as role="status".
    expect(
        screen.getByRole("button", { name: /github/i }).querySelector('[role="status"]'),
    ).not.toBeNull()

    await act(async () => resolve({ redirect: "https://github.com/login/oauth/authorize" }))
    expect(assign).toHaveBeenCalledWith("https://github.com/login/oauth/authorize")
    expect(recallOAuthProvider()).toBe("GitHub")
    expect(controls().every((c) => c.disabled)).toBe(true)

    // Back from GitHub restores the page from the bfcache.
    act(() => {
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
    })
    expect(controls().map((c) => c.disabled)).toEqual([false, false, false, false])
    expect(screen.queryByText("Going to GitHub…")).toBeNull()
})

test("A failed OAuth redirect request enables the login form again", async () => {
    getOauth2RedirectURL.mockRejectedValue(new Error("MOCK_OAUTH_DOWN"))
    renderLogin()
    fireEvent.click(screen.getByRole("button", { name: /github/i }))
    await waitFor(() => expect(getOauth2RedirectURL).toHaveBeenCalledTimes(1))
    await waitFor(() =>
        expect(controls().map((c) => c.disabled)).toEqual([false, false, false, false]),
    )
    expect(screen.queryByText("Going to GitHub…")).toBeNull()
    expect(recallOAuthProvider()).toBeNull()
})
