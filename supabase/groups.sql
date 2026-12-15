-- קבוצות ותחרות בין חברים.
-- מדביקים את כל הקובץ ב-Supabase: SQL Editor ← New query ← Run.
-- אפשר להריץ שוב בלי נזק. (צריך שהקובץ setup.sql כבר רץ קודם.)
--
-- מה משותף: רק כינוי, אימוג'י ומדדים באחוזים/דקות/ספירות (טבלת member_stats).
-- המשקל עצמו, האוכל וההערות נשארים בטבלת user_data, שרק המשתמש עצמו רואה.

-- ===== טבלאות =====
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  code text not null unique,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user_idx on public.group_members (user_id);

create table if not exists public.member_stats (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24),
  avatar text not null default '🙂' check (char_length(avatar) <= 16),
  stats jsonb not null default '{}'::jsonb check (pg_column_size(stats) < 4000),
  updated_at timestamptz not null default now()
);

-- ===== פונקציות עזר (עוקפות RLS בצורה מבוקרת, כדי למנוע לולאה בין המדיניות) =====
create or replace function public.is_group_member(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = gid and user_id = auth.uid());
$$;

create or replace function public.shares_group(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from group_members a
    join group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = other
  );
$$;

-- יצירת קבוצה: הקוד נוצר בשרת (8 תווים אקראיים), והיוצר מצטרף אוטומטית
create or replace function public.create_group(p_name text)
returns public.groups language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
  c text;
  b bytea;
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if coalesce(char_length(trim(p_name)), 0) = 0 then raise exception 'name required'; end if;
  if (select count(*) from group_members where user_id = auth.uid()) >= 10 then
    raise exception 'too many groups';
  end if;
  loop
    b := uuid_send(gen_random_uuid());
    c := '';
    for i in 0..7 loop
      c := c || substr(alphabet, 1 + (get_byte(b, case when i < 6 then i else i + 4 end) % 32), 1);
    end loop;
    exit when not exists (select 1 from groups where code = c);
  end loop;
  insert into groups (name, code, created_by) values (left(trim(p_name), 40), c, auth.uid()) returning * into g;
  insert into group_members (group_id, user_id) values (g.id, auth.uid());
  return g;
end;
$$;

-- הצטרפות עם קוד הזמנה
create or replace function public.join_group(p_code text)
returns public.groups language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into g from groups where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then raise exception 'code not found'; end if;
  if exists (select 1 from group_members where group_id = g.id and user_id = auth.uid()) then return g; end if;
  if (select count(*) from group_members where user_id = auth.uid()) >= 10 then raise exception 'too many groups'; end if;
  if (select count(*) from group_members where group_id = g.id) >= 50 then raise exception 'group full'; end if;
  insert into group_members (group_id, user_id) values (g.id, auth.uid());
  return g;
end;
$$;

revoke all on function public.create_group(text) from anon, public;
revoke all on function public.join_group(text) from anon, public;
grant execute on function public.create_group(text) to authenticated;
grant execute on function public.join_group(text) to authenticated;
grant execute on function public.is_group_member(uuid) to authenticated;
grant execute on function public.shares_group(uuid) to authenticated;

-- ===== הרשאות (RLS) =====
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.member_stats enable row level security;

drop policy if exists "groups: members read" on public.groups;
drop policy if exists "groups: creator update" on public.groups;
drop policy if exists "groups: creator delete" on public.groups;
create policy "groups: members read" on public.groups
  for select to authenticated using (public.is_group_member(id));
create policy "groups: creator update" on public.groups
  for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy "groups: creator delete" on public.groups
  for delete to authenticated using (created_by = auth.uid());

-- רואים את חברי הקבוצות שלך. יוצאים בעצמך, ויוצר הקבוצה יכול להסיר חברים.
-- הצטרפות רק דרך join_group / create_group (אין הרשאת insert ישירה).
drop policy if exists "members: read own groups" on public.group_members;
drop policy if exists "members: leave or remove" on public.group_members;
create policy "members: read own groups" on public.group_members
  for select to authenticated using (public.is_group_member(group_id));
create policy "members: leave or remove" on public.group_members
  for delete to authenticated using (
    user_id = auth.uid()
    or exists (select 1 from public.groups g where g.id = group_id and g.created_by = auth.uid())
  );

-- הסיכום של כל משתמש: הוא כותב רק את שלו, ורואים רק חברים מקבוצה משותפת
drop policy if exists "stats: read self or group mates" on public.member_stats;
drop policy if exists "stats: insert own" on public.member_stats;
drop policy if exists "stats: update own" on public.member_stats;
drop policy if exists "stats: delete own" on public.member_stats;
create policy "stats: read self or group mates" on public.member_stats
  for select to authenticated using (user_id = auth.uid() or public.shares_group(user_id));
create policy "stats: insert own" on public.member_stats
  for insert to authenticated with check (user_id = auth.uid());
create policy "stats: update own" on public.member_stats
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "stats: delete own" on public.member_stats
  for delete to authenticated using (user_id = auth.uid());

revoke all on public.groups, public.group_members, public.member_stats from anon, authenticated;
grant select, delete on public.groups to authenticated;
grant update (name) on public.groups to authenticated;  -- יוצר הקבוצה יכול לשנות רק את השם
grant select, delete on public.group_members to authenticated;
grant select, insert, update, delete on public.member_stats to authenticated;
