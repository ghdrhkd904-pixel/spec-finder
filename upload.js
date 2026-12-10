// PDF 업로드 — 파일명 정리, 크기 확인, inbox/에 올리기, 자동 작업(OCR·색인) 진행 상태 확인
import { CONFIG } from './config.js';
import { uploadToInbox, getRunForCommit } from './github-api.js';

// 파일명 정리: 영문·숫자·_·-·. 만 남김 (IEC 60840 (2020).pdf → IEC_60840_2020.pdf)
export function cleanFileName(name) {
  const stem = name.replace(/\.pdf$/i, '');
  const s = stem.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[_.-]+|[_.-]+$/g, '');
  return s ? `${s}.pdf` : '';
}

// 파일명 → docId (spec-library의 build_index.py와 같은 규칙: iec-60840-2020)
export const docIdFromName = (name) =>
  name.replace(/\.pdf$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// 올리기 전에 확인: 문제가 있으면 안내 문구, 없으면 null
export function checkFile(file, name) {
  if (!file) return 'PDF 파일을 골라 주세요.';
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return 'PDF 파일만 올릴 수 있습니다.';
  const mb = file.size / 1048576;
  if (mb > CONFIG.maxUploadMB) {
    return `파일이 ${mb.toFixed(0)}MB입니다. GitHub는 파일 1개에 ${CONFIG.maxUploadMB}MB까지만 받을 수 있어요. PDF를 나눠서(예: 본문/부속서) 올려 주세요.`;
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.pdf$/.test(name)) return '파일명은 영문·숫자·_·-만 쓸 수 있어요. 예: IEC_60840_2020.pdf';
  return null;
}

// 업로드 → 자동 작업 끝날 때까지 상태 알림. onStep(단계, 정보) 단계: read/send/commit/queued/in_progress/success/failure/timeout
export async function uploadAndWatch(file, name, onStep, signal) {
  const commitSha = await uploadToInbox(file, name, (stage, sent, total, part, parts) => onStep(stage, { sent, total, part, parts }));
  onStep('queued', {});
  const started = Date.now();
  for (;;) {
    if (signal?.aborted) return;
    await new Promise((r) => setTimeout(r, CONFIG.actionsPollSec * 1000));
    let run = null;
    try { run = await getRunForCommit(commitSha); } catch { /* 잠깐 실패해도 다음에 다시 */ }
    const min = Math.floor((Date.now() - started) / 60000);
    if (run?.status === 'completed') {
      onStep(run.conclusion === 'success' ? 'success' : 'failure', { url: run.url, min });
      return run.conclusion;
    }
    onStep(run?.status === 'in_progress' ? 'in_progress' : 'queued', { url: run?.url, min });
    if (Date.now() - started > CONFIG.actionsTimeoutMin * 60000) { onStep('timeout', { url: run?.url, min }); return 'timeout'; }
  }
}
