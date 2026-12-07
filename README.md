# 헤드헌팅 파트너 포털

| 주소 | 화면 | 접근 |
|---|---|---|
| `/` | 파트너용 공고 목록 | 누구나 (읽기 전용) |
| `/admin` | 공고 등록·수정·순서·공지·FAQ·메일 초안 | 관리자 로그인 |

- 데이터: Supabase `jobs`, `portal_settings` 테이블
- 이미지: Supabase Storage `job-posters` 버킷 (공개 읽기)
- 관리자: `portal_admins` 테이블의 이메일만 쓰기 가능 (RLS)

## 파일

```
index.html        파트너 페이지
admin.html        관리 페이지
config.js         Supabase URL · publishable 키
assets/           공통 스타일 · 목록 화면 · 관리 로직
supabase/schema.sql  테이블 · 권한 · 저장소 생성 SQL
vercel.json       /admin 주소, 보안 헤더
```

## 최초 설정 순서

1. **Supabase → SQL Editor** 에 `supabase/schema.sql` 전체를 붙여 넣고 Run
2. **Authentication → Users → Add user → Create new user**
   - 관리자 이메일마다 비밀번호 지정, **Auto Confirm User** 체크
   - 같은 이메일을 SQL Editor 에서 `portal_admins` 에도 추가 (아래 '관리자 추가 · 삭제')
3. **Authentication → Sign In / Providers** 에서 **Allow new users to sign up** 끄기
4. `config.js` 에 Project URL 과 publishable 키 입력
5. GitHub 저장소에 push → Vercel 에서 Import (Framework Preset: Other, Build Command 비움)
6. Supabase **Authentication → URL Configuration** 의 Site URL 에 Vercel 주소 입력
7. `https://<vercel 주소>/admin` 로그인 → **파일 가져오기** 로 기존 관리용 HTML 선택 → 공고·이미지 이관

## 관리자 추가 · 삭제

SQL Editor 에서 실행한 뒤, Authentication 에서 사용자도 함께 추가·삭제합니다.

```sql
insert into public.portal_admins (email) values ('new.person@ssts.co.kr');
delete from public.portal_admins where email = 'old.person@ssts.co.kr';
```

## 주의

- `config.js` 에는 publishable(anon) 키만 넣습니다. service_role / secret 키는 넣지 않습니다.
- 무료 플랜 Supabase 는 7일간 요청이 없으면 일시정지됩니다. 파트너 화면에 "공고를 불러오지 못했습니다"가 뜨면 대시보드에서 Resume 하세요.
- 두 사람이 같은 공고를 동시에 고치면 나중에 저장한 내용이 남습니다.
