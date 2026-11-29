export type ThemeDefinition = {
  id: string;
  name: string;
  mode: 'light' | 'dark';
  order?: number;
  description: string;
  variables: Record<string, string>;
};

// Every JSON palette in this folder is included automatically by Vite.
const palettes = import.meta.glob<ThemeDefinition>('./*.json', {eager: true, import: 'default'});
const pinnedThemes = ['default-white', 'default-black'];
const themeRank = (id: string) => {
  const index = pinnedThemes.indexOf(id);
  return index === -1 ? pinnedThemes.length : index;
};
export const themes = Object.values(palettes).sort((a, b) =>
  themeRank(a.id) - themeRank(b.id) || (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name),
);
const ids = new Set<string>();
for (const theme of themes) {
  if (!/^[a-z][a-z0-9-]*$/.test(theme.id) || ids.has(theme.id) || !theme.name || !['light', 'dark'].includes(theme.mode)) {
    throw new Error(`Некорректная тема или повторяющийся id: ${theme.id}`);
  }
  ids.add(theme.id);
  for (const [name, value] of Object.entries(theme.variables)) {
    if (!/^--[a-z][a-z0-9-]*$/.test(name) || typeof value !== 'string' || /[;{}<>@]|url\s*\(/i.test(value)) {
      throw new Error(`Некорректная переменная темы ${theme.id}: ${name}`);
    }
  }
}

export function getTheme(id: string) {
  return themes.find((theme) => theme.id === id) ?? themes.find((theme) => theme.id === 'default-white')!;
}

export function normalizeTheme(value: string): string {
  if (value === 'light') return 'default-white';
  if (value === 'dark') return 'violet-dark';
  return value === 'system' || ids.has(value) ? value : 'system';
}

export function preferredTheme(mode: 'light' | 'dark', id: string): string {
  const theme = themes.find((item) => item.id === id && item.mode === mode);
  return theme?.id ?? (mode === 'dark' ? 'violet-dark' : 'default-white');
}

// The class is on Gravity's root, so palettes also reach popups and modal portals.
export const themeCss = themes.map((theme) => {
  const declarations = Object.entries(theme.variables).map(([name, value]) => `${name}:${value}`).join(';');
  return `.g-root.orbita-md-theme-${theme.id}{color-scheme:${theme.mode};${declarations}}`;
}).join('\n');
