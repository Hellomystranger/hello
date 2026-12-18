"use client";

export type ThemeName = "light" | "dark";

export function getSavedTheme(): ThemeName {
  if (typeof window === "undefined") return "light";
  const saved = window.localStorage.getItem("hellostranger_theme");
  return saved === "dark" ? "dark" : "light";
}

export function applyTheme(theme: ThemeName) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.style.colorScheme = theme;
  window.localStorage.setItem("hellostranger_theme", theme);
}
