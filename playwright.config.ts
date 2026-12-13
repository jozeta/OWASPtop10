import { defineConfig, devices } from "@playwright/test";
import { ORIGINS } from "./test/stack/helpers.ts";

// Browser tests run against the live Docker stack (`docker compose up -d --build --wait`).
// They reset targets, so they run one at a time.
export default defineConfig({
  testDir: "test/browser",
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: ORIGINS.presenter, trace: "retain-on-failure" },
  // Chromium runs everything but the Firefox file; Firefox runs Reset and Send (CR1: Firefox sends
  // `Origin: null` on same-origin POSTs under a no-referrer policy) and the presenter window's channel (T6-C1).
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /firefox\.spec\.ts$/ },
    { name: "firefox", use: { ...devices["Desktop Firefox"] }, testMatch: /(firefox|presenter-window)\.spec\.ts$/ },
  ],
});
