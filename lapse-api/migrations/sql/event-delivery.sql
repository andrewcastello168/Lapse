-- One bounded pointer per event, stored beside existing per-item preferences.
ALTER TABLE public.notification_item_preferences
  ADD COLUMN next_due_at timestamptz,
  ADD COLUMN cache_generation bigint NOT NULL DEFAULT 1,
  ADD COLUMN delivery_lease uuid,
  ADD COLUMN lease_until timestamptz,
  ADD COLUMN delivery_cursor jsonb;
CREATE INDEX lapse_event_due ON public.notification_item_preferences(next_due_at,item_id) WHERE next_due_at IS NOT NULL;
ALTER TABLE public.notification_devices
  ADD COLUMN protocol_version integer NOT NULL DEFAULT 1 CHECK(protocol_version IN (1,2)),
  ADD COLUMN scheduled_ready_at timestamptz;
ALTER TABLE public.notification_attempts ADD COLUMN expires_at timestamptz, ADD COLUMN receipt_checked_at timestamptz;
CREATE INDEX lapse_receipt_due ON public.notification_attempts(receipt_checked_at,updated_at) WHERE state='accepted';
CREATE INDEX lapse_claimed_due ON public.notification_attempts(updated_at) WHERE state='claimed';
CREATE INDEX lapse_retry_expiry ON public.notification_attempts(expires_at,updated_at) WHERE state='retry';
CREATE INDEX lapse_terminal_retention ON public.notification_inbox(created_at,id);

CREATE FUNCTION public.lapse_reset_scheduled_ready() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT NEW.enabled OR (NEW.user_id,NEW.token,NEW.token_version,NEW.protocol_version)
   IS DISTINCT FROM (OLD.user_id,OLD.token,OLD.token_version,OLD.protocol_version) THEN
   NEW.scheduled_ready_at=NULL;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER lapse_reset_scheduled_ready BEFORE UPDATE OF user_id,token,token_version,protocol_version,enabled
 ON public.notification_devices FOR EACH ROW EXECUTE FUNCTION public.lapse_reset_scheduled_ready();

