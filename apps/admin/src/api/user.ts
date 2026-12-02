import { ModelProfile, ModelProfileForm, ModelUserForm } from "@/types"

import { FetcherMethod, fetcher } from "./api"

export const getProfile = async (): Promise<ModelProfile> => {
    return fetcher<ModelProfile>(FetcherMethod.GET, "/api/v1/profile", null)
}

export const login = async (username: string, password: string): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, "/api/v1/login", { username, password })
}

// document.cookie cannot remove the session cookie (nz-jwt); only the backend can expire it.
export const logout = async (): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, "/api/v1/logout", null)
}

export const createUser = async (data: ModelUserForm): Promise<number> => {
    return fetcher<number>(FetcherMethod.POST, "/api/v1/user", data)
}

export const deleteUser = async (id: number[]): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, "/api/v1/batch-delete/user", id)
}

export const updateProfile = async (data: ModelProfileForm): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, "/api/v1/profile", data)
}
