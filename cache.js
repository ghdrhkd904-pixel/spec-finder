// 기기 안 저장소(IndexedDB) — 색인과 PDF를 한 번 받으면 다시 받지 않도록 보관
const DB_NAME = 'spec-finder';
const STORE = 'kv';
let dbPromise = null;

// DB 열기 (처음 한 번만)
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

// 한 건 처리 (읽기/쓰기/삭제 공통)
async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// 값 읽기 (없으면 undefined, 저장소를 못 쓰면 undefined)
export async function cacheGet(key) {
  try { return await tx('readonly', (s) => s.get(key)); } catch { return undefined; }
}

// 값 저장 (저장 공간 부족 등으로 실패해도 앱은 계속 동작)
export async function cacheSet(key, value) {
  try { await tx('readwrite', (s) => s.put(value, key)); return true; } catch (e) { console.warn('캐시 저장 실패', e); return false; }
}

// 이름이 prefix로 시작하는 값 모두 지우기 (prefix 없으면 전부)
export async function cacheClear(prefix = '') {
  const db = await openDb();
  const keys = await tx('readonly', (s) => s.getAllKeys());
  const targets = keys.filter((k) => String(k).startsWith(prefix));
  await new Promise((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    targets.forEach((k) => t.objectStore(STORE).delete(k));
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
  return targets.length;
}
