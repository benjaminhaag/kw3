import { ChevronDown, LogOut, UserCog } from 'lucide-react'
import { accountUrl } from '@/config'

import { keycloak, logout } from '@/auth'
import { Button } from '@/components/ui/button'
import {
  Avatar,
  AvatarFallback,
} from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import { ThemeSwitcher } from '../ThemeSwitcher'
import { Link } from 'react-router'
import { useTheme } from '@/theme/ThemeContext'

export function Topbar() {
  const { resolvedTheme } = useTheme()
  const username =
    keycloak.tokenParsed?.preferred_username ?? 'User'

  const displayName =
    keycloak.tokenParsed?.name || username

  return (
    <header className="h-14 w-full shrink-0 border-b bg-background">
      <div className="flex h-full items-center justify-between px-4">
        <Link to="/" className="flex items-center gap-2">
          <img
            src={`/branding/kw3-workspace${resolvedTheme === 'light' ? '-light' : ''}.svg`}
            alt=""
            width={32}
            height={32}
          />
          <h1 className="text-lg font-semibold">
            Knowledge Workspace 3
          </h1>
        </Link>

        <div className="flex items-center gap-2">
          <ThemeSwitcher />

          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" />}
            >
              <Avatar className="size-7">
                <AvatarFallback>
                  {displayName.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>

              <span>{displayName}</span>
              <ChevronDown className="size-4" />
            </DropdownMenuTrigger>

            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {username}
                </DropdownMenuLabel>
              </DropdownMenuGroup>

              <DropdownMenuSeparator />

              {accountUrl && (
                <DropdownMenuItem
                  render={
                    <a href={accountUrl} target="_blank" rel="noopener noreferrer" />
                  }
                >
                  <UserCog />
                  Account
                </DropdownMenuItem>
              )}

              <DropdownMenuItem
                onClick={() => {
                  console.info("[Topbar] Logout clicked");
                  void logout()
                }}
              >
                <LogOut />
                Logout
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  )
}
