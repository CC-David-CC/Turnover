let database;
function openQueue() {
  if (!database) database = new Promise((resolve,reject) => {
    const op = indexedDB.open('webos-turnover-evidence',1);
    op.onupgradeneeded = () => {
      const store = op.result.createObjectStore('outbox',{keyPath:'id'});
      store.createIndex('subject','subject');
    };
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => { database = null; reject(op.error); };
  });
  return database;
}

async function transaction(mode,operation) {
  const db = await openQueue();
  return new Promise((resolve,reject) => {
    const tx = db.transaction('outbox',mode);
    const request = operation(tx.objectStore('outbox'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Phone storage unavailable.'));
  });
}

export const pending = subject => transaction('readonly',s => s.index('subject').getAll(subject));
export const enqueue = row => transaction('readwrite',s => s.add(row));
export const forget = id => transaction('readwrite',s => s.delete(id));
export function dataURL(blob) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
