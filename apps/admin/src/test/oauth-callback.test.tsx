import { AuthProvider } from "@/hooks/useAuth"
import { useMainStore } from "@/hooks/useMainStore"
import { useServerStore } from "@/hooks/useServerStore"
import { rememberMCPOAuthReturn } from "@/lib/mcp-oauth-navigation"
import Login from "@/routes/login"
import ProtectedRoute from "@/routes/protect"
import Root from "@/routes/root"
import { recallOAuthProvider, rememberOAuthStart } from "@nezha-kumo/ui"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { RouterProvider, createBrowserRouter } from "react-router-dom"
import { toast } from "sonner"
import { afterEach, expect, test, vi } from "vitest"

vi.mock("@/api/user", () => ({ getProfile: vi.fn(), login: vi.fn(), logout: vi.fn() }))
vi.mock("@/api/api", () => ({
    swrFetcher: vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        return { config: { site_name: "Callback test", oauth2_providers: ["GitHub"] } }
    }),
}))

function expectLoginForm(disabled: boolean) {
    const controls = [
        screen.getByRole("textbox", { name: /username|用户名/i }),
        document.querySelector<HTMLInputElement>('input[autocomplete="current-password"]')!,
        screen.getByRole("button", { name: /^(log in|登录)$/i }),
        screen.getByRole("button", { name: /github/i }),
    ]
    for (const control of controls) expect((control as HTMLInputElement).disabled).toBe(disabled)
}

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    sessionStorage.clear()
    useMainStore.setState({ profile: undefined })
})

test.each(["success", "failure"])(
    "R2-ADM-02: real Login and Root consume a slow OAuth callback once (%s)",
    async (outcome) => {
        const { getProfile } = await import("@/api/user")
        const requests: Array<{ resolve: (value: any) => void; reject: (error: Error) => void }> =
            []
        vi.mocked(getProfile)
            .mockReset()
            .mockImplementation(
                () =>
                    new Promise((resolve, reject) => {
                        requests.push({ resolve, reject })
                    }),
            )
        const errorToast = vi.spyOn(toast, "error")
        window.history.replaceState({}, "", "/dashboard/login?oauth2=true")
        const target = "/dashboard/mcp/authorize?client_id=test&state=keep%2Bstate"
        rememberMCPOAuthReturn(target)
        rememberOAuthStart("GitHub")
        const router = createBrowserRouter([
            {
                path: "/dashboard",
                element: (
                    <AuthProvider>
                        <ProtectedRoute>
                            <Root />
                        </ProtectedRoute>
                    </AuthProvider>
                ),
                children: [
                    { path: "login", element: <Login /> },
                    { path: "mcp/authorize", element: <div>Authorization target</div> },
                ],
            },
        ])
        useServerStore.setState({ server: [{ id: 1, name: "old private server" }] })
        render(<RouterProvider router={router} />)
        await waitFor(() => expect(requests.length).toBeGreaterThanOrEqual(2))
        // Let the cache reset remount Root/Login while profile is still pending.
        await screen.findByRole("textbox", { name: /username|用户名/i })
        expect(window.location.search).toBe("")
        expect(requests).toHaveLength(2)
        expect(useServerStore.getState().server).toBeUndefined()
        await screen.findByRole("button", { name: /github/i })
        expectLoginForm(true)
        // The interstitial covers the form and names the provider the sign-in started with.
        expect(screen.getByText("Logging in with GitHub…")).toBeTruthy()
        await act(async () => {
            if (outcome === "success") requests[1].resolve({ id: 2, role: 1 })
            else requests[1].reject(new Error("MOCK_PROFILE_DENIED"))
            requests[0].resolve({ id: 1, role: 0 })
        })
        if (outcome === "success") {
            await screen.findByText("Authorization target")
            expect(window.location.pathname + window.location.search).toBe(target)
            expect(useMainStore.getState().profile?.id).toBe(2)
        } else {
            expect(errorToast).toHaveBeenCalledWith("MOCK_PROFILE_DENIED")
            expect(window.location.pathname).toBe("/dashboard/login")
            expect(useMainStore.getState().profile).toBeUndefined()
            expectLoginForm(false)
        }
        expect(requests).toHaveLength(2)
        expect(screen.queryByText("Logging in with GitHub…")).toBeNull()
        expect(recallOAuthProvider()).toBeNull()
        router.dispose()
    },
)
