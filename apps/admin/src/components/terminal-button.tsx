import { cn } from "@/lib/utils"
import { Terminal as TerminalIcon } from "lucide-react"
import { type Ref } from "react"
import { useTranslation } from "react-i18next"

import { Button, type ButtonProps } from "./ui/button"
import { IconButton } from "./xui/icon-button"

export const TerminalButton = ({
    id,
    menuItem = false,
    ref,
    onClick,
    ...props
}: Omit<ButtonProps, "id"> & { id: number; menuItem?: boolean; ref?: Ref<HTMLButtonElement> }) => {
    const { t } = useTranslation()
    const handleOpenNewTab: NonNullable<ButtonProps["onClick"]> = (event) => {
        onClick?.(event)
        if (event.defaultPrevented) return
        window.open(`/dashboard/terminal/${id}`, "_blank")
    }

    if (menuItem) {
        return (
            <Button
                variant="ghost"
                {...props}
                ref={ref}
                type="button"
                onClick={handleOpenNewTab}
                className={cn(
                    "flex w-full items-center text-sm px-2 py-2 hover:bg-accent hover:text-accent-foreground",
                    props.className,
                )}
            >
                <TerminalIcon className="h-4 w-4 mr-2" />
                <span>{t("Terminal")}</span>
            </Button>
        )
    }

    return (
        <IconButton
            variant="outline"
            {...props}
            ref={ref}
            icon="terminal"
            onClick={handleOpenNewTab}
        />
    )
}
