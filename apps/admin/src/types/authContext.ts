import { ModelProfile } from "@/types"

export interface AuthContextProps {
    profile: ModelProfile | undefined
    loading: boolean
    /** An OAuth callback is being exchanged for a session. */
    oauthPending: boolean
    login: (username: string, password: string) => Promise<string | void> | void
    loginOauth2: () => void
    logout: () => void
}
