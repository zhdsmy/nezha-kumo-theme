import { type CostBasis, setCostBasis, useCostBasis } from "@/app/money"
import { setAppearance, useAppearance } from "@/app/prefs"
import { adapter, refresh, useStore } from "@/app/store"
import type { Appearance } from "@/core/settings"
import { setLocale } from "@/i18n"
import { Button, DropdownMenu, Loader, Tooltip } from "@cloudflare/kumo"
import { useSidebar } from "@cloudflare/kumo/components/sidebar"
import { AccountBadge } from "@nezha-kumo/ui"
import {
    GearSixIcon,
    GlobeIcon,
    MagnifyingGlassIcon,
    MonitorIcon,
    MoonIcon,
    SignInIcon,
    SignOutIcon,
    SunIcon,
    TagIcon,
    UserIcon,
    WalletIcon,
} from "@phosphor-icons/react"
import {
    type ComponentType,
    useCallback,
    useEffect,
    useRef,
    useState,
    useSyncExternalStore,
} from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"

import { type Locale, interfaceLanguages, matchLocale } from "../../../../packages/shared/languages"
import type { LoginDialogProps } from "./LoginDialog"
import type { SearchPaletteProps } from "./SearchPalette"

let cachedPalette: ComponentType<SearchPaletteProps> | null = null
let palettePromise: Promise<ComponentType<SearchPaletteProps>> | null = null

function loadSearchPalette() {
    palettePromise ??= import("./SearchPalette")
        .then((m) => {
            cachedPalette = m.SearchPalette
            return m.SearchPalette
        })
        .catch((err) => {
            palettePromise = null
            throw err
        })
    return palettePromise
}

let cachedLogin: ComponentType<LoginDialogProps> | null = null
let loginPromise: Promise<ComponentType<LoginDialogProps>> | null = null

function loadLoginDialog() {
    loginPromise ??= import("./LoginDialog")
        .then((m) => {
            cachedLogin = m.LoginDialog
            return m.LoginDialog
        })
        .catch((err) => {
            loginPromise = null
            throw err
        })
    return loginPromise
}

let searchOpenState = false
const searchListeners = new Set<() => void>()

function setSearchDialogOpen(next?: boolean) {
    const value = next ?? !searchOpenState
    if (value === searchOpenState) return
    searchOpenState = value
    for (const fn of searchListeners) fn()
}

function subscribeSearch(fn: () => void) {
    searchListeners.add(fn)
    return () => {
        searchListeners.delete(fn)
    }
}

export function SidebarSearch() {
    const { t } = useTranslation()
    const { isMobile, state, setOpenMobile } = useSidebar()
    const label = t("toolbar.search")
    const button = (
        <button
            type="button"
            className="sidebar-search"
            aria-label={label}
            onClick={() => {
                if (isMobile) setOpenMobile(false)
                setSearchDialogOpen(true)
            }}
        >
            <MagnifyingGlassIcon size={16} aria-hidden="true" />
            <span className="sidebar-search-body">
                <span className="sidebar-search-text">{label}…</span>
                <kbd className="sidebar-search-kbd">⌘K</kbd>
            </span>
        </button>
    )
    if (isMobile) return button
    return (
        <Tooltip
            content={`${label} (⌘K)`}
            side="right"
            disabled={state !== "collapsed"}
            render={button}
        />
    )
}

