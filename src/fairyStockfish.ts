import {
  ENGINE_PACKAGE_VERSION,
  parseUciInfo,
  positionCacheKey,
  sortPvLines,
  type EngineAnalysis,
  type EnginePvLine,
  type EngineSettings,
  type Side,
} from './engineProtocol';
import { readEngineCache, writeEngineCache } from './engineCache';

type WorkerMessage =
  | { type: 'loaded' }
  | { type: 'line'; line: string }
  | { type: 'error'; message: string };

type Waiter = {
  predicate: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timer: number;
};

type ActiveSearch = {
  fen: string;
  rootSide: Side;
  settings: EngineSettings;
  onInfo?: (lines: EnginePvLine[]) => void;
  lines: Map<number, EnginePvLine>;
  resolve: (analysis: EngineAnalysis) => void;
  reject: (error: Error) => void;
  timer: number;
};

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'analysing' | 'error';

const ENGINE_WORKER_URL = import.meta.env.BASE_URL + 'engine/rk-engine-worker.js';
const HANDSHAKE_TIMEOUT_MS = 30_000;

function assertSettings(settings: EngineSettings): void {
  if (!Number.isFinite(settings.timeMs) || settings.timeMs < 500 || settings.timeMs > 60_000) {
    throw new Error('Analysis time must be between 500 and 60,000 milliseconds.');
  }
  if (!Number.isInteger(settings.maxDepth) || settings.maxDepth < 0 || settings.maxDepth > 60) {
    throw new Error('Maximum depth must be 0 (time only) or an integer from 1 to 60.');
  }
  if (!Number.isInteger(settings.multiPv) || settings.multiPv < 1 || settings.multiPv > 5) {
    throw new Error('MultiPV must be between 1 and 5.');
  }
  if (!Number.isInteger(settings.threads) || settings.threads < 1 || settings.threads > 4) {
    throw new Error('Threads must be between 1 and 4.');
  }
  if (!Number.isInteger(settings.hashMb) || settings.hashMb < 16 || settings.hashMb > 256) {
    throw new Error('Hash must be between 16 and 256 MB.');
  }
}

