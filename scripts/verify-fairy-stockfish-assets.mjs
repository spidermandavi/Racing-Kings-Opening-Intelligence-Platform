import { access, stat } from 'node:fs/promises';
import { join } from 'node:path';

const directory = join(process.cwd(), 'dist', 'engine');
const required = ['stockfish.js', 'stockfish.wasm', 'stockfish.worker.js', 'rk-engine-worker.js', 'Copying.txt', 'AUTHORS'];
for (const name of required) {
  const path = join(directory, name);
  try {
    await access(path);
    const info = await stat(path);
    if (name === 'stockfish.wasm' && info.size < 100_000) {
      throw new Error('Fairy-Stockfish WASM binary appears unexpectedly small.');
    }
  } catch (error) {
    throw new Error('Production build is missing engine asset ' + name + ': ' + String(error));
  }
}
console.log('Verified Fairy-Stockfish WASM, worker and GPL attribution files in dist/engine.');
