export type AppTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "ai_kb_theme";
export const LIGHT_THEME_COLOR = "#f3f6fb";
export const DARK_THEME_COLOR = "#0b111e";

export function normalizeTheme(value: unknown): AppTheme {
  return value === "dark" ? "dark" : "light";
}

export function resolveInitialTheme(stored: string | null | undefined): AppTheme {
  if (stored === "dark") return "dark";
  return "light";
}

export function toggleThemeValue(current: AppTheme): AppTheme {
  return current === "dark" ? "light" : "dark";
}

export function getThemeMetaColor(theme: AppTheme): string {
  return theme === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
}

export function getThemeToggleCopy(theme: AppTheme): { label: string; ariaLabel: string; title: string } {
  if (theme === "dark") {
    return {
      label: "Day",
      ariaLabel: "Switch to daytime light theme",
      title: "Switch to daytime light theme",
    };
  }
  return {
    label: "Night",
    ariaLabel: "Switch to night dark theme",
    title: "Switch to night dark theme",
  };
}

export function readStoredTheme(): AppTheme {
  try {
    if (typeof localStorage === "undefined") return "light";
    return resolveInitialTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "light";
  }
}

export function writeStoredTheme(theme: AppTheme): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
  } catch (err) {
    console.warn("Unable to persist theme preference:", err);
  }
}

export function applyTheme(theme: AppTheme): void {
  if (typeof document === "undefined") return;
  const resolved = normalizeTheme(theme);
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", getThemeMetaColor(resolved));
  }
  const btn = document.getElementById("themeToggleBtn");
  if (btn) {
    const copy = getThemeToggleCopy(resolved);
    btn.textContent = copy.label;
    btn.setAttribute("aria-label", copy.ariaLabel);
    btn.setAttribute("title", copy.title);
    btn.setAttribute("aria-pressed", resolved === "dark" ? "true" : "false");
  }
}

export function initThemeToggle(): AppTheme {
  const initial = readStoredTheme();
  applyTheme(initial);
  if (typeof document === "undefined") return initial;
  const btn = document.getElementById("themeToggleBtn");
  if (btn && !btn.dataset.themeBound) {
    btn.dataset.themeBound = "1";
    btn.addEventListener("click", () => {
      const current = normalizeTheme(document.documentElement.dataset.theme);
      const next = toggleThemeValue(current);
      writeStoredTheme(next);
      applyTheme(next);
    });
  }
  return initial;
}
