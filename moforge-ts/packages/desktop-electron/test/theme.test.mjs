import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  desktopThemeState,
  loadPersistedTheme,
  normalizeThemeSource,
  windowThemeColors,
} = require("../dist-electron/theme.js");

function temporaryHome(t) {
  const home = mkdtempSync(path.join(tmpdir(), "mofang-theme-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test("only dark light system are accepted as theme sources", () => {
  assert.equal(normalizeThemeSource("dark"), "dark");
  assert.equal(normalizeThemeSource("light"), "light");
  assert.equal(normalizeThemeSource("system"), "system");
  assert.equal(normalizeThemeSource("DARK"), null);
  assert.equal(normalizeThemeSource(undefined), null);
});

test("effective theme comes from Electron nativeTheme state", () => {
  assert.deepEqual(desktopThemeState("system", true), { source: "system", effective: "dark" });
  assert.deepEqual(desktopThemeState("system", false), { source: "system", effective: "light" });
  assert.equal(desktopThemeState("dark", false).effective, "dark");
  assert.equal(desktopThemeState("light", true).effective, "light");
});

test("window and title bar colors follow the effective theme", () => {
  assert.deepEqual(windowThemeColors("dark"), {
    backgroundColor: "#1a1b26",
    titleBarOverlayColor: "#1a1b26",
    symbolColor: "#ffffff",
  });
  assert.deepEqual(windowThemeColors("light"), {
    backgroundColor: "#ffffff",
    titleBarOverlayColor: "#ffffff",
    symbolColor: "#1a1b26",
  });
});

test("startup restores a saved three-state choice", (t) => {
  const home = temporaryHome(t);
  mkdirSync(path.join(home, ".moforge"));
  writeFileSync(path.join(home, ".moforge", "config.json"), JSON.stringify({ theme: "light" }));
  assert.equal(loadPersistedTheme(home, {}), "light");
});

test("legacy data directory remains the fallback and override wins", (t) => {
  const home = temporaryHome(t);
  const isolated = path.join(home, "isolated");
  mkdirSync(path.join(home, ".ai-coding-tool"));
  writeFileSync(path.join(home, ".ai-coding-tool", "config.json"), JSON.stringify({ theme: "dark" }));
  assert.equal(loadPersistedTheme(home, {}), "dark");
  mkdirSync(isolated);
  writeFileSync(path.join(isolated, "config.json"), JSON.stringify({ theme: "light" }));
  assert.equal(loadPersistedTheme(home, { MOFORGE_DATA_DIR: isolated }), "light");
});

test("missing malformed or unknown persisted theme safely falls back to system", (t) => {
  const home = temporaryHome(t);
  assert.equal(loadPersistedTheme(home, {}), "system");
  mkdirSync(path.join(home, ".moforge"));
  const file = path.join(home, ".moforge", "config.json");
  writeFileSync(file, "{bad json");
  assert.equal(loadPersistedTheme(home, {}), "system");
  writeFileSync(file, JSON.stringify({ theme: "sepia" }));
  assert.equal(loadPersistedTheme(home, {}), "system");
});
