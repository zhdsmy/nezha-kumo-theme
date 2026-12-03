import { useAuth } from "@/hooks/useAuth"
import { useMainStore } from "@/hooks/useMainStore"
import { DropdownMenu } from "@cloudflare/kumo"
import { AccountBadge } from "@nezha-kumo/ui"
import { GearSixIcon, SignOutIcon, UserIcon } from "@phosphor-icons/react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"

import { Button } from "./ui/button"

// The theme's account menu, with the admin's own pages in it.
export default function UserMenu() {
    const { t } = useTranslation()
    const { logout } = useAuth()
    const profile = useMainStore((store) => store.profile)
    const navigate = useNavigate()
    return (
        profile && (
            <DropdownMenu>
                <DropdownMenu.Trigger>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={profile.username}
                        title={profile.username}
                        className="shrink-0"
                    >
                        <AccountBadge username={profile.username} fallback={<UserIcon />} />
                    </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end">
                    <DropdownMenu.Group className="nk-account-heading">
                        <DropdownMenu.Label className="break-all">
                            {profile.username}
                        </DropdownMenu.Label>
                    </DropdownMenu.Group>
                    <DropdownMenu.Separator className="nk-account-heading" />
                    <DropdownMenu.Item
                        icon={UserIcon}
                        onClick={() => navigate("/dashboard/profile")}
                    >
                        {t("Profile")}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                        icon={GearSixIcon}
                        onClick={() => navigate("/dashboard/settings")}
                    >
                        {t("Settings")}
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator />
                    <DropdownMenu.Item icon={SignOutIcon} onClick={logout}>
                        {t("Logout")}
                    </DropdownMenu.Item>
                </DropdownMenu.Content>
            </DropdownMenu>
        )
    )
}
