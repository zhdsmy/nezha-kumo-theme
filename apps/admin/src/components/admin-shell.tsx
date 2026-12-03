import { ModeToggle } from "@/components/mode-toggle"
import { Button } from "@/components/ui/button"
import UserMenu from "@/components/user-menu"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { interfaceLanguages, resolveInterfaceLanguage } from "@/lib/languages"
import { DropdownMenu } from "@cloudflare/kumo"
import { AppShell, BREAKPOINTS, NavSection, ShellLinkProps, getShellScroller } from "@nezha-kumo/ui"
import {
    ArrowsLeftRightIcon,
    BellIcon,
    ClockIcon,
    CloudIcon,
    FolderIcon,
    GearSixIcon,
    GlobeIcon,
    HardDrivesIcon,
    HouseIcon,
    KeyIcon,
    LockIcon,
    MonitorIcon,
    NetworkIcon,
    PulseIcon,
    ShieldIcon,
    UserIcon,
    UsersIcon,
} from "@phosphor-icons/react"
import { ReactNode, useEffect } from "react"
import { useTranslation } from "react-i18next"
import { Link, useLocation } from "react-router-dom"

function RouterLink({ href, ...props }: ShellLinkProps) {
    return <Link to={href} {...props} />
}

export default function AdminShell({
    siteName,
    version,
    children,
}: {
    siteName: string
    version?: string
    children: ReactNode
}) {
    const { t } = useTranslation()
    const { profile } = useAuth()
    const sidebarShown = useMediaQuery(`(min-width: ${BREAKPOINTS.sidebar}px)`)
    const { pathname } = useLocation()
    useEffect(() => {
        const scroller = getShellScroller()
        if (scroller) scroller.scrollTop = 0
    }, [pathname])
    const isAdmin = profile?.role === 0
    const nav: NavSection[] = [
        {
            id: "servers",
            title: t("Server"),
            items: [
                {
                    id: "/dashboard",
                    href: "/dashboard",
                    label: t("Server"),
                    icon: <HardDrivesIcon size={16} />,
                },
                {
                    id: "/dashboard/server-group",
                    href: "/dashboard/server-group",
                    label: t("ServerGroups"),
                    icon: <FolderIcon size={16} />,
                },
                {
                    id: "/dashboard/transfer",
                    href: "/dashboard/transfer",
                    label: t("Transfer.Title"),
                    icon: <ArrowsLeftRightIcon size={16} />,
                },
            ],
        },
        {
            id: "monitoring",
            title: t("Navigation.Monitoring"),
            items: [
                {
                    id: "/dashboard/service",
                    href: "/dashboard/service",
                    label: t("Service"),
                    icon: <PulseIcon size={16} />,
                },
                {
                    id: "/dashboard/alert-rule",
                    href: "/dashboard/alert-rule",
                    label: t("AlertRule"),
                    icon: <BellIcon size={16} />,
                },
            ],
        },
        {
            id: "automation",
            title: t("Navigation.Automation"),
            items: [
                {
                    id: "/dashboard/cron",
                    href: "/dashboard/cron",
                    label: t("Task"),
                    icon: <ClockIcon size={16} />,
                },
                {
                    id: "/dashboard/ddns",
                    href: "/dashboard/ddns",
                    label: t("DDNS"),
                    icon: <CloudIcon size={16} />,
                },
                {
                    id: "/dashboard/nat",
                    href: "/dashboard/nat",
                    label: t("NATT"),
                    icon: <NetworkIcon size={16} />,
                },
            ],
        },
        {
            id: "notifications",
            title: t("Notification"),
            items: [
                {
                    id: "/dashboard/notification",
                    href: "/dashboard/notification",
                    label: t("Notifier"),
                    icon: <BellIcon size={16} />,
                },
                {
                    id: "/dashboard/notification-group",
                    href: "/dashboard/notification-group",
                    label: t("NotificationGroups"),
                    icon: <FolderIcon size={16} />,
                },
            ],
        },
        {
            id: "system",
            title: t("Navigation.System"),
            items: [
                ...(isAdmin
                    ? [
                          {
                              id: "/dashboard/settings",
                              href: "/dashboard/settings",
                              label: t("Settings"),
                              icon: <GearSixIcon size={16} />,
                          },
                          {
                              id: "/dashboard/settings/user",
                              href: "/dashboard/settings/user",
                              label: t("User"),
                              icon: <UsersIcon size={16} />,
                          },
                          {
                              id: "/dashboard/settings/online-user",
                              href: "/dashboard/settings/online-user",
                              label: t("OnlineUser"),
                              icon: <MonitorIcon size={16} />,
                          },
                          {
                              id: "/dashboard/settings/waf",
                              href: "/dashboard/settings/waf",
                              label: t("WAF"),
                              icon: <ShieldIcon size={16} />,
                          },
                          {
                              id: "/dashboard/settings/frontends",
                              href: "/dashboard/settings/frontends",
                              label: t("FrontendManager.Tab"),
                              icon: <GlobeIcon size={16} />,
                          },
                      ]
                    : []),
                {
                    id: "/dashboard/settings/api-tokens",
                    href: "/dashboard/settings/api-tokens",
                    label: t("ApiTokens"),
                    icon: <KeyIcon size={16} />,
                },
                {
                    id: "/dashboard/settings/mcp-oauth",
                    href: "/dashboard/settings/mcp-oauth",
                    label: t("MCPOAuthManager.Title"),
                    icon: <LockIcon size={16} />,
                },
                {
                    id: "/dashboard/profile",
                    href: "/dashboard/profile",
                    label: t("Profile"),
                    icon: <UserIcon size={16} />,
                },
            ],
        },
    ]
    const activeId = pathname.startsWith("/dashboard/terminal/")
        ? "/dashboard"
        : pathname === "/dashboard/mcp/authorize"
          ? "/dashboard/settings/mcp-oauth"
          : pathname.replace(/\/$/, "")
    return (
        <AppShell
            brand={
                <Link
                    to="/dashboard"
                    title={siteName}
                    onClick={(e) => {
                        e.currentTarget
                            .closest(".nk-brand-row")
                            ?.querySelector<HTMLButtonElement>('button[data-sidebar="close"]')
                            ?.click()
                    }}
                    className="flex min-w-0 items-center gap-3 rounded-md py-1 font-semibold text-inherit no-underline transition-colors hover:bg-muted dark:hover:bg-kumo-control focus-visible:bg-muted dark:focus-visible:bg-kumo-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                    <HardDrivesIcon size={24} className="shrink-0 text-kumo-link" aria-hidden />
                    <span className="truncate">{siteName}</span>
                </Link>
            }
            nav={nav}
            activeId={activeId}
            linkComponent={RouterLink}
            labels={{
                skipToContent: t("Skip to content"),
                mainNav: t("Main navigation"),
                openNav: t("Open navigation"),
                closeNav: t("Close navigation"),
                collapseNav: t("Collapse navigation"),
                expandNav: t("Expand navigation"),
                aside: t("Additional information"),
            }}
            // The sidebar brand shows the site name from BREAKPOINTS.sidebar up; the top bar
            // repeats it only while the sidebar is a drawer (same rule as the frontend).
            topbar={
                sidebarShown ? undefined : (
                    <Link
                        to="/dashboard"
                        title={siteName}
                        className="inline-flex max-w-full items-center rounded-md py-1 font-semibold text-inherit no-underline transition-colors hover:bg-muted dark:hover:bg-kumo-control focus-visible:bg-muted dark:focus-visible:bg-kumo-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    >
                        <span className="truncate">{siteName}</span>
                    </Link>
                )
            }
            actions={<AdminActions />}
            footer={
                <span className="text-xs text-muted-foreground">
                    {t("nezha")} {version}
                </span>
            }
        >
            {children}
        </AppShell>
    )
}

