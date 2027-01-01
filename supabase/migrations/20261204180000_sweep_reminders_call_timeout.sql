-- The reminder cron gave sweep-operating-reminders 8 seconds to answer, and
-- most runs on 2026-12-03 gave up before it did. The function now sweeps in
-- parallel; this also allows 30 seconds, well under the function's own limit.
-- The command still reads its URL and key from Vault at run time.
-- Nothing happens where the job does not exist (local databases, no Vault).

do $$
declare
  v_job bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  select jobid into v_job from cron.job where jobname = 'sweep-operating-reminders';
  if v_job is null then
    return;
  end if;
  perform cron.alter_job(
    v_job,
    command := replace(
      (select command from cron.job where jobid = v_job),
      'timeout_milliseconds := 8000',
      'timeout_milliseconds := 30000'
    )
  );
end $$;
