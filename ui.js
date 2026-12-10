// 화면 — 토큰 입력, 검색·결과 목록, 페이지 보기, 즐겨찾기, PDF 추가, 설정
import { CONFIG } from './config.js';
import { getToken, setToken, clearToken, checkConnection, getActiveRuns, ApiError } from './github-api.js';
import { loadIndex, loadSynonyms, search, findClause, getDoc, getDocs, clauseCount, snippet, nearestClause } from './search.js';
import { openPdf, renderPage, enablePinch } from './viewer.js';
import { cacheClear } from './cache.js';
import { loadBookmarks, getBookmarks, findBookmark, saveBookmark, deleteBookmark } from './bookmarks.js';
import { cleanFileName, docIdFromName, checkFile, uploadAndWatch } from './upload.js';

const $ = (sel) => document.querySelector(sel);
const state = {
  filter: 'ALL', results: [], total: 0, hit: -1, page: 1, docId: null, pdf: null, zoom: 1, terms: [],
  ready: false, info: null, returnTo: 'main', uploading: false,
};
const RECENT_KEY = 'sf.recent';

// 화면 하나만 보이게
function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
}

// 상태 문구 표시
const setStatus = (t) => { $('#status').textContent = t; };
// 규격 이름 (판 포함)
const docLabel = (doc) => `${doc.standard}${doc.edition ? ` (${doc.edition})` : ''}`;
// 준비 완료 문구
const readyText = () => `규격 ${state.info.docCount}권 · ${state.info.pageCount}쪽 검색 준비 완료`;

// ── 토큰 입력 화면 ──────────────────────────────

// 토큰 입력 화면 열기 (msg가 있으면 이유 표시)
function showLogin(msg = '') {
  show('login');
  $('#login-msg').textContent = msg;
  $('#login-msg').className = msg ? 'msg error' : 'msg';
  $('#token-input').focus();
}

// "연결 확인" 버튼: 토큰을 임시 저장 → 저장소 접근 확인 → 성공 시 검색 화면
async function onSaveToken() {
  const t = $('#token-input').value.trim();
  if (!t) { showLogin('토큰을 붙여 넣어 주세요.'); return; }
  const btn = $('#token-save');
  btn.disabled = true;
  $('#login-msg').className = 'msg';
  $('#login-msg').textContent = '연결 확인 중…';
  setToken(t);
  try {
    const info = await checkConnection();
    if (!info.private) {
      alert('⚠ spec-library가 공개(Public) 저장소입니다. 규격 보호를 위해 GitHub에서 Private으로 바꿔 주세요.');
    }
    $('#token-input').value = '';
    startApp();
  } catch (e) {
    clearToken();
    showLogin(e.message || String(e));
  } finally {
    btn.disabled = false;
  }
}

// ── 검색 화면 ──────────────────────────────

// 색인·동의어·즐겨찾기 불러오고 검색 화면 시작
async function startApp(force = false) {
  show('main');
  state.ready = false;
  $('#q').disabled = true;
  try {
    if (force) await cacheClear('index');
    state.info = await loadIndex(setStatus);
    await loadSynonyms();
    state.ready = true;
    $('#q').disabled = false;
    setStatus(readyText());
    if ($('#q').value.trim()) runSearch(); else { renderRecent(); $('#q').focus(); }
    loadBookmarks().catch((e) => console.warn('즐겨찾기 불러오기 실패', e));
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 404)) { clearToken(); showLogin(e.message); return; }
    setStatus(`색인을 불러오지 못했습니다: ${e.message || e}`);
  }
}

