-- Hyper-Threads — Complete Idempotent Supabase Schema
-- Run this once in your Supabase SQL Editor (Project -> SQL Editor -> New query).
--
-- Security model:
--   Row-Level Security (RLS) is enabled on both tables with NO public anon/authenticated policies.
--   All reads and writes go through your Next.js API routes using SUPABASE_SERVICE_ROLE_KEY,
--   and your Grok Bot writes replies directly using the service role key.

create extension if not exists pgcrypto;

-- 1. Parallel Focus threads (one column per workstream)
create table if not exists public.ht_focus_threads (
  id uuid primary key default gen_random_uuid(),
  number integer not null unique,
  title text not null,
  branch text not null default '',
  status text not null default 'idle'
    check (status in ('idle', 'working', 'ready', 'needs_decision', 'merged')),
  preview_url text,
  agent_url text,
  commit_sha text,
  files_changed integer,
  has_unread_pulse boolean not null default false,
  archived boolean not null default false,
  last_viewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.ht_focus_threads
  add column if not exists last_viewed_at timestamptz;

alter table public.ht_focus_threads
  add column if not exists agent_url text;

alter table public.ht_focus_threads
  add column if not exists build_running boolean not null default false;

alter table public.ht_focus_threads
  add column if not exists build_started_at timestamptz;

alter table public.ht_focus_threads
  add column if not exists bot_working_until timestamptz;

alter table public.ht_focus_threads
  add column if not exists bot_working_note text;

-- Bot display profile. The bot writes its own name and avatar path.
create table if not exists public.ht_bot_profile (
  id smallint primary key default 1 check (id = 1),
  bot_name text,
  avatar_path text,
  updated_at timestamptz default now()
);

create index if not exists ht_focus_threads_active_number_idx
  on public.ht_focus_threads (archived, number);

create index if not exists ht_focus_threads_last_viewed_idx
  on public.ht_focus_threads (last_viewed_at desc nulls last);

-- 2. Thread messages (supports markdown, image/video attachments, commit badges, dedup, and bot quick replies)
--    quick_replies_json is optional. Each entry may be a plain string ("Send")
--    or { "label": string, "value"?: string, "style"?: "primary" | "default" }.
create table if not exists public.ht_messages (
  id uuid primary key default gen_random_uuid(),
  focus_id uuid not null references public.ht_focus_threads(id) on delete cascade,
  sender text not null check (sender in ('user', 'bot')),
  content text not null default '',
  images_json jsonb not null default '[]'::jsonb,
  commit_sha text,
  preview_url text,
  client_message_id text,
  quick_replies_json jsonb,
  created_at timestamptz not null default now()
);

alter table public.ht_messages
  add column if not exists client_message_id text;

alter table public.ht_messages
  add column if not exists quick_replies_json jsonb;

create index if not exists ht_messages_focus_created_idx
  on public.ht_messages (focus_id, created_at asc);

create unique index if not exists ht_messages_client_message_id_uidx
  on public.ht_messages (client_message_id)
  where client_message_id is not null;

-- 3. Lock down public API access (service_role only)
alter table public.ht_focus_threads enable row level security;
alter table public.ht_messages enable row level security;
alter table public.ht_bot_profile enable row level security;

revoke all on public.ht_focus_threads from anon, authenticated;
revoke all on public.ht_messages from anon, authenticated;
revoke all on public.ht_bot_profile from anon, authenticated;

-- Per-Focus tracking table. The bot writes columns_json and rows_json.
-- The app reads the table and may update seen_at when a person opens it.
create table if not exists public.ht_focus_tracking (
  focus_id uuid primary key references public.ht_focus_threads(id) on delete cascade,
  title text,
  columns_json jsonb not null default '[]'::jsonb,
  rows_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  seen_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.ht_focus_tracking enable row level security;
revoke all on public.ht_focus_tracking from anon, authenticated;
grant select, insert, update, delete, references, trigger, truncate
  on public.ht_focus_tracking to service_role;

-- Delete one Focus and its messages in a single transaction. The app calls this
-- with the service role after it removes that Focus's ht-attachments objects.
create or replace function public.ht_delete_focus(p_focus_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.ht_focus_tracking where focus_id = p_focus_id;
  delete from public.ht_messages where focus_id = p_focus_id;
  delete from public.ht_focus_threads where id = p_focus_id;
end;
$$;

revoke all on function public.ht_delete_focus(uuid) from public, anon, authenticated;
grant execute on function public.ht_delete_focus(uuid) to service_role;

-- 4. Private Storage bucket for screenshots and short videos (up to 50 MB)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ht-attachments',
  'ht-attachments',
  false,
  52428800,
  array[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-m4v'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
