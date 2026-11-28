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
]);