// 검색 실행 후 결과 목록 그리기 (조항 바로가기 형식이면 조항 카드)
function runSearch() {
  if (!state.ready) return;
  const q = $('#q').value.trim();
  const list = $('#results');
  $('#syn-note').hidden = true;
  if (!q) { list.replaceChildren(); setStatus(readyText()); renderRecent(); return; }
  $('#recent').hidden = true;

  const clauseHits = findClause(q);
  if (clauseHits) {
    state.results = clauseHits.map((c) => ({ kind: 'clause', docId: c.docId, p: c.p, terms: [c.foundClause, c.title], clause: c }));
    state.total = state.results.length;
    setStatus('조항 바로가기 — 누르거나 Enter를 누르면 그 페이지로 갑니다');
    list.replaceChildren(...state.results.map((r, i) => resultItem(r, i)));
    return;
  }

  const { results, total, synonymsUsed } = search(q, state.filter);
  state.results = results;
  state.total = total;
  if (synonymsUsed.length) {
    $('#syn-note').hidden = false;
    $('#syn-note').textContent = `동의어 포함: ${synonymsUsed.map((g) => g.join(' · ')).join(' / ')}`;
  }
  if (!results.length) {
    list.replaceChildren();
    let msg = '결과가 없습니다. 철자를 확인하거나 단어 수를 줄여 보세요.';
    if (/[가-힣]/.test(q) && !synonymsUsed.length) msg = '한글 용어는 동의어 목록에 있는 것만 영문으로 바꿔 찾습니다. 영문으로 검색하거나 동의어 목록에 추가해 주세요.';
    else if (state.filter !== 'ALL') msg = `선택한 종류(${state.filter === 'ETC' ? '기타' : state.filter})에는 결과가 없습니다. '전체'로 바꿔 보세요.`;
    setStatus(msg);
    return;
  }
  setStatus(total > results.length ? `${total}건 중 상위 ${results.length}건` : `${total}건`);
  list.replaceChildren(...results.map((r, i) => resultItem(r, i)));
}

// 결과 한 줄 만들기: 규격·판 / 페이지 / 조항 / 미리보기 / OCR 표시 (조항 카드·즐겨찾기도 같은 모양)
function resultItem(r, i, onClick = () => openViewer(i, 'main')) {
  const doc = getDoc(r.docId);
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.className = `result ${r.kind || ''}`;
  const head = document.createElement('div');
  head.className = 'rhead';
  const title = document.createElement('strong');
  title.textContent = doc ? docLabel(doc) : `${r.docId} (삭제된 규격)`;
  const pg = document.createElement('span');
  pg.className = 'page';
  pg.textContent = `p.${r.p}`;
  head.append(title, pg);
  if (doc?.ocrPages?.includes(r.p)) head.append(badge('OCR', '스캔본에서 글자를 인식한 페이지 (오타가 있을 수 있음)'));
  if (r.kind === 'clause') head.append(badge('조항', '조항 바로가기'));
  if (r.kind !== 'bookmark' && doc && findBookmark(r.docId, r.p)) head.append(badge('★', '즐겨찾기한 페이지'));
  btn.append(head);

  const sub = document.createElement('div');
  sub.className = 'clause';
  if (r.kind === 'clause') {
    const c = r.clause;
    sub.textContent = `${c.foundClause} ${c.title}${c.exact ? '' : ` (‘${c.clause}’ 제목을 못 찾아 가장 가까운 곳으로 안내)`}`;
  } else if (doc) {
    const c = nearestClause(r.docId, r.p);
    if (c) sub.textContent = `${c.clause} ${c.title}`;
  }
  if (sub.textContent) btn.append(sub);

  const sn = document.createElement('div');
  sn.className = 'snippet';
  if (r.kind === 'bookmark') sn.textContent = r.note ? `📝 ${r.note}` : '(메모 없음)';
  else if (r.kind !== 'clause') sn.innerHTML = snippet(r.docId, r.p, r.terms);   // snippet()이 HTML 이스케이프 처리함
  if (sn.textContent) btn.append(sn);
  btn.addEventListener('click', onClick);
  li.append(btn);
  return li;
}

// 작은 표시 딱지
function badge(text, tip) {
  const b = document.createElement('span');
  b.className = 'badge';
  b.textContent = text;
  b.title = tip;
  return b;
}

// ── 최근 검색어 ──────────────────────────────

// 최근 검색어 목록 읽기
const getRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };

// 검색어를 최근 목록 맨 앞에 추가 (최대 10개)
function addRecent(q) {
  q = q.trim();
  if (!q) return;
  const list = [q, ...getRecent().filter((x) => x !== q)].slice(0, CONFIG.recentMax);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

// 검색창이 비었을 때 최근 검색어 보여주기
function renderRecent() {
  const list = getRecent();
  $('#recent').hidden = !list.length;
  $('#recent-list').replaceChildren(...list.map((q) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = q;
    b.addEventListener('click', () => { $('#q').value = q; runSearch(); });
    return b;
  }));
}

// ── 페이지 보기 화면 ──────────────────────────────

