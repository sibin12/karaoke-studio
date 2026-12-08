// Copies runtime binaries into public/ so the app serves them from its own
// origin (no CDN at runtime, works on any static host):
//  - the single-threaded FFmpeg.wasm core  -> public/ffmpeg
// (ONNX Runtime Web's .wasm is bundled by Vite itself.)
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const copies = [
  { from: 'node_modules/@ffmpeg/core/dist/esm', to: 'public/ffmpeg', files: ['ffmpeg-core.js', 'ffmpeg-core.wasm'] },
];

for (const { from, to, files } of copies) {
  const src = join(root, from);
  if (!existsSync(src)) {
    console.warn(`[copy-runtime] ${from} not installed yet; skipping.`);
    continue;
  }
  mkdirSync(join(root, to), { recursive: true });
  for (const f of files) cpSync(join(src, f), join(root, to, f));
  console.log(`[copy-runtime] ${from} -> ${to}`);
}
