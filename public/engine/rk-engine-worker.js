/* Dedicated outer worker. The upstream WASM module runs inside this worker. */
let engine = null;
let initializing = false;

self.addEventListener('message', async (event) => {
  const message = event.data;
  if (!message || typeof message !== 'object') return;

  if (message.type === 'init') {
    if (engine || initializing) return;
    initializing = true;
    try {
      importScripts('./stockfish.js');
      if (typeof self.Stockfish !== 'function' && typeof Stockfish !== 'function') {
        throw new Error('Fairy-Stockfish WASM factory was not found in stockfish.js.');
      }
      const factory = self.Stockfish || Stockfish;
      engine = await factory();
      engine.addMessageListener((line) => {
        self.postMessage({ type: 'line', line: String(line) });
      });
      self.postMessage({ type: 'loaded' });
      engine.postMessage('uci');
    } catch (error) {
      self.postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      initializing = false;
    }
    return;
  }

  if (message.type === 'command') {
    if (!engine) {
      self.postMessage({ type: 'error', message: 'Fairy-Stockfish is not initialized.' });
      return;
    }
    try {
      engine.postMessage(String(message.command));
    } catch (error) {
      self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }
});
