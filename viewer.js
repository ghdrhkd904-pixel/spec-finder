// PDF 보기 — PDF 받기(캐시), PDF.js로 페이지 그리기, 키워드 노란색 강조, 확대/축소(두 손가락 포함)
import { CONFIG } from './config.js';
import { fetchRaw } from './github-api.js';
import { cacheGet, cacheSet } from './cache.js';
import { termsRegex } from './search.js';

let pdfjs = null;
const openDocs = new Map();   // docId → PDF.js 문서 (최근 2개만 메모리에 유지)
let renderToken = 0;          // 마지막 그리기 요청 번호 (늦게 끝난 옛 요청 무시용)
let currentTask = null;

// PDF.js 불러오기 (처음 한 번)
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import(CONFIG.libs.pdfjs);
    pdfjs.GlobalWorkerOptions.workerSrc = CONFIG.libs.pdfWorker;
  }
  return pdfjs;
}

// PDF 열기: 기기에 같은 버전(sha)이 있으면 그것을, 없으면 받아서 저장. onProgress(받은, 전체)
export async function openPdf(doc, onProgress) {
  if (openDocs.has(doc.id)) return openDocs.get(doc.id);
  const lib = await loadPdfjs();
  const key = `pdf:${doc.id}`;
  const cached = await cacheGet(key);
  let data;
  if (cached && cached.sha === doc.sha) {
    data = cached.data;
  } else {
    data = await fetchRaw(doc.file, { onProgress });
    await cacheSet(key, { sha: doc.sha, data, savedAt: Date.now() });
  }
  // PDF.js가 넘겨받은 데이터를 비워버리므로 복사본을 넘김
  const pdf = await lib.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
  openDocs.set(doc.id, pdf);
  if (openDocs.size > 2) {
    const [oldId, oldPdf] = openDocs.entries().next().value;
    openDocs.delete(oldId);
    oldPdf.destroy();
  }
  return pdf;
}

// 텍스트 레이어의 글자 조각들에서 키워드를 <mark>로 감싸기 → 감싼 개수 반환
function highlight(textLayerDiv, terms) {
  const re = termsRegex(terms);
  if (!re) return 0;
  let count = 0;
  for (const span of textLayerDiv.querySelectorAll('span[role="presentation"]')) {
    const text = span.textContent;
    re.lastIndex = 0;
    if (!re.test(text)) continue;
    re.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(re)) {
      frag.append(text.slice(last, m.index));
      const mark = document.createElement('mark');
      mark.textContent = m[0];
      frag.append(mark);
      last = m.index + m[0].length;
      count++;
    }
    frag.append(text.slice(last));
    span.replaceChildren(frag);
  }
  return count;
}

// 한 페이지 그리기. zoom=1 이면 화면 폭에 맞춤. 첫 번째 강조 위치(요소)를 돌려줌
export async function renderPage(pdf, pageNum, { host, zoom = 1, terms = [] }) {
  const lib = await loadPdfjs();
  const myToken = ++renderToken;
  if (currentTask) { try { currentTask.cancel(); } catch { /* 이미 끝남 */ } }
  const page = await pdf.getPage(pageNum);
  const base = page.getViewport({ scale: 1 });
  const fitWidth = Math.max(200, host.clientWidth - 16);
  const scale = (fitWidth / base.width) * zoom;
  const viewport = page.getViewport({ scale });
  const dpr = Math.min(window.devicePixelRatio || 1, 3);

  const wrap = document.createElement('div');
  wrap.className = 'pdf-page';
  wrap.style.width = `${Math.floor(viewport.width)}px`;
  wrap.style.height = `${Math.floor(viewport.height)}px`;
  wrap.style.setProperty('--scale-factor', viewport.scale);
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width * dpr);
  canvas.height = Math.floor(viewport.height * dpr);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  const textDiv = document.createElement('div');
  textDiv.className = 'textLayer';
  wrap.append(canvas, textDiv);

  currentTask = page.render({
    canvasContext: canvas.getContext('2d'),
    viewport,
    transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null,
  });
  try {
    await currentTask.promise;
  } catch (e) {
    if (e?.name === 'RenderingCancelledException') return null;
    throw e;
  }
  if (myToken !== renderToken) return null;   // 그 사이 다른 페이지 요청이 들어옴

  const textLayer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
  await textLayer.render();
  if (myToken !== renderToken) return null;
  const count = highlight(textDiv, terms);
  host.replaceChildren(wrap);
  return { first: wrap.querySelector('mark'), count, width: viewport.width };
}

// 두 손가락 확대/축소: 움직이는 동안은 화면만 늘리고, 손을 떼면 onZoom(배율)으로 다시 그림
export function enablePinch(host, onZoom) {
  const pts = new Map();
  let startDist = 0, ratio = 1;
  const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  host.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { startDist = dist(); ratio = 1; }
  });
  host.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && startDist > 0) {
      ratio = Math.min(4, Math.max(0.3, dist() / startDist));
      const pg = host.querySelector('.pdf-page');
      if (pg) { pg.style.transformOrigin = 'top left'; pg.style.transform = `scale(${ratio})`; }
    }
  });
  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2 && startDist > 0) {
      startDist = 0;
      if (Math.abs(ratio - 1) > 0.05) onZoom(ratio);
      else { const pg = host.querySelector('.pdf-page'); if (pg) pg.style.transform = ''; }
    }
  };
  host.addEventListener('pointerup', end);
  host.addEventListener('pointercancel', end);
  host.addEventListener('pointerleave', end);
}