CREATE FUNCTION public.lapse_dirty_event(p_item uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO public.notification_item_preferences(item_id,user_id,mode,offsets,event_offsets,next_due_at)
    SELECT id,user_id,'INHERIT','[]'::jsonb,'[]'::jsonb,clock_timestamp() FROM public.user_items WHERE id=p_item AND item_kind='EVENT'
  ON CONFLICT(item_id) DO UPDATE SET next_due_at=clock_timestamp(),cache_generation=notification_item_preferences.cache_generation+1,
    delivery_lease=NULL,lease_until=NULL,delivery_cursor=NULL;
$$;
CREATE FUNCTION public.lapse_event_dirty_trigger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='user_items' THEN
   IF NEW.item_kind='EVENT' AND (TG_OP='INSERT' OR
      (to_jsonb(NEW)-ARRAY['notes','updated_at','version']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['notes','updated_at','version']))
      THEN PERFORM public.lapse_dirty_event(NEW.id); END IF;
 ELSIF TG_TABLE_NAME='user_item_events' THEN
   IF TG_OP='INSERT' OR to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN PERFORM public.lapse_dirty_event(NEW.item_id); END IF;
 ELSIF TG_TABLE_NAME='notification_item_preferences' THEN
   IF (NEW.mode,NEW.event_offsets) IS DISTINCT FROM (OLD.mode,OLD.event_offsets) THEN
     PERFORM public.lapse_dirty_event(NEW.item_id); END IF;
 ELSIF TG_TABLE_NAME='notification_preferences' THEN
   IF TG_OP='INSERT' OR (NEW.enabled,NEW.event_timed_offsets_minutes,NEW.event_all_day_offsets_days)
      IS DISTINCT FROM (OLD.enabled,OLD.event_timed_offsets_minutes,OLD.event_all_day_offsets_days) THEN
     PERFORM public.lapse_dirty_event(id) FROM public.user_items WHERE user_id=NEW.user_id AND item_kind='EVENT'; END IF;
 ELSIF TG_TABLE_NAME='notification_devices' THEN
   IF TG_OP='INSERT' OR (NEW.user_id,NEW.enabled,NEW.token,NEW.token_version,NEW.protocol_version,NEW.scheduled_ready_at)
     IS DISTINCT FROM (OLD.user_id,OLD.enabled,OLD.token,OLD.token_version,OLD.protocol_version,OLD.scheduled_ready_at) THEN
     PERFORM public.lapse_dirty_event(id) FROM public.user_items WHERE user_id=NEW.user_id AND item_kind='EVENT'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER lapse_dirty_item AFTER INSERT OR UPDATE ON public.user_items FOR EACH ROW EXECUTE FUNCTION public.lapse_event_dirty_trigger();
CREATE TRIGGER lapse_dirty_details AFTER INSERT OR UPDATE ON public.user_item_events FOR EACH ROW EXECUTE FUNCTION public.lapse_event_dirty_trigger();
CREATE TRIGGER lapse_dirty_rules AFTER UPDATE OF mode,event_offsets ON public.notification_item_preferences FOR EACH ROW EXECUTE FUNCTION public.lapse_event_dirty_trigger();
CREATE TRIGGER lapse_dirty_preferences AFTER INSERT OR UPDATE ON public.notification_preferences FOR EACH ROW EXECUTE FUNCTION public.lapse_event_dirty_trigger();
CREATE TRIGGER lapse_dirty_device AFTER INSERT OR UPDATE ON public.notification_devices FOR EACH ROW EXECUTE FUNCTION public.lapse_event_dirty_trigger();
SELECT public.lapse_dirty_event(id) FROM public.user_items WHERE item_kind='EVENT';

CREATE FUNCTION public.lapse_push_register_v2(p_user uuid,p_device uuid,p_token text,p_enabled boolean,p_preferences jsonb,p_version integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM public.lapse_push_register(p_user,p_device,p_token,p_enabled,p_preferences,p_version);
 UPDATE public.notification_devices SET protocol_version=2 WHERE id=p_device AND user_id=p_user;
 RETURN true;
END; $$;

CREATE FUNCTION public.lapse_push_handoff(p_user uuid,p_device uuid,p_version integer,p_ready boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM public.master_users u WHERE u.id=p_user AND u.is_active AND u.token_version=p_version FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.notification_devices d SET scheduled_ready_at=CASE WHEN p_ready
   THEN COALESCE(d.scheduled_ready_at,clock_timestamp()) ELSE NULL END
 WHERE d.id=p_device AND d.user_id=p_user AND d.token_version=p_version AND d.protocol_version=2
 AND (NOT p_ready OR d.enabled);
 RETURN FOUND OR NOT p_ready;
END; $$;

CREATE FUNCTION public.lapse_event_batch() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE rule public.notification_item_preferences; lease uuid; devices jsonb; item jsonb; pref jsonb; cutoff timestamptz; after_device uuid; more boolean;
BEGIN
 SELECT p.* INTO rule FROM public.notification_item_preferences p
 JOIN public.user_items i ON i.id=p.item_id AND i.item_kind='EVENT'
 JOIN public.master_users u ON u.id=p.user_id AND u.is_active
 JOIN public.notification_preferences n ON n.user_id=p.user_id AND n.enabled
 WHERE p.next_due_at<=statement_timestamp() AND (p.lease_until IS NULL OR p.lease_until<=statement_timestamp())
 AND EXISTS(SELECT 1 FROM public.notification_devices d WHERE d.user_id=u.id AND d.enabled AND d.scheduled_ready_at IS NOT NULL AND d.token_version=u.token_version AND d.protocol_version=2)
 ORDER BY p.next_due_at,p.item_id FOR UPDATE OF p SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 lease=gen_random_uuid(); cutoff=COALESCE((rule.delivery_cursor->>'cutoff')::timestamptz,clock_timestamp());
 after_device=(rule.delivery_cursor->>'deviceAfter')::uuid;
 UPDATE public.notification_item_preferences SET delivery_lease=lease,lease_until=clock_timestamp()+interval '2 minutes' WHERE item_id=rule.item_id;
 SELECT (to_jsonb(i)-'notes')||jsonb_build_object('event',to_jsonb(e)-ARRAY['item_id','item_kind']) INTO item
   FROM public.user_items i JOIN public.user_item_events e ON e.item_id=i.id WHERE i.id=rule.item_id;
 SELECT to_jsonb(n) INTO pref FROM public.notification_preferences n WHERE user_id=rule.user_id;
 SELECT COALESCE(jsonb_agg(x),'[]'::jsonb) INTO devices FROM (
   SELECT d.id FROM public.notification_devices d JOIN public.master_users u ON u.id=d.user_id
   WHERE d.user_id=rule.user_id AND d.enabled AND d.scheduled_ready_at IS NOT NULL AND d.protocol_version=2 AND d.token_version=u.token_version
   AND (after_device IS NULL OR d.id>after_device) ORDER BY d.id LIMIT 6)x;
 more=jsonb_array_length(devices)>5;
 IF more THEN devices=devices-5; END IF;
 RETURN jsonb_build_object('item',item,'preferences',pref,'rules',jsonb_build_object('mode',rule.mode,'offsets',rule.offsets,'event_offsets',rule.event_offsets),
   'devices',devices,'moreDevices',more,'cutoff',cutoff,'retryAt',rule.delivery_cursor->>'retryAt','lease',lease,'generation',rule.cache_generation);
END; $$;

CREATE FUNCTION public.lapse_event_claim(p_item uuid,p_lease uuid,p_generation bigint,p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE account public.master_users; item public.user_items; rule public.notification_item_preferences; device public.notification_devices;
 row jsonb; logical text; claimed integer; result jsonb='[]'::jsonb;
BEGIN
 IF jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows)>100 THEN RAISE EXCEPTION 'Invalid batch'; END IF;
 SELECT * INTO item FROM public.user_items WHERE id=p_item AND item_kind='EVENT' FOR UPDATE;
 IF NOT FOUND THEN RETURN result; END IF;
 SELECT * INTO account FROM public.master_users WHERE id=item.user_id AND is_active FOR UPDATE;
 IF NOT FOUND THEN RETURN result; END IF;
 PERFORM 1 FROM public.notification_preferences WHERE user_id=item.user_id AND enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN result; END IF;
 SELECT * INTO rule FROM public.notification_item_preferences WHERE item_id=p_item FOR UPDATE;
 IF rule.delivery_lease IS DISTINCT FROM p_lease OR rule.cache_generation<>p_generation OR rule.lease_until<clock_timestamp() OR rule.mode='DISABLED' THEN RETURN result; END IF;
 FOR row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
   IF (row->>'expiresAt')::timestamptz<=clock_timestamp() OR (row->>'scheduledAt')::timestamptz>clock_timestamp() THEN CONTINUE; END IF;
   logical='evt:'||item.user_id::text||':'||item.id::text||':'||item.schedule_revision::text||':'||(row->>'index')||':'||(row->'offset'->>'unit')||':'||(row->'offset'->>'value');
   SELECT * INTO device FROM public.notification_devices WHERE id=(row->>'deviceId')::uuid AND user_id=item.user_id AND enabled
   AND scheduled_ready_at<=(row->>'scheduledAt')::timestamptz AND token_version=account.token_version AND protocol_version=2 FOR UPDATE;
   IF NOT FOUND THEN CONTINUE; END IF;
   INSERT INTO public.notification_inbox(id,user_id,item_id,title,body) VALUES(logical,item.user_id,item.id,row->>'title',row->>'body') ON CONFLICT(id) DO NOTHING;
   INSERT INTO public.notification_attempts(reminder_id,device_id,state,expires_at) VALUES(logical,device.id,'claimed',(row->>'expiresAt')::timestamptz)
   ON CONFLICT(reminder_id,device_id) DO UPDATE SET state='claimed',attempt_count=notification_attempts.attempt_count+1,updated_at=clock_timestamp()
     WHERE notification_attempts.state='retry' AND notification_attempts.attempt_count<3 AND notification_attempts.expires_at>clock_timestamp() AND notification_attempts.updated_at<clock_timestamp()-interval '45 seconds';
   GET DIAGNOSTICS claimed=ROW_COUNT;
   IF claimed=1 THEN result=result||jsonb_build_array(jsonb_build_object('id',logical,'itemId',item.id,'deviceId',device.id,'token',device.token,'title',row->>'title','body',row->>'body')); END IF;
 END LOOP;
 RETURN result;
END; $$;

CREATE FUNCTION public.lapse_event_finish(p_item uuid,p_lease uuid,p_generation bigint,p_next timestamptz,p_cursor jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.notification_item_preferences SET next_due_at=CASE WHEN p_cursor IS NOT NULL THEN clock_timestamp() ELSE p_next END,
   delivery_cursor=p_cursor,delivery_lease=NULL,lease_until=NULL
 WHERE item_id=p_item AND delivery_lease=p_lease AND cache_generation=p_generation AND lease_until>=clock_timestamp();
 RETURN FOUND;
END; $$;

-- Retain terminal history for 90 days. Never remove active claims, retries or receipts.
CREATE FUNCTION public.lapse_notification_cleanup() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE removed integer;
BEGIN
 UPDATE public.notification_attempts SET state='failed',updated_at=clock_timestamp() WHERE (reminder_id,device_id) IN
   (SELECT reminder_id,device_id FROM public.notification_attempts WHERE state='retry' AND (expires_at<=clock_timestamp() OR updated_at<clock_timestamp()-interval '2 hours') LIMIT 200);
 DELETE FROM public.notification_inbox WHERE id IN (
   SELECT i.id FROM public.notification_inbox i WHERE i.created_at<clock_timestamp()-interval '90 days'
   AND NOT EXISTS(SELECT 1 FROM public.notification_attempts a WHERE a.reminder_id=i.id AND a.state IN ('claimed','accepted','retry'))
   ORDER BY i.created_at LIMIT 200);
 GET DIAGNOSTICS removed=ROW_COUNT; RETURN removed;
END; $$;

CREATE FUNCTION public.lapse_push_receipt_checked(p_rows jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(p_rows)<>'array' OR jsonb_array_length(p_rows)>100 THEN RAISE EXCEPTION 'Invalid receipt batch'; END IF;
 UPDATE public.notification_attempts a SET receipt_checked_at=clock_timestamp()
 FROM jsonb_to_recordset(p_rows) AS r(id text,"deviceId" uuid)
 WHERE a.reminder_id=r.id AND a.device_id=r."deviceId" AND a.state='accepted';
 RETURN true;
END; $$;

-- Called by a conditional minute scheduler; indexed pointers avoid invoking HTTP while idle.
CREATE FUNCTION public.lapse_notification_work_due() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.notification_item_preferences p JOIN public.master_users u ON u.id=p.user_id AND u.is_active
   JOIN public.notification_preferences n ON n.user_id=p.user_id AND n.enabled
   WHERE p.next_due_at<=now() AND (p.lease_until IS NULL OR p.lease_until<=now())
   AND EXISTS(SELECT 1 FROM public.notification_devices d WHERE d.user_id=p.user_id AND d.enabled AND d.scheduled_ready_at IS NOT NULL AND d.protocol_version=2 AND d.token_version=u.token_version))
 OR EXISTS(SELECT 1 FROM public.notification_preferences p JOIN public.master_users u ON u.id=p.user_id AND u.is_active
   WHERE p.enabled AND p.next_check_at<=now() AND EXISTS(SELECT 1 FROM public.user_items i WHERE i.user_id=p.user_id AND i.item_kind='EXPIRATION' AND i.expiry_type<>'NEVER')
   AND EXISTS(SELECT 1 FROM public.notification_devices d WHERE d.user_id=p.user_id AND d.enabled AND d.scheduled_ready_at IS NOT NULL AND d.token_version=u.token_version))
 OR EXISTS(SELECT 1 FROM public.notification_attempts WHERE ((state='claimed' AND updated_at<now()-interval '2 minutes') OR (state='accepted' AND updated_at<now()-interval '15 minutes' AND (receipt_checked_at IS NULL OR receipt_checked_at<now()-interval '15 minutes'))))
 OR EXISTS(SELECT 1 FROM public.notification_attempts WHERE state='retry' AND (expires_at<=now() OR updated_at<now()-interval '2 hours'))
 OR EXISTS(SELECT 1 FROM public.notification_inbox i WHERE i.created_at<now()-interval '90 days'
   AND NOT EXISTS(SELECT 1 FROM public.notification_attempts a WHERE a.reminder_id=i.id AND a.state IN ('claimed','accepted','retry')));
$$;
DO $$ DECLARE signature text; BEGIN
 FOREACH signature IN ARRAY ARRAY['lapse_dirty_event(uuid)','lapse_event_dirty_trigger()','lapse_reset_scheduled_ready()',
  'lapse_push_register_v2(uuid,uuid,text,boolean,jsonb,integer)','lapse_push_handoff(uuid,uuid,integer,boolean)',
  'lapse_event_batch()','lapse_event_claim(uuid,uuid,bigint,jsonb)','lapse_event_finish(uuid,uuid,bigint,timestamptz,jsonb)',
  'lapse_notification_cleanup()','lapse_notification_work_due()','lapse_push_receipt_checked(jsonb)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION public.'||signature||' FROM PUBLIC,anon,authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.'||signature||' TO service_role';
 END LOOP;
END; $$;
