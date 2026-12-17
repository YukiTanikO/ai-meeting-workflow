-- =============================================================================
-- Initial schema: documents / extracted_tasks / audit_logs
-- See SPEC.md section 4.
-- =============================================================================

-- gen_random_uuid() is built into PostgreSQL 13+ (no pgcrypto needed).

-- -----------------------------------------------------------------------------
-- updated_at auto-update trigger function
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4.1 documents
-- -----------------------------------------------------------------------------
create table public.documents (
  id                uuid        primary key default gen_random_uuid(),
  user_id           uuid        not null references auth.users (id) on delete cascade,
  title             text        not null,
  raw_text          text        not null,
  content_hash      text        not null,
  extraction_status text        not null default 'idle',
  last_error        text        null,
  processed_at      timestamptz null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint documents_title_not_blank check (length(btrim(title)) > 0),
  constraint documents_raw_text_not_blank check (length(btrim(raw_text)) > 0),
  constraint documents_extraction_status_check
    check (extraction_status in ('idle', 'processing', 'completed', 'failed'))
);

create index documents_user_id_created_at_idx
  on public.documents (user_id, created_at desc);

create trigger documents_set_updated_at
  before update on public.documents
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4.2 extracted_tasks
-- -----------------------------------------------------------------------------
create table public.extracted_tasks (
  id               uuid        primary key default gen_random_uuid(),
  document_id      uuid        not null references public.documents (id) on delete cascade,
  user_id          uuid        not null references auth.users (id) on delete cascade,
  item_type        text        not null default 'task',
  title            text        not null,
  description      text        not null default '',
  assignee_hint    text        null,
  due_date_hint    text        null,
  priority         text        not null default 'medium',
  review_status    text        not null default 'pending_review',
  export_status    text        not null default 'not_exported',
  external_ref_url text        null,
  export_error     text        null,
  idempotency_key  text        not null unique,
  reviewed_at      timestamptz null,
  exported_at      timestamptz null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint extracted_tasks_item_type_check
    check (item_type in ('task', 'risk')),
  constraint extracted_tasks_priority_check
    check (priority in ('high', 'medium', 'low')),
  constraint extracted_tasks_review_status_check
    check (review_status in ('pending_review', 'approved', 'rejected')),
  constraint extracted_tasks_export_status_check
    check (export_status in ('not_exported', 'exporting', 'exported', 'export_failed'))
);

create index extracted_tasks_document_id_idx
  on public.extracted_tasks (document_id);
create index extracted_tasks_user_id_idx
  on public.extracted_tasks (user_id);

create trigger extracted_tasks_set_updated_at
  before update on public.extracted_tasks
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4.3 audit_logs (append-only; no updated_at)
-- -----------------------------------------------------------------------------
create table public.audit_logs (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users (id) on delete cascade,
  document_id uuid        null references public.documents (id) on delete set null,
  task_id     uuid        null references public.extracted_tasks (id) on delete set null,
  action      text        not null,
  metadata    jsonb       not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),

  constraint audit_logs_action_check check (action in (
    'extraction_started',
    'extraction_succeeded',
    'extraction_failed',
    'task_approved',
    'task_rejected',
    'task_edited',
    'export_succeeded',
    'export_failed'
  ))
);

create index audit_logs_user_id_created_at_idx
  on public.audit_logs (user_id, created_at desc);
create index audit_logs_document_id_created_at_idx
  on public.audit_logs (document_id, created_at desc);
create index audit_logs_task_id_idx
  on public.audit_logs (task_id);

-- =============================================================================
-- Row Level Security
-- `(select auth.uid())` is used so the value is evaluated once per statement.
-- The service_role key bypasses RLS (server-side background jobs only).
-- =============================================================================
alter table public.documents       enable row level security;
alter table public.extracted_tasks enable row level security;
alter table public.audit_logs      enable row level security;

-- documents: owner has full CRUD -------------------------------------------------
create policy documents_select_own on public.documents
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy documents_insert_own on public.documents
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy documents_update_own on public.documents
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy documents_delete_own on public.documents
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- extracted_tasks: owner only, and the parent document must also be owned -------
create policy extracted_tasks_select_own on public.extracted_tasks
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy extracted_tasks_insert_own on public.extracted_tasks
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.documents d
      where d.id = document_id and d.user_id = (select auth.uid())
    )
  );

create policy extracted_tasks_update_own on public.extracted_tasks
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.documents d
      where d.id = document_id and d.user_id = (select auth.uid())
    )
  );

create policy extracted_tasks_delete_own on public.extracted_tasks
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- audit_logs: read + append only (no update / delete policies => denied) ---------
create policy audit_logs_select_own on public.audit_logs
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy audit_logs_insert_own on public.audit_logs
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      document_id is null
      or exists (
        select 1 from public.documents d
        where d.id = document_id and d.user_id = (select auth.uid())
      )
    )
    and (
      task_id is null
      or exists (
        select 1 from public.extracted_tasks t
        where t.id = task_id and t.user_id = (select auth.uid())
      )
    )
  );
