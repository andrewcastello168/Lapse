const fs = require('node:fs');
const path = require('node:path');
exports.up = async (db) => {
  await db.raw(
    fs.readFileSync(path.join(__dirname, 'sql', 'event-delivery.sql'), 'utf8'),
  );
  // Extend the deployed expiration RPCs without changing their signatures or keys.
  for (const [signature, edits] of [
    [
      'public.lapse_push_batch()',
      [
        [
          "expiry_type<>'NEVER'",
          "item_kind='EXPIRATION' AND expiry_type<>'NEVER'",
          1,
        ],
        [
          'd.enabled AND d.token_version',
          'd.enabled AND d.scheduled_ready_at IS NOT NULL AND d.token_version',
          2,
        ],
      ],
    ],
    [
      'public.lapse_push_claim(jsonb)',
      [
        [
          "item.expiry_type='NEVER'",
          "item.item_kind<>'EXPIRATION' OR item.expiry_type='NEVER'",
          1,
        ],
        [
          'IF pref.enabled IS DISTINCT FROM true',
          "IF (device.scheduled_ready_at <= (row->>'scheduledAt')::timestamptz) IS NOT TRUE OR pref.enabled IS DISTINCT FROM true",
          1,
        ],
      ],
    ],
  ]) {
    let definition = (
      await db.raw('SELECT pg_get_functiondef(?::regprocedure) AS sql', [
        signature,
      ])
    ).rows[0].sql;
    for (const [from, to, matches] of edits) {
      if (definition.split(from).length - 1 !== matches)
        throw new Error(
          'Unexpected legacy notification RPC; review before upgrading',
        );
      definition = definition.replaceAll(from, to);
    }
    await db.raw(definition);
  }
};
exports.down = async () => {
  throw new Error('Use a forward migration; retain delivery history');
};
