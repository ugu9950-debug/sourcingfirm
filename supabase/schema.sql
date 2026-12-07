-- =============================================================
-- 헤드헌팅 파트너 포털 — Supabase 스키마
-- Supabase 대시보드 → SQL Editor 에 전체를 붙여 넣고 Run 하세요.
-- 여러 번 실행해도 안전하도록 작성했습니다.
-- =============================================================

-- 1) 관리자 목록 ------------------------------------------------
create table if not exists public.portal_admins (
  email text primary key check (email = lower(email))
);
alter table public.portal_admins enable row level security;
-- 정책을 만들지 않으므로 브라우저에서는 이 표를 읽거나 바꿀 수 없습니다.

-- 관리자 이메일은 저장소에 남기지 않습니다. SQL Editor 에서 직접 추가하세요.
-- insert into public.portal_admins (email) values ('name@company.co.kr') on conflict do nothing;

create or replace function public.is_portal_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.portal_admins
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_portal_admin() from public, anon;
grant execute on function public.is_portal_admin() to authenticated;

-- 2) 포털 설정 (1행) ------------------------------------------------
create table if not exists public.portal_settings (
  id smallint primary key default 1 check (id = 1),
  portal_title text not null default '헤드헌팅 채용 공고',
  greeting text not null default '포지션별 업무와 자격요건을 확인하시고, 해당 역할에 잘 맞는 인재를 추천해 주시면 감사하겠습니다.',
  notice text not null default '',
  faq jsonb not null default '[]'::jsonb check (jsonb_typeof(faq) = 'array'),
  updated_on date not null default ((now() at time zone 'Asia/Seoul')::date)
);
insert into public.portal_settings (id) values (1) on conflict do nothing;

-- 3) 공고 ------------------------------------------------
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  sort_order integer not null default 0,
  title text not null check (length(btrim(title)) > 0),
  state text not null default '일시중단' check (state in ('추천 가능', '일시중단', '마감')),
  url text not null default '' check (url = '' or url ~ '^https://'),
  image_path text,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jobs_sort_order_idx on public.jobs (sort_order, created_at);

-- 공고 수정 시각
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;
drop trigger if exists jobs_touch_updated_at on public.jobs;
create trigger jobs_touch_updated_at before update on public.jobs
  for each row execute function public.touch_updated_at();

-- 공고나 설정이 바뀌면 '최근 업데이트' 날짜(한국 시간)를 갱신
create or replace function public.bump_portal_date()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'portal_settings' then
    new.updated_on = (now() at time zone 'Asia/Seoul')::date;
    return new;
  end if;
  update public.portal_settings
     set updated_on = (now() at time zone 'Asia/Seoul')::date
   where id = 1;
  return null;
end $$;
drop trigger if exists portal_settings_bump_date on public.portal_settings;
create trigger portal_settings_bump_date before update on public.portal_settings
  for each row execute function public.bump_portal_date();
drop trigger if exists jobs_bump_date on public.jobs;
create trigger jobs_bump_date after insert or update or delete on public.jobs
  for each statement execute function public.bump_portal_date();

-- 공고 순서 변경 (한 번에 저장)
create or replace function public.reorder_jobs(ids uuid[])
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not public.is_portal_admin() then
    raise exception '관리 권한이 없습니다.' using errcode = '42501';
  end if;
  update public.jobs j
     set sort_order = o.ord
    from unnest(ids) with ordinality as o(id, ord)
   where j.id = o.id;
end $$;
revoke all on function public.reorder_jobs(uuid[]) from public, anon;
grant execute on function public.reorder_jobs(uuid[]) to authenticated;

-- 4) 권한(RLS): 누구나 읽기, 관리자만 쓰기 -------------------------
alter table public.jobs enable row level security;
alter table public.portal_settings enable row level security;

grant select on public.jobs, public.portal_settings to anon, authenticated;
grant insert, update, delete on public.jobs to authenticated;
grant update on public.portal_settings to authenticated;

drop policy if exists "jobs_read_all" on public.jobs;
create policy "jobs_read_all" on public.jobs
  for select to anon, authenticated using (true);
drop policy if exists "jobs_admin_insert" on public.jobs;
create policy "jobs_admin_insert" on public.jobs
  for insert to authenticated with check (public.is_portal_admin());
drop policy if exists "jobs_admin_update" on public.jobs;
create policy "jobs_admin_update" on public.jobs
  for update to authenticated using (public.is_portal_admin()) with check (public.is_portal_admin());
drop policy if exists "jobs_admin_delete" on public.jobs;
create policy "jobs_admin_delete" on public.jobs
  for delete to authenticated using (public.is_portal_admin());

drop policy if exists "settings_read_all" on public.portal_settings;
create policy "settings_read_all" on public.portal_settings
  for select to anon, authenticated using (true);
drop policy if exists "settings_admin_update" on public.portal_settings;
create policy "settings_admin_update" on public.portal_settings
  for update to authenticated using (public.is_portal_admin()) with check (public.is_portal_admin());

-- 5) 공고 이미지 저장소 (공개 읽기, 관리자만 업로드·삭제) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('job-posters', 'job-posters', true, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "posters_admin_select" on storage.objects;
create policy "posters_admin_select" on storage.objects
  for select to authenticated using (bucket_id = 'job-posters' and public.is_portal_admin());
drop policy if exists "posters_admin_insert" on storage.objects;
create policy "posters_admin_insert" on storage.objects
  for insert to authenticated with check (bucket_id = 'job-posters' and public.is_portal_admin());
drop policy if exists "posters_admin_update" on storage.objects;
create policy "posters_admin_update" on storage.objects
  for update to authenticated using (bucket_id = 'job-posters' and public.is_portal_admin());
drop policy if exists "posters_admin_delete" on storage.objects;
create policy "posters_admin_delete" on storage.objects
  for delete to authenticated using (bucket_id = 'job-posters' and public.is_portal_admin());
