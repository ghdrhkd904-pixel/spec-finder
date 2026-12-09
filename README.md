# Spec Finder — 규격 검색 프로그램

IEC·AEIC 등 규격 PDF를 키워드로 검색하고, 원본 페이지를 열어 키워드를 강조해 보여주는 개인용 웹 앱입니다.
이 저장소(공개)에는 **화면 코드만** 있습니다. 규격 PDF·색인은 비공개 저장소에만 있습니다.

> 현재 상태: **Phase 0 완료** (GitHub 준비). 검색 화면은 Phase 2에서 만들어집니다.

---

## 🔗 바로가기

| 용도 | 주소 |
|---|---|
| ▶ **프로그램 열기** (PC·핸드폰 공통) | https://ghdrhkd904-pixel.github.io/spec-finder/ |
| GitHub 로그인 | https://github.com/login |
| 화면 코드 저장소 (공개) | https://github.com/ghdrhkd904-pixel/spec-finder |
| 규격 보관 저장소 (비공개, 로그인 필요) | https://github.com/ghdrhkd904-pixel/spec-library |
| 자동 작업(OCR·색인) 진행 상황 | https://github.com/ghdrhkd904-pixel/spec-library/actions |
| 토큰 목록·새로 발급 | https://github.com/settings/personal-access-tokens |

---

## 💻 PC에서 쓰기 (회사 PC, 설치 없음)

1. Chrome 또는 Edge에서 **프로그램 열기** 주소 접속
2. 즐겨찾기 추가: 주소창 오른쪽 **☆ 별** 클릭 → 이름 `Spec Finder` → 완료
3. 처음 한 번만 토큰 입력 → **연결 확인** (Phase 2 이후)

## 📱 핸드폰에서 쓰기

1. 크롬(안드로이드) 또는 사파리(아이폰)에서 **프로그램 열기** 주소 접속
2. 홈 화면에 아이콘 만들기
   - **안드로이드 크롬**: 오른쪽 위 **⋮** → **홈 화면에 추가**
   - **아이폰 사파리**: 아래 **공유(□↑)** → **홈 화면에 추가**
3. 처음 한 번만 토큰 입력 → **연결 확인** (Phase 2 이후)

> 💡 주소를 핸드폰으로 옮기는 쉬운 방법: PC 크롬에서 주소창 오른쪽 **공유 → QR 코드 만들기** → 핸드폰 카메라로 찍기

---

## 🔑 토큰(출입카드) 안내

- 토큰은 `spec-library` **한 저장소만** 열 수 있는 출입카드입니다.
- **기기마다 한 번** 프로그램 화면의 입력칸에만 넣습니다. 채팅·메일·카톡·코드에는 절대 넣지 마세요.
- 잃어버렸거나 만료되면 새로 발급하면 됩니다:
  1. [토큰 목록](https://github.com/settings/personal-access-tokens) → **Generate new token**
  2. Token name `spec-finder` / Expiration **Custom 1년**
  3. Repository access: **Only select repositories** → `spec-library`
  4. Repository permissions: **Contents = Read and write**, **Actions = Read-only**
  5. **Generate token** → 프로그램 화면에 붙여넣기
- 다른 사람 PC에서 썼다면 프로그램 설정의 **로그아웃(토큰 삭제)** 을 누르세요.

---

## 진행 단계

- [x] Phase 0 — GitHub 준비 (저장소 2개, Pages, 토큰)
- [ ] Phase 1 — 자동 OCR·색인 작업 (spec-library)
- [ ] Phase 2 — 검색 화면 + 페이지 보기
- [ ] Phase 3 — 업로드·조항 바로가기·동의어·즐겨찾기
