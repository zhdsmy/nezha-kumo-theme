import { Loader } from "@cloudflare/kumo"
import type { ReactNode } from "react"
import { createPortal } from "react-dom"

// The OAuth sign-in in progress. The theme and the admin share the origin, so
// the admin callback page can name the provider the theme picked and send the
// user back to the theme page the sign-in started on. Storage can be
// unavailable; both values are optional, so failures are ignored.
const providerKey = "nk-oauth-provider"
const returnKey = "nk-oauth-return"

/** `returnTo` is a same-origin path; leave it out to stay in the admin. */
export function rememberOAuthStart(provider: string, returnTo?: string) {
    try {
        sessionStorage.setItem(providerKey, provider)
        if (returnTo) sessionStorage.setItem(returnKey, returnTo)
        else sessionStorage.removeItem(returnKey)
    } catch {}
}

export function recallOAuthProvider(): string | null {
    try {
        return sessionStorage.getItem(providerKey)
    } catch {
        return null
    }
}

/** The theme page to return to, or null to stay in the admin. */
export function recallOAuthReturn(): string | null {
    try {
        const path = sessionStorage.getItem(returnKey)
        // Only a path on this origin; a browser reads //host and /\host as another host.
        return path && path.startsWith("/") && !/^\/[/\\]/.test(path) ? path : null
    } catch {
        return null
    }
}

export function forgetOAuthStart() {
    try {
        sessionStorage.removeItem(providerKey)
        sessionStorage.removeItem(returnKey)
    } catch {}
}

export interface OAuthInterstitialProps {
    title: ReactNode
    description?: ReactNode
}

/** Covers the window while the browser goes to or comes back from an OAuth provider. */
export function OAuthInterstitial({ title, description }: OAuthInterstitialProps) {
    return createPortal(
        <div className="nk-oauth" role="status" aria-live="polite">
            <Loader size="lg" />
            <h1 className="nk-oauth-title">{title}</h1>
            {description && <p className="nk-oauth-description">{description}</p>}
        </div>,
        document.body,
    )
}
