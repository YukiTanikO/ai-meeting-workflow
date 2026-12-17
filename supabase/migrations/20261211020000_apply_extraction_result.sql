-- =============================================================================
-- apply_extraction_result: persist one AI extraction run atomically.
--
-- In a single transaction:
--   1. Verify the caller still owns the "processing" claim on the document
--      (updated_at must equal the value returned when the claim was taken, so a
--      late result from a timed-out run can never overwrite a newer run).
--   2. Replace previous AI items that nobody has touched yet
--      (pending_review, not exported, never edited). Reviewed / edited /
--      exported items are kept.
--   3. Insert new items; ON CONFLICT (idempotency_key) DO NOTHING prevents
--      duplicates (same document + content + item) across re-runs.
--   4. Mark the document completed and append an audit log entry.
--
-- SECURITY INVOKER: runs with the caller's privileges, so RLS still applies.
-- =============================================================================
create or replace function public.apply_extraction_result(
  p_document_id  uuid,
  p_claimed_at   timestamptz,
  p_items        jsonb,
  p_log_metadata jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id  uuid := auth.uid();
  v_replaced integer;
  v_inserted integer;
begin
  if v_user_id is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'p_items must be a JSON array' using errcode = '22023';
  end if;

  perform 1
    from public.documents
   where id = p_document_id
     and user_id = v_user_id
     and extraction_status = 'processing'
     and updated_at = p_claimed_at
     for update;
  if not found then
    raise exception 'extraction claim lost for document %', p_document_id
      using errcode = 'P0001';
  end if;

  delete from public.extracted_tasks
   where document_id = p_document_id
     and review_status = 'pending_review'
     and export_status = 'not_exported'
     and updated_at = created_at;            -- never edited
  get diagnostics v_replaced = row_count;

  insert into public.extracted_tasks (
    document_id, user_id, item_type, title, description,
    assignee_hint, due_date_hint, priority, idempotency_key
  )
  select p_document_id, v_user_id, x.item_type, x.title, x.description,
         x.assignee_hint, x.due_date_hint, x.priority, x.idempotency_key
    from jsonb_to_recordset(p_items) as x(
           item_type text, title text, description text,
           assignee_hint text, due_date_hint text, priority text,
           idempotency_key text
         )
  on conflict (idempotency_key) do nothing;
  get diagnostics v_inserted = row_count;

  update public.documents
     set extraction_status = 'completed',
         last_error = null,
         processed_at = now()
   where id = p_document_id;

  insert into public.audit_logs (user_id, document_id, action, metadata)
  values (
    v_user_id, p_document_id, 'extraction_succeeded',
    coalesce(p_log_metadata, '{}'::jsonb) || jsonb_build_object(
      'received_count', jsonb_array_length(p_items),
      'inserted_count', v_inserted,
      'replaced_pending_count', v_replaced
    )
  );

  return v_inserted;
end;
$$;

revoke all on function public.apply_extraction_result(uuid, timestamptz, jsonb, jsonb) from public, anon;
grant execute on function public.apply_extraction_result(uuid, timestamptz, jsonb, jsonb) to authenticated, service_role;
