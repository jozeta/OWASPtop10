// ESLint flat config. no-unsanitized blocks innerHTML/outerHTML/insertAdjacentHTML/document.write
// with unsanitized data (SEC-DOM-2); no-eval and no-implied-eval back up SEC-EVAL-1.
// typescript-eslint's recommended set applies to TypeScript files only.
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import nounsanitized from "eslint-plugin-no-unsanitized";
import tseslint from "typescript-eslint";

export default defineConfig([
  { ignores: ["vendor/**", "node_modules/**", "**/node_modules/**", "dist/**", ".claude/worktrees/**", ".remember/**", ".superpowers/**", "test-results/**", "playwright-report/**", "presenter/public/js/**"] },
  js.configs.recommended,
  nounsanitized.configs.recommended,
  { files: ["**/*.ts"], extends: [tseslint.configs.recommended] },
  {
    languageOptions: { ecmaVersion: 2023, sourceType: "module", globals: { process: "readonly", console: "readonly", URL: "readonly", setTimeout: "readonly" } },
    rules: { "no-eval": "error", "no-implied-eval": "error", "no-new-func": "error" },
  },
  {
    files: ["**/*.test.*", "tests/**", "test/**"],
    languageOptions: { globals: { process: "readonly" } },
  },
  // A08: Fjordpay's browser scripts as the vendor ships them (no lint comment in a third party's file), and the
  // attacker's copies with the skimmer's lines; the attacker's npm packages and Nordvik's internal ones are CommonJS.
  {
    files: ["attacker/payloads/a08/*.js", "targets/services/vendors/fjordpay/**/*.js"],
    languageOptions: { sourceType: "script", globals: { window: "readonly", document: "readonly", location: "readonly", navigator: "readonly" } },
  },
  {
    files: ["attacker/payloads/a08/*/*.js", "targets/registry/internal/*/*.js"],
    languageOptions: { sourceType: "commonjs", globals: { require: "readonly", exports: "writable", module: "writable" } },
  },
]);
