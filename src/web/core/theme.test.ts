import test from "node:test";
import assert from "node:assert/strict";
import {
  DARK_THEME_COLOR,
  LIGHT_THEME_COLOR,
  getThemeMetaColor,
  getThemeToggleCopy,
  normalizeTheme,
  resolveInitialTheme,
  toggleThemeValue,
} from "./theme";

test("defaults to light daytime theme when no preference is saved", () => {
  assert.equal(resolveInitialTheme(null), "light");
  assert.equal(resolveInitialTheme(undefined), "light");
  assert.equal(resolveInitialTheme(""), "light");
  assert.equal(resolveInitialTheme("unknown"), "light");
});

test("honors explicit saved light or dark preference", () => {
  assert.equal(resolveInitialTheme("light"), "light");
  assert.equal(resolveInitialTheme("dark"), "dark");
});

test("normalizeTheme safely coerces values", () => {
  assert.equal(normalizeTheme("dark"), "dark");
  assert.equal(normalizeTheme("light"), "light");
  assert.equal(normalizeTheme("system"), "light");
});

test("toggleThemeValue flips between light and dark", () => {
  assert.equal(toggleThemeValue("light"), "dark");
  assert.equal(toggleThemeValue("dark"), "light");
});

test("theme meta color matches daytime and night palettes", () => {
  assert.equal(getThemeMetaColor("light"), LIGHT_THEME_COLOR);
  assert.equal(getThemeMetaColor("dark"), DARK_THEME_COLOR);
});

test("toggle copy advertises the opposite theme action clearly", () => {
  const lightCopy = getThemeToggleCopy("light");
  assert.equal(lightCopy.label, "Night");
  assert.match(lightCopy.ariaLabel, /dark/i);

  const darkCopy = getThemeToggleCopy("dark");
  assert.equal(darkCopy.label, "Day");
  assert.match(darkCopy.ariaLabel, /light|daytime/i);
});