// i번째 결과로 보기 화면 열기. from: 닫으면 돌아갈 화면
async function openViewer(i, from = 'main') {
  if (from === 'main') addRecent($('#q').value);
  if (!$('#viewer').hidden) { await goHit(i); return; }
  state.returnTo = from;
  history.pushState({ viewer: true }, '');
  show('viewer');
  await goHit(i);
}

// 보기 화면 닫기 (원래 목록으로)
function closeViewer() {
  show(state.returnTo);
  if (state.returnTo === 'bm') { renderBookmarks(); return; }
  if (state.returnTo === 'lib') return;
  const hit = state.hit;
  runSearchSilently();
  $('#results').children[hit]?.scrollIntoView({ block: 'center' });
}

// 즐겨찾기 표시(★)가 바뀌었을 수 있으니 목록만 다시 그림 (보던 위치 유지)
function runSearchSilently() {
  const y = window.scrollY;
  if ($('#q').value.trim()) runSearch();
  window.scrollTo(0, y);
}

// i번째 결과로 이동
async function goHit(i) {
  if (i < 0 || i >= state.results.length) return;
  state.hit = i;
  const r = state.results[i];
  state.terms = r.terms || [];
  await showPage(r.docId, r.p, true);
}

// 문서의 p쪽 표시 (필요하면 PDF 받기). scrollToMark면 첫 강조 위치로 스크롤
async function showPage(docId, p, scrollToMark = false) {
  const doc = getDoc(docId);
  if (!doc) { alert('이 규격은 목록에서 삭제되었습니다.'); return; }
  p = Math.min(Math.max(1, p), doc.pages);
  if (state.docId !== docId) { state.zoom = 1; state.pdf = null; }
  state.docId = docId;
  state.page = p;
  updateViewerBar();
  const host = $('#v-host');
  try {
    if (!state.pdf) {
      showProgress(0, 0, true);
      state.pdf = await openPdf(doc, (got, total) => showProgress(got, total, true));
      showProgress(0, 0, false);
    }
    const out = await renderPage(state.pdf, p, { host, zoom: state.zoom, terms: state.terms });
    if (!out) return;
    host.scrollTop = 0;
    if (scrollToMark && out.first) out.first.scrollIntoView({ block: 'center', inline: 'center' });
    $('#v-sub').textContent = `p.${p} / ${doc.pages}${out.count ? ` · 강조 ${out.count}곳` : ''}`;
  } catch (e) {
    showProgress(0, 0, false);
    host.replaceChildren(Object.assign(document.createElement('p'), {
      className: 'msg error', textContent: `PDF를 열지 못했습니다: ${e.message || e}`,
    }));
    if (e instanceof ApiError && e.status === 401) { clearToken(); showLogin(e.message); }
  }
}

// 다운로드 진행률 표시
function showProgress(got, total, visible) {
  const box = $('#v-progress');
  box.hidden = !visible;
  if (!visible) return;
  const mb = (n) => (n / 1048576).toFixed(1);
  if (total && got > total) total = 0;   // 압축 전송이면 전체 크기를 알 수 없음 → 받은 양만 표시
  const pct = total ? Math.round((got / total) * 100) : 0;
  box.querySelector('.bar').style.width = total ? `${pct}%` : '30%';
  box.querySelector('.ptext').textContent = got
    ? `PDF 받는 중 ${mb(got)}MB${total ? ` / ${mb(total)}MB (${pct}%)` : ''} — 처음 한 번만`
    : 'PDF 여는 중…';
}

// 보기 화면 위·아래 막대 갱신
function updateViewerBar() {
  const doc = getDoc(state.docId);
  $('#v-title').textContent = docLabel(doc);
  $('#v-sub').textContent = `p.${state.page} / ${doc.pages}`;
  const cur = state.results[state.hit];
  const inHit = cur && cur.docId === state.docId && cur.p === state.page;
  $('#v-hitpos').textContent = state.results.length ? `${inHit ? state.hit + 1 : '-'}/${state.results.length}` : '';
  $('#v-prev-hit').disabled = state.hit <= 0;
  $('#v-next-hit').disabled = state.hit >= state.results.length - 1;
  $('#v-prev-page').disabled = state.page <= 1;
  $('#v-next-page').disabled = state.page >= doc.pages;
  updateStar();
}

// 별 버튼 모양 (즐겨찾기면 ★)
function updateStar() {
  const on = !!findBookmark(state.docId, state.page);
  $('#v-star').textContent = on ? '★' : '☆';
  $('#v-star').classList.toggle('on', on);
}

