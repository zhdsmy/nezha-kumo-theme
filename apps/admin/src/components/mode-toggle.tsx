import { THEME_VALUES, normalizeTheme, useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { MonitorIcon, MoonIcon, SunIcon } from "@phosphor-icons/react"
import { useTranslation } from "react-i18next"

export function ModeToggle() {
    const { t } = useTranslation()
    const { theme, setTheme } = useTheme()
    const Icon = theme === "system" ? MonitorIcon : theme === "dark" ? MoonIcon : SunIcon

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" title={t("Theme")} aria-label={t("Theme")}>
                    <Icon size={16} />
                    <span className="nk-action-label">{t(`theme.${theme}`)}</span>
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(normalizeTheme(value))}>
                    {THEME_VALUES.map((value) => (
                        <DropdownMenuRadioItem key={value} value={value}>
                            {t(`theme.${value}`)}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
