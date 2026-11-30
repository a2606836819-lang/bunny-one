import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, '.astro', 'learning-log-css');
const publicStylesDir = path.join(root, 'public', 'styles');

// 独立 HTML 在 public/ 中原样发布，单独调用现有 Vite/Tailwind 插件
// 扫描两篇日志并把静态 CSS 写回 public，避免浏览器运行时请求 Tailwind CDN。
await build({
  configFile: false,
  root,
  publicDir: false,
  plugins: [tailwindcss()],
  logLevel: 'warn',
  build: {
    cssCodeSplit: true,
    outDir: outputDir,
    emptyOutDir: true,
    lib: {
      entry: path.join(root, 'src', 'styles', 'learning-logs.css'),
      formats: ['es'],
      fileName: 'learning-logs',
    },
    rollupOptions: {
      output: {
        assetFileNames: 'learning-logs.css',
      },
    },
  },
});

fs.mkdirSync(publicStylesDir, { recursive: true });
fs.copyFileSync(
  path.join(outputDir, 'learning-logs.css'),
  path.join(publicStylesDir, 'learning-logs.css'),
);