export function Actions() {
    const { t, i18n } = useTranslation()
    const language = matchLocale(i18n.resolvedLanguage) ?? "en"
    const appearance = useAppearance()
    const search = useSyncExternalStore(subscribeSearch, () => searchOpenState)
    const loadingRef = useRef<HTMLDivElement>(null)
    const [login, setLogin] = useState(false)
    const [signingOut, setSigningOut] = useState(false)
    const [Palette, setPalette] = useState<ComponentType<SearchPaletteProps> | null>(
        () => cachedPalette,
    )
    const [LoginModal, setLoginModal] = useState<ComponentType<LoginDialogProps> | null>(
        () => cachedLogin,
    )
    const session = useStore((s) => s.session)
    const hidden = useStore((s) => s.settings.hideAdminEntry)
    const showsCost = useStore((s) => s.settings.showBilling || s.settings.showCost)
    const basis = useCostBasis()
    const basisLabel = (b: CostBasis) => t(b === "actual" ? "metric.actualCost" : "metric.price")
    const toggleSearch = useCallback((open?: boolean) => {
        setSearchDialogOpen(open)
    }, [])
    useEffect(() => () => setSearchDialogOpen(false), [])
    const signOut = async () => {
        setSigningOut(true)
        // A failed request keeps the session; the reload then shows it still signed in.
        await adapter.logout().catch(() => {})
        await refresh()
        setSigningOut(false)
    }
    useEffect(() => {
        if (!search || Palette) return
        const previous = document.activeElement as HTMLElement | null
        const root = document.getElementById("root")
        const wasInert = root?.inert ?? false
        if (root) root.inert = true
        loadingRef.current?.focus()
        let cancelled = false
        void loadSearchPalette()
            .then((Comp) => {
                if (!cancelled) setPalette(() => Comp)
            })
            .catch(() => {
                if (!cancelled) setSearchDialogOpen(false)
            })
        return () => {
            cancelled = true
            if (root) root.inert = wasInert
            // Module completion hands focus to the palette without closing search.
            if (!searchOpenState) previous?.focus()
        }
    }, [search, Palette])
    useEffect(() => {
        if (!login || LoginModal) return
        let cancelled = false
        void loadLoginDialog()
            .then((Comp) => {
                if (!cancelled) setLoginModal(() => Comp)
            })
            .catch(() => {
                if (!cancelled) setLogin(false)
            })
        return () => {
            cancelled = true
        }
    }, [login, LoginModal])
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (search && !Palette && (e.key === "Escape" || e.key === "Tab")) {
                e.preventDefault()
                if (e.key === "Escape") toggleSearch(false)
                return
            }
            if (login) return
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
                e.preventDefault()
                toggleSearch()
            }
        }
        window.addEventListener("keydown", key)
        return () => window.removeEventListener("keydown", key)
    }, [login, search, Palette, toggleSearch])
    return (
        <>
            {session.loggedIn && showsCost && (
                <DropdownMenu>
                    <DropdownMenu.Trigger>
                        <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("prefs.costBasis")}
                            title={t("prefs.costBasis")}
                        >
                            {basis === "actual" ? <WalletIcon size={16} /> : <TagIcon size={16} />}
                            <span className="action-label">{basisLabel(basis)}</span>
                        </Button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content align="end" className="min-w-36">
                        <DropdownMenu.RadioGroup
                            value={basis}
                            onValueChange={(v: string) => setCostBasis(v as CostBasis)}
                        >
                            {(["fees", "actual"] as const).map((b) => (
                                <DropdownMenu.RadioItem key={b} value={b} closeOnClick>
                                    {basisLabel(b)}
                                    <DropdownMenu.RadioItemIndicator />
                                </DropdownMenu.RadioItem>
                            ))}
                        </DropdownMenu.RadioGroup>
                    </DropdownMenu.Content>
                </DropdownMenu>
            )}
            <DropdownMenu>
                <DropdownMenu.Trigger>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("prefs.appearance")}
                        title={t("prefs.appearance")}
                    >
                        {appearance === "system" ? (
                            <MonitorIcon size={16} />
                        ) : appearance === "dark" ? (
                            <MoonIcon size={16} />
                        ) : (
                            <SunIcon size={16} />
                        )}
                        <span className="action-label">{t(`prefs.${appearance}`)}</span>
                    </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end" className="min-w-36">
                    <DropdownMenu.RadioGroup
                        value={appearance}
                        onValueChange={(v: string) => setAppearance(v as Appearance)}
                    >
                        {(["light", "dark", "system"] as const).map((a) => (
                            <DropdownMenu.RadioItem key={a} value={a} closeOnClick>
                                {t(`prefs.${a}`)}
                                <DropdownMenu.RadioItemIndicator />
                            </DropdownMenu.RadioItem>
                        ))}
                    </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
            </DropdownMenu>
            <DropdownMenu>
                <DropdownMenu.Trigger>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("prefs.language")}
                        title={t("prefs.language")}
                    >
                        <GlobeIcon size={16} />
                        <span className="action-label">{interfaceLanguages[language]}</span>
                    </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end" className="min-w-40">
                    <DropdownMenu.RadioGroup
                        value={language}
                        onValueChange={(v: string) => void setLocale(v as Locale).catch(() => {})}
                    >
                        {Object.entries(interfaceLanguages).map(([code, label]) => (
                            <DropdownMenu.RadioItem
                                key={code}
                                value={code}
                                lang={code}
                                closeOnClick
                            >
                                {label}
                                <DropdownMenu.RadioItemIndicator />
                            </DropdownMenu.RadioItem>
                        ))}
                    </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
            </DropdownMenu>
            {!hidden &&
                (session.loggedIn ? (
                    <DropdownMenu>
                        <DropdownMenu.Trigger>
                            <Button
                                variant="ghost"
                                size="sm"
                                aria-label={session.username}
                                title={session.username}
                                loading={signingOut}
                            >
                                <AccountBadge username={session.username} fallback={<UserIcon />} />
                            </Button>
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="end">
                            {session.username && (
                                <>
                                    <DropdownMenu.Group className="nk-account-heading">
                                        <DropdownMenu.Label className="break-all">
                                            {session.username}
                                        </DropdownMenu.Label>
                                    </DropdownMenu.Group>
                                    <DropdownMenu.Separator className="nk-account-heading" />
                                </>
                            )}
                            <DropdownMenu.LinkItem href={adapter.adminUrl} icon={GearSixIcon}>
                                {t("auth.dashboard")}
                            </DropdownMenu.LinkItem>
                            <DropdownMenu.Separator />
                            <DropdownMenu.Item icon={SignOutIcon} onClick={() => void signOut()}>
                                {t("auth.signOut")}
                            </DropdownMenu.Item>
                        </DropdownMenu.Content>
                    </DropdownMenu>
                ) : (
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("auth.signIn")}
                        onPointerEnter={() => void loadLoginDialog().catch(() => {})}
                        onFocus={() => void loadLoginDialog().catch(() => {})}
                        onClick={() => setLogin(true)}
                    >
                        <SignInIcon size={16} />
                        <span className="action-label">{t("auth.signIn")}</span>
                    </Button>
                ))}
            {LoginModal && <LoginModal open={login} onOpenChange={setLogin} />}
            {Palette ? (
                <Palette open={search} onOpenChange={toggleSearch} />
            ) : search ? (
                createPortal(
                    <div
                        className="fixed inset-0 z-50 flex items-start justify-center bg-kumo-overlay/80 px-4 pt-[15vh]"
                        onMouseDown={() => toggleSearch(false)}
                    >
                        <div
                            ref={loadingRef}
                            tabIndex={-1}
                            role="dialog"
                            aria-modal="true"
                            aria-label={t("toolbar.search")}
                            className="w-full max-w-xl rounded-xl bg-kumo-base p-6 ring ring-kumo-line"
                            onMouseDown={(e) => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-center py-8" role="status">
                                <Loader size="base" aria-label={t("toolbar.search")} />
                            </div>
                        </div>
                    </div>,
                    document.body,
                )
            ) : null}
        </>
    )
}
