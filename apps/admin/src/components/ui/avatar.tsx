import { cn } from "@/lib/utils"
import { getAvatarColor, getAvatarInitials } from "@nezha-kumo/ui"
import * as AvatarPrimitive from "@radix-ui/react-avatar"
import { User2 } from "lucide-react"
import { ComponentPropsWithoutRef, ComponentRef, forwardRef } from "react"

const Avatar = forwardRef<
    ComponentRef<typeof AvatarPrimitive.Root>,
    ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>
>(({ className, ...props }, ref) => (
    <AvatarPrimitive.Root
        ref={ref}
        className={cn("relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full", className)}
        {...props}
    />
))
Avatar.displayName = AvatarPrimitive.Root.displayName

const AvatarImage = forwardRef<
    ComponentRef<typeof AvatarPrimitive.Image>,
    ComponentPropsWithoutRef<typeof AvatarPrimitive.Image>
>(({ className, ...props }, ref) => (
    <AvatarPrimitive.Image
        ref={ref}
        className={cn("aspect-square h-full w-full", className)}
        {...props}
    />
))
AvatarImage.displayName = AvatarPrimitive.Image.displayName

const AvatarFallback = forwardRef<
    ComponentRef<typeof AvatarPrimitive.Fallback>,
    ComponentPropsWithoutRef<typeof AvatarPrimitive.Fallback>
>(({ className, ...props }, ref) => (
    <AvatarPrimitive.Fallback
        ref={ref}
        className={cn(
            "flex h-full w-full items-center justify-center rounded-full bg-muted",
            className,
        )}
        {...props}
    />
))
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName

export type UserAvatarProps = ComponentPropsWithoutRef<typeof Avatar> & {
    username?: string | null
    fallbackClassName?: string
}

const UserAvatar = forwardRef<ComponentRef<typeof Avatar>, UserAvatarProps>(
    ({ username, className, fallbackClassName, ...props }, ref) => {
        const initials = getAvatarInitials(username)
        const style = getAvatarColor(username)
        return (
            <Avatar ref={ref} className={className} {...props}>
                <AvatarFallback
                    style={style}
                    className={cn("font-semibold select-none", fallbackClassName)}
                >
                    {initials || <User2 className="size-1/2" aria-hidden="true" />}
                </AvatarFallback>
            </Avatar>
        )
    },
)
UserAvatar.displayName = "UserAvatar"

export { Avatar, AvatarImage, AvatarFallback, UserAvatar, getAvatarColor, getAvatarInitials }
