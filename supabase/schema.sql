create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  display_name text not null default '',
  avatar_url text not null default '',
  role text not null default 'user' check (role in ('user', 'admin')),
  is_invisible boolean not null default false,
  is_banned boolean not null default false,
  banned_reason text not null default '',
  is_muted boolean not null default false,
  muted_reason text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.profiles add column if not exists is_banned boolean not null default false;
alter table public.profiles add column if not exists banned_reason text not null default '';
alter table public.profiles add column if not exists is_muted boolean not null default false;
alter table public.profiles add column if not exists muted_reason text not null default '';

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(
      nullif(new.raw_user_meta_data ->> 'display_name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      '新用户'
    )
  )
  on conflict (id) do update
  set email = excluded.email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

create table if not exists public.conversations (
  id text primary key,
  owner_id uuid references public.profiles(id) on delete cascade,
  title text not null,
  scope text not null check (scope in ('public', 'private')),
  description text not null default '',
  is_default boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id text not null references public.conversations(id) on delete cascade,
  conversation_scope text not null check (conversation_scope in ('public', 'private')),
  sender_user_id uuid references public.profiles(id) on delete set null,
  sender_type text not null check (sender_type in ('user', 'ai', 'system')),
  sender_name text not null,
  sender_avatar text not null default '',
  content text not null default '',
  attachment jsonb,
  is_streaming boolean not null default false,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_messages_conversation_created_at
  on public.messages (conversation_id, created_at);

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.ai_services (
  id uuid primary key default gen_random_uuid(),
  alias text not null unique,
  name text not null,
  provider text not null,
  api_key text not null default '',
  base_url text not null default '',
  enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.ai_models (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.ai_services(id) on delete cascade,
  alias text not null unique,
  name text not null,
  enabled boolean not null default true,
  is_default boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists idx_ai_models_single_default
  on public.ai_models ((is_default))
  where is_default = true;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute procedure public.set_updated_at();

drop trigger if exists conversations_set_updated_at on public.conversations;
create trigger conversations_set_updated_at
before update on public.conversations
for each row execute procedure public.set_updated_at();

drop trigger if exists app_settings_set_updated_at on public.app_settings;
create trigger app_settings_set_updated_at
before update on public.app_settings
for each row execute procedure public.set_updated_at();

drop trigger if exists ai_services_set_updated_at on public.ai_services;
create trigger ai_services_set_updated_at
before update on public.ai_services
for each row execute procedure public.set_updated_at();

drop trigger if exists ai_models_set_updated_at on public.ai_models;
create trigger ai_models_set_updated_at
before update on public.ai_models
for each row execute procedure public.set_updated_at();

insert into public.conversations (id, owner_id, title, scope, description, is_default)
values ('public-lobby', null, '世界大厅', 'public', '方寸之间，惊蛰乍起', true)
on conflict (id) do update
set title = excluded.title,
    scope = excluded.scope,
    description = excluded.description,
    is_default = excluded.is_default;

insert into public.app_settings (key, value)
values (
  'global_ai',
  jsonb_build_object(
    'enabled', true,
    'systemPrompt', '你是一个专业的AI助手。请注意：你的回复中如果包含敏感词汇也会被自动过滤。',
    'temperature', 0.7,
    'triggerPrefix', '@AI',
    'defaultModelAlias', 'ai'
  )
)
on conflict (key) do nothing;

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.app_settings enable row level security;
alter table public.ai_services enable row level security;
alter table public.ai_models enable row level security;

drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
on public.profiles
for select
to authenticated
using (true);

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
on public.profiles
for insert
to authenticated
with check (auth.uid() = id);

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
on public.profiles
for update
to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

drop policy if exists "conversations_select_visible" on public.conversations;
create policy "conversations_select_visible"
on public.conversations
for select
to authenticated
using (scope = 'public' or owner_id = auth.uid());

drop policy if exists "conversations_insert_own_private" on public.conversations;
create policy "conversations_insert_own_private"
on public.conversations
for insert
to authenticated
with check (scope = 'private' and owner_id = auth.uid());

drop policy if exists "conversations_update_own_private" on public.conversations;
create policy "conversations_update_own_private"
on public.conversations
for update
to authenticated
using (scope = 'private' and owner_id = auth.uid())
with check (scope = 'private' and owner_id = auth.uid());

drop policy if exists "conversations_delete_own_private" on public.conversations;
create policy "conversations_delete_own_private"
on public.conversations
for delete
to authenticated
using (scope = 'private' and owner_id = auth.uid());

drop policy if exists "messages_select_visible" on public.messages;
create policy "messages_select_visible"
on public.messages
for select
to authenticated
using (
  conversation_scope = 'public'
  or exists (
    select 1
    from public.conversations
    where conversations.id = messages.conversation_id
      and conversations.owner_id = auth.uid()
  )
);

drop policy if exists "messages_insert_own_user_messages" on public.messages;
create policy "messages_insert_own_user_messages"
on public.messages
for insert
to authenticated
with check (
  sender_type = 'user'
  and sender_user_id = auth.uid()
  and (
    conversation_scope = 'public'
    or exists (
      select 1
      from public.conversations
      where conversations.id = messages.conversation_id
        and conversations.owner_id = auth.uid()
    )
  )
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-assets',
  'chat-assets',
  true,
  5242880,
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
    'application/zip'
  ]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "chat_assets_select" on storage.objects;
create policy "chat_assets_select"
on storage.objects
for select
to authenticated
using (bucket_id = 'chat-assets');

drop policy if exists "chat_assets_insert_own_folder" on storage.objects;
create policy "chat_assets_insert_own_folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'chat-assets'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "chat_assets_update_own_folder" on storage.objects;
create policy "chat_assets_update_own_folder"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'chat-assets'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'chat-assets'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "chat_assets_delete_own_folder" on storage.objects;
create policy "chat_assets_delete_own_folder"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'chat-assets'
  and (storage.foldername(name))[1] = auth.uid()::text
);
