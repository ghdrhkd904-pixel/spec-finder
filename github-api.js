// GitHub API 호출 — 토큰 보관, 연결 확인, 파일 받기(진행률 포함)
import { CONFIG } from './config.js';

const TOKEN_KEY = 'sf.token';

// 저장된 토큰 읽기
export const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
// 토큰 저장
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t.trim());
// 토큰 삭제 (로그아웃)
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// API 오류를 사용자에게 보여줄 한국어 메시지로 바꾼 예외
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// 상태 코드별 쉬운 설명
function explain(status) {
  if (status === 401) return '토큰이 틀렸거나 만료되었습니다. 토큰을 다시 복사해 넣거나, 아래 링크에서 새로 만들어 주세요.';
  if (status === 403) return '토큰 권한이 부족하거나 사용량 한도를 넘었습니다. (Contents: Read and write 권한 확인)';
  if (status === 404) return 'spec-library 저장소나 파일을 찾을 수 없습니다. 토큰의 저장소 선택(Only select repositories → spec-library)을 확인해 주세요.';
  return `GitHub 응답 오류 (${status})`;
}

// 공통 요청: 토큰을 붙여 api.github.com 호출
async function request(url, { accept = 'application/vnd.github+json', signal } = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${getToken()}`,
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      cache: 'no-store',
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, '인터넷 연결 또는 회사망에서 api.github.com 접속이 막혔는지 확인해 주세요.');
  }
  if (!res.ok) throw new ApiError(res.status, explain(res.status));
  return res;
}

const repoUrl = () => `${CONFIG.apiBase}/repos/${CONFIG.owner}/${CONFIG.repo}`;
const fileUrl = (path) =>
  `${repoUrl()}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${CONFIG.branch}`;

// 토큰으로 spec-library에 접근되는지 확인
export async function checkConnection() {
  const res = await request(repoUrl());
  const info = await res.json();
  return { name: info.full_name, private: info.private };
}

// 색인(index/)이 마지막으로 바뀐 커밋 id — 캐시가 최신인지 비교용
export async function getIndexVersion() {
  const res = await request(`${repoUrl()}/commits?path=index&sha=${CONFIG.branch}&per_page=1`);
  const list = await res.json();
  return list[0]?.sha || 'none';
}

// 파일 원본 받기. onProgress(받은바이트, 전체바이트|0) 로 진행률 알림
export async function fetchRaw(path, { onProgress, signal } = {}) {
  const res = await request(fileUrl(path), { accept: 'application/vnd.github.raw+json', signal });
  const total = Number(res.headers.get('Content-Length')) || 0;
  if (!onProgress || !res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out.buffer;
}

// JSON 파일 받기
export async function fetchJson(path) {
  const buf = await fetchRaw(path);
  return JSON.parse(new TextDecoder().decode(buf));
}

// 텍스트 파일 받기 (검색 색인처럼 그대로 넘길 때)
export async function fetchText(path) {
  return new TextDecoder().decode(await fetchRaw(path));
}
