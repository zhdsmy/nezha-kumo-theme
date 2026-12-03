import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { isChunkLoadError, resetChunkReloadMark } from "@/lib/lazy-route"
import { AlertCircle } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useNavigate, useRouteError } from "react-router-dom"

interface RouterError {
    statusText?: string
    message?: string
    status?: number
}

export default function ErrorPage() {
    const { t } = useTranslation()
    const error = useRouteError() as RouterError | undefined
    const navigate = useNavigate()
    const chunkError = isChunkLoadError(error)
    console.error(error)

    const handleRefresh = () => {
        resetChunkReloadMark()
        window.location.reload()
    }

    const handleBackToDashboard = () => {
        if (chunkError) {
            resetChunkReloadMark()
            window.location.assign("/dashboard")
            return
        }
        navigate("/dashboard")
    }

    return (
        <div className="min-h-screen w-full flex items-center justify-center bg-background p-4">
            <Card className="w-full max-w-md shadow-2xl rounded-2xl">
                <CardContent className="pt-6 text-center space-y-4">
                    <div className="flex justify-center">
                        <AlertCircle className="h-12 w-12 text-destructive" />
                    </div>
                    <h1 className="text-4xl font-bold tracking-tight">{t("ErrorPage.Title")}</h1>
                    <p className="text-lg text-muted-foreground/80">{t("ErrorPage.Description")}</p>
                    <div className="p-4 bg-muted/70 rounded-lg">
                        <p className="text-sm text-destructive font-semibold italic">
                            {error?.statusText || error?.message}
                        </p>
                    </div>
                </CardContent>
                <CardFooter className="flex flex-wrap justify-center gap-3 pb-6">
                    <Button variant="outline" size="lg" onClick={handleRefresh}>
                        {t("Refresh")}
                    </Button>
                    <Button variant="default" size="lg" onClick={handleBackToDashboard}>
                        {t("ErrorPage.BackToDashboard")}
                    </Button>
                </CardFooter>
            </Card>
        </div>
    )
}
