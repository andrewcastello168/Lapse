exports.up = async (db) => {
  await db.raw(`
    ALTER TABLE public.notification_preferences ALTER COLUMN offsets SET DEFAULT '[1]'::jsonb;
    CREATE FUNCTION public.lapse_save_reminder_preferences(p_user uuid,p_preferences jsonb) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
      WITH saved AS (
        INSERT INTO public.notification_preferences AS current
          (user_id,enabled,offsets,hour,timezone,event_timed_offsets_minutes,event_all_day_offsets_days)
        VALUES(p_user,(p_preferences->>'enabled')::boolean,p_preferences->'offsets',
          (p_preferences->>'hour')::integer,p_preferences->>'timezone',
          COALESCE(p_preferences->'event_timed_offsets_minutes','[15]'::jsonb),
          COALESCE(p_preferences->'event_all_day_offsets_days','[0]'::jsonb))
        ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,
          offsets=excluded.offsets,hour=excluded.hour,timezone=excluded.timezone,
          event_timed_offsets_minutes=COALESCE(p_preferences->'event_timed_offsets_minutes',current.event_timed_offsets_minutes),
          event_all_day_offsets_days=COALESCE(p_preferences->'event_all_day_offsets_days',current.event_all_day_offsets_days),
          next_check_at=CASE WHEN (current.enabled,current.offsets,current.hour,current.timezone)
            IS DISTINCT FROM (excluded.enabled,excluded.offsets,excluded.hour,excluded.timezone)
            THEN statement_timestamp() ELSE current.next_check_at END,
          item_cursor=CASE WHEN (current.enabled,current.offsets,current.hour,current.timezone)
            IS DISTINCT FROM (excluded.enabled,excluded.offsets,excluded.hour,excluded.timezone)
            THEN NULL ELSE current.item_cursor END
        WHERE (current.enabled,current.offsets,current.hour,current.timezone,current.event_timed_offsets_minutes,current.event_all_day_offsets_days)
          IS DISTINCT FROM (excluded.enabled,excluded.offsets,excluded.hour,excluded.timezone,
            COALESCE(p_preferences->'event_timed_offsets_minutes',current.event_timed_offsets_minutes),
            COALESCE(p_preferences->'event_all_day_offsets_days',current.event_all_day_offsets_days))
        RETURNING 1
      ) SELECT EXISTS(SELECT 1 FROM saved)
    $$;
    REVOKE ALL ON FUNCTION public.lapse_save_reminder_preferences(uuid,jsonb) FROM PUBLIC,anon,authenticated;
    GRANT EXECUTE ON FUNCTION public.lapse_save_reminder_preferences(uuid,jsonb) TO service_role;

    DO $retention$
    BEGIN
      IF to_regclass('cron.job_run_details') IS NOT NULL THEN
        IF NOT EXISTS(SELECT 1 FROM cron.job WHERE jobname='lapse-cron-history-cleanup') THEN
          PERFORM cron.schedule('lapse-cron-history-cleanup','10 0 * * *',$command$
            DELETE FROM cron.job_run_details
            WHERE end_time < now()-interval '7 days'
              AND jobid IN (SELECT jobid FROM cron.job WHERE jobname LIKE 'lapse-notifications-%' OR jobname='lapse-cron-history-cleanup')
          $command$);
        END IF;
      END IF;
    END
    $retention$;
  `);
};

exports.down = async () => {
  throw new Error('Use a forward migration to preserve saved reminder choices');
};
