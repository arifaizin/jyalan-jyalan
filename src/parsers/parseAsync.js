import { parseLocationExport } from './googleLocationParser.js';

let workerInstance = null;
let nextRequestId = 1;
const pending = new Map();

function getWorker() {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./parserWorker.js', import.meta.url), {
      type: 'module',
    });
    workerInstance.addEventListener('message', (event) => {
      const { id, ok, result, error } = event.data || {};
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'Worker parse failed'));
    });
    workerInstance.addEventListener('error', (err) => {
      for (const entry of pending.values()) {
        entry.reject(new Error(err?.message || 'Parser worker crashed'));
      }
      pending.clear();
      workerInstance = null;
    });
  }
  return workerInstance;
}

/**
 * Parses a File or raw string in a background Web Worker so large Google Location
 * exports never freeze the UI thread. Falls back to main-thread parsing if Workers
 * are unavailable.
 */
export async function parseLocationExportAsync(fileOrText, fileName = '') {
  const worker = getWorker();
  const isFile = typeof File !== 'undefined' && fileOrText instanceof File;

  if (!worker) {
    const rawText = isFile ? await fileOrText.text() : String(fileOrText || '');
    return parseLocationExport(rawText, fileName || (isFile ? fileOrText.name : ''));
  }

  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    pending.set(id, { resolve, reject });
    if (isFile) {
      worker.postMessage({ id, file: fileOrText, fileName: fileName || fileOrText.name });
    } else {
      worker.postMessage({ id, text: String(fileOrText || ''), fileName });
    }
  });
}
