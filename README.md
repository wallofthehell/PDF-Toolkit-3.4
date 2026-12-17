# PDF Toolkit v6.0

**올인원 오프라인 PDF 및 한글·문서 통합 솔루션 — PDF 병합 · 분할 · 워터마크 · 프린트 변환 · HWP/문서 변환 · 개인정보 가리기(Windows 로컬 OCR) · 이미지만 분리**

> 🛡️ **100% 로컬 · 오프라인 동작**: 외부 서버나 인터넷 연결(인트라넷/폐쇄망 환경 포함) 없이 Windows 로컬 PC에서 단독 동작합니다.  
> 검은 터미널 창 없는 **무음 숨김 실행 모드(Silent Launch)**, **300초 자동 절전 워치독(Watchdog)**, 그리고 브라우저가 닫혀도 이어서 작업할 수 있는 **하이브리드 세션 저장(`.pdftk` / IndexedDB)** 을 통합 제공합니다.

---

## 🆕 v6.0 주요 업데이트 요약

- **Windows 내장 로컬 OCR 개인정보 후보 검출 (`Windows.Media.Ocr.OcrEngine`)**
  - 기존 외부 AI(LLM) OCR 연동을 제거하고 Windows 기본 OCR API로 **스캔·필기 문서에서도 단어별 정확한 좌표(`BoundingRect`)** 를 추출해 마스킹 박스를 자동 생성합니다.
  - **초정밀 프리셋(기본값)**: `0° / 90° / 180° / 270°` 4방향 회전 + 작은 글씨(`6~8pt`) 대응 겹침 타일 분할 확대(`1.5x`) + 회전 텍스트 감지 시 회전 타일 추가 실행.
  - **실무형 완화 매칭 & 오탐 제거**: 표 칸 안/왼쪽 인접 성명, 넓게 띄워 쓴 성명(`홍 길 동`, `홍   길   동`), 줄바꿈된 주민번호/전화번호/주소, `.`·공백·`)` 구분자, 페이지 문맥(`여권`/`Passport`) 기반 다국적 여권번호·MRZ 검출 및 서식 안내문·더미(`0000`)·문서연번 오탐 필터링.
- **작업 중간 저장 & 복원 (`IndexedDB` + `.pdftk` 파일)**
  - 작업 중 `1.5초`마다 자동 임시 저장되어 실수로 창을 닫아도 상단 배너에서 즉시 작업을 복원할 수 있으며, `.pdftk` 작업 파일로 내보내 다른 PC에서도 이어서 편집할 수 있습니다.
- **다중 포맷 인쇄형 PDF 변환 & HWP 모아찍기 1쪽 강제 변환**
  - `HWP / HWPX` 변환 시 문서에 2페이지·4페이지 모아찍기가 설정되어 있어도 **1쪽 단면 인쇄로 강제 변환**하는 옵션을 제공합니다.
  - `XLSX / XLS / CELL`(한셀) 인쇄영역(Print Area) 반영 PDF 변환 및 `MD / TXT / HTML` 인쇄형 PDF 변환을 지원합니다.
- **이미지만 분리 (`#tabImgExtract`) 신규 탭 & N쪽 분할 추출**
  - PDF 내부의 삽입 이미지만 추출해 미리보고 선택 일괄 다운로드할 수 있습니다.
  - PDF 분할 시 지정한 페이지 수(`N`쪽) 단위로 묶어 여러 개별 PDF(ZIP)로 추출할 수 있습니다.
- **병합·분할 편집성 강화 & 작업 중지**
  - `Undo(되돌리기)` 히스토리, 양방향 다각도(`90° / 180° / 270°`, 역/정방향) 선택·전체 일괄 회전, 저장 시 DPI·목표 용량·품질(%) 조절, 암호화 PDF 파일 식별 및 가상 프린터 재인쇄 우회, 긴 작업 도중 언제든 중단할 수 있는 **`작업 중지`** 버튼을 제공합니다.

---

## ✨ 주요 기능 (7개 탭)

### 1. 🧩 PDF 병합 (`Merge`)
여러 PDF·이미지·오피스/텍스트 문서를 한데 모아 순서를 편집하고 단일 PDF로 저장합니다.

