import { adapter, refresh, useStore } from "@/app/store"
import { Banner, Button, Dialog, Input, Loader } from "@cloudflare/kumo"
import { OAuthInterstitial, rememberOAuthStart } from "@nezha-kumo/ui"
import { XIcon } from "@phosphor-icons/react"
import { type FormEvent, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { useScrollMore } from "./ui"

export interface LoginDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
}

// Login behavior adapted from zool-theme/src/components/LoginDialog.tsx (MIT, luoleiorg).
function LoginForm({
    close,
    oauth,
    oauthFailed,
}: {
    close: () => void
    oauth: (provider: string) => void
    oauthFailed: boolean
}) {
    const { t } = useTranslation()
    const site = useStore((s) => s.site)
    const [username, setUsername] = useState("")
    const [password, setPassword] = useState("")
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState(() => (oauthFailed ? t("auth.network") : ""))
    const submit = async (e: FormEvent) => {
        e.preventDefault()
        if (busy) return
        setBusy(true)
        setMessage("")
        const result = await adapter.login(username.trim(), password)
        if (result.ok) {
            await refresh()
            close()
        } else setMessage(t(`auth.${result.reason}`))
        setBusy(false)
    }
    return (
        <>
            <Dialog.Title className="dialog-title">{t("auth.title")}</Dialog.Title>
            <Dialog.Description className="dialog-description muted mb-6">
                {t("auth.subtitle", { site: site?.name })}
            </Dialog.Description>
            <form onSubmit={submit} className="login-form">
                <Input
                    autoFocus
                    label={t("auth.username")}
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                />
                <Input
                    label={t("auth.password")}
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                />
                <Button
                    variant="primary"
                    type="submit"
                    disabled={busy}
                    icon={busy ? <Loader size={14} aria-label={t("auth.submitting")} /> : undefined}
                    aria-label={busy ? t("auth.submitting") : undefined}
                >
                    {t("auth.submit")}
                </Button>
            </form>
            {site?.oauth && (
                <div className="oauth-actions">
                    {site.oauthProviders?.map((p) => (
                        <Button key={p} disabled={busy} onClick={() => oauth(p)}>
                            {t("auth.oauth", { provider: p })}
                        </Button>
                    ))}
                </div>
            )}
            {message && (
                <Banner variant="error" size="sm" role="alert" className="mt-4">
                    {message}
                </Banner>
            )}
            <p className="login-waf-hint muted mt-5 text-xs">{t("auth.wafHint")}</p>
        </>
    )
}

export function LoginDialog({ open, onOpenChange }: LoginDialogProps) {
    const { t } = useTranslation()
    const site = useStore((s) => s.site)
    const scrollRef = useScrollMore<HTMLDivElement>(open)
    // The provider whose sign-in page is loading. Stays set until the page unloads.
    const [redirecting, setRedirecting] = useState<string | null>(null)
    const [oauthFailed, setOauthFailed] = useState(false)
    const oauth = async (provider: string) => {
        if (redirecting || !site) return
        setRedirecting(provider)
        setOauthFailed(false)
        onOpenChange(false)
        try {
            const url = await adapter.oauthUrl(site, provider)
            if (!url) throw new Error("Unavailable")
            // Nezha ends the sign-in in the admin; it sends the user back here.
            const { pathname, search, hash } = window.location
            rememberOAuthStart(provider, pathname + search + hash)
            window.location.assign(url)
        } catch {
            setRedirecting(null)
            setOauthFailed(true)
            onOpenChange(true)
        }
    }
    // Back from the provider's page can restore this page from the bfcache.
    useEffect(() => {
        const reset = (e: PageTransitionEvent) => e.persisted && setRedirecting(null)
        window.addEventListener("pageshow", reset)
        return () => window.removeEventListener("pageshow", reset)
    }, [])
    if (redirecting)
        return (
            <OAuthInterstitial
                title={t("auth.oauthRedirecting", { provider: redirecting })}
                description={t("auth.oauthRedirectingHint", { provider: redirecting })}
            />
        )
    return (
        <Dialog.Root
            open={open}
            onOpenChange={(next) => {
                if (!next) setOauthFailed(false)
                onOpenChange(next)
            }}
        >
            <Dialog className="login-dialog p-0">
                <Dialog.Close
                    render={(props) => (
                        <Button
                            {...props}
                            className="dialog-close"
                            size="sm"
                            variant="ghost"
                            shape="square"
                            aria-label={t("auth.close")}
                        >
                            <XIcon size={16} />
                        </Button>
                    )}
                />
                {open && (
                    <div ref={scrollRef} className="login-scroll">
                        <LoginForm
                            close={() => onOpenChange(false)}
                            oauth={(p) => void oauth(p)}
                            oauthFailed={oauthFailed}
                        />
                    </div>
                )}
            </Dialog>
        </Dialog.Root>
    )
}
