// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", ".stryker-tmp/*", "reports/*"],
  },
  {
    // Apostrophes and quotes in on-screen text are fine in React Native.
    rules: { "react/no-unescaped-entities": "off" },
  },
  {
    // A promise nobody waits for hides failures and lets work run on before it finishes (expo-file-system's copy, move
    // and write became promises in SDK 58). APP-CHECKLIST B9a.
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: ["src/**/__tests__/**"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: __dirname } },
    rules: { "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }] },
  }
]);
