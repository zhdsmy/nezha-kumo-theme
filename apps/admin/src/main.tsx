// NOTE: Do not modify the import order unless absolutely necessary.
import { createRoot } from "react-dom/client"
import { RouterProvider, createBrowserRouter } from "react-router-dom"

import "./index.css"
import "./lib/i18n"

import { AuthProvider } from "./hooks/useAuth"
import { NotificationProvider } from "./hooks/useNotfication"
import { ServerProvider } from "./hooks/useServer"
import { installChunkPreloadErrorHandler, lazyRoute } from "./lib/lazy-route"

import Root from "./routes/root"
import ErrorPage from "./error-page"
import ProtectedRoute from "./routes/protect"

installChunkPreloadErrorHandler()

const CronPage = lazyRoute(() => import("./routes/cron"))
const LoginPage = lazyRoute(() => import("./routes/login"))
const ServerPage = lazyRoute(() => import("./routes/server"))
const ServicePage = lazyRoute(() => import("./routes/service"))
const TerminalPage = lazyRoute(() => import("./components/terminal"))
const DDNSPage = lazyRoute(() => import("./routes/ddns"))
const NATPage = lazyRoute(() => import("./routes/nat"))
const NotificationGroupPage = lazyRoute(() => import("./routes/notification-group"))
const ServerGroupPage = lazyRoute(() => import("./routes/server-group"))
const AlertRulePage = lazyRoute(() => import("./routes/alert-rule"))
const NotificationPage = lazyRoute(() => import("./routes/notification"))
const OnlineUserPage = lazyRoute(() => import("./routes/online-user"))
const ProfilePage = lazyRoute(() => import("./routes/profile"))
const SettingsPage = lazyRoute(() => import("./routes/settings"))
const TransferPage = lazyRoute(() => import("./routes/transfer"))
const UserPage = lazyRoute(() => import("./routes/user"))
const WAFPage = lazyRoute(() => import("./routes/waf"))
const ApiTokensPage = lazyRoute(() => import("./routes/api-tokens"))
const FrontendsPage = lazyRoute(() => import("./routes/frontends"))
const MCPOAuthAuthorizePage = lazyRoute(() => import("./routes/mcp-oauth-authorize"))
const MCPOAuthManagementPage = lazyRoute(() => import("./routes/mcp-oauth-management"))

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
        errorElement: <ErrorPage />,
        children: [
            { path: "/dashboard/mcp/authorize", element: <MCPOAuthAuthorizePage /> },
            {
                path: "/dashboard/login",
                element: <LoginPage />,
            },
            {
                path: "/dashboard",
                element: (
                    <ServerProvider withServerGroup>
                        <ServerPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/service",
                element: (
                    <ServerProvider withServer>
                        <NotificationProvider withNotifierGroup>
                            <ServicePage />
                        </NotificationProvider>
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/cron",
                element: (
                    <ServerProvider withServer>
                        <NotificationProvider withNotifierGroup>
                            <CronPage />
                        </NotificationProvider>
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/alert-rule",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <AlertRulePage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/ddns",
                element: <DDNSPage />,
            },
            {
                path: "/dashboard/nat",
                element: <NATPage />,
            },
            {
                path: "/dashboard/server-group",
                element: (
                    <ServerProvider withServer>
                        <ServerGroupPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/notification-group",
                element: (
                    <NotificationProvider withNotifier>
                        <NotificationGroupPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/terminal/:id",
                element: <TerminalPage />,
            },
            {
                path: "/dashboard/notification",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <NotificationPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/profile",
                element: (
                    <ServerProvider withServer withServerGroup>
                        <ProfilePage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/settings",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <SettingsPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/settings/frontends",
                element: <FrontendsPage />,
            },
            {
                path: "/dashboard/settings/user",
                element: <UserPage />,
            },
            {
                path: "/dashboard/settings/waf",
                element: <WAFPage />,
            },
            {
                path: "/dashboard/settings/online-user",
                element: <OnlineUserPage />,
            },
            {
                path: "/dashboard/settings/api-tokens",
                element: <ApiTokensPage />,
            },
            {
                path: "/dashboard/settings/mcp-oauth",
                element: <MCPOAuthManagementPage />,
            },
            {
                path: "/dashboard/transfer",
                element: <TransferPage />,
            },
        ],
    },
])

createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />)