// 확대/축소 배율 바꾸고 다시 그리기 (가운데 위치 유지)
async function setZoom(z) {
  const host = $('#v-host');
  const cx = (host.scrollLeft + host.clientWidth / 2) / Math.max(1, host.scrollWidth);
  const cy = (host.scrollTop + host.clientHeight / 2) / Math.max(1, host.scrollHeight);
  state.zoom = Math.min(5, Math.max(0.5, z));
  const out = await renderPage(state.pdf, state.page, { host, zoom: state.zoom, terms: state.terms });
  if (!out) return;
  host.scrollLeft = cx * host.scrollWidth - host.clientWidth / 2;
  host.scrollTop = cy * host.scrollHeight - host.clientHeight / 2;
}

// ── 즐겨찾기 ──────────────────────────────

// 별 버튼: 메모 창 열기
function openBookmarkEditor() {
  const doc = getDoc(state.docId);
  const b = findBookmark(state.docId, state.page);
  $('#bm-edit-where').textContent = `${docLabel(doc)} · p.${state.page}`;
  $('#bm-note').value = b?.note || '';
  $('#bm-delete').hidden = !b;
  $('#bm-edit-msg').textContent = '';
  $('#bm-edit-msg').className = 'msg';
  $('#bm-edit').showModal();
  $('#bm-note').focus();
}

// 메모 창의 저장/해제 실행
async function onBookmarkAction(kind) {
  const btns = ['#bm-save', '#bm-delete', '#bm-cancel'].map($);
  btns.forEach((b) => { b.disabled = true; });
  $('#bm-edit-msg').className = 'msg';
  $('#bm-edit-msg').textContent = '저장 중… (GitHub에 저장해서 다른 기기에서도 보임)';
  try {
    if (kind === 'save') await saveBookmark(state.docId, state.page, $('#bm-note').value.trim());
    else await deleteBookmark(state.docId, state.page);
    $('#bm-edit').close();
    updateStar();
  } catch (e) {
    $('#bm-edit-msg').className = 'msg error';
    $('#bm-edit-msg').textContent = `저장하지 못했습니다: ${e.message || e}`;
  } finally {
    btns.forEach((b) => { b.disabled = false; });
  }
}

// 즐겨찾기 목록 화면 열기 (GitHub에서 최신 목록 받기)
async function openBookmarks() {
  history.pushState({ bm: true }, '');
  show('bm');
  renderBookmarks();
  await refreshBookmarks();
}

// 다른 기기에서 저장한 것까지 다시 받기
async function refreshBookmarks() {
  $('#bm-status').textContent = '최신 목록 받는 중…';
  try {
    await loadBookmarks();
    renderBookmarks();
  } catch (e) {
    $('#bm-status').textContent = `최신 목록을 받지 못해 이 기기에 저장된 목록을 보여줍니다: ${e.message || e}`;
  }
}

// 즐겨찾기 목록 그리기 (눌러서 그 페이지로)
function renderBookmarks() {
  const list = getBookmarks();
  $('#bm-status').textContent = list.length
    ? `${list.length}개 · 보기 화면의 ☆를 눌러 추가/수정`
    : '아직 없습니다. 규격 페이지를 보다가 오른쪽 위 ☆를 누르면 메모와 함께 저장됩니다.';
  const results = list.map((b) => ({ kind: 'bookmark', docId: b.docId, p: b.p, note: b.note, terms: [] }));
  $('#bm-list').replaceChildren(...results.map((r, i) => resultItem(r, i, () => {
    state.results = results;
    openViewer(i, 'bm');
  })));
}

// ── 등록된 규격 목록 ──────────────────────────────

// 규격 목록 화면 열기
function openLibrary() {
  history.pushState({ lib: true }, '');
  show('lib');
  renderLibrary();
  window.scrollTo(0, 0);
}

