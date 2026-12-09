// 검색 — 색인 불러오기(캐시 포함), 검색어 해석, 결과·미리보기 만들기
import { CONFIG } from './config.js';
import { getIndexVersion, fetchJson, fetchText } from './github-api.js';
import { cacheGet, cacheSet } from './cache.js';

let MiniSearch = null;
let ms = null;            // MiniSearch 색인
let docs = [];            // 문서 목록
let docMap = new Map();   // docId → 문서
let pages = {};           // docId → [{p, text}]
let clauses = {};         // docId → [{clause, title, p}] (p 순서)

// 색인 불러오기: 저장된 것이 최신이면 기기 캐시 사용, 아니면 GitHub에서 받기
export async function loadIndex(onStatus = () => {}) {
  if (!MiniSearch) MiniSearch = (await import(CONFIG.libs.minisearch)).default;
  onStatus('색인 버전 확인 중…');
  const cached = await cacheGet('index');
  let version;
  try {
    version = await getIndexVersion();
  } catch (e) {
    if (!cached) throw e;
    onStatus('인터넷 연결이 없어 저장된 색인을 사용합니다');
    version = cached.version;
  }
  let data = cached;
  if (!cached || cached.version !== version) {
    onStatus('색인 받는 중… (처음 한 번만)');
    const [docList, meta, indexText] = await Promise.all([
      fetchJson(CONFIG.paths.docs),
      fetchJson(CONFIG.paths.searchMeta),
      fetchText(CONFIG.paths.searchIndex),
    ]);
    const pg = {}, cl = {};
    let done = 0;
    await Promise.all(docList.map(async (d) => {
      [pg[d.id], cl[d.id]] = await Promise.all([
        fetchJson(CONFIG.paths.pages(d.id)),
        fetchJson(CONFIG.paths.clauses(d.id)).catch(() => []),
      ]);
      onStatus(`규격 본문 받는 중… ${++done}/${docList.length}`);
    }));
    data = { version, docs: docList, meta, indexText, pages: pg, clauses: cl };
    await cacheSet('index', data);
  }
  docs = data.docs;
  docMap = new Map(docs.map((d) => [d.id, d]));
  pages = data.pages;
  clauses = Object.fromEntries(Object.entries(data.clauses).map(([k, v]) => [k, [...v].sort((a, b) => a.p - b.p)]));
  ms = MiniSearch.loadJSON(data.indexText, data.meta.options);
  return { docCount: docs.length, pageCount: data.meta.pageCount, version };
}

// 문서 정보
export const getDoc = (id) => docMap.get(id);
// 페이지 본문
export const getPageText = (id, p) => pages[id]?.[p - 1]?.text || '';

// 문서가 필터(전체/IEC/AEIC/기타)에 맞는지
function matchFilter(doc, filter) {
  const s = (doc.standard || '').toUpperCase();
  if (filter === 'IEC') return s.startsWith('IEC');
  if (filter === 'AEIC') return s.startsWith('AEIC');
  if (filter === 'ETC') return !s.startsWith('IEC') && !s.startsWith('AEIC');
  return true;
}

// 공백·대소문자를 통일한 비교용 문자열
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ');

// 검색어 해석: "큰따옴표 구"와 일반 단어로 나눔
export function parseQuery(q) {
  const phrases = [];
  const rest = q.replace(/"([^"]+)"/g, (_, ph) => { if (ph.trim()) phrases.push(ph.trim()); return ' '; });
  const words = rest.replace(/"/g, ' ').split(/\s+/).filter(Boolean);
  return { phrases, words };
}

// 검색 실행 → [{docId, p, terms, score}] (최대 CONFIG.maxResults개) + 전체 건수
export function search(q, filter = 'ALL') {
  if (!ms) return { results: [], total: 0 };
  const { phrases, words } = parseQuery(q);
  const text = [...phrases, ...words].join(' ').trim();
  if (!text) return { results: [], total: 0 };
  let hits = ms.search(text, {
    combineWith: 'AND',
    prefix: (term) => term.length >= 4,   // 4글자 이상은 앞부분 일치도 찾기 (discharge → discharges)
    boost: { title: 0.5 },
  });
  if (phrases.length) {
    const ps = phrases.map(norm);
    hits = hits.filter((h) => { const t = norm(getPageText(h.docId, h.p)); return ps.every((ph) => t.includes(ph)); });
  }
  hits = hits.filter((h) => docMap.has(h.docId) && matchFilter(docMap.get(h.docId), filter));
  // 그 페이지에서 시작하는 조항 제목에 검색어가 모두 들어 있으면 위로 (표보다 본문 조항을 먼저)
  const qWords = [...phrases, ...words].map((w) => w.toLowerCase());
  for (const h of hits) {
    const titles = (clauses[h.docId] || []).filter((c) => c.p === h.p).map((c) => c.title.toLowerCase());
    if (titles.some((t) => qWords.every((w) => t.includes(w)))) h.score *= 3;
  }
  hits.sort((a, b) => b.score - a.score);
  // 강조할 낱말: 구는 통째로 + 그 페이지에서 실제로 찾은 낱말들
  const results = hits.slice(0, CONFIG.maxResults).map((h) => ({
    docId: h.docId, p: h.p, score: h.score, terms: [...phrases, ...h.terms],
  }));
  return { results, total: hits.length };
}

// 그 페이지 앞에서 가장 가까운 조항 (너무 멀면 표시 안 함)
export function nearestClause(docId, p) {
  const list = clauses[docId] || [];
  let best = null;
  for (const c of list) { if (c.p <= p) best = c; else break; }
  return best && p - best.p <= 15 ? best : null;
}

// 정규식 특수문자 이스케이프
export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// HTML 특수문자 이스케이프
export const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// 강조 낱말 목록 → 하나의 정규식 (긴 것부터, 낱말 단위)
export function termsRegex(terms) {
  const list = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!list.length) return null;
  const parts = list.map((t) => escapeRe(t).replace(/\s+/g, '\\s+'));
  return new RegExp(`(?<![A-Za-z0-9])(${parts.join('|')})(?![A-Za-z0-9])`, 'gi');
}

// 미리보기: 키워드 앞뒤 60자, 키워드는 <b>로 굵게 (HTML 문자열)
export function snippet(docId, p, terms) {
  const text = getPageText(docId, p);
  const re = termsRegex(terms);
  const n = CONFIG.snippetChars;
  let start = 0, end = Math.min(text.length, n * 2);
  if (re) {
    // 여러 낱말로 된 구("lightning impulse voltage")가 있으면 그 위치를 먼저 보여줌
    const multi = termsRegex(terms.filter((t) => /\s/.test(t.trim())));
    const m = (multi && multi.exec(text)) || (re.lastIndex = 0, re.exec(text));
    if (m) { start = Math.max(0, m.index - n); end = Math.min(text.length, m.index + m[0].length + n); }
  }
  let part = escapeHtml(text.slice(start, end));
  if (re) part = part.replace(termsRegex(terms.map(escapeHtml)), '<b>$1</b>');
  return (start > 0 ? '… ' : '') + part + (end < text.length ? ' …' : '');
}
