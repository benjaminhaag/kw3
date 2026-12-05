import { Check, Monitor, Moon, Sun } from 'lucide-react';

import { useTheme } from '@/theme/ThemeContext';
import type { Theme } from '@/theme/ThemeContext';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuTrigger,
    DropdownMenuContent,
    DropdownMenuItem,
} from '@/components/ui/dropdown-menu';

const themes = [
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'system', label: 'System', icon: Monitor },
] as const;

export function ThemeSwitcher() {
    const { theme, resolvedTheme, setTheme } = useTheme();

    const Icon = resolvedTheme === 'dark' ? Moon : Sun;

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Change theme"
                    />
                }
            >
                <Icon className="size-5" />
            </DropdownMenuTrigger>

            <DropdownMenuContent align="end" className="w-36">
                {themes.map(({ value, label, icon: ThemeIcon }) => (
                    <DropdownMenuItem
                        key={value}
                        onClick={() => setTheme(value satisfies Theme)}
                    >
                        <ThemeIcon />
                        <span className="flex-1">{label}</span>

                        {theme === value && (
                            <Check className="size-4" />
                        )}
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}