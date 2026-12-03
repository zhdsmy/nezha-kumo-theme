import { THEME_VALUES, normalizeTheme, useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { DropdownMenu } from "@cloudflare/kumo"
import { MonitorIcon, MoonIcon, SunIcon } from "@phosphor-icons/react"
import { useTranslation } from "react-i18next"

export function ModeToggle() {
    const { t } = useTranslation()
    const { theme, setTheme } = useTheme()
    const Icon = theme === "system" ? MonitorIcon : theme === "dark" ? MoonIcon : SunIcon

    // The theme's menu component, so both top bars draw the same menus.
    return (
        <DropdownMenu>
            <DropdownMenu.Trigger>
                <Button variant="ghost" size="sm" title={t("Theme")} aria-label={t("Theme")}>
                    <Icon size={16} />
                    <span className="nk-action-label">{t(`theme.${theme}`)}</span>
                </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" className="min-w-36">
                <DropdownMenu.RadioGroup
                    value={theme}
                    onValueChange={(value: string) => setTheme(normalizeTheme(value))}
                >
                    {THEME_VALUES.map((value) => (
                        <DropdownMenu.RadioItem key={value} value={value} closeOnClick>
                            {t(`theme.${value}`)}
                            <DropdownMenu.RadioItemIndicator />
                        </DropdownMenu.RadioItem>
                    ))}
                </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
        </DropdownMenu>
    )
}
