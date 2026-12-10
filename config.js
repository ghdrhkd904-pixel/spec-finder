// 설정값 모음 — 저장소 이름·경로·라이브러리 주소는 여기서만 바꾼다
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);

export const CONFIG = {
  version: 'v1.3',
  owner: 'ghdrhkd904-pixel',
  repo: 'spec-library',
  branch: 'main',
  // 내 PC에서 시험할 때만 가짜 API 주소를 쓸 수 있음 (실제 사이트에서는 항상 api.github.com)
  apiBase: (isLocal && localStorage.getItem('sf.devApi')) || 'https://api.github.com',
  paths: {
    docs: 'index/docs.json',
    searchIndex: 'index/search-index.json',
    searchMeta: 'index/search-meta.json',
    pages: (id) => `index/pages/${id}.json`,
    clauses: (id) => `index/clauses/${id}.json`,
    synonyms: 'config/synonyms.json',
    bookmarks: 'user/bookmarks.json',
    inbox: 'inbox',
  },
  maxUploadMB: 100,          // GitHub 파일 1개 한도
  blobMaxMB: 35,             // 이보다 크면 조각으로 나눠 올림 (GitHub API는 한 번에 약 40MB까지)
  partMB: 30,                // 조각 1개 크기
  actionsPollSec: 10,        // 업로드 후 자동 작업 상태 확인 간격
  actionsTimeoutMin: 30,     // 이 시간이 지나도 안 끝나면 확인 중단
  recentMax: 10,             // 최근 검색어 개수
  maxResults: 50,
  debounceMs: 300,
  snippetChars: 60,
  // 화면 라이브러리 (고정 버전). minisearch 버전은 spec-library 워크플로의 MINISEARCH_VERSION과 같아야 함
  libs: {
    minisearch: 'https://cdn.jsdelivr.net/npm/minisearch@7.2.0/dist/es/index.js',
    pdfjs: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs',
    pdfWorker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs',
  },
  links: {
    newToken: 'https://github.com/settings/personal-access-tokens/new',
    guide: 'https://github.com/ghdrhkd904-pixel/spec-finder#readme',
  },
};
