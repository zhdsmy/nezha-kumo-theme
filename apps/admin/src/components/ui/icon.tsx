import { useEffect, useState } from "react"

type SVGProps = React.ComponentPropsWithoutRef<"svg">
type IconMarkupState = { status: "ready"; icon: ParsedIconMarkup } | { status: "missing" }

type ParsedIconMarkup = {
    title?: string
    viewBox: string
    path: string
}

const iconMarkupCache = new Map<string, IconMarkupState>()
const iconLoadPromises = new Map<string, Promise<IconMarkupState>>()

export function toProviderSlug(provider: string) {
    return provider
        .trim()
        .replace(/[^a-z0-9]+/gi, "")
        .toLowerCase()
}

async function loadProviderIconMarkup(providerSlug: string): Promise<string | null> {
    if (!providerSlug) {
        return null
    }

    const response = await fetch(`${import.meta.env.BASE_URL}simple-icons/${providerSlug}.svg`)
    if (!response.ok) {
        return null
    }

    const contentType = response.headers.get("content-type") ?? ""
    if (contentType.includes("text/html")) {
        return null
    }

    const markup = await response.text()
    return markup.trimStart().startsWith("<svg") ? markup : null
}

function parseIconMarkup(markup: string): ParsedIconMarkup | null {
    const viewBox = markup.match(/viewBox="([^"]+)"/i)?.[1] ?? "0 0 24 24"
    const title = markup.match(/<title>([^<]*)<\/title>/i)?.[1]
    const path = markup.match(/<path d="([^"]+)"/i)?.[1]

    if (!path) {
        return null
    }

    return { title, viewBox, path }
}

function loadProviderIcon(providerSlug: string): Promise<IconMarkupState> {
    if (!providerSlug) {
        return Promise.resolve({ status: "missing" })
    }

    const inflight = iconLoadPromises.get(providerSlug)
    if (inflight) {
        return inflight
    }

    const request = loadProviderIconMarkup(providerSlug)
        .then((markup): IconMarkupState => {
            if (!markup) {
                return { status: "missing" }
            }

            const parsed = parseIconMarkup(markup)
            if (!parsed) {
                return { status: "missing" }
            }

            return { status: "ready", icon: parsed }
        })
        .finally(() => {
            iconLoadPromises.delete(providerSlug)
        })

    iconLoadPromises.set(providerSlug, request)
    return request
}

export function OAuthProviderIcon({
    provider,
    title,
    ...props
}: SVGProps & { provider: string; title?: string }) {
    const providerSlug = toProviderSlug(provider)
    const [iconState, setIconState] = useState<IconMarkupState | null>(() => {
        return iconMarkupCache.get(providerSlug) ?? null
    })

    useEffect(() => {
        if (iconMarkupCache.has(providerSlug)) {
            setIconState(iconMarkupCache.get(providerSlug) ?? null)
            return
        }

        let cancelled = false
        loadProviderIcon(providerSlug)
            .then((result) => {
                if (cancelled) return
                iconMarkupCache.set(providerSlug, result)
                setIconState(result)
            })
            .catch(() => {
                if (cancelled) return
                const missingState = { status: "missing" } as const
                iconMarkupCache.set(providerSlug, missingState)
                setIconState(missingState)
            })

        return () => {
            cancelled = true
        }
    }, [providerSlug])

    if (!iconState || iconState.status !== "ready") {
        return null
    }

    const iconTitle = title ?? iconState.icon.title

    return (
        <svg
            viewBox={iconState.icon.viewBox}
            fill="currentColor"
            aria-hidden={iconTitle ? undefined : "true"}
            role={iconTitle ? "img" : undefined}
            {...props}
        >
            {iconTitle ? <title>{iconTitle}</title> : null}
            <path d={iconState.icon.path} />
        </svg>
    )
}
