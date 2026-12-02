# teachers-project

교사를 위한 서비스 모음 **교무실 서랍**([teacher.me.kr](https://teacher.me.kr))의 화면과 생기부 도우미 서비스 저장소입니다. 하나의 교사 인증으로 여러 서비스를 이어 쓰도록 만들었습니다.

| 폴더 | 내용 | 주소 |
| --- | --- | --- |
| `landing/` | 랜딩, 로그인·가입, 교사 인증, 익명 게시판 화면, 관리자 화면, 약관·처리방침 | teacher.me.kr |
| `record-helper/` | 생기부 문장 다듬기 프런트엔드 (React + Vite) | record.teacher.me.kr |
| `record-api/` | 생기부 도우미 백엔드 (Spring Boot, Cloud Run) | `/api/saenggibu/**` |

게시판의 서버(Cloud Functions, 보안 규칙)는 별도 저장소 [`teachers-board`](https://github.com/Teachers-Project/teachers-board)에 있습니다. 클래스벨(퀴즈 게임)과 온도(상담)는 따로 운영합니다.

## 목차

1. [소개](#1-소개)
2. [주요 기능](#2-주요-기능)
3. [설계 원칙](#3-설계-원칙)
4. [기술 스택](#4-기술-스택)
5. [시스템 구조](#5-시스템-구조)
6. [데이터와 보안](#6-데이터와-보안)
7. [폴더 구조](#7-폴더-구조)
8. [시작하기](#8-시작하기)
9. [배포](#9-배포)
10. [개발 과정과 규칙](#10-개발-과정과-규칙)
11. [개선 계획](#11-개선-계획)
12. [라이선스·문의](#12-라이선스문의)

## 1. 소개

교사에게 필요한 도구가 여러 곳에 흩어져 있고, 생기부 문장을 쓰는 부담은 크지만 학생 정보를 외부 AI에 넣기는 어렵습니다. 이 저장소는 두 가지를 다룹니다.

- **교무실 서랍(landing)**: 서비스 소개와 로그인, 교사 인증, 게시판·관리자 화면을 제공하는 입구
- **생기부 도우미**: 교사가 직접 쓴 문장을 다듬기만 하는 도구. 학생 정보는 받지 않고, 새 문장을 지어내지 않습니다.

## 2. 주요 기능

**교무실 서랍 (`landing/`)**
- 구글 로그인과 교육청 메일 기반 교사 인증 (서버 처리는 `teachers-board`)
- 익명 게시판: 글, 답변, 신고, 공지
- 관리자 페이지: 신고 처리, 공지, 회원 관리(목록·검색, 인증 연장·해제, 계정 삭제)
- 회원 탈퇴, 이용약관, 개인정보 처리 안내
- 공유 미리보기(Open Graph) 이미지와 설명

**생기부 도우미 (`record-helper/`, `record-api/`)**
- 문장 다듬기: 어휘·어미·맞춤법 정리, 원문과 수정본을 나란히 비교, 교사가 고른 경우에만 입력란에 반영
- 맞춤법·띄어쓰기 검사
- NEIS 기준 바이트 계산(한글 3, 영문·숫자 1, 엔터 1)과 영역별 글자 수 확인
- 학생 식별 정보 차단(이름, 학번, 학교명, 주민번호, 전화번호가 감지되면 AI로 보내지 않음)
- 하루 사용 횟수 제한과 남은 횟수 표시
- 자동 저장과 NEIS 연동은 하지 않습니다.

## 3. 설계 원칙

- **다듬기만 한다**: 교사의 문장에 없는 사실, 결과·실적 단어, 숫자를 AI가 더하지 못하게 지침을 주고, 서버에서 한 번 더 확인해 걸러냅니다.
- **학생 정보는 받지 않는다**: 화면과 서버 양쪽에서 식별 정보를 검사합니다.
- **교사 인증이 관문**: 생기부 API는 교사 인증이 끝났거나 관리자인 로그인 사용자만 쓸 수 있습니다.
- **비용과 남용 방지**: 사용자별 하루 횟수 제한으로 외부 AI 비용을 보호합니다.
- **키는 저장소 밖에**: AI 키는 Secret Manager에만 두고 환경변수로 주입합니다.

## 4. 기술 스택

| 구분 | 사용 기술 |
| --- | --- |
| 랜딩 | 정적 HTML·CSS·JavaScript, Firebase JS SDK 11.6.0 (CDN) |
| 생기부 화면 | React 18, Vite 5 |
| 생기부 API | Java 21, Spring Boot 3.3.5, Spring Security OAuth2 JOSE (JWT 검증) |
| AI | Anthropic Messages API (기본 모델 `claude-haiku-5-5`, 환경변수로 변경) |
| 인증 | Firebase Authentication, 커스텀 클레임 `teacherUntil`, `admin` |
| 호스팅·배포 | Firebase Hosting, Cloud Run (서울 `asia-northeast3`), Secret Manager |
| 테스트 | Node 내장 테스트 러너(화면 규칙), JUnit(API) |

## 5. 시스템 구조

```mermaid
flowchart LR
  U[교사 브라우저] --> H1[Firebase Hosting<br/>teacher.me.kr<br/>landing]
  U --> H2[Firebase Hosting<br/>record.teacher.me.kr<br/>record-helper]
  H2 -->|/api/** 리라이트| R[Cloud Run<br/>record-api]
  R -->|JWT 검증| A[Firebase Auth 공개키]
  R -->|문장 다듬기| AI[Anthropic API]
  R -.->|키 주입| S[Secret Manager]
  H1 -->|로그인·게시판| B[Firebase<br/>teachers-board]
```

생기부 요청 흐름은 다음과 같습니다.

1. 화면이 입력을 검사합니다(바이트, 글자 수, 학생 식별 정보, 기재 금지 표현).
2. 통과하면 같은 도메인의 `/api/saenggibu/polish`로 요청합니다. Hosting이 이 경로를 Cloud Run으로 넘겨서 CORS 설정이 필요 없습니다.
3. API는 로그인 토큰(JWT)을 검증하고, 교사 인증 또는 관리자 여부와 하루 사용 횟수를 확인합니다.
4. 서버가 학생 정보를 다시 검사하고, 허용된 영역인지 확인한 뒤 AI에 요청합니다.
5. 결과에 원문에 없는 사실이 더해졌는지 확인하고, 문제가 없으면 수정본을 돌려줍니다.

## 6. 데이터와 보안

- **저장하지 않습니다**: 생기부 도우미는 입력한 문장을 서버에 저장하지 않고, 학생 정보를 받지 않습니다.
- **접근 제어**: Spring이 Firebase 토큰을 공개키(JWK)로 직접 검증합니다. `teacherUntil`이 현재보다 크거나 `admin`이면 통과합니다. 인증이 만료되면 API가 거절합니다.
- **하루 횟수 제한**: 사용자 한 명당 다듬기 하루 30회, 맞춤법 검사 하루 60회(기본값, 환경변수로 변경). 하루는 서울 시간 기준으로 바뀝니다. 제한은 인스턴스 단위로 계산됩니다.
- **AI 미설정 시**: API 키가 없으면 다듬기는 503을 돌려줍니다.
- **관리자 접근**: 관리자 계정은 횟수 제한과 인증 만료에 관계없이 쓸 수 있습니다. 관리자 권한은 이미 발급된 토큰에서 최대 1시간 뒤에 해제가 반영될 수 있습니다.
- **개인정보**: 랜딩의 처리방침(`landing/privacy.html`)과 약관(`terms.html`)에 수집 항목, 보관 기간, 탈퇴 시 삭제 범위를 적어 두었습니다.

주요 API

| 경로 | 설명 |
| --- | --- |
| `POST /api/saenggibu/polish` | 문장 다듬기. 요청 `{ field, text }`, 응답 `{ revised }` |
| `POST /api/saenggibu/spellcheck` | 맞춤법·띄어쓰기 검사 |
| `GET /api/saenggibu/usage` | 오늘 남은 사용 횟수 |

## 7. 폴더 구조

```
teachers-project/
├─ landing/                  # teacher.me.kr (Firebase Hosting 사이트 teacher-me-kr)
│  ├─ index.html             # 랜딩
│  ├─ login.html, signup.html, logout.html, withdraw.html
│  ├─ board.html / board.js  # 익명 게시판 화면
│  ├─ admin.html / admin.js  # 관리자 화면
│  ├─ account.js             # 로그인·교사 인증·계정 공통 로직
│  ├─ privacy.html, terms.html
│  └─ mark/                  # 심볼 마크, 공유 미리보기 이미지
├─ record-helper/            # record.teacher.me.kr
│  ├─ src/App.jsx            # 입력 → 검사 → 다듬기 → 비교 화면
│  ├─ src/api.js, auth.js    # API 호출, 로그인·인증 확인
│  ├─ src/rules/             # 바이트 계산, 글자 수 상한, 금지 표현·식별 정보 검사
│  └─ firebase.json          # Hosting 설정, /api/** → Cloud Run
└─ record-api/               # Spring Boot
   ├─ Dockerfile
   └─ src/main/java/kr/teachers/record/
      ├─ auth/               # 토큰 검증 필터, 교사 접근 판정, 하루 횟수 제한, 사용량 API
      └─ saenggibu/          # 다듬기, 맞춤법 검사, 학생 정보 검사, AI 클라이언트
```

## 8. 시작하기

**필요한 것**: Node.js, Java 21, Maven, Firebase CLI, gcloud

**생기부 화면 (`record-helper/`)**
```bash
cd record-helper
npm install
npm run dev      # /api 는 localhost:8080 으로 프록시
npm test         # 바이트·검사 규칙 테스트
npm run build
```

**생기부 API (`record-api/`)**
```bash
cd record-api
mvn test
mvn spring-boot:run
```

주요 환경변수 (비밀 값은 저장소나 채팅에 남기지 마세요)

| 이름 | 설명 | 기본값 |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | AI 호출 키. 없으면 다듬기는 503 | 없음 |
| `SAENGGIBU_AI_MODEL` | 사용할 모델 | `claude-haiku-5-5` |
| `SAENGGIBU_AUTH_ENABLED` | 교사 인증 확인. 로컬 개발에서만 `false` | `true` |
| `FIREBASE_PROJECT_ID` | 토큰을 검증할 Firebase 프로젝트 | `goldenbellteacher` |
| `SAENGGIBU_POLISH_PER_DAY` | 다듬기 하루 횟수 | `30` |
| `SAENGGIBU_SPELLCHECK_PER_DAY` | 맞춤법 검사 하루 횟수 | `60` |

**랜딩 (`landing/`)**: 빌드 없이 정적 파일을 서비스합니다. 로컬에서는 Firebase 에뮬레이터를 연결해 확인할 수 있습니다.

## 9. 배포

Firebase 프로젝트는 `goldenbellteacher`입니다.

**랜딩**
```bash
cd landing
firebase deploy --only hosting --project goldenbellteacher
```

**생기부 API (Cloud Run)**
```bash
cd record-api
mvn test
gcloud run deploy record-api --source . --region asia-northeast3 --project goldenbellteacher
```
AI 키는 Secret Manager에 두고 `--update-secrets`로 환경변수에 연결합니다.

**생기부 화면**
```bash
cd record-helper
npm run build
firebase deploy --only hosting --project goldenbellteacher
```

- `record-helper/firebase.json`의 `/api/**` 리라이트는 Cloud Run 서비스 이름 `record-api`와 리전 `asia-northeast3`를 가리킵니다.
- 커스텀 도메인은 DNS CNAME으로 Hosting 사이트에 연결합니다.
- 게시판 서버와 보안 규칙 배포는 `teachers-board` 저장소를 참고하세요.

## 10. 개발 과정과 규칙

- 기본 브랜치는 `develop`이고, 기능마다 브랜치를 만들어 Pull Request로 합칩니다.
- 브랜치 이름: `feature/…`, `chore/…`
- 커밋 메시지: `feat: …`, `chore: …` (한글 한 줄 요약)
- 규칙 검사, 학생 정보 차단, 접근 판정처럼 중요한 로직은 단위 테스트로 고정합니다.
- 기능이 바뀌면 약관과 개인정보 처리방침도 함께 고칩니다.

## 11. 개선 계획

- 하루 사용 횟수를 인스턴스가 아니라 저장소 기준으로 계산
- 교육청별 설정, 초등·고등학교 규칙 반영
- 영역별 글자 수 상한과 기재 금지 표현 목록을 기재요령 원문과 대조
- 종합지원센터 문의를 통한 AI 윤문 도구 운영 기준 확인

## 12. 라이선스·문의

라이선스는 아직 정하지 않았습니다. 버그와 제안은 이 저장소의 Issues에 남겨 주세요.
