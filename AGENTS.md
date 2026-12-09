# Spec Finder — 프로젝트 규칙

## 1. 프로젝트 개요
- 목적: IEC·AEIC 등 케이블 규격 PDF를 키워드로 검색하고, 해당 원본 페이지를 열어 키워드를 강조 표시하는 개인용 웹 앱.
- 사용자: 1인(비개발자). 회사 PC 브라우저(Chrome/Edge, 설치 불가)와 핸드폰 브라우저에서 사용.
- 저장소 2개:
  - spec-finder (public): 화면 코드만. GitHub Pages로 배포. https://ghdrhkd904-pixel.github.io/spec-finder/
  - spec-library (private): pdf/, inbox/, index/, config/, user/, .github/workflows/.
- 데이터 접근: 사용자가 입력한 GitHub fine-grained token으로 GitHub REST API(api.github.com) 호출.

## 2. 기술 규칙
- 빌드 단계 없음: 순수 HTML + CSS + JavaScript(ES modules). npm 빌드, React 등 프레임워크 사용 금지.
- 외부 라이브러리는 CDN(cdn.jsdelivr.net) 고정 버전으로만: pdfjs-dist, minisearch.
- minisearch 버전은 spec-library 워크플로의 MINISEARCH_VERSION(현재 7.2.0)과 화면 CDN 버전을 반드시 같게 유지.
- 자동 작업(Actions)은 Python 3.12(표준 라이브러리) + ocrmypdf + poppler(pdftotext, pdfinfo) + Node(minisearch 색인 직렬화).
- 화면은 모바일 우선(폭 360px 기준) 반응형. 글자 16px 이상, 버튼 44px 이상.
- 설정값(저장소 이름, 브랜치, 경로)은 config.js 한 곳에 모은다.
- 파일 역할 분리: github-api.js(API 호출) / search.js(검색) / viewer.js(PDF 표시·강조) / ui.js(화면) / cache.js(기기 저장 IndexedDB) / bookmarks.js(즐겨찾기) / upload.js(PDF 추가).
- 주석은 한국어로, 함수마다 "무엇을 하는지" 한 줄.
- 인코딩 UTF-8, 파일명은 영어.

## 3. 데이터 형식
- index/docs.json: [{id, source(원래 파일명), title, standard, edition, file, pages, ocrPages:[...], sha, addedAt}]  (sha = GitHub API의 파일 sha와 같은 값)
- index/pages/<docId>.json: [{p, text}]  (p는 1부터)
- index/clauses/<docId>.json: [{clause:"12.4.3", title, p}]  (부속서는 clause:"Annex B", 하위는 "B.2.1")
- index/search-index.json: MiniSearch.toJSON() 결과 (id:"<docId>:<p>", fields: title, text; storeFields: docId, p)
- index/search-meta.json: {minisearchVersion, options, docCount, pageCount, builtAt}  — 화면은 options로 loadJSON
- inbox/failed/: 처리 실패 PDF와 <파일명>.오류.txt
- config/synonyms.json: [["PD","partial discharge","부분방전"], ...]  사용자가 직접 수정 가능
- user/bookmarks.json: [{docId, p, note, createdAt}]

## 4. 금지사항
- 규격 PDF, 페이지 이미지, 추출 텍스트, 색인을 public 저장소나 Pages에 절대 넣지 않는다.
- 토큰을 코드·로그·URL에 남기지 않는다. 브라우저 localStorage에만 저장하고 로그아웃 시 삭제.
- GitHub 외 외부 서버·AI API로 PDF나 텍스트를 보내지 않는다.
- 사용자 확인 없이 spec-library의 pdf/, user/ 파일을 지우거나 덮어쓰지 않는다. (예외: 사용자가 같은 파일명으로 inbox/에 다시 올린 경우 = 교체 의도)

## 5. 사용자 안내 방식 (중요)
- 사용자는 비개발자다. 처음 나오는 용어는 짧은 비유로 설명한다.
- 사용자가 할 일은 "어디를 클릭하고 무엇을 입력하는지" 단계별로 쓴다.
- 작은 단위로 만들고, 단계마다 사용자가 직접 확인할 방법(어떤 화면이 보이면 성공인지)을 알려준다.
- 오류가 나면 원인을 쉽게 설명하고, 수정한 파일은 일부가 아니라 전체 코드를 준다.
- 선택지가 있으면 가장 쉽고 고치기 편한 방법을 추천하고 이유를 한 줄로 쓴다.

## 6. 완료 기준 (전체)
- PC·핸드폰에서 링크 접속 → 토큰 1회 입력 → 검색 → 원본 페이지 강조 표시까지 동작.
- 스캔본 PDF도 업로드 후 10분 이내 검색 가능.
- docs/TESTS.md의 테스트 케이스 전부 통과.
- README.md에 사용법(토큰 발급, PDF 추가, 동의어 수정)이 한국어로 정리됨.

## 7. 변경 이력
- git 커밋 메시지는 한국어 한 줄. 버전은 v0.1(Phase 1) → v0.2 → v1.0(Phase 3 완료).
- 각 Phase 끝에 CHANGELOG.md에 바뀐 점 3줄 이내로 기록.