// 규격 목록 그리기 (누르면 그 규격 첫 쪽으로)
function renderLibrary() {
  const list = getDocs();
  const pages = list.reduce((n, d) => n + d.pages, 0);
  $('#lib-status').textContent = list.length
    ? `${list.length}권 · ${pages}쪽 · 누르면 첫 쪽이 열립니다 (◀ ▶로 다른 규격)`
    : '아직 등록된 규격이 없습니다. 검색 화면 위 ⇪ 버튼으로 PDF를 추가하세요.';
  const results = list.map((d) => ({ docId: d.id, p: 1, terms: [] }));
  $('#lib-list').replaceChildren(...list.map((d, i) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.className = 'result lib';
    const head = document.createElement('div');
    head.className = 'rhead';
    const title = document.createElement('strong');
    title.textContent = docLabel(d);
    const pg = document.createElement('span');
    pg.className = 'page';
    pg.textContent = `${d.pages}쪽`;
    head.append(title, pg);
    if (d.ocrPages?.length) head.append(badge(`OCR ${d.ocrPages.length}쪽`, '스캔본이라 글자 인식(OCR)한 쪽 수'));
    const sub = document.createElement('div');
    sub.className = 'clause';
    sub.textContent = d.source || d.file;
    const info = document.createElement('div');
    info.className = 'snippet';
    const n = clauseCount(d.id);
    info.textContent = `조항 ${n}개${d.addedAt ? ` · 등록 ${d.addedAt.slice(0, 10)}` : ''}`;
    btn.append(head, sub, info);
    btn.addEventListener('click', () => { state.results = results; state.terms = []; openViewer(i, 'lib'); });
    li.append(btn);
    return li;
  }));
}

// ── PDF 추가 ──────────────────────────────

// 업로드 창 열기
function openUpload() {
  if (!state.uploading) {
    $('#up-file').value = '';
    $('#up-name').value = '';
    setUploadMsg('');
    $('#up-progress').hidden = true;
  }
  $('#upload').showModal();
  noteActiveRuns();
}

// 업로드 창 안내 문구
function setUploadMsg(text, error = false) {
  $('#up-msg').textContent = text;
  $('#up-msg').className = error ? 'msg error' : 'msg';
}

// 다른 PDF를 처리 중이면 업로드 창에 알려줌 (막지는 않음 — 끝난 뒤 차례로 처리됨)
async function noteActiveRuns() {
  try {
    const a = await getActiveRuns();
    const el = $('#up-busy');
    el.hidden = !a.count;
    el.textContent = a.count ? `ℹ 다른 PDF를 처리 중입니다 (${a.minutes}분째). 지금 올려도 되며, 앞 작업이 끝난 뒤 차례로 처리됩니다.` : '';
  } catch { /* 확인 못 해도 업로드는 가능 */ }
}

// 파일을 고르면 저장할 파일명을 규칙에 맞게 채움
function onPickFile() {
  const f = $('#up-file').files[0];
  if (!f) return;
  $('#up-name').value = cleanFileName(f.name);
  const mb = f.size / 1048576;
  const same = getDoc(docIdFromName($('#up-name').value));
  setUploadMsg(`${mb.toFixed(1)}MB${same ? ` · ⚠ 같은 이름의 규격(${docLabel(same)})이 이미 있어 올리면 교체됩니다` : ''}${$('#up-name').value ? '' : ' · 파일명을 영문으로 적어 주세요'}`);
}

