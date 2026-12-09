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
// 등록된 규격 전체 (규격명 순)
export const getDocs = () => [...docs].sort((a, b) => a.standard.localeCompare(b.standard, 'en', { numeric: true }) || String(a.edition).localeCompare(String(b.edition)));
// 규격의 조항 개수
export const clauseCount = (id) => clauses[id]?.length || 0;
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

// ── 동의어 ──────────────────────────────
let synonyms = [];   // [["PD","partial discharge","부분방전"], ...]

// 한글이 들어간 낱말인지 (한글은 색인에 없으므로 영문으로 바꿔 검색)
const hasHangul = (s) => /[가-힣]/.test(s);

// 동의어 목록 받기 (실패하면 기기에 저장된 것 사용). 받은 묶음 수 반환
export async function loadSynonyms() {
  try {
    const list = await fetchJson(CONFIG.paths.synonyms);
    if (!Array.isArray(list)) throw new Error('형식 오류');
    synonyms = list.filter((g) => Array.isArray(g)).map((g) => g.map(String).map((s) => s.trim()).filter(Boolean)).filter((g) => g.length > 1);
    await cacheSet('synonyms', synonyms);
  } catch (e) {
    synonyms = (await cacheGet('synonyms')) || [];
    console.warn('동의어 목록을 받지 못했습니다', e);
  }
  return synonyms.length;
}

// 검색어 안에서 동의어 묶음 찾기 → {groups:[[...]], rest:"남은 검색어"} (긴 낱말부터, 한 번 쓴 부분은 제외)
function findSynonymGroups(text) {
  const cands = synonyms.flatMap((g, gi) => g.map((term) => ({ term, gi }))).sort((a, b) => b.term.length - a.term.length);
  const used = new Set();
  let rest = ` ${text} `;
  for (const { term, gi } of cands) {
    if (used.has(gi)) continue;
    const re = hasHangul(term)
      ? new RegExp(escapeRe(term), 'i')   // 한글은 붙여 써도 찾음 (부분방전시험)
      : new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu');
    if (re.test(rest)) { used.add(gi); rest = rest.replace(re, ' '); }
  }
  return { groups: [...used].map((gi) => synonyms[gi]), rest: rest.trim() };
}

// ── 검색 ──────────────────────────────

// 검색 실행 → {results:[{docId, p, terms, score}] (최대 CONFIG.maxResults개), total, synonymsUsed}
export function search(q, filter = 'ALL') {
  if (!ms) return { results: [], total: 0, synonymsUsed: [] };
  const { phrases, words } = parseQuery(q);
  const { groups, rest } = findSynonymGroups(words.join(' '));
  const restWords = rest.split(/\s+/).filter((w) => w && !hasHangul(w));
  // 동의어 묶음은 "이 중 하나라도"(OR), 나머지 낱말·구는 "모두"(AND)
  const altGroups = groups.map((g) => g.filter((t) => !hasHangul(t))).filter((g) => g.length);
  const queries = [
    ...restWords,
    ...phrases,
    ...altGroups.map((alts) => ({ combineWith: 'OR', queries: alts.map((a) => ({ combineWith: 'AND', queries: [a] })) })),
  ];
  if (!queries.length) return { results: [], total: 0, synonymsUsed: groups };
  let hits = ms.search({ combineWith: 'AND', queries }, {
    prefix: (term) => term.length >= 4,   // 4글자 이상은 앞부분 일치도 찾기 (discharge → discharges)
    boost: { title: 0.5 },
  });
  if (phrases.length) {
    const ps = phrases.map(norm);
    hits = hits.filter((h) => { const t = norm(getPageText(h.docId, h.p)); return ps.every((ph) => t.includes(ph)); });
  }
  hits = hits.filter((h) => docMap.has(h.docId) && matchFilter(docMap.get(h.docId), filter));
  // 그 페이지에서 시작하는 조항 제목에 검색어가 모두 들어 있으면 위로 (표보다 본문 조항을 먼저)
  const need = [...restWords.map((w) => [w]), ...phrases.map((p) => [p]), ...altGroups].map((alts) => alts.map((a) => a.toLowerCase()));
  for (const h of hits) {
    const titles = (clauses[h.docId] || []).filter((c) => c.p === h.p).map((c) => c.title.toLowerCase());
    if (titles.some((t) => need.every((alts) => alts.some((a) => t.includes(a))))) h.score *= 3;
  }
  hits.sort((a, b) => b.score - a.score);
  // 강조할 낱말: 구는 통째로 + 그 페이지에서 실제로 찾은 낱말들
  const results = hits.slice(0, CONFIG.maxResults).map((h) => ({
    docId: h.docId, p: h.p, score: h.score, terms: [...phrases, ...h.terms],
  }));
  return { results, total: hits.length, synonymsUsed: groups };
}

// ── 조항 바로가기 ("60840 12.4.3", "IEC 60840 Annex B", "CS9 E.3") ──────────────

const CLAUSE_TOKEN = /^((?:annex|appendix)\s+[a-z]|[a-z]\.\d+(?:\.\d+)*|\d+(?:\.\d+)*)$/i;
const ORG_TOKEN = /^(iec|aeic|icea|ieee|ks|en|bs|kepco)$/i;

// 규격 번호 부분 (IEC 60840 → "60840", AEIC CS9 → "cs9")
const docNumber = (doc) => (doc.standard.split(/\s+/)[1] || doc.id).toLowerCase();
// 입력한 번호가 이 규격인지 (CS9 → CS9-24처럼 뒤의 연도 표시는 없어도 됨)
function numberMatches(doc, num) {
  const plain = (s) => s.replace(/[^a-z0-9]/g, '');
  const dn = docNumber(doc);
  return dn === num || plain(dn) === plain(num) || plain(dn.replace(/-\d{2}$/, '')) === plain(num);
}

// 조항 바로가기 형식이면 [{docId, clause, title, p, exact}] 반환, 아니면 null
export function findClause(q) {
  let tokens = q.trim().split(/\s+/);
  if (tokens.length >= 2 && ORG_TOKEN.test(tokens[0])) tokens = tokens.slice(1);
  if (tokens.length < 2) return null;
  const num = tokens[0].toLowerCase();
  const want = tokens.slice(1).join(' ');
  if (!CLAUSE_TOKEN.test(want)) return null;
  const targets = docs.filter((d) => numberMatches(d, num));
  if (!targets.length) return null;
  const key = /^(annex|appendix)/i.test(want) ? `Annex ${want.slice(-1).toUpperCase()}` : want.toUpperCase();
  const found = [];
  for (const d of targets) {
    const list = clauses[d.id] || [];
    let c = list.find((x) => x.clause.toUpperCase() === key.toUpperCase());
    let exact = true;
    if (!c) {
      // 정확한 조항이 없으면 그 아래 첫 하위 조항(12.4 → 12.4.1, Annex B → B.1)
      const prefix = key.startsWith('Annex ') ? `${key.slice(-1)}.` : `${key}.`;
      c = list.filter((x) => x.clause.toUpperCase().startsWith(prefix)).sort((a, b) => a.p - b.p)[0];
      // E.3처럼 부속서 하위 조항을 못 찾으면 부속서 E 시작 쪽으로
      if (!c && /^[A-Z]\./.test(key)) c = list.find((x) => x.clause === `Annex ${key[0]}`);
      exact = false;
    }
    if (c) found.push({ docId: d.id, clause: key, title: c.title, p: c.p, exact, foundClause: c.clause });
  }
  return found.length ? found : null;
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
