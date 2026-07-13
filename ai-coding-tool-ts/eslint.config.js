// ESLint 扁平配置（ESLint v9 风格）
// 覆盖范围：packages 下全部 .ts / .vue（含 desktop Tauri 的 TS/Vue 代码）
const js = require('@eslint/js');
const tseslint = require('typescript-eslint');
const vue = require('eslint-plugin-vue');

module.exports = [
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/*.d.ts', '**/coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],
  {
    rules: {
      // 本项目大量使用 any 与动态类型，关闭显式 any 报错
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      // Vue 单文件组件命名规则按需放宽
      'vue/multi-word-component-names': 'off',
      'vue/no-v-html': 'off',
    },
  },
];