// "올리기": 확인 → 업로드 → 자동 작업 진행 상태 표시 → 끝나면 색인 새로고침
async function onStartUpload() {
  const file = $('#up-file').files[0];
  let name = $('#up-name').value.trim();
  if (name && !/\.pdf$/i.test(name)) name += '.pdf';
  const problem = checkFile(file, name);
  if (problem) { setUploadMsg(problem, true); return; }
  const same = getDoc(docIdFromName(name));
  if (same && !confirm(`${docLabel(same)}은(는) 이미 등록되어 있습니다 (${same.pages}쪽 · 등록 ${(same.addedAt || '').slice(0, 10)}).\n\n` +
    '다시 올릴 필요가 없으면 [취소]를 누르세요.\n새 파일로 교체하려면 [확인]을 누르세요. (즐겨찾기는 그대로 남습니다)')) return;

  state.uploading = true;
  $('#up-start').disabled = true;
  $('#open-upload').classList.add('busy');
  const bar = $('#up-progress');
  bar.hidden = false;
  const step = (pct, text) => {
    bar.querySelector('.bar').style.width = `${pct}%`;
    bar.querySelector('.ptext').textContent = text;
    banner(`📤 ${name}: ${text}`);
  };
  try {
    const result = await uploadAndWatch(file, name, (stage, info) => {
      const mb = (n) => (n / 1048576).toFixed(1);
      if (stage === 'read') step(2 + Math.round(((info.sent - 1) / (info.total || 1)) * 55), info.total > 1 ? `파일 읽는 중… (조각 ${info.sent}/${info.total})` : '파일 읽는 중…');
      if (stage === 'send') step(5 + Math.round((info.sent / (info.total || 1)) * 55), `올리는 중 ${mb(info.sent)} / ${mb(info.total)}MB${info.parts > 1 ? ` (조각 ${info.part}/${info.parts})` : ''}`);
      if (stage === 'retry') step(5, `연결이 불안정해 다시 보내는 중… (${info.sent + 1}/${info.total}번째)`);
      if (stage === 'commit') step(62, '저장 중…');
      if (stage === 'queued') step(70, `자동 작업 대기 중… ${info.min ? `(${info.min}분)` : ''} 이 창을 닫아도 됩니다`);
      if (stage === 'in_progress') step(85, `글자 인식·색인 만드는 중… (${info.min}분) 이 창을 닫아도 됩니다`);
      if (stage === 'success') step(100, '완료! 검색에 추가하는 중…');
      if (stage === 'failure') step(100, '자동 작업이 실패했습니다');
      if (stage === 'timeout') step(100, '30분이 지나도 끝나지 않았습니다');
      state.lastRunUrl = info.url || state.lastRunUrl;
    });
    if (result === 'success') {
      state.info = await loadIndex(setStatus);
      setStatus(readyText());
      setUploadMsg(`✅ ${name} 추가 완료. 이제 검색됩니다.`);
      banner(`✅ ${name} 추가 완료 — 이제 검색됩니다`, 'ok');
      runSearchSilently();
    } else {
      const why = result === 'timeout' ? '시간이 오래 걸리고 있습니다' : '처리에 실패했습니다';
      setUploadMsg(`${why}. Actions 화면에서 이유를 확인해 주세요 (실패한 파일은 inbox/failed/에 이유와 함께 있음).`, true);
      banner(`⚠ ${name}: ${why}`, 'error', state.lastRunUrl);
    }
  } catch (e) {
    setUploadMsg(`올리지 못했습니다: ${e.message || e}`, true);
    banner(`⚠ ${name}: 올리지 못했습니다 — ${e.message || e}`, 'error');
  } finally {
    state.uploading = false;
    $('#up-start').disabled = false;
    $('#open-upload').classList.remove('busy');
  }
}

// 검색 화면 위쪽 알림 띠 (업로드 진행 상황)
function banner(text, kind = '', link = '') {
  const b = $('#upload-banner');
  b.hidden = false;
  b.className = `banner ${kind}`;
  b.replaceChildren(document.createTextNode(text));
  if (link) {
    const a = Object.assign(document.createElement('a'), { href: link, target: '_blank', rel: 'noopener', textContent: ' Actions에서 보기' });
    b.append(a);
  }
  if (kind) {
    const x = Object.assign(document.createElement('button'), { className: 'link', textContent: '닫기' });
    x.addEventListener('click', () => { b.hidden = true; });
    b.append(x);
  }
}

// ── 설정 ──────────────────────────────

// 설정 창 열기
function openSettings() {
  const i = state.info;
  $('#set-info').textContent = `${CONFIG.version} · 저장소 ${CONFIG.owner}/${CONFIG.repo}` +
    (i ? ` · 규격 ${i.docCount}권 · 색인 ${i.version.slice(0, 7)}` : '');
  $('#settings').showModal();
}

// ── 시작 ──────────────────────────────

