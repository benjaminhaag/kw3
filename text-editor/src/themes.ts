export type Theme = 'light' | 'dark';

function resolveTheme(): Theme {
  const params = new URLSearchParams(window.location.search);
  const theme = params.get('theme');

  if (theme === 'light' || theme === 'dark') {
    return theme;
  }

  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export const theme = resolveTheme();

document.documentElement.classList.toggle(
  'dark',
  theme === 'dark',
);

document.documentElement.style.colorScheme = theme;