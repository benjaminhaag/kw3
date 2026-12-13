import { ChevronDown, LogOut, PanelRight } from 'lucide-react'
import { useProperties } from '@/properties/context'
import { SIDEBAR_ID } from '@/properties/PropertiesSidebar'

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

  const properties = useProperties()
  const unsaved = properties.view?.dirty === true

  return (
    <header className="h-14 w-full shrink-0 border-b bg-background">
      <div className="flex h-full items-center justify-between px-4">
        <Link to="/">
          <h1 className="text-lg font-semibold">
            Knowledge Workspace 3
          </h1>
        </Link>

        <div className="flex items-center gap-2">
          <Button
            variant={properties.open ? 'secondary' : 'ghost'}
            aria-expanded={properties.open}
            aria-controls={properties.open ? SIDEBAR_ID : undefined}
            aria-label={unsaved ? 'Properties (unsaved changes)' : 'Properties'}
            title={properties.open ? 'Hide properties' : 'Show properties'}
            onClick={() => properties.setOpen(!properties.open)}
            className="relative"
          >
            <PanelRight />
            <span className="hidden sm:inline">Properties</span>
            {unsaved && (
              <span aria-hidden="true" className="absolute top-1 right-1 size-2 rounded-full bg-amber-500" />
            )}
          </Button>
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
      </div>
    </header>
  )
}