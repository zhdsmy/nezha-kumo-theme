import { useErrorToast } from "@/hooks/useSubmitLock"
import { getProfile, login as loginRequest, logout as logoutRequest } from "@/api/user"
import { clearMCPOAuthReturn, consumeMCPOAuthReturn } from "@/lib/mcp-oauth-navigation"
import { AuthContextProps } from "@/types"
import { forgetOAuthStart, recallOAuthReturn } from "@nezha-kumo/ui"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { SWRConfig } from "swr"

import { useMainStore } from "./useMainStore"
import { useNotificationStore } from "./useNotificationStore"
import { useServerStore } from "./useServerStore"

const AuthContext = createContext<AuthContextProps>({
    profile: undefined,
    loading: true,
    oauthPending: false,
    login: () => {},
    loginOauth2: () => {},
    logout: () => {},
})

// Admin is role 0 on the backend. A missing/non-numeric role must never
// collapse to 0, or a malformed profile response would be treated as admin
// client-side; default unknown roles to a non-admin value instead.
const NON_ADMIN_ROLE = 1
function normalizeRole(role: unknown): number {
    return typeof role === "number" && Number.isFinite(role) ? role : NON_ADMIN_ROLE
}

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
    const profile = useMainStore((store) => store.profile)
    const setProfile = useMainStore((store) => store.setProfile)
    const [session, setSession] = useState(0)
    const clearSessionData = useCallback(() => {
        useServerStore.setState({ server: undefined, serverGroup: undefined })
        useNotificationStore.setState({ notifiers: undefined, notifierGroup: undefined })
        setSession((value) => value + 1)
    }, [])
    const [loading, setLoading] = useState(true)
    // Kept here, not in Login: the session reset below remounts Login mid-callback.
    const [oauthPending, setOauthPending] = useState(false)
    const { t } = useTranslation()

    // An explicit login/logout (or its getProfile) resolving while the initial
    // mount probe is still in flight must win: bump this so the stale probe's
    // result is discarded instead of clobbering the authenticated state.
    const authEpoch = useRef(0)
    const { showError, dismissError } = useErrorToast()

    useEffect(() => {
        clearSessionData()
        const epoch = authEpoch.current
        ;(async () => {
            try {
                const user = await getProfile()
                if (authEpoch.current !== epoch) return
                user.role = normalizeRole(user.role)
                setProfile(user)
            } catch {
                if (authEpoch.current !== epoch) return
                setProfile(undefined)
            } finally {
                setLoading(false)
            }
        })()
    }, [setProfile, clearSessionData])

    const navigate = useNavigate()

    const login = useCallback(
        async (username: string, password: string) => {
            try {
                dismissError()
                await loginRequest(username, password)
                const epoch = ++authEpoch.current
                clearSessionData()
                setProfile(undefined)
                const user = await getProfile()
                if (authEpoch.current !== epoch) return
                user.role = normalizeRole(user.role)
                setProfile(user)
                navigate(consumeMCPOAuthReturn())
            } catch (error: any) {
                const msg = error?.message
                const displayError =
                    msg === "ApiErrorUnauthorized" ||
                    msg === "Unauthorized" ||
                    (typeof msg === "string" && /incorrect|unauthorized|invalid.*password/i.test(msg))
                        ? t("InvalidUsernameOrPassword")
                        : msg || t("NetworkError")
                showError(displayError)
                return displayError
            } finally {
                // An explicit login resolves auth regardless of the still-pending
                // mount probe; clear loading so ProtectedRoute stops blanking.
                setLoading(false)
            }
        },
        [navigate, setProfile, t, clearSessionData, showError, dismissError],
    )

    const loginOauth2 = useCallback(async () => {
        setOauthPending(true)
        let leaving = false
        try {
            dismissError()
            // Consume the callback before cache isolation can remount Login.
            window.history.replaceState(
                window.history.state,
                document.title,
                window.location.pathname,
            )
            const epoch = ++authEpoch.current
            clearSessionData()
            setProfile(undefined)
            const user = await getProfile()
            if (authEpoch.current !== epoch) return
            user.role = normalizeRole(user.role)
            setProfile(user)
            // A sign-in started in the theme goes back to its page. Replace, so
            // Back does not return to this callback page.
            const back = recallOAuthReturn()
            if (back) {
                leaving = true
                window.location.replace(back)
                return
            }
            navigate(consumeMCPOAuthReturn())
        } catch (error: any) {
            showError(error.message)
        } finally {
            setLoading(false)
            // Keep the interstitial up until the theme page loads.
            if (!leaving) setOauthPending(false)
            forgetOAuthStart()
        }
    }, [navigate, setProfile, clearSessionData, showError, dismissError])

    const logout = useCallback(() => {
        clearMCPOAuthReturn()
        const epoch = ++authEpoch.current
        clearSessionData()
        setProfile(undefined)
        setLoading(false)
        navigate("/dashboard/login", { replace: true })
        // Only the backend can expire the session cookie. Its CSRF check needs
        // nz-csrf, so clear the readable cookies after it answers, unless a new
        // login has started meanwhile.
        void logoutRequest()
            .catch(() => {})
            .then(() => {
                if (authEpoch.current !== epoch) return
                document.cookie.split(";").forEach(function (c) {
                    document.cookie = c
                        .replace(/^ +/, "")
                        .replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/")
                })
            })
    }, [navigate, setProfile, clearSessionData])

    const value = useMemo(
        () => ({
            profile,
            loading,
            oauthPending,
            login,
            loginOauth2,
            logout,
        }),
        [profile, loading, oauthPending, login, loginOauth2, logout],
    )
    return (
        <AuthContext.Provider value={value}>
            <SWRConfig key={session} value={{ provider: () => new Map() }}>
                {children}
            </SWRConfig>
        </AuthContext.Provider>
    )
}

export const useAuth = () => {
    return useContext(AuthContext)
}
