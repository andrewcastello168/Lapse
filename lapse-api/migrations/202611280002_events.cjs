exports.up = async (db) => {
  const invalid = await db('user_items as u')
    .join('master_items as m', 'm.id', 'u.mi_id')
    .whereRaw('u.mc_id<>m.mc_id')
    .count('* as n')
    .first();
  if (Number(invalid.n))
    throw new Error(
      'Resolve existing catalog/category mismatches before migrating',
    );
  await db.schema.alterTable('user_items', (t) => {
    t.string('item_kind', 20).notNullable().defaultTo('EXPIRATION');
    t.bigInteger('version').notNullable().defaultTo(1);
    t.integer('schedule_revision').notNullable().defaultTo(1);
    t.unique(['id', 'item_kind']);
    t.unique(['id', 'user_id']);
    t.index(['user_id', 'item_kind', 'id']);
  });
  await db.raw(`ALTER TABLE public.user_items DROP CONSTRAINT IF EXISTS chk_expiry_rules,
    DROP CONSTRAINT IF EXISTS lapse_schedule_rules;
    ALTER TABLE public.user_items ADD CONSTRAINT lapse_item_kind CHECK(item_kind IN ('EXPIRATION','EVENT')),
    ADD CONSTRAINT lapse_schedule_rules CHECK (
      (item_kind='EXPIRATION' AND (
        (expiry_type='RECURRING' AND expiry_date IS NOT NULL AND recurrence_years IS NOT NULL
         AND recurrence_months IS NOT NULL AND recurrence_days IS NOT NULL
         AND recurrence_years BETWEEN 0 AND 999 AND recurrence_months BETWEEN 0 AND 999 AND recurrence_days BETWEEN 0 AND 999
         AND recurrence_years+recurrence_months+recurrence_days>0
         AND renewal_mode IS NOT NULL AND renewal_mode::text IN ('AUTOMATIC','MANUAL')
         AND (renewed_through IS NULL OR (renewal_mode::text='MANUAL' AND renewed_through>expiry_date)))
        OR (expiry_type IN ('ONCE','NEVER') AND recurrence_years IS NULL AND recurrence_months IS NULL AND recurrence_days IS NULL
         AND renewal_mode IS NULL AND renewed_through IS NULL
         AND ((expiry_type='ONCE' AND expiry_date IS NOT NULL) OR (expiry_type='NEVER' AND expiry_date IS NULL)))))
      OR (item_kind='EVENT' AND expiry_date IS NULL AND renewal_mode IS NULL AND renewed_through IS NULL AND (
        (expiry_type='ONCE' AND recurrence_years IS NULL AND recurrence_months IS NULL AND recurrence_days IS NULL)
        OR (expiry_type='RECURRING' AND recurrence_years IS NOT NULL AND recurrence_months IS NOT NULL AND recurrence_days IS NOT NULL
         AND recurrence_years BETWEEN 0 AND 999 AND recurrence_months BETWEEN 0 AND 999 AND recurrence_days BETWEEN 0 AND 999
         AND recurrence_years+recurrence_months+recurrence_days>0))))`);
  await db.schema.createTable('user_item_events', (t) => {
    t.uuid('item_id').primary();
    t.string('item_kind', 20).notNullable().defaultTo('EVENT');
    t.foreign(['item_id', 'item_kind'])
      .references(['id', 'item_kind'])
      .inTable('user_items')
      .onDelete('CASCADE');
    t.date('start_date').notNullable();
    t.time('start_time').nullable();
    t.string('timezone', 100).notNullable();
    t.boolean('all_day').notNullable();
    t.integer('duration_seconds').nullable();
    t.integer('duration_days').nullable();
    t.time('all_day_reminder_time').nullable();
    t.string('fold_policy', 10).notNullable().defaultTo('EARLIER');
    t.text('location').nullable();
    t.text('meeting_url').nullable();
    t.index(['start_date', 'item_id']);
  });
  await db.raw(`ALTER TABLE public.user_item_events ADD CONSTRAINT lapse_event_details CHECK(
    item_kind='EVENT' AND fold_policy IN ('EARLIER','LATER') AND char_length(timezone) BETWEEN 1 AND 100
    AND (location IS NULL OR char_length(location)<=255)
    AND (meeting_url IS NULL OR (char_length(meeting_url)<=2048 AND meeting_url LIKE 'https://%'))
    AND ((all_day AND start_time IS NULL AND duration_seconds IS NULL AND duration_days IS NOT NULL
          AND duration_days BETWEEN 1 AND 366 AND all_day_reminder_time IS NOT NULL)
      OR (NOT all_day AND start_time IS NOT NULL AND duration_days IS NULL AND all_day_reminder_time IS NULL
          AND (duration_seconds IS NULL OR duration_seconds BETWEEN 1 AND 31622400))))`);

  await db.schema.createTable('master_category_item_types', (t) => {
    t.integer('mc_id')
      .notNullable()
      .references('id')
      .inTable('master_categories');
    t.string('item_kind', 20).notNullable();
    t.boolean('is_active').notNullable().defaultTo(true);
    t.primary(['mc_id', 'item_kind']);
  });
  await db.raw(`ALTER TABLE public.master_category_item_types ADD CHECK(item_kind IN ('EXPIRATION','EVENT'));
    ALTER TABLE public.master_items ADD CONSTRAINT lapse_master_category_pair UNIQUE(id,mc_id)`);
  await db.schema.createTable('master_item_templates', (t) => {
    t.bigInteger('mi_id').notNullable();
    t.integer('mc_id').notNullable();
    t.string('item_kind', 20).notNullable();
    t.string('template_key', 100).notNullable().unique();
    t.jsonb('defaults').notNullable().defaultTo('{}');
    t.boolean('is_active').notNullable().defaultTo(true);
    t.primary(['mi_id', 'item_kind']);
    t.unique(['mi_id', 'mc_id', 'item_kind']);
    t.foreign(['mi_id', 'mc_id'])
      .references(['id', 'mc_id'])
      .inTable('master_items')
      .onDelete('CASCADE');
    t.foreign(['mc_id', 'item_kind'])
      .references(['mc_id', 'item_kind'])
      .inTable('master_category_item_types');
  });
  await db('master_category_item_types').insert(
    db('master_categories').select(
      'id as mc_id',
      db.raw("'EXPIRATION' AS item_kind"),
    ),
  );
  await db.raw(`INSERT INTO public.master_item_templates(mi_id,mc_id,item_kind,template_key)
    SELECT id,mc_id,'EXPIRATION','expiration:'||id::text FROM public.master_items`);
  // Existing categories/IDs remain intact. New categories use actual category art.
  const art = (await db('master_categories').where('name', 'Others').first())
    .image_path;
  for (const name of ['Work', 'Personal']) {
    await db('master_categories')
      .insert({ name, image_path: art, is_active: true })
      .onConflict('name')
      .ignore();
  }
  for (const name of ['Others', 'Travel', 'Work', 'Personal']) {
    const category = await db('master_categories').where('name', name).first();
    if (!category) throw new Error('Required event category missing');
    await db('master_category_item_types')
      .insert({ mc_id: category.id, item_kind: 'EVENT' })
      .onConflict(['mc_id', 'item_kind'])
      .ignore();
  }
  for (const [key, name, category, defaults] of [
    [
      'meeting',
      'Meeting',
      'Work',
      { repeatMode: 'ONCE', allDay: false, durationMinutes: 60 },
    ],
    [
      'interview',
      'Interview',
      'Work',
      { repeatMode: 'ONCE', allDay: false, durationMinutes: 60 },
    ],
    [
      'appointment',
      'Appointment',
      'Personal',
      { repeatMode: 'ONCE', allDay: false, durationMinutes: 30 },
    ],
    [
      'birthday',
      'Birthday',
      'Personal',
      { repeatMode: 'RECURRING', recurrenceYears: 1, allDay: true },
    ],
    [
      'anniversary',
      'Anniversary',
      'Personal',
      { repeatMode: 'RECURRING', recurrenceYears: 1, allDay: true },
    ],
    [
      'travel',
      'Travel schedule',
      'Travel',
      { repeatMode: 'ONCE', allDay: false },
    ],
    [
      'personal',
      'Personal event',
      'Personal',
      { repeatMode: 'ONCE', allDay: false },
    ],
  ]) {
    if (
      await db('master_item_templates')
        .where('template_key', 'event:' + key)
        .first()
    )
      continue;
    const mc = await db('master_categories').where('name', category).first();
    const [master] = await db('master_items')
      .insert({ mc_id: mc.id, name, is_active: true })
      .returning('id');
    await db('master_item_templates').insert({
      mi_id: master.id,
      mc_id: mc.id,
      item_kind: 'EVENT',
      template_key: 'event:' + key,
      defaults: JSON.stringify(defaults),
    });
  }
  await db.raw(`ALTER TABLE public.user_items ADD CONSTRAINT lapse_owned_category_type
    FOREIGN KEY(mc_id,item_kind) REFERENCES public.master_category_item_types(mc_id,item_kind),
    ADD CONSTRAINT lapse_owned_template FOREIGN KEY(mi_id,mc_id,item_kind)
    REFERENCES public.master_item_templates(mi_id,mc_id,item_kind) ON DELETE SET NULL(mi_id)`);
  await db.schema.alterTable('notification_preferences', (t) => {
    t.jsonb('event_timed_offsets_minutes').notNullable().defaultTo('[15]');
    t.jsonb('event_all_day_offsets_days').notNullable().defaultTo('[0]');
  });
  await db.schema.alterTable('notification_item_preferences', (t) => {
    t.jsonb('event_offsets').nullable();
    t.foreign(['item_id', 'user_id'])
      .references(['id', 'user_id'])
      .inTable('user_items')
      .onDelete('CASCADE');
  });
  await db.raw(`CREATE FUNCTION public.lapse_valid_event_offsets(value jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE SET search_path='' AS $$
      SELECT CASE WHEN value IS NULL THEN true WHEN jsonb_typeof(value)<>'array' THEN false
      ELSE jsonb_array_length(value)<=10 AND NOT EXISTS(
        SELECT 1 FROM jsonb_array_elements(value) o WHERE jsonb_typeof(o)<>'object'
        OR o->>'unit' NOT IN ('DAY','MINUTE') OR o->>'unit' IS NULL OR jsonb_typeof(o->'value') IS DISTINCT FROM 'number'
        OR CASE WHEN jsonb_typeof(o->'value')='number' THEN
          (o->>'value')::numeric<0 OR (o->>'value')::numeric<>trunc((o->>'value')::numeric)
          OR (o->>'value')::numeric>CASE WHEN o->>'unit'='DAY' THEN 365 ELSE 525600 END ELSE true END)
        AND jsonb_array_length(value)=(SELECT count(DISTINCT o) FROM jsonb_array_elements(value) o)
      END $$;
    ALTER TABLE public.notification_item_preferences ADD CHECK(public.lapse_valid_event_offsets(event_offsets));
    CREATE FUNCTION public.lapse_event_integrity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
    DECLARE target uuid; kind text; detail public.user_item_events; pref public.notification_item_preferences;
    BEGIN
      IF TG_TABLE_NAME='user_items' THEN target=COALESCE(NEW.id,OLD.id); ELSE target=COALESCE(NEW.item_id,OLD.item_id); END IF;
      SELECT item_kind INTO kind FROM public.user_items WHERE id=target;
      IF NOT FOUND THEN RETURN NULL; END IF;
      SELECT * INTO detail FROM public.user_item_events WHERE item_id=target;
      IF (kind='EVENT' AND NOT FOUND) OR (kind='EXPIRATION' AND FOUND) THEN
        RAISE EXCEPTION 'Item type and event details must agree' USING ERRCODE='23514'; END IF;
      SELECT * INTO pref FROM public.notification_item_preferences WHERE item_id=target;
      IF FOUND AND ((kind='EXPIRATION' AND pref.event_offsets IS NOT NULL) OR
        (kind='EVENT' AND pref.mode='OVERRIDE' AND (pref.event_offsets IS NULL OR jsonb_array_length(pref.event_offsets)=0 OR EXISTS(
          SELECT 1 FROM jsonb_array_elements(pref.event_offsets) o WHERE o->>'unit'<>CASE WHEN detail.all_day THEN 'DAY' ELSE 'MINUTE' END)))) THEN
        RAISE EXCEPTION 'Reminder offset units must match the item' USING ERRCODE='23514'; END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER lapse_item_event_child AFTER INSERT OR UPDATE ON public.user_items
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.lapse_event_integrity();
    CREATE CONSTRAINT TRIGGER lapse_event_parent AFTER INSERT OR UPDATE OR DELETE ON public.user_item_events
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.lapse_event_integrity();
    CREATE CONSTRAINT TRIGGER lapse_event_preference_units AFTER INSERT OR UPDATE ON public.notification_item_preferences
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.lapse_event_integrity();
    REVOKE ALL ON FUNCTION public.lapse_valid_event_offsets(jsonb),public.lapse_event_integrity() FROM PUBLIC,anon,authenticated;
    GRANT EXECUTE ON FUNCTION public.lapse_valid_event_offsets(jsonb) TO service_role`);
  for (const table of [
    'user_item_events',
    'master_category_item_types',
    'master_item_templates',
  ]) {
    await db.raw('ALTER TABLE public.?? ENABLE ROW LEVEL SECURITY', [table]);
    await db.raw(
      'REVOKE ALL ON TABLE public.?? FROM PUBLIC,anon,authenticated',
      [table],
    );
    await db.raw(
      'GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.?? TO service_role',
      [table],
    );
  }
};
exports.down = async () => {
  throw new Error(
    'Use a forward migration; preserve event records and catalog IDs',
  );
};
