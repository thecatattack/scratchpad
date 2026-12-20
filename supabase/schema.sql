-- Scratchpad (FRC Team #451 Cat Attack) Supabase Schema
-- Run this entire script once in your Supabase Dashboard -> SQL Editor.

-- 1. Helper function: verify authenticated user has a confirmed email
create or replace function public.is_verified_user()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = auth.uid()
      and (
        u.email_confirmed_at is not null
        or u.confirmed_at is not null
        or lower(coalesce(u.raw_user_meta_data ->> 'email_verified', '')) = 'true'
      )
  );
$$;

-- 1b. Remove legacy pre-auth passkey hash RPC (all passkeys are now verified server-side)
drop function if exists public.get_team_passkey_hash();

-- 2. Admins registry
create table if not exists public.admins (
  uid uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  created_at timestamptz not null default now()
);

-- 3. Global workspace settings ('machines', 'catalog', 'webhook')
create table if not exists public.settings (
  id text primary key,
  team_code text not null default 'FRC451',
  data jsonb not null default '{}'::jsonb,
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

-- Remove legacy client-exposed passkeys and admin_vault rows if present
delete from public.settings where id in ('passkeys', 'admin_vault');

-- 4. Storage usage ledger ('usage')
create table if not exists public.storage_meta (
  id text primary key default 'usage',
  team_code text not null default 'FRC451',
  total_bytes_used bigint not null default 0 check (total_bytes_used >= 0),
  file_count integer not null default 0 check (file_count >= 0),
  monthly_uploads_count integer not null default 0 check (monthly_uploads_count >= 0),
  month_key text not null default '',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

-- 5. Projects
create table if not exists public.projects (
  id text primary key,
  team_code text not null default 'FRC451',
  name text not null,
  description text not null default '',
  main_bom_name text not null default 'Main BOM',
  main_bom_number text not null default '',
  main_bom_description text not null default '',
  main_bom_drawing_pdfs jsonb not null default '[]'::jsonb,
  cover_image_url text not null default '',
  editor_password text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_projects_team_code on public.projects (team_code);

-- 6. Subassemblies (supports nested parent_subassembly_id)
create table if not exists public.subassemblies (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  team_code text not null default 'FRC451',
  name text not null,
  assembly_number text not null default '',
  parent_subassembly_id text not null default '',
  description text not null default '',
  drawing_pdfs jsonb not null default '[]'::jsonb,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subassemblies_project_id on public.subassemblies (project_id);

-- 7. Parts (belongs to a project and either 'main_bom' or a subassembly id)
create table if not exists public.parts (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  subassembly_id text not null,
  team_code text not null default 'FRC451',
  name text not null,
  part_number text not null,
  revision text not null default '',
  quantity integer not null default 1 check (quantity >= 0),
  type text not null default 'Custom',
  source text not null default 'In-House',
  vendor text not null default '',
  manufacturer text not null default '',
  costs_money boolean not null default false,
  machines jsonb not null default '[]'::jsonb,
  material_category text not null default '',
  material_name text not null default '',
  stock_shape text not null default '',
  dimensions jsonb not null default '{}'::jsonb,
  picture_url text not null default '',
  drawing_pdf jsonb,
  drawing_pdfs jsonb not null default '[]'::jsonb,
  attached_files jsonb not null default '[]'::jsonb,
  identical_group_id text not null default '',
  notes text not null default '',
  status text not null default 'Not Started',
  priority text not null default 'Regular Priority',
  assigned_machinist text not null default '',
  vendor_link text not null default '',
  price numeric(12, 2),
  spares_requested integer not null default 0 check (spares_requested >= 0),
  spares_count integer not null default 0 check (spares_count >= 0),
  total_machined integer not null default 0 check (total_machined >= 0),
  total_ordered integer not null default 0 check (total_ordered >= 0),
  machines_used jsonb not null default '[]'::jsonb,
  machining_notes text not null default '',
  sort_order integer not null default 0,
  created_by text not null default '',
  created_by_name text not null default '',
  updated_by text not null default '',
  updated_by_name text not null default '',
  requested_by text not null default '',
  requested_by_name text not null default '',
  requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.parts
  add column if not exists sort_order integer not null default 0;

create index if not exists idx_parts_project_sub on public.parts (project_id, subassembly_id);

-- 8. Per-user preferences
create table if not exists public.user_preferences (
  uid uuid primary key references auth.users(id) on delete cascade,
  dark_mode boolean not null default true,
  default_workspace_view text not null default 'table',
  default_queue_view text not null default 'cards',
  default_project_tab text not null default 'bom',
  default_landing_mode text not null default 'modes',
  default_part_pathway text not null default 'In-House',
  default_part_priority text not null default 'Regular Priority',
  updated_at timestamptz not null default now()
);

-- 9. Per-user & team-wide activity log
create table if not exists public.user_activity (
  id text primary key,
  uid uuid not null references auth.users(id) on delete cascade,
  actor_name text not null default '',
  action text not null,
  target_type text not null,
  target_id text not null default '',
  target_name text not null default '',
  project_id text not null default '',
  project_name text not null default '',
  summary text not null default '',
  created_at timestamptz not null default now()
);

alter table public.user_activity
  add column if not exists actor_name text not null default '';

create index if not exists idx_user_activity_uid_created on public.user_activity (uid, created_at desc);
create index if not exists idx_user_activity_created on public.user_activity (created_at desc);

-- 10. Atomic storage ledger RPC functions
create or replace function public.record_team_storage_upload(
  p_bytes bigint,
  p_month_key text,
  p_max_bytes bigint default 1073741824
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_verified_user() then
    raise exception 'Verified account required';
  end if;

  insert into public.storage_meta (
    id,
    team_code,
    total_bytes_used,
    file_count,
    monthly_uploads_count,
    month_key,
    updated_by,
    updated_at
  )
  values (
    'usage',
    'FRC451',
    least(greatest(0, p_bytes), p_max_bytes),
    1,
    1,
    p_month_key,
    coalesce(auth.uid()::text, ''),
    now()
  )
  on conflict (id) do update set
    total_bytes_used = least(
      greatest(0, public.storage_meta.total_bytes_used + greatest(0, p_bytes)),
      p_max_bytes
    ),
    file_count = greatest(0, public.storage_meta.file_count + 1),
    monthly_uploads_count = case
      when public.storage_meta.month_key = p_month_key
        then public.storage_meta.monthly_uploads_count + 1
      else 1
    end,
    month_key = p_month_key,
    updated_by = coalesce(auth.uid()::text, ''),
    updated_at = now();
end;
$$;

create or replace function public.record_team_storage_deletion(
  p_bytes bigint,
  p_month_key text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_verified_user() then
    return;
  end if;

  update public.storage_meta
  set
    total_bytes_used = greatest(0, total_bytes_used - greatest(0, p_bytes)),
    file_count = greatest(0, file_count - 1),
    monthly_uploads_count = case
      when month_key = p_month_key then monthly_uploads_count
      else 0
    end,
    month_key = p_month_key,
    updated_by = coalesce(auth.uid()::text, ''),
    updated_at = now()
  where id = 'usage';
end;
$$;

-- 11. Enable Row Level Security (RLS)
alter table public.admins enable row level security;
alter table public.settings enable row level security;
alter table public.storage_meta enable row level security;
alter table public.projects enable row level security;
alter table public.subassemblies enable row level security;
alter table public.parts enable row level security;
alter table public.user_preferences enable row level security;
alter table public.user_activity enable row level security;

-- Admins policies
drop policy if exists "admins_select_self" on public.admins;
create policy "admins_select_self"
  on public.admins for select
  using (auth.uid() = uid);

-- Settings policies (verified team members, scoped to valid settings keys)
drop policy if exists "settings_verified_all" on public.settings;
create policy "settings_verified_all"
  on public.settings for all
  using (
    public.is_verified_user()
    and team_code = 'FRC451'
    and id in ('machines', 'catalog', 'webhook')
  )
  with check (
    public.is_verified_user()
    and team_code = 'FRC451'
    and id in ('machines', 'catalog', 'webhook')
  );

-- Storage meta policies (verified team members, scoped to 'usage' ledger)
drop policy if exists "storage_meta_verified_all" on public.storage_meta;
create policy "storage_meta_verified_all"
  on public.storage_meta for all
  using (public.is_verified_user() and team_code = 'FRC451' and id = 'usage')
  with check (public.is_verified_user() and team_code = 'FRC451' and id = 'usage');

-- Projects policies (verified team members)
drop policy if exists "projects_verified_all" on public.projects;
create policy "projects_verified_all"
  on public.projects for all
  using (public.is_verified_user() and team_code = 'FRC451')
  with check (public.is_verified_user() and team_code = 'FRC451');

-- Subassemblies policies (verified team members)
drop policy if exists "subassemblies_verified_all" on public.subassemblies;
create policy "subassemblies_verified_all"
  on public.subassemblies for all
  using (public.is_verified_user() and team_code = 'FRC451')
  with check (public.is_verified_user() and team_code = 'FRC451');

-- Parts policies (verified team members)
drop policy if exists "parts_verified_all" on public.parts;
create policy "parts_verified_all"
  on public.parts for all
  using (public.is_verified_user() and team_code = 'FRC451')
  with check (public.is_verified_user() and team_code = 'FRC451');

-- User preferences policies (strictly per-user)
drop policy if exists "user_preferences_owner_all" on public.user_preferences;
create policy "user_preferences_owner_all"
  on public.user_preferences for all
  using (auth.uid() = uid and public.is_verified_user())
  with check (auth.uid() = uid and public.is_verified_user());

-- User activity policies (readable by verified team for Admin Console; insert/delete strictly per-user; no UPDATE policy so logs are immutable)
drop policy if exists "user_activity_owner_all" on public.user_activity;
drop policy if exists "user_activity_verified_select" on public.user_activity;
drop policy if exists "user_activity_owner_insert" on public.user_activity;
drop policy if exists "user_activity_owner_delete" on public.user_activity;
create policy "user_activity_verified_select"
  on public.user_activity for select
  using (public.is_verified_user());
create policy "user_activity_owner_insert"
  on public.user_activity for insert
  with check (auth.uid() = uid and public.is_verified_user());
create policy "user_activity_owner_delete"
  on public.user_activity for delete
  using (auth.uid() = uid and public.is_verified_user());

-- 12. Realtime replication setup
alter table public.projects replica identity full;
alter table public.subassemblies replica identity full;
alter table public.parts replica identity full;
alter table public.settings replica identity full;
alter table public.storage_meta replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.projects;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.subassemblies;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.parts;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.settings;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.storage_meta;
exception when duplicate_object then null;
end $$;

-- 13. Private storage bucket and verified-only policies for team CAD files, drawings, and images
insert into storage.buckets (id, name, public)
values ('team-files', 'team-files', false)
on conflict (id) do update set public = false;

drop policy if exists "team_files_public_read" on storage.objects;
drop policy if exists "team_files_verified_read" on storage.objects;
create policy "team_files_verified_read"
  on storage.objects for select
  using (bucket_id = 'team-files' and public.is_verified_user());

drop policy if exists "team_files_verified_insert" on storage.objects;
create policy "team_files_verified_insert"
  on storage.objects for insert
  with check (bucket_id = 'team-files' and public.is_verified_user());

drop policy if exists "team_files_verified_update" on storage.objects;
create policy "team_files_verified_update"
  on storage.objects for update
  using (bucket_id = 'team-files' and public.is_verified_user())
  with check (bucket_id = 'team-files' and public.is_verified_user());

drop policy if exists "team_files_verified_delete" on storage.objects;
create policy "team_files_verified_delete"
  on storage.objects for delete
  using (bucket_id = 'team-files' and public.is_verified_user());

-- 14. Explicit privilege lockdown: revoke anon/public access, grant only to authenticated
revoke all on table
  public.admins,
  public.settings,
  public.storage_meta,
  public.projects,
  public.subassemblies,
  public.parts,
  public.user_preferences,
  public.user_activity
  from public, anon;

revoke all on function public.is_verified_user() from public, anon;
revoke all on function public.record_team_storage_upload(bigint, text, bigint) from public, anon;
revoke all on function public.record_team_storage_deletion(bigint, text) from public, anon;

grant usage on schema public to authenticated;
grant select on public.admins to authenticated;
grant select, insert, update, delete on
  public.settings,
  public.storage_meta,
  public.projects,
  public.subassemblies,
  public.parts,
  public.user_preferences,
  public.user_activity
  to authenticated;
grant execute on function public.is_verified_user() to authenticated;
grant execute on function public.record_team_storage_upload(bigint, text, bigint) to authenticated;
grant execute on function public.record_team_storage_deletion(bigint, text) to authenticated;
