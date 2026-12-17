-- =============================================================================
-- External export (GitHub Issues primary, Slack notifications secondary).
--
-- Two-phase protocol so an item can never be filed twice:
--   1. claim_task_export:  atomically lock an approved, not-yet-exported item
--      (export_status -> 'exporting'). Concurrent clicks: only one wins.
--   2. (app calls GitHub outside the transaction)
--   3. finish_task_export: record the outcome + audit log in one transaction,
--      only if the caller still holds the claim (updated_at token).
--
-- Outcomes:
--   exported -> export_status 'exported'; item becomes read-only
--               (no edit, no review change, no re-export).
--   dry_run  -> nothing was sent; status goes back to 'not_exported' so a real
--               export is still possible once credentials are configured.
--               The preview is kept in audit_logs.
--   failed   -> 'export_failed' with a safe message; can be retried.
--
-- Slack notifications don't change item state; they are only logged.
-- Error codes: P0002 not found / P0004 not approved / P0003 already exported /
--              55P03 export in progress / P0001 claim lost / 22023 bad input.
-- =============================================================================

alter table public.extracted_tasks
  add column if not exists external_provider text null,
  add column if not exists external_id text null;

alter table public.extracted_tasks
  drop constraint if exists extracted_tasks_external_provider_check;
alter table public.extracted_tasks
  add constraint extracted_tasks_external_provider_check
  check (external_provider is null or external_provider in ('github'));

-- An 'exporting' claim older than this is treated as abandoned (process died).
-- The app checks GitHub for an existing issue before re-creating on reclaim.
create or replace function public.claim_task_export(p_task_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_task    public.extracted_tasks%rowtype;
  v_doc_title text;
  v_previous  text;
  v_claimed   timestamptz;
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_task
    from public.extracted_tasks
   where id = p_task_id and user_id = v_user_id
     for update;
  if not found then
    raise exception 'task not found' using errcode = 'P0002';
  end if;
  if v_task.review_status <> 'approved' then
    raise exception 'task is not approved' using errcode = 'P0004';
  end if;
  if v_task.export_status = 'exported' then
    raise exception 'task already exported' using errcode = 'P0003';
  end if;
  if v_task.export_status = 'exporting' and v_task.updated_at > now() - interval '5 minutes' then
    raise exception 'export already in progress' using errcode = '55P03';
  end if;

  v_previous := v_task.export_status;

  update public.extracted_tasks
     set export_status = 'exporting',
         export_error = null
   where id = p_task_id
  returning updated_at into v_claimed;

  select title into v_doc_title from public.documents where id = v_task.document_id;

  return jsonb_build_object(
    'claimed_at', v_claimed,
    'previous_status', v_previous,
    'task', jsonb_build_object(
      'id', v_task.id,
      'document_id', v_task.document_id,
      'item_type', v_task.item_type,
      'title', v_task.title,
      'description', v_task.description,
      'assignee_hint', v_task.assignee_hint,
      'due_date_hint', v_task.due_date_hint,
      'priority', v_task.priority,
      'idempotency_key', v_task.idempotency_key
    ),
    'document_title', v_doc_title
  );
end;
$$;

create or replace function public.finish_task_export(
  p_task_id      uuid,
  p_claimed_at   timestamptz,
  p_outcome      text,
  p_external_id  text  default null,
  p_external_url text  default null,
  p_error        text  default null,
  p_log_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_task    public.extracted_tasks%rowtype;
  v_meta    jsonb := coalesce(p_log_metadata, '{}'::jsonb);
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_outcome not in ('exported', 'dry_run', 'failed') then
    raise exception 'invalid outcome: %', p_outcome using errcode = '22023';
  end if;
  if p_outcome = 'exported' and (p_external_url is null or p_external_id is null) then
    raise exception 'external id and url are required' using errcode = '22023';
  end if;

  select * into v_task
    from public.extracted_tasks
   where id = p_task_id
     and user_id = v_user_id
     and export_status = 'exporting'
     and updated_at = p_claimed_at
     for update;
  if not found then
    raise exception 'export claim lost for task %', p_task_id using errcode = 'P0001';
  end if;

  if p_outcome = 'exported' then
    update public.extracted_tasks
       set export_status = 'exported',
           external_provider = 'github',
           external_id = p_external_id,
           external_ref_url = p_external_url,
           exported_at = now(),
           export_error = null
     where id = p_task_id;
  elsif p_outcome = 'dry_run' then
    update public.extracted_tasks
       set export_status = 'not_exported',
           export_error = null
     where id = p_task_id;
  else
    update public.extracted_tasks
       set export_status = 'export_failed',
           export_error = left(coalesce(p_error, 'export failed'), 500)
     where id = p_task_id;
  end if;

  insert into public.audit_logs (user_id, document_id, task_id, action, metadata)
  values (
    v_user_id, v_task.document_id, p_task_id,
    case when p_outcome = 'failed' then 'export_failed' else 'export_succeeded' end,
    v_meta || jsonb_build_object(
      'provider', 'github',
      'dry_run', p_outcome = 'dry_run',
      'title', v_task.title,
      'external_id', p_external_id,
      'external_url', p_external_url
    )
  );

  return jsonb_build_object('document_id', v_task.document_id, 'outcome', p_outcome);
end;
$$;

-- Re-define the review function so exported / in-flight items cannot change
-- review state (keeps "exported = read-only" consistent with editing).
create or replace function public.set_task_review_status(
  p_task_id             uuid,
  p_review_status       text,
  p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_task    public.extracted_tasks%rowtype;
  v_updated timestamptz;
  v_action  text;
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_review_status not in ('pending_review', 'approved', 'rejected') then
    raise exception 'invalid review_status: %', p_review_status using errcode = '22023';
  end if;

  select * into v_task
    from public.extracted_tasks
   where id = p_task_id and user_id = v_user_id
     for update;
  if not found then
    raise exception 'task not found' using errcode = 'P0002';
  end if;
  if p_expected_updated_at is not null and v_task.updated_at <> p_expected_updated_at then
    raise exception 'task was modified concurrently' using errcode = '40001';
  end if;
  if v_task.export_status in ('exporting', 'exported') then
    raise exception 'task already exported' using errcode = 'P0003';
  end if;

  if v_task.review_status = p_review_status then
    return jsonb_build_object('document_id', v_task.document_id, 'updated_at', v_task.updated_at, 'changed', false);
  end if;

  update public.extracted_tasks
     set review_status = p_review_status,
         reviewed_at = case when p_review_status = 'pending_review' then null else now() end
   where id = p_task_id
  returning updated_at into v_updated;

  v_action := case p_review_status
                when 'approved' then 'task_approved'
                when 'rejected' then 'task_rejected'
                else 'task_edited'
              end;

  insert into public.audit_logs (user_id, document_id, task_id, action, metadata)
  values (
    v_user_id, v_task.document_id, p_task_id, v_action,
    jsonb_build_object(
      'title', v_task.title,
      'item_type', v_task.item_type,
      'changes', jsonb_build_object(
        'review_status', jsonb_build_object('from', v_task.review_status, 'to', p_review_status)
      )
    )
  );

  return jsonb_build_object('document_id', v_task.document_id, 'updated_at', v_updated, 'changed', true);
end;
$$;

revoke all on function public.claim_task_export(uuid) from public, anon;
revoke all on function public.finish_task_export(uuid, timestamptz, text, text, text, text, jsonb) from public, anon;
grant execute on function public.claim_task_export(uuid) to authenticated, service_role;
grant execute on function public.finish_task_export(uuid, timestamptz, text, text, text, text, jsonb) to authenticated, service_role;
