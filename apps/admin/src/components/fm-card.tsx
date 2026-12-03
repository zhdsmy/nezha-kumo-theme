import { createFM } from "@/api/fm"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { lazyRoute } from "@/lib/lazy-route"
import { errorMessage } from "@/lib/utils"
import { ModelCreateFMResponse } from "@/types"
import { Loader } from "@cloudflare/kumo"
import { BREAKPOINTS } from "@nezha-kumo/ui"
import { Suspense, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { IconButton } from "./xui/icon-button"
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
    SheetTrigger,
} from "./xui/overlayless-sheet"

const LazyFMComponent = lazyRoute(() => import("./fm").then((m) => ({ default: m.FMComponent })))

export const FMCard = ({ id }: { id?: string }) => {
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    const [fm, setFM] = useState<ModelCreateFMResponse | null>(null)
    const [init, setInit] = useState(false)

    const isDesktop = useMediaQuery(`(min-width: ${BREAKPOINTS.gutter}px)`)

    const fetchFM = async () => {
        if (id) {
            try {
                setInit(false)
                const createdFM = await createFM(id)
                setFM(createdFM)
            } catch (e) {
                toast.error(t("Error"), {
                    description: errorMessage(e, t("Results.UnExpectedError")),
                })
                console.error("fetch error", e)
                return
            }
            setInit(true)
        }
    }

    return (
        <Sheet modal={!isDesktop} open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
                <IconButton icon="folder-closed" onClick={fetchFM} />
            </SheetTrigger>
            <SheetContent
                className="overflow-y-auto"
                style={{ width: isDesktop ? "min(65vw, 60rem)" : "100%", maxWidth: "none" }}
                onInteractOutside={(event) => {
                    if (isDesktop) event.preventDefault()
                }}
            >
                <SheetHeader className="pb-4 pr-8 text-left">
                    <SheetTitle>{t("FileManager")}</SheetTitle>
                    <SheetDescription />
                </SheetHeader>
                {fm?.session_id && init ? (
                    <Suspense
                        fallback={
                            <div className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                                <Loader size="sm" aria-label={t("Loading")} />
                                <span>{t("Loading")}...</span>
                            </div>
                        }
                    >
                        <LazyFMComponent
                            className="p-1 space-y-5"
                            wsUrl={`/api/v1/ws/file/${fm.session_id}`}
                        />
                    </Suspense>
                ) : (
                    <p>{t("Results.TheServerDoesNotOnline")}</p>
                )}
            </SheetContent>
        </Sheet>
    )
}
