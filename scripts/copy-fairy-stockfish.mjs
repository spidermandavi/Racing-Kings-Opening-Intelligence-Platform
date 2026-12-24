import { copyFile, mkdir, access } from 'node:fs/promises';
import { join } from 'node:path';

const sourceDirectory = join(process.cwd(), 'node_modules', 'fairy-stockfish-nnue.wasm');
const targetDirectory = join(process.cwd(), 'public', 'engine');
const assets = [
  'stockfish.js',
  'stockfish.wasm',
  'stockfish.worker.js',
  'AUTHORS',
  'Copying.txt',
];

await mkdir(targetDirectory, { recursive: true });
for (const filename of assets) {
  const source = join(sourceDirectory, filename);
  try {
    await access(source);
  } catch {
    throw new Error(
      `Missing Fairy-Stockfish asset: ${source}. Run npm install and verify fairy-stockfish-nnue.wasm is installed.`,
    );
  }
  await copyFile(source, join(targetDirectory, filename));
}
console.log(`Copied Fairy-Stockfish WASM assets into public/engine (package 1.1.12).`);
