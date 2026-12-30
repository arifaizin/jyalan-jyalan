import { fileLicenseKey } from '../export/license.js';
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
      const { id, type, pct, stage, ok, result, error } = event.data || {};
      const entry = pending.get(id);
      if (!entry) return;
      if (type === 'progress') {
        entry.onProgress?.({ pct: Number(pct) || 0, stage: stage || '' });
        return;
      }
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
 * exports never freeze the UI thread. Reports progress via options.onProgress.
 */
export async function parseLocationExportAsync(fileOrText, fileName = '', options = {}) {
  const [result, licenseKey] = await Promise.all([
    parseInBackground(fileOrText, fileName, options),
    fileLicenseKey(fileOrText || ''),
  ]);
  result?.trips?.forEach((trip) => (trip.licenseKey = licenseKey));
  return result;
}

async function parseInBackground(fileOrText, fileName, { onProgress }) {
  const worker = getWorker();
  const isFile = typeof File !== 'undefined' && fileOrText instanceof File;

  if (!worker) {
    onProgress?.({ pct: 25, stage: 'Membaca file...' });
    const rawText = isFile ? await fileOrText.text() : String(fileOrText || '');
    onProgress?.({ pct: 65, stage: 'Mem-parse data lokasi...' });
    const res = parseLocationExport(rawText, fileName || (isFile ? fileOrText.name : ''));
    onProgress?.({ pct: 100, stage: 'Selesai!' });
    return res;
  }

  return new Promise((resolve, reject) => {
    const id = nextRequestId++;
    pending.set(id, { resolve, reject, onProgress });
    if (isFile) {
      worker.postMessage({ id, file: fileOrText, fileName: fileName || fileOrText.name });
    } else {
      worker.postMessage({ id, text: String(fileOrText || ''), fileName });
    }
  });
}
