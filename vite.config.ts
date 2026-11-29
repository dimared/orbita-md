import react from '@vitejs/plugin-react';
import {readFileSync} from 'node:fs';
import {defineConfig} from 'vite';

const {version} = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Scale stylesheet lengths through the root font size. Floating UI keeps its
// measured pixel coordinates untouched, unlike page-wide CSS zoom.
const relativeInterface = {
  postcssPlugin: 'orbita-md-relative-interface',
  Declaration(declaration: {value: string}) {
    declaration.value = declaration.value.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\([^)]*\)|(-?\d*\.?\d+)px\b/g, (match, amount) =>
      amount === undefined ? match : `${Number(amount) / 16}rem`,
    );
  },
};

export default defineConfig({
  plugins: [react()],
  define: {__ORBITA_MD_VERSION__: JSON.stringify(version)},
  css: {postcss: {plugins: [relativeInterface]}},
  build: {license: true, outDir: 'dist', chunkSizeWarningLimit: 1100},
});