function rootSideFromFen(fen: string): Side {
  const turn = fen.trim().split(/\s+/)[1];
  if (turn !== 'w' && turn !== 'b') throw new Error('The supplied FEN has no valid side-to-move field.');
  return turn === 'w' ? 'white' : 'black';
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

class FairyStockfishClient {
  private worker: Worker | null = null;
  private initialization: Promise<void> | null = null;
  private waiters: Waiter[] = [];
  private activeSearch: ActiveSearch | null = null;
  private optionLines: string[] = [];
  private engineName = 'Fairy-Stockfish';
  private ready = false;
  private lastError = '';

  get status(): EngineStatus {
    if (this.lastError) return 'error';
    if (this.activeSearch) return 'analysing';
    if (this.ready) return 'ready';
    if (this.initialization) return 'loading';
    return 'idle';
  }

  get version(): string {
    return this.engineName + ' · WASM package ' + ENGINE_PACKAGE_VERSION;
  }

  private assertBrowserSupport(): void {
    if (typeof Worker === 'undefined') throw new Error('Web Workers are not supported in this browser.');
    if (typeof WebAssembly !== 'object') throw new Error('WebAssembly is not supported in this browser.');
    if (!window.isSecureContext) throw new Error('The engine requires HTTPS or localhost.');
    if (!window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') {
      throw new Error(
        'The browser has not enabled cross-origin isolation. Serve the app with COOP/COEP headers (configured for Vercel and the Vite dev server), then reload.',
      );
    }
  }

  private post(command: string): void {
    if (!this.worker) throw new Error('Fairy-Stockfish worker is not running.');
    this.worker.postMessage({ type: 'command', command });
  }

  private waitForLine(predicate: (line: string) => boolean, timeoutMs = HANDSHAKE_TIMEOUT_MS): Promise<string> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve,
        reject,
        timer: window.setTimeout(() => {
          this.waiters = this.waiters.filter((item) => item !== waiter);
          reject(new Error('Fairy-Stockfish did not answer the UCI handshake in time.'));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  private rejectWaiters(error: Error): void {
    const current = [...this.waiters];
    this.waiters = [];
    current.forEach((waiter) => {
      window.clearTimeout(waiter.timer);
      waiter.reject(error);
    });
  }

  private handleMessage(event: MessageEvent<WorkerMessage>): void {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'error') {
      const error = new Error(message.message || 'Fairy-Stockfish worker failed.');
      this.lastError = error.message;
      this.rejectWaiters(error);
      if (this.activeSearch) {
        window.clearTimeout(this.activeSearch.timer);
        this.activeSearch.reject(error);
        this.activeSearch = null;
      }
      return;
    }
    if (message.type !== 'line' || typeof message.line !== 'string') return;

    const line = message.line.trim();
    if (line.startsWith('id name ')) {
      this.engineName = line.slice('id name '.length).trim() || 'Fairy-Stockfish';
    } else if (line.startsWith('option name ')) {
      this.optionLines.push(line.toLowerCase());
    }

    const waiterIndex = this.waiters.findIndex((waiter) => waiter.predicate(line));
    if (waiterIndex >= 0) {
      const [waiter] = this.waiters.splice(waiterIndex, 1);
      window.clearTimeout(waiter.timer);
      waiter.resolve(line);
    }

    const search = this.activeSearch;
    if (!search) return;
    if (line.startsWith('info ')) {
      const parsed = parseUciInfo(line, search.rootSide);
      if (parsed) {
        const previous = search.lines.get(parsed.multipv);
        if (!previous || parsed.depth >= previous.depth) {
          search.lines.set(parsed.multipv, parsed);
          search.onInfo?.(sortPvLines([...search.lines.values()]));
        }
      }
      return;
    }
    if (line.startsWith('bestmove ')) {
      window.clearTimeout(search.timer);
      this.activeSearch = null;
      const bestMoveToken = line.split(/\s+/)[1];
      const bestMove = bestMoveToken && bestMoveToken !== '(none)' && bestMoveToken !== '0000'
        ? bestMoveToken
        : null;
      const lines = sortPvLines([...search.lines.values()]);
      if (lines.length === 0) {
        search.reject(new Error('Fairy-Stockfish finished without returning a scored principal variation.'));
        return;
      }
      search.resolve({
        positionFen: search.fen,
        positionKey: positionCacheKey(search.fen),
        engineName: this.engineName,
        engineVersion: this.version,
        settings: search.settings,
        lines,
        bestMove,
        analysedAt: new Date().toISOString(),
        cached: false,
      });
    }
  }

  private failWorker(error: Error): void {
    this.lastError = error.message;
    this.rejectWaiters(error);
    if (this.activeSearch) {
      window.clearTimeout(this.activeSearch.timer);
      this.activeSearch.reject(error);
      this.activeSearch = null;
    }
    this.ready = false;
  }

  async initialize(): Promise<void> {
    if (this.ready) return;
    if (this.initialization) return this.initialization;
    this.lastError = '';
    this.assertBrowserSupport();

    this.initialization = (async () => {
      const worker = new Worker(ENGINE_WORKER_URL, { name: 'fairy-stockfish-racing-kings' });
      this.worker = worker;
      worker.addEventListener('message', (event: MessageEvent<WorkerMessage>) => this.handleMessage(event));
      worker.addEventListener('error', (event) => {
        event.preventDefault();
        this.failWorker(new Error(event.message || 'Fairy-Stockfish worker crashed.'));
      });
      const uciReady = this.waitForLine((line) => line === 'uciok');
      worker.postMessage({ type: 'init' });
      await uciReady;

      const variantOption = this.optionLines.find((line) => line.startsWith('option name uci_variant '));
      if (!variantOption || !variantOption.includes('var racingkings')) {
        throw new Error('This Fairy-Stockfish build does not advertise the Racing Kings UCI variant. Analysis has been blocked.');
      }

      this.post('setoption name UCI_Variant value racingkings');
      this.post('setoption name Threads value 1');
      this.post('setoption name Hash value 64');
      const engineReady = this.waitForLine((line) => line === 'readyok');
      this.post('isready');
      await engineReady;
      this.ready = true;
    })().catch((error: unknown) => {
      const normalized = asError(error);
      this.failWorker(normalized);
      throw normalized;
    }).finally(() => {
      this.initialization = null;
    });

    return this.initialization;
  }

  async analyse(
    fen: string,
    settings: EngineSettings,
    onInfo?: (lines: EnginePvLine[]) => void,
  ): Promise<EngineAnalysis> {
    assertSettings(settings);
    const rootSide = rootSideFromFen(fen);
    await this.initialize();
    if (this.activeSearch) throw new Error('An engine analysis is already running.');

    this.post('setoption name UCI_Variant value racingkings');
    this.post('setoption name Threads value ' + settings.threads);
    this.post('setoption name Hash value ' + settings.hashMb);
    this.post('setoption name MultiPV value ' + settings.multiPv);
    const engineReady = this.waitForLine((line) => line === 'readyok');
    this.post('isready');
    await engineReady;

    const key = JSON.stringify({
      position: positionCacheKey(fen),
      engine: this.version,
      settings,
    });
    const cached = await readEngineCache(key);
    if (cached) return { ...cached, positionFen: fen, cached: true };

    return new Promise((resolve, reject) => {
      const search: ActiveSearch = {
        fen,
        rootSide,
        settings,
        onInfo,
        lines: new Map<number, EnginePvLine>(),
        resolve: (analysis) => {
          void writeEngineCache(key, analysis).then((source) => {
            resolve({ ...analysis, cacheSource: source });
          });
        },
        reject,
        timer: 0,
      };
      this.activeSearch = search;
      this.post('ucinewgame');
      this.post('position fen ' + fen);
      this.post(settings.maxDepth > 0 ? 'go depth ' + settings.maxDepth : 'go movetime ' + settings.timeMs);
      search.timer = window.setTimeout(() => {
        try { this.post('stop'); } catch { /* worker may already have failed */ }
        window.setTimeout(() => {
          if (this.activeSearch === search) {
            this.activeSearch = null;
            reject(new Error('Fairy-Stockfish search exceeded its safety timeout.'));
          }
        }, 3000);
      }, settings.timeMs + (settings.maxDepth > 0 ? 0 : 5000));
    });
  }

  stop(): void {
    if (this.activeSearch && this.worker) this.post('stop');
  }
}

export const fairyStockfish = new FairyStockfishClient();
