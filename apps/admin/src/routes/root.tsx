import AdminShell, { AdminActions } from "@/components/admin-shell"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import useSetting from "@/hooks/useSetting"
import i18n from "@/lib/i18n"
import { InjectContext } from "@/lib/inject"
import { resolveInterfaceLanguage } from "@/lib/languages"
import { Loader } from "@cloudflare/kumo"
import { Suspense, useEffect } from "react"
import { useTranslation } from "react-i18next"
import { Outlet, useLocation } from "react-router-dom"

function RouteFallback() {
    const { t } = useTranslation()
    return (
        <div className="flex min-h-48 items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
            <Loader size="sm" aria-label={t("Loading")} />
            <span>{t("Loading")}...</span>
        </div>
    )
}

export default function Root() {
    const { pathname } = useLocation()
    const { data: settingData, error } = useSetting()

    useEffect(() => {
        document.title = settingData?.config?.site_name || "哪吒监控 Nezha Monitoring"
    }, [settingData?.config?.site_name])

    useEffect(() => {
        if (settingData?.config?.custom_code_dashboard) {
            InjectContext(settingData?.config?.custom_code_dashboard)
        }
    }, [settingData?.config?.custom_code_dashboard])

    useEffect(() => {
        if (settingData?.config?.language && !localStorage.getItem("language")) {
            i18n.changeLanguage(resolveInterfaceLanguage(settingData.config.language))
        }
    }, [settingData?.config?.language])

    if (error) {
        throw error
    }

    if (!settingData) {
        return null
    }

    return (
        <ThemeProvider>
            {pathname === "/dashboard/login" ? (
                <div className="nk-shell flex flex-col">
                    <div className="nk-topbar-actions flex shrink-0 items-center justify-end gap-2 px-3 pt-3 md:px-4">
                        <AdminActions />
                    </div>
                    <main className="nk-main">
                        <Suspense fallback={null}>
                            <Outlet />
                        </Suspense>
                    </main>
                </div>
            ) : (
                <AdminShell
                    siteName={settingData.config?.site_name || "Nezha"}
                    version={settingData.version}
                >
                    <Suspense key={pathname} fallback={<RouteFallback />}>
                        <Outlet />
                    </Suspense>
                </AdminShell>
            )}
            <Toaster />
        </ThemeProvider>
    )
}
