import { OAuthProviderIcon, toProviderSlug } from "@/components/ui/icon"
import "@/lib/i18n"
import Login from "@/routes/login"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { SWRConfig } from "swr"
import { afterEach, describe, expect, test, vi } from "vitest"

let mockOAuthProviders: string[] | undefined = undefined

vi.mock("@/hooks/useSetting", () => ({
    default: () => ({
        data: {
            config: {
                site_name: "Icon Test Panel",
                oauth2_providers: mockOAuthProviders,
            },
        },
    }),
}))

afterEach(() => {
    cleanup()
    mockOAuthProviders = undefined
    vi.restoreAllMocks()
})

describe("OAuthProviderIcon on-demand loading", () => {
    test("normalizes provider names via toProviderSlug and renders multiple simple-icons slugs with matching SVG attributes", async () => {
        expect(toProviderSlug(" GitHub ")).toBe("github")
        expect(toProviderSlug("GitLab.com")).toBe("gitlabcom")
        expect(toProviderSlug("Pocket ID")).toBe("pocketid")

        const fetchSpy = vi.spyOn(globalThis, "fetch")
        const { container } = render(
            <div>
                <OAuthProviderIcon provider="GitHub" data-testid="icon-github" />
                <OAuthProviderIcon provider="GitLab" data-testid="icon-gitlab" />
            </div>,
        )

        const githubSvg = await screen.findByTestId("icon-github")
        const gitlabSvg = await screen.findByTestId("icon-gitlab")

        expect(githubSvg.tagName.toLowerCase()).toBe("svg")
        expect(githubSvg.getAttribute("viewBox")).toBe("0 0 24 24")
        expect(githubSvg.getAttribute("role")).toBe("img")
        expect(githubSvg.getAttribute("aria-hidden")).toBeNull()
        expect(githubSvg.querySelector("title")?.textContent).toBe("GitHub")
        expect(githubSvg.querySelector("path")?.getAttribute("d")).toBeTruthy()

        expect(gitlabSvg.tagName.toLowerCase()).toBe("svg")
        expect(gitlabSvg.getAttribute("viewBox")).toBe("0 0 24 24")
        expect(gitlabSvg.getAttribute("role")).toBe("img")
        expect(gitlabSvg.getAttribute("aria-hidden")).toBeNull()
        expect(gitlabSvg.querySelector("title")?.textContent).toBe("GitLab")
        expect(gitlabSvg.querySelector("path")?.getAttribute("d")).toBeTruthy()
        expect(gitlabSvg.querySelector("path")?.getAttribute("d")).not.toBe(
            githubSvg.querySelector("path")?.getAttribute("d"),
        )
        expect(container.querySelectorAll("svg")).toHaveLength(2)

        const requestedUrls = fetchSpy.mock.calls.map(([input]) => String(input))
        expect(requestedUrls).toEqual([
            `${import.meta.env.BASE_URL}simple-icons/github.svg`,
            `${import.meta.env.BASE_URL}simple-icons/gitlab.svg`,
        ])
    })

    test("preserves custom title and decorative empty-title accessibility attributes", async () => {
        render(
            <div>
                <OAuthProviderIcon
                    provider="Cloudflare"
                    title="Sign in with Cloudflare"
                    data-testid="icon-titled"
                />
                <OAuthProviderIcon provider="Cloudflare" title="" data-testid="icon-decorative" />
            </div>,
        )

        const titled = await screen.findByTestId("icon-titled")
        const decorative = await screen.findByTestId("icon-decorative")

        expect(titled.getAttribute("role")).toBe("img")
        expect(titled.getAttribute("aria-hidden")).toBeNull()
        expect(titled.querySelector("title")?.textContent).toBe("Sign in with Cloudflare")

        expect(decorative.getAttribute("role")).toBeNull()
        expect(decorative.getAttribute("aria-hidden")).toBe("true")
        expect(decorative.querySelector("title")).toBeNull()
    })

    test("renders nothing for unknown, blank, or HTML-fallback provider responses", async () => {
        const baseFetch = globalThis.fetch
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
            if (String(input).endsWith("/spahtml.svg")) {
                return new Response("<!doctype html><html><body>SPA</body></html>", {
                    status: 200,
                    headers: { "content-type": "text/html; charset=utf-8" },
                })
            }
            return baseFetch(input, init)
        })

        const { container } = render(
            <div>
                <OAuthProviderIcon provider="NonExistentProviderXYZ" />
                <OAuthProviderIcon provider="   ---   " />
                <OAuthProviderIcon provider="SpaHtml" />
            </div>,
        )

        await waitFor(() => {
            expect(fetchSpy).toHaveBeenCalledTimes(2)
        })
        expect(container.querySelector("svg")).toBeNull()
    })

    test("login page without OAuth providers does not request any icon data", () => {
        mockOAuthProviders = []
        const fetchSpy = vi.spyOn(globalThis, "fetch")

        render(
            <SWRConfig value={{ provider: () => new Map() }}>
                <MemoryRouter initialEntries={["/dashboard/login"]}>
                    <Login />
                </MemoryRouter>
            </SWRConfig>,
        )

        expect(screen.getByRole("heading", { name: /log in|登录/i })).toBeTruthy()
        const iconCalls = fetchSpy.mock.calls.filter(([input]) =>
            String(input).includes("simple-icons"),
        )
        expect(iconCalls).toHaveLength(0)
    })
})