// 버튼·입력 연결
function bindEvents() {
  $('#new-token-link').href = CONFIG.links.newToken;
  for (const a of ['#guide-link', '#set-guide']) $(a).href = CONFIG.links.guide;
  $('#token-save').addEventListener('click', onSaveToken);
  $('#token-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') onSaveToken(); });

  let timer;
  $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, CONFIG.debounceMs); });
  $('#q').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    clearTimeout(timer);
    runSearch();
    addRecent(e.target.value);
    e.target.blur();
    if (state.results[0]?.kind === 'clause') openViewer(0, 'main');   // 조항 바로가기는 Enter로 바로 이동
  });
  for (const chip of document.querySelectorAll('.filters .chip')) {
    chip.addEventListener('click', () => {
      state.filter = chip.dataset.filter;
      for (const c of document.querySelectorAll('.filters .chip')) c.classList.toggle('on', c === chip);
      runSearch();
    });
  }
  $('#recent-clear').addEventListener('click', () => { localStorage.removeItem(RECENT_KEY); renderRecent(); });

  $('#v-back').addEventListener('click', () => history.back());
  $('#bm-back').addEventListener('click', () => history.back());
  $('#lib-back').addEventListener('click', () => history.back());
  $('#open-lib').addEventListener('click', openLibrary);
  window.addEventListener('popstate', () => {
    if (!$('#viewer').hidden) closeViewer();
    else if (!$('#bm').hidden || !$('#lib').hidden) { show('main'); runSearchSilently(); }
  });
  $('#v-prev-hit').addEventListener('click', () => goHit(state.hit - 1));
  $('#v-next-hit').addEventListener('click', () => goHit(state.hit + 1));
  $('#v-prev-page').addEventListener('click', () => showPage(state.docId, state.page - 1));
  $('#v-next-page').addEventListener('click', () => showPage(state.docId, state.page + 1));
  $('#v-zoom-in').addEventListener('click', () => setZoom(state.zoom * 1.25));
  $('#v-zoom-out').addEventListener('click', () => setZoom(state.zoom / 1.25));
  $('#v-star').addEventListener('click', openBookmarkEditor);
  enablePinch($('#v-host'), (ratio) => setZoom(state.zoom * ratio));
  document.addEventListener('keydown', (e) => {
    if ($('#viewer').hidden || e.target.tagName === 'INPUT' || document.querySelector('dialog[open]')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') showPage(state.docId, state.page + 1);
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') showPage(state.docId, state.page - 1);
    if (e.key === 'Escape') history.back();
  });
  let resizeTimer;
  window.addEventListener('resize', () => {
    if ($('#viewer').hidden || !state.pdf) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => setZoom(state.zoom), 300);
  });

  $('#bm-save').addEventListener('click', () => onBookmarkAction('save'));
  $('#bm-note').addEventListener('keydown', (e) => { if (e.key === 'Enter') onBookmarkAction('save'); });
  $('#bm-delete').addEventListener('click', () => { if (confirm('이 페이지의 즐겨찾기와 메모를 지울까요?')) onBookmarkAction('delete'); });
  $('#bm-cancel').addEventListener('click', () => $('#bm-edit').close());
  $('#open-bookmarks').addEventListener('click', openBookmarks);
  $('#bm-refresh').addEventListener('click', refreshBookmarks);

  $('#open-upload').addEventListener('click', openUpload);
  $('#up-file').addEventListener('change', onPickFile);
  $('#up-start').addEventListener('click', onStartUpload);
  $('#up-close').addEventListener('click', () => $('#upload').close());

  $('#open-settings').addEventListener('click', openSettings);
  $('#set-close').addEventListener('click', () => $('#settings').close());
  $('#set-reload').addEventListener('click', () => { $('#settings').close(); startApp(true); });
  $('#set-clear-pdf').addEventListener('click', async () => {
    const n = await cacheClear('pdf:');
    alert(`이 기기에 저장된 PDF ${n}개를 지웠습니다. (GitHub의 원본은 그대로입니다)`);
  });
  $('#set-logout').addEventListener('click', async () => {
    if (!confirm('이 기기에서 토큰과 저장된 색인·PDF를 지웁니다. 다시 쓰려면 토큰을 새로 넣어야 합니다.')) return;
    clearToken();
    await cacheClear();
    localStorage.removeItem(RECENT_KEY);
    $('#settings').close();
    location.reload();
  });
}

// 새 버전이 배포됐는데 브라우저가 예전 파일(최대 10분 보관)을 쓰고 있으면 파일을 새로 받아 다시 열기
async function checkForUpdate() {
  try {
    const text = await (await fetch('config.js', { cache: 'no-store' })).text();
    const live = text.match(/version:\s*'([^']+)'/)?.[1];
    if (!live || live === CONFIG.version || sessionStorage.getItem('sf.updatedTo') === live) return;
    sessionStorage.setItem('sf.updatedTo', live);   // 한 번만 시도 (무한 새로고침 방지)
    const files = ['./', 'index.html', 'style.css', 'manifest.json', 'config.js', 'cache.js', 'github-api.js', 'search.js',
      'viewer.js', 'bookmarks.js', 'upload.js', 'ui.js'];
    await Promise.all(files.map((f) => fetch(f, { cache: 'reload' }).catch(() => {})));
    location.reload();
  } catch { /* 확인 못 해도 그대로 사용 */ }
}

bindEvents();
checkForUpdate();
if (getToken()) startApp(); else showLogin();
