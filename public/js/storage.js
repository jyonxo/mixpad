// Projects and user samples live in IndexedDB on the device.

let opening;
function db() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('mixpad', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' });
      req.result.createObjectStore('samples', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function run(store, mode, fn) {
  const tx = (await db()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const saveProject = (record) => run('projects', 'readwrite', (s) => s.put(record));
export const loadProject = (id) => run('projects', 'readonly', (s) => s.get(id));
export const listProjects = async () =>
  (await run('projects', 'readonly', (s) => s.getAll())).sort((a, b) => b.updated - a.updated);
export const deleteProject = (id) => run('projects', 'readwrite', (s) => s.delete(id));
export const saveSample = (sample) => run('samples', 'readwrite', (s) => s.put(sample));
export const loadSample = (id) => run('samples', 'readonly', (s) => s.get(id));
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
