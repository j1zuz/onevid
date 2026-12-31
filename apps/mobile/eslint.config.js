// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    files: ['test/**/*.test.js'],
    settings: { 'import/core-modules': ['bun:test'] },
  },
  {
    ignores: ["dist/*", ".expo/**"],
  }
]);
