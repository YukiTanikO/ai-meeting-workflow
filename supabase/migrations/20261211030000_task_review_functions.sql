-- =============================================================================
-- Human-in-the-loop review: approve / reject / reset / edit extracted items.
--
-- Each function updates the item AND appends the audit log in one transaction,
-- so a review action can never be recorded without its audit entry (or vice
-- versa). SECURITY INVOKER: RLS still applies; ownership is also checked
-- explicitly against auth.uid().
--
-- Optimistic concurrency: callers pass the updated_at they rendered; if the
-- row changed since (another tab, a re-extraction), the call fails with 40001.
--
-- Interaction with re-extraction (apply_extraction_result): only items that
-- are pending_review, not exported AND never modified (updated_at = created_at)
-- are replaced. Any action here bumps updated_at, so reviewed or edited items
-- are never overwritten; their idempotency_key also stops the same item from
-- being inserted again.
--
-- Error codes: P0002 not found / 40001 concurrent change /
--              22023 invalid input / P0003 already exported.
-- =============================================================================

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

  if v_task.review_status = p_review_status then
    return jsonb_build_object('document_id', v_task.document_id, 'updated_at', v_task.updated_at, 'changed', false);
  end if;

  update public.extracted_tasks
     set review_status = p_review_status,
         reviewed_at = case when p_review_status = 'pending_review' then null else now() end
   where id = p_task_id
  returning updated_at into v_updated;

  -- audit_logs.action has no dedicated "reset" value: record it as an edit.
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

create or replace function public.update_extracted_task(
  p_task_id             uuid,
  p_patch               jsonb,
  p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id   uuid := auth.uid();
  v_task      public.extracted_tasks%rowtype;
  v_item_type text;
  v_title     text;
  v_desc      text;
  v_assignee  text;
  v_due       text;
  v_priority  text;
  v_changes   jsonb := '{}'::jsonb;
  v_updated   timestamptz;
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'p_patch must be a JSON object' using errcode = '22023';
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

  -- Absent keys keep the current value; empty hints become NULL.
  v_item_type := coalesce(btrim(p_patch ->> 'item_type'), v_task.item_type);
  v_title     := coalesce(btrim(p_patch ->> 'title'), v_task.title);
  v_desc      := coalesce(btrim(p_patch ->> 'description'), v_task.description);
  v_priority  := coalesce(btrim(p_patch ->> 'priority'), v_task.priority);
  v_assignee  := case when p_patch ? 'assignee_hint'
                      then nullif(btrim(p_patch ->> 'assignee_hint'), '')
                      else v_task.assignee_hint end;
  v_due       := case when p_patch ? 'due_date_hint'
                      then nullif(btrim(p_patch ->> 'due_date_hint'), '')
                      else v_task.due_date_hint end;

  if v_title = '' or char_length(v_title) > 200 then
    raise exception 'title must be 1-200 characters' using errcode = '22023';
  end if;
  if char_length(v_desc) > 2000 then
    raise exception 'description must be at most 2000 characters' using errcode = '22023';
  end if;
  if char_length(coalesce(v_assignee, '')) > 200 or char_length(coalesce(v_due, '')) > 200 then
    raise exception 'hints must be at most 200 characters' using errcode = '22023';
  end if;
  -- item_type / priority values are enforced by the table CHECK constraints.

  if v_item_type is distinct from v_task.item_type then
    v_changes := v_changes || jsonb_build_object('item_type', jsonb_build_object('from', v_task.item_type, 'to', v_item_type));
  end if;
  if v_title is distinct from v_task.title then
    v_changes := v_changes || jsonb_build_object('title', jsonb_build_object('from', v_task.title, 'to', v_title));
  end if;
  if v_desc is distinct from v_task.description then
    v_changes := v_changes || jsonb_build_object('description', jsonb_build_object('from', v_task.description, 'to', v_desc));
  end if;
  if v_assignee is distinct from v_task.assignee_hint then
    v_changes := v_changes || jsonb_build_object('assignee_hint', jsonb_build_object('from', v_task.assignee_hint, 'to', v_assignee));
  end if;
  if v_due is distinct from v_task.due_date_hint then
    v_changes := v_changes || jsonb_build_object('due_date_hint', jsonb_build_object('from', v_task.due_date_hint, 'to', v_due));
  end if;
  if v_priority is distinct from v_task.priority then
    v_changes := v_changes || jsonb_build_object('priority', jsonb_build_object('from', v_task.priority, 'to', v_priority));
  end if;

  if v_changes = '{}'::jsonb then
    return jsonb_build_object('document_id', v_task.document_id, 'updated_at', v_task.updated_at, 'changed', false);
  end if;

  update public.extracted_tasks
     set item_type = v_item_type,
         title = v_title,
         description = v_desc,
         assignee_hint = v_assignee,
         due_date_hint = v_due,
         priority = v_priority
   where id = p_task_id
  returning updated_at into v_updated;

  insert into public.audit_logs (user_id, document_id, task_id, action, metadata)
  values (
    v_user_id, v_task.document_id, p_task_id, 'task_edited',
    jsonb_build_object('title', v_title, 'item_type', v_item_type, 'changes', v_changes)
  );

  return jsonb_build_object('document_id', v_task.document_id, 'updated_at', v_updated, 'changed', true);
end;
$$;

revoke all on function public.set_task_review_status(uuid, text, timestamptz) from public, anon;
revoke all on function public.update_extracted_task(uuid, jsonb, timestamptz) from public, anon;
grant execute on function public.set_task_review_status(uuid, text, timestamptz) to authenticated, service_role;
grant execute on function public.update_extracted_task(uuid, jsonb, timestamptz) to authenticated, service_role;
