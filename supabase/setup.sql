-- הגדרת מסד הנתונים לסנכרון של אפליקציית מעקב המשקל.
-- מדביקים את כל הקובץ ב-Supabase: SQL Editor ← New query ← Run.
-- אפשר להריץ שוב בלי נזק.

-- שורה אחת לכל משתמש, עם כל הנתונים שלו
create table if not exists public.user_data (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- כל משתמש רואה ומשנה רק את השורה שלו
alter table public.user_data enable row level security;

drop policy if exists "own row: select" on public.user_data;
drop policy if exists "own row: insert" on public.user_data;
drop policy if exists "own row: update" on public.user_data;
drop policy if exists "own row: delete" on public.user_data;

create policy "own row: select" on public.user_data
  for select to authenticated using (auth.uid() = user_id);
create policy "own row: insert" on public.user_data
  for insert to authenticated with check (auth.uid() = user_id);
create policy "own row: update" on public.user_data
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own row: delete" on public.user_data
  for delete to authenticated using (auth.uid() = user_id);

-- משתמשים שלא נכנסו לא מקבלים גישה בכלל
revoke all on public.user_data from anon;
grant select, insert, update, delete on public.user_data to authenticated;
