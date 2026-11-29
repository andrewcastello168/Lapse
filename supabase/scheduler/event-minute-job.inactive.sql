-- Installs the minute job inactive after the feature migrations and Edge release.
-- Enable it only after validating the Vault credentials and delivery safety checks.
-- Never schedules recurrence advancement. It checks indexed delivery pointers.
BEGIN;
DO $setup$
DECLARE lapse_job_id bigint;
BEGIN
  IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='lapse-notifications-minute') THEN
    RAISE EXCEPTION 'Inspect the existing minute job; do not duplicate it';
  END IF;
  IF EXISTS(SELECT 1 FROM cron.job WHERE jobname LIKE 'lapse-notifications-%' AND active) THEN
    RAISE EXCEPTION 'Pause the existing Lapse scheduler before configuring the minute job';
  END IF;
  IF (SELECT count(*) FROM vault.secrets WHERE name='lapse_notifications_url')<>1
     OR (SELECT count(*) FROM vault.secrets WHERE name='lapse_notifications_cron_secret')<>1 THEN
    RAISE EXCEPTION 'Exactly one reviewed destination and Cron credential are required';
  END IF;
  lapse_job_id:=cron.schedule('lapse-notifications-minute','* * * * *',$job$
    SELECT net.http_post(
      url:=(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='lapse_notifications_url'),
      headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
        (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='lapse_notifications_cron_secret')),
      body:='{"action":"dispatch","protocolVersion":2}'::jsonb,
      timeout_milliseconds:=60000
    ) WHERE public.lapse_notification_work_due();
  $job$);
  -- The worker cannot observe this job before this transaction commits inactive.
  PERFORM cron.alter_job(job_id:=lapse_job_id,active:=false);
END;
$setup$;
COMMIT;
SELECT jobid,jobname,schedule,active FROM cron.job WHERE jobname='lapse-notifications-minute';
