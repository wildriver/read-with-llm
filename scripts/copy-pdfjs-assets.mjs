import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const pdfjsDir = path.join(projectRoot, 'node_modules', 'pdfjs-dist');
const outDir = path.join(projectRoot, 'public', 'pdfjs');

if (!fs.existsSync(pdfjsDir)) {
  console.log('[copy-pdfjs-assets] node_modules/pdfjs-dist not found; skipping.');
  process.exit(0);
}

for (const subdir of ['cmaps', 'standard_fonts', 'wasm']) {
  const src = path.join(pdfjsDir, subdir);
  const dest = path.join(outDir, subdir);
  if (!fs.existsSync(src)) {
    continue;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
  console.log(`[copy-pdfjs-assets] copied ${subdir} -> public/pdfjs/${subdir}`);
}
