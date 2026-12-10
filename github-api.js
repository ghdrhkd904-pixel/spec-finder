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
  constructor(status, message, detail = '') { super(message); this.status = status; this.detail = detail; }
}

// 잠깐 기다리기
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 다시 시도하면 될 수 있는 오류인지 (연결 끊김, 충돌, GitHub 일시 오류)
const retryable = (e) => e instanceof ApiError && (e.status === 0 || e.status === 409 || e.status === 422 || e.status >= 500);

// 상태 코드별 쉬운 설명
function explain(status) {
  if (status === 401) return '토큰이 틀렸거나 만료되었습니다. 토큰을 다시 복사해 넣거나, 아래 링크에서 새로 만들어 주세요.';
  if (status === 403) return '토큰 권한이 부족하거나 사용량 한도를 넘었습니다. (Contents: Read and write 권한 확인)';
  if (status === 404) return 'spec-library 저장소나 파일을 찾을 수 없습니다. 토큰의 저장소 선택(Only select repositories → spec-library)을 확인해 주세요.';
  if (status === 409 || status === 422) return '다른 기기에서 동시에 저장해 충돌했습니다. 잠시 후 다시 시도해 주세요.';
  return `GitHub 응답 오류 (${status})`;
}

// 공통 요청: 토큰을 붙여 api.github.com 호출
async function request(url, { method = 'GET', body, accept = 'application/vnd.github+json', signal } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${getToken()}`,
        Accept: accept,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(0, '인터넷 연결 또는 회사망에서 api.github.com 접속이 막혔는지 확인해 주세요.');
  }
  if (!res.ok) {
    const detail = await res.json().then((j) => j.message || '').catch(() => '');
    throw new ApiError(res.status, explain(res.status), detail);
  }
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

// ── 쓰기 기능 (즐겨찾기 저장, PDF 업로드, 자동 작업 상태) ──────────────

// 바이트 → base64 (큰 배열도 나눠서 변환)
function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// base64 → UTF-8 문자열
function base64ToText(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// JSON 파일 읽기 + 저장할 때 필요한 sha. 파일이 없으면 {data:null, sha:null}
export async function getJsonFile(path) {
  try {
    const res = await request(fileUrl(path));
    const info = await res.json();
    return { data: JSON.parse(base64ToText(info.content)), sha: info.sha };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return { data: null, sha: null };
    throw e;
  }
}

// JSON 파일 저장(커밋). sha가 다르면(다른 기기가 먼저 저장) 409 오류 → 호출한 쪽이 다시 읽고 재시도
export async function putJsonFile(path, data, sha, message) {
  const text = JSON.stringify(data, null, 2) + '\n';
  const res = await request(fileUrl(path).split('?')[0], {
    method: 'PUT',
    body: { message, content: bytesToBase64(new TextEncoder().encode(text)), branch: CONFIG.branch, ...(sha ? { sha } : {}) },
  });
  const out = await res.json();
  return out.content.sha;
}

// 파일을 base64 문자열로 읽기 (브라우저 기본 기능 사용 → 큰 파일도 빠름)
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

// 업로드 진행률이 필요한 요청 (fetch는 올리는 진행률을 못 줘서 XHR 사용)
function postWithProgress(url, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    xhr.setRequestHeader('Accept', 'application/vnd.github+json');
    xhr.setRequestHeader('X-GitHub-Api-Version', '2022-11-28');
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.upload.onprogress = (e) => onProgress?.(e.loaded, e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300
      ? resolve(JSON.parse(xhr.responseText))
      : reject(new ApiError(xhr.status, explain(xhr.status), (() => { try { return JSON.parse(xhr.responseText).message || ''; } catch { return ''; } })())));
    xhr.onerror = () => reject(new ApiError(0, '업로드 중 인터넷 연결이 끊겼습니다.'));
    xhr.send(JSON.stringify(body));
  });
}

// PDF를 inbox/<name>에 올리고 커밋 id를 돌려줌 (Git Data API: 100MB까지)
// 순서: 파일 내용(blob) 올리기 → 현재 커밋 확인 → 새 폴더 구조(tree) → 새 커밋 → main이 새 커밋을 가리키게
export async function uploadToInbox(file, name, onProgress = () => {}) {
  // GitHub는 한 번에 약 40MB까지만 받으므로, 큰 파일은 조각(약 30MB)으로 나눠 보냄 → 자동 작업이 다시 합침
  const MB = 1048576;
  const pieces = [];
  if (file.size <= CONFIG.blobMaxMB * MB) {
    pieces.push({ path: `${CONFIG.paths.inbox}/${name}`, start: 0, end: file.size });
  } else {
    const n = Math.ceil(file.size / (CONFIG.partMB * MB));
    const pad = (i) => String(i).padStart(3, '0');
    for (let i = 0; i < n; i++) {
      pieces.push({ path: `${CONFIG.paths.inbox}/${name}.part${pad(i + 1)}of${pad(n)}`, start: i * CONFIG.partMB * MB, end: Math.min(file.size, (i + 1) * CONFIG.partMB * MB) });
    }
  }
  // 1) 파일 내용 올리기 (조각마다) — 연결이 끊기거나 GitHub가 잠깐 거절하면 2번 더 시도
  const tree = [];
  for (const [k, piece] of pieces.entries()) {
    onProgress('read', k + 1, pieces.length);
    const content = await fileToBase64(file.slice(piece.start, piece.end));
    let blob;
    for (let attempt = 1; ; attempt++) {
      try {
        blob = await postWithProgress(`${repoUrl()}/git/blobs`, { content, encoding: 'base64' },
          (sent, total) => onProgress('send', piece.start + (piece.end - piece.start) * (sent / (total || 1)), file.size, k + 1, pieces.length));
        break;
      } catch (e) {
        if (e instanceof ApiError && /too large/i.test(e.detail)) throw stepError('파일 보내기', e);
        if (!retryable(e) || attempt >= 3) throw stepError('파일 보내기', e);
        onProgress('retry', attempt, 3);
        await wait(3000 * attempt);
      }
    }
    tree.push({ path: piece.path, mode: '100644', type: 'blob', sha: blob.sha });
  }
  // 2) inbox/에 넣는 저장(커밋) — 그 사이 다른 저장(자동 작업 결과 등)이 있으면 최신 기준으로 다시
  onProgress('commit', 0, 0);
  for (let attempt = 1; ; attempt++) {
    try {
      const ref = await (await request(`${repoUrl()}/git/ref/heads/${CONFIG.branch}`)).json();
      const head = await (await request(`${repoUrl()}/git/commits/${ref.object.sha}`)).json();
      const newTree = await (await request(`${repoUrl()}/git/trees`, {
        method: 'POST',
        body: { base_tree: head.tree.sha, tree },
      })).json();
      const commit = await (await request(`${repoUrl()}/git/commits`, {
        method: 'POST',
        body: { message: `PDF 업로드: ${name}`, tree: newTree.sha, parents: [ref.object.sha] },
      })).json();
      await request(`${repoUrl()}/git/refs/heads/${CONFIG.branch}`, { method: 'PATCH', body: { sha: commit.sha } });
      return commit.sha;
    } catch (e) {
      if (!retryable(e) || attempt >= 5) throw stepError('저장', e);
      await wait(2000 * attempt);
    }
  }
}

// 지금 진행 중이거나 차례를 기다리는 자동 작업 수와 가장 오래된 것의 경과 분
export async function getActiveRuns() {
  const list = await Promise.all(['in_progress', 'queued'].map(async (st) =>
    (await (await request(`${repoUrl()}/actions/runs?status=${st}&per_page=10`)).json()).workflow_runs || []));
  const runs = list.flat();
  const oldest = runs.reduce((t, r) => Math.min(t, Date.parse(r.created_at) || Date.now()), Date.now());
  return { count: runs.length, minutes: Math.floor((Date.now() - oldest) / 60000) };
}

// 어느 단계에서 왜 실패했는지 알 수 있는 오류로 바꿈
function stepError(step, e) {
  if (!(e instanceof ApiError)) return e;
  const why = /too large/i.test(e.detail || '')
    ? 'GitHub가 한 번에 받기에는 파일이 너무 큽니다'
    : e.status === 409 || e.status === 422
      ? 'GitHub가 저장을 거절했습니다 (다른 저장과 겹침). 1~2분 뒤 다시 올려 주세요'
      : e.message;
  return new ApiError(e.status, `${step} 단계 실패 — ${why}${e.status ? ` [${e.status}${e.detail ? `: ${e.detail}` : ''}]` : ''}`, e.detail);
}

// 그 커밋으로 시작된 자동 작업(Actions)의 상태 — 아직 안 생겼으면 null
export async function getRunForCommit(sha) {
  const res = await request(`${repoUrl()}/actions/runs?head_sha=${sha}&per_page=5`);
  const { workflow_runs: runs = [] } = await res.json();
  const run = runs[0];
  return run ? { status: run.status, conclusion: run.conclusion, url: run.html_url } : null;
}
