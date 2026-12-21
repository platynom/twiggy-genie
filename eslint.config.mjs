import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = [
  {
    ignores: ['.next/**', 'drizzle/**', 'pglite-data/**', 'node_modules/**', 'coverage/**'],
  },
  ...nextVitals,
  ...nextTs,
];

export default eslintConfig;