- **지원 포맷:** PDF, 이미지(`JPG`, `PNG`, `BMP`, `GIF`, `TIFF`, `WebP`), 문서(`HWP`, `HWPX`, `XLSX`, `XLS`, `CELL`, `MD`, `TXT`, `HTML`)
- **직관적 편집:** `Undo(되돌리기)`, 오름/내림차순 정렬, 페이지 썸네일 클릭 배율 확대/조정, 선택/전체 양방향(`90°/180°/270°`) 회전, 목차(Bookmark) 자동/수동 생성
- **암호화 PDF 안내 & 용량 제어:** 암호화된 파일은 배지로 즉시 표시하고 가상 PDF 프린터 안내로 우회 병합을 도우며, 내려받기 시 DPI·목표 용량·품질(%)을 조절할 수 있습니다.

### 2. ✂️ PDF 분할 (`Split`)
대용량 PDF에서 원하는 페이지만 골라 단일 파일·개별 파일·묶음·이미지로 추출합니다.

- **추출 모드:** 선택 페이지 **단일 PDF 합본**, **페이지별 개별 PDF(ZIP)**, **`N`쪽씩 묶음 개별 PDF(ZIP)**, **고해상도 PNG / JPG 이미지(ZIP)**
- **편집 도구:** `Undo(되돌리기)`, 양방향 다각도(`90°/180°/270°`) 선택·전체 회전, 4자리 일련번호(`_page0001` 등) 자동 부여

### 3. 🖼️ 이미지만 분리 (`Image Extract`)
PDF 안에 임베딩된 이미지 리소스만 추출해 썸네일로 확인하고 원본 포맷/PNG로 골라 내려받습니다. (`PDF 병합` 탭 바로 아래 2열 1행에 위치)

### 4. 🛡️ 개인정보 가리기 (`Redact`) — Windows 내장 로컬 OCR
텍스트 PDF는 물론 **스캔본·필기·회전 문서**에서도 개인정보 후보를 찾아 화면에서 가리고, 원본 텍스트 레이어를 완전히 제거한 이미지 플래튼(Flatten) PDF로 저장합니다.

