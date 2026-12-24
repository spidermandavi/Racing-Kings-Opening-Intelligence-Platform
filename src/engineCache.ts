import type { EngineAnalysis } from './engineProtocol';

const DB_NAME = 'rk-opening-intelligence';
const STORE_NAME = 'engine-analyses';
const DB_VERSION = 1;
const memoryCache = new Map<string, EngineAnalysis>();

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'cacheKey' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open engine analysis cache.'));
    request.onblocked = () => reject(new Error('Engine cache upgrade is blocked by another tab.'));
  });
}

export async function readEngineCache(cacheKey: string): Promise<EngineAnalysis | null> {
  const memory = memoryCache.get(cacheKey);
  if (memory) return { ...memory, cached: true, cacheSource: 'memory' };

  let database: IDBDatabase;
  try {
    database = await openDatabase();
  } catch {
    return null;
  }

  return new Promise((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(cacheKey);
      request.onsuccess = () => {
        const row = request.result as { cacheKey: string; analysis: EngineAnalysis } | undefined;
        database.close();
        if (!row?.analysis) {
          resolve(null);
          return;
        }
        const result = { ...row.analysis, cached: true, cacheSource: 'indexeddb' as const };
        memoryCache.set(cacheKey, result);
        resolve(result);
      };
      request.onerror = () => {
        database.close();
        resolve(null);
      };
    } catch {
      database.close();
      resolve(null);
    }
  });
}

export async function writeEngineCache(cacheKey: string, analysis: EngineAnalysis): Promise<'indexeddb' | 'memory'> {
  memoryCache.set(cacheKey, analysis);
  let database: IDBDatabase;
  try {
    database = await openDatabase();
  } catch {
    return 'memory';
  }

  return new Promise((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put({ cacheKey, analysis });
      transaction.oncomplete = () => { database.close(); resolve('indexeddb'); };
      transaction.onerror = () => { database.close(); resolve('memory'); };
      transaction.onabort = () => { database.close(); resolve('memory'); };
    } catch {
      database.close();
      resolve('memory');
    }
  });
}

export async function clearEngineCache(): Promise<void> {
  memoryCache.clear();
  let database: IDBDatabase;
  try {
    database = await openDatabase();
  } catch {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).clear();
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onerror = () => { database.close(); resolve(); };
      transaction.onabort = () => { database.close(); resolve(); };
    } catch {
      database.close();
      resolve();
    }
  });
}
