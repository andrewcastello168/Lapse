// Shared private notes and explicit notification-body overrides. Existing rows
// keep NULL values, IDs, recurrence anchors and renewal confirmations.
exports.up = async (db) => {
  await db.schema.alterTable('user_items', (t) => {
    t.text('notes').nullable();
    t.text('notification_message').nullable();
  });
  await db.raw(`ALTER TABLE public.user_items
    ADD CONSTRAINT lapse_notes_length CHECK (notes IS NULL OR char_length(notes)<=4000),
    ADD CONSTRAINT lapse_notification_message_length CHECK (notification_message IS NULL OR
      (char_length(notification_message)<=300 AND octet_length(notification_message)<=1200))`);
};
exports.down = async () => {
  throw new Error(
    'Use a forward migration; do not delete owned notes or messages',
  );
};
