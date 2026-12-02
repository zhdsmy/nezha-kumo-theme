import { useAuth } from "@/hooks/useAuth"
import { useMainStore } from "@/hooks/useMainStore"
import { LogOut, Settings, User2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"

import { UserAvatar } from "./ui/avatar"
import { Button } from "./ui/button"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "./ui/dropdown-menu"

export default function UserMenu() {
    const { t } = useTranslation()
    const { logout } = useAuth()
    const profile = useMainStore((store) => store.profile)
    const [dropdownOpen, setDropdownOpen] = useState(false)
    const navigate = useNavigate()
    return (
        profile && (
            <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
                <DropdownMenuTrigger asChild>
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={profile.username}
                        title={profile.username}
                        className="shrink-0"
                    >
                        {/* about the size of the 16–18 px glyphs beside it */}
                        <UserAvatar
                            username={profile.username}
                            className="size-5"
                            fallbackClassName="text-[9px]"
                        />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuLabel className="break-all">{profile.username}</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                        <DropdownMenuItem
                            onSelect={() => navigate("/dashboard/profile")}
                            className="cursor-pointer"
                        >
                            <User2 />
                            {t("Profile")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            onSelect={() => navigate("/dashboard/settings")}
                            className="cursor-pointer"
                        >
                            <Settings />
                            {t("Settings")}
                        </DropdownMenuItem>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={logout} className="cursor-pointer">
                        <LogOut />
                        {t("Logout")}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        )
    )
}
