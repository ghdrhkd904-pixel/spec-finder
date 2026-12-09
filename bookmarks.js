// 즐겨찾기·메모 — spec-library의 user/bookmarks.json에 저장해 PC·핸드폰이 같은 목록을 봄
import { CONFIG } from './config.js';
import { getJsonFile, putJsonFile, ApiError } from './github-api.js';
import { cacheGet, cacheSet } from './cache.js';

let list = [];      // [{docId, p, note, createdAt}]
let sha = null;     // 저장소에 있는 파일 버전 (저장할 때 필요)

// 지금 목록 (최근 것부터)
export const getBookmarks = () => [...list].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
// 이 문서·페이지의 즐겨찾기
export const findBookmark = (docId, p) => list.find((b) => b.docId === docId && b.p === p) || null;

// GitHub에서 최신 목록 받기 (실패하면 기기에 저장된 목록)
export async function loadBookmarks() {
  try {
    const f = await getJsonFile(CONFIG.paths.bookmarks);
    list = Array.isArray(f.data) ? f.data : [];
    sha = f.sha;
    await cacheSet('bookmarks', list);
  } catch (e) {
    list = (await cacheGet('bookmarks')) || [];
    throw e;
  }
  return getBookmarks();
}

// 목록을 바꾸는 작업 change(list)를 적용해 저장. 다른 기기와 충돌하면 최신 목록을 다시 받아 한 번 더 적용
async function update(change, message) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const next = change(structuredClone(list));
    try {
      sha = await putJsonFile(CONFIG.paths.bookmarks, next, sha, message);
      list = next;
      await cacheSet('bookmarks', list);
      return getBookmarks();
    } catch (e) {
      const conflict = e instanceof ApiError && (e.status === 409 || e.status === 422);
      if (!conflict || attempt === 2) throw e;
      const f = await getJsonFile(CONFIG.paths.bookmarks);
      list = Array.isArray(f.data) ? f.data : [];
      sha = f.sha;
    }
  }
  return getBookmarks();
}

// 즐겨찾기 추가 또는 메모 고치기
export function saveBookmark(docId, p, note) {
  return update((l) => {
    const b = l.find((x) => x.docId === docId && x.p === p);
    if (b) b.note = note;
    else l.push({ docId, p, note, createdAt: new Date().toISOString() });
    return l;
  }, `즐겨찾기 저장: ${docId} p.${p}`);
}

// 즐겨찾기 지우기
export function deleteBookmark(docId, p) {
  return update((l) => l.filter((x) => !(x.docId === docId && x.p === p)), `즐겨찾기 삭제: ${docId} p.${p}`);
}