- **2가지 검출 모드:**
  - **텍스트 검출**: PDF 텍스트 레이어가 있는 문서에서 즉각 정밀 검출 (페이지 내 여권 문맥 감지 시 다국적 여권 규칙 자동 확장)
  - **윈도우 OCR 검출**: 로컬 서버([local_ocr.ps1](file:///C:/Users/Moel/.gemini/antigravity/scratch/wallofthehell/PDF-Toolkit-3.4/local_ocr.ps1))가 Windows 내장 `OcrEngine`으로 스캔·필기 이미지를 분석해 **주황색 점선 `[OCR 후보]` 박스**와 정확한 위치로 표시
- **정밀도 프리셋 & 옵션:**
  - `초정밀 (추천 · 4방향 회전 + 작은 글씨 분할)` / `표준 (작은 글씨 분할 · 정방향)` / `빠름 (200 DPI · 정방향만)`
  - 범위 선택 (`전체 페이지` / `현재 페이지만`), `완화 매칭 (추천 · 필기/오인식 후보 포함)` 토글, 미리보기 화면 배율(50%~300%/너비 맞춤), 가림 색상(검정/흰색) 및 수동 마스킹
- **지원 10대 카테고리:** 주민/외국인등록번호 · 여권번호(구형/신형/다국적/MRZ) · 운전면허번호 · 전화번호(`-`/`.`/공백/`)`) · 이메일 · 이름(키워드/표 열/행 인접/띄어쓴 성명) · 주소(도로명/지번/상세/줄바꿈) · 카드번호 · 계좌번호 · 건강보험번호

> **참고:** `윈도우 OCR 검출`을 사용하려면 PC의 `[Windows 설정 > 시간 및 언어 > 언어]`에서 **한국어 광학 문자 인식(OCR)/필기 기능**이 설치되어 있어야 합니다(최신 Windows 10/11 한국어 환경에는 기본 포함되거나 원클릭 추가 가능).

### 5. 📑 HWP / 문서 변환 (`Doc Convert`)
한글(`HWP`, `HWPX`), 스프레드시트(`XLSX`, `XLS`, `CELL`), 텍스트 문서(`MD`, `TXT`, `HTML`)를 인쇄한 것과 같은 레이아웃의 PDF로 일괄 변환하고 하나로 합칩니다.

- **HWP 모아찍기 1쪽 강제 변환:** 2쪽/4쪽 모아찍기로 저장된 HWP/HWPX 파일도 1쪽 단면 PDF로 강제 출력 가능
- **스프레드시트 인쇄영역(Print Area) 반영:** Excel/한셀 COM 및 OOXML 파서를 통해 설정된 인쇄영역 기준으로 변환
- **무음 로컬 서버 & 워치독:** [server.ps1](file:///C:/Users/Moel/.gemini/antigravity/scratch/wallofthehell/PDF-Toolkit-3.4/server.ps1)이 300초 비활성 시 자동 종료되며 `Fix_HWP_Error.bat`로 한글 COM 레지스트리 오류를 원클릭 복구할 수 있습니다.

### 6. 💧 워터마크 삽입 (`Watermark`)
로고·인감·보안 문구를 중앙/가장자리/대각선 반복 격자(Tile) 형태로 삽입하고 Multiply 블렌딩 및 투명도를 조절합니다.

### 7. 🖨️ 프린트용 변환 (`Print Conversion`)
세로로 긴 스크롤 캡처 이미지를 `A4 / Letter / Legal` 용지 폭에 맞추고 지정한 `0~50mm` 겹침 여백을 두어 다중 인쇄 페이지로 분할합니다.

---

## 💾 세션 자동 저장 & 작업 중지

- **하이브리드 세션 관리:** 헤더 툴바에서 `지금 저장`, `.pdftk 내보내기`, `.pdftk 불러오기`, `작업 초기화`를 지원하며, 브라우저 `IndexedDB` 자동 저장(`1.5초` 간격)으로 창이 닫혀도 병합·분할·마스킹 작업 상태를 그대로 복구합니다.
- **작업 중지 버튼:** 병합, 분할, 문서 변환, OCR 검출 및 저장 중 진행 모달의 **`작업 중지`** 버튼으로 즉시 안전하게 취소할 수 있습니다.

---

## 🚀 실행 방법

1. 프로젝트 폴더(`PDF-Toolkit-3.4/`)를 원하는 위치에 다운로드 또는 압축 해제합니다.
2. 아래 방법 중 하나로 실행하세요.

### 👉 방법 A: 공식 통합 런처 (권장 — 모든 기능 활성화)
- 폴더 안의 **`PDF_Toolkit_실행.bat`** 또는 **`PDF Toolkit v6.0 (아이콘 실행).lnk`** 를 더블클릭합니다.
- 검은 콘솔 창 없이 로컬 서버([server.ps1](file:///C:/Users/Moel/.gemini/antigravity/scratch/wallofthehell/PDF-Toolkit-3.4/server.ps1))가 백그라운드에서 시작되고 기본 브라우저가 열립니다.

### 👉 방법 B: 브라우저 단독 실행 (`index.html`)
- **`index.html`** 을 크롬(Chrome)이나 엣지(Edge)에서 바로 열어도 **PDF 병합 · 분할 · 이미지만 분리 · 워터마크 · 프린트 변환 · 텍스트 기반 개인정보 가리기**는 서버 없이 즉시 동작합니다.
- `HWP/문서 변환` 또는 `윈도우 OCR 검출` 실행 시 로컬 서버가 꺼져 있으면 자동 프로토콜(`pdftoolkit://`) 또는 안내에 따라 서버를 깨워 연동합니다.

```bash
git clone https://github.com/wallofthehell/PDF-Toolkit-3.4.git
```

> 💡 팁: 브라우저에서 `manual.html`을 열고 <kbd>Ctrl</kbd> + <kbd>P</kbd> 를 누르면 **A4 용지 규격의 인쇄용 사용 설명서**로 바로 출력하거나 PDF로 저장할 수 있습니다.

---

## 🛠 기술 스택 & 구동 인프라

| 영역 | 활용 기술 및 구성 |
|---|---|
| **프론트엔드 (UI/UX)** | HTML5, CSS3, Vanilla JavaScript (`index.html`, `styles.css`, `app.js`, `img_extract.js`) |
| **세션 영속화** | 브라우저 `IndexedDB` + JSZip `.pdftk` 아카이브 (`session_manager.js`) |
| **로컬 HTTP 서버** | Windows PowerShell 5.1 (`server.ps1`), VBScript 무음 런처, Custom Protocol (`pdftoolkit://`), 300초 워치독 |
| **Windows 로컬 OCR** | WinRT `Windows.Media.Ocr.OcrEngine` & `Windows.Graphics.Imaging` (`local_ocr.ps1`) |
| **문서 → PDF 변환** | Python `pyhwpx` (`hwp_to_pdf.py`), 한셀/Excel COM + `PyMuPDF` (`doc_converter.ps1`, `html_to_pdf.py`, Edge/Chrome headless 폴백) |
| **PDF 코어 & 압축** | [pdf-lib](https://pdf-lib.js.org/), [PDF.js](https://mozilla.github.io/pdf.js/), [JSZip](https://stuk.github.io/jszip/), [FileSaver.js](https://github.com/nicktomlin/FileSaver.js), `pdf_extractor.js` |

💡 프론트엔드 라이브러리 전체가 `lib/` 디렉터리에 번들링되어 있어 인터넷과 단절된 환경에서도 동일하게 작동합니다.

---

## 📁 프로젝트 폴더 구조 (v6.0)

```text
PDF-Toolkit-3.4/
├── PDF_Toolkit_실행.bat                  # 대표 무음 숨김 실행 런처
├── PDF Toolkit v6.0 (아이콘 실행).lnk     # 탐색기 전용 바로가기
├── index.html                            # 메인 웹 애플리케이션 UI (7개 탭)
├── styles.css                            # 메인 디자인 시스템 및 레이아웃
├── app.js                                # 병합·분할·워터마크·프린트·변환·개인정보 가리기 로직
├── session_manager.js                    # IndexedDB 자동 저장 및 .pdftk 내보내기/복원
├── pdf_extractor.js / img_extract.js     # PDF 삽입 이미지 추출 코어 및 UI 컨트롤러
├── img_extract.css                       # 이미지만 분리 탭 전용 스타일
├── manual.html                           # A4 출력 맞춤형 사용자 설명서
├── server.ps1                            # 로컬 HTTP API 서버 (/api/status, /api/convert-doc, /api/local-ocr)
├── local_ocr.ps1                         # WinRT Windows.Media.Ocr 다방향/타일 OCR 엔진 모듈
├── doc_converter.ps1                     # HWP/XLSX/CELL/MD/TXT/HTML 통합 PDF 변환 모듈
├── hwp_to_pdf.py                         # pyhwpx 기반 HWP/HWPX -> PDF 변환 (1쪽 모아찍기 해제 지원)
├── html_to_pdf.py                        # PyMuPDF 기반 MD/TXT/HTML -> PDF 변환기
├── run_hidden_server.vbs                 # 무음 숨김 실행 VBS 호스트
├── PDF_Toolkit_숨김실행.vbs               # 바로 실행용 VBS 스크립트
├── Fix_HWP_Error.bat                     # 한글 오피스 -regserver 관리자 권한 복구 배치
├── favicon.ico / favicon.png             # 앱 파비콘 및 탐색기 아이콘
├── desktop.ini                           # 폴더 아이콘 설정
├── lib/                                  # 오프라인 번들링 JS 라이브러리 (pdf-lib, pdf.js, JSZip, FileSaver)
└── README.md
```

---

## ⌨ 공통 단축키 및 조작법

| 조작 | 기능 설명 |
|:---:|---|
| <kbd>클릭</kbd> | 항목 1개 단일 지정 / 미리보기 배율 확대(병합·개인정보 가리기) |
| <kbd>Ctrl</kbd> + <kbd>클릭</kbd> | 항목 다중 선택 또는 개별 선택 해제 |
| <kbd>Shift</kbd> + <kbd>클릭</kbd> | 시작 항목부터 끝 항목까지 범위 일괄 선택 |
| **드래그 앤 드롭** | 파일 추가 및 페이지 순서 자유 이동 |

---

## 📄 라이선스 및 저작권

본 프로그램 및 소스 코드는 개인 업무 향상 및 쾌적한 비즈니스 활용을 위해 제작되었으며 자유로운 사용을 보장합니다.

---

<p align="center">
  <strong>© 2026 Seongwon Yun (L.I.)</strong><br>
  <em>Powered by Google Antigravity & AI Technology</em>
</p>
