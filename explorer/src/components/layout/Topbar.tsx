import { ChevronDown, LogOut } from 'lucide-react'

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

export function Topbar() {
  const username =
    keycloak.tokenParsed?.preferred_username ?? 'User'

  const displayName =
    keycloak.tokenParsed?.name || username

  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b bg-background px-4">
      <Link to="/">
        <h1 className="text-lg font-semibold">
          Knowledge Workspace 3
        </h1>
      </Link>

      <div className='flex items-center gap-2'>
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
    </header>
  )
}