export function AdminActions() {
    const { t, i18n } = useTranslation()
    const language = resolveInterfaceLanguage(i18n.resolvedLanguage || i18n.language)
    return (
        <>
            <Button
                asChild
                variant="ghost"
                size="sm"
                title={t("BackToHome")}
                aria-label={t("BackToHome")}
            >
                <a href="/">
                    <HouseIcon size={16} />
                    <span className="nk-action-label">{t("BackToHome")}</span>
                </a>
            </Button>
            <ModeToggle />
            {/* The theme's menu component, so both top bars draw the same menus. */}
            <DropdownMenu>
                <DropdownMenu.Trigger>
                    <Button
                        variant="ghost"
                        size="sm"
                        title={`${t("Language")}: ${interfaceLanguages[language]}`}
                        aria-label={t("Language")}
                    >
                        <GlobeIcon size={16} />
                        <span className="nk-action-label">{interfaceLanguages[language]}</span>
                    </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end" className="min-w-40">
                    <DropdownMenu.RadioGroup
                        value={language}
                        onValueChange={(value: string) => void i18n.changeLanguage(value)}
                    >
                        {Object.entries(interfaceLanguages).map(([value, label]) => (
                            <DropdownMenu.RadioItem
                                key={value}
                                value={value}
                                lang={value}
                                closeOnClick
                            >
                                {label}
                                <DropdownMenu.RadioItemIndicator />
                            </DropdownMenu.RadioItem>
                        ))}
                    </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
            </DropdownMenu>
            <UserMenu />
        </>
    )
}
