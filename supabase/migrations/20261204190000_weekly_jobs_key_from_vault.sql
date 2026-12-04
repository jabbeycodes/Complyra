-- The two Sunday jobs were registered by hand with the service key typed into
-- their commands, so it sat in cron.job as plain text. Their commands now read
-- the project URL and key from Vault when they run, as the reminder sweep's
-- job already does (20261025120100). Schedules stay as they are.
-- Nothing happens where pg_cron, pg_net or the two Vault secrets are missing,
-- or where a job does not exist (local databases).

do $$
declare
  v_job bigint;
  v_fn text;
  v_jobs constant text[][] := array[
    ['schedule-hm-checklists-sunday', 'schedule-hm-checklists'],
    ['select-weekly-winners-sunday', 'select-weekly-winners']
  ];
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net')
     or to_regclass('vault.decrypted_secrets') is null then
    return;
  end if;
  if (select count(distinct name) from vault.decrypted_secrets
      where name in ('project_url', 'sweep_service_role_key')) < 2 then
    raise notice 'weekly jobs: Vault secrets missing, commands left unchanged';
    return;
  end if;

  for i in 1 .. array_length(v_jobs, 1) loop
    v_fn := v_jobs[i][2];
    select jobid into v_job from cron.job where jobname = v_jobs[i][1];
    continue when v_job is null;
    perform cron.alter_job(
      v_job,
      command := format($cmd$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
      || '/functions/v1/%s',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sweep_service_role_key')
    ),
    body := '{}'::jsonb
  );
  $cmd$, v_fn)
    );
  end loop;
end $$;
