-- Rollback of migrations/20261204090000_assign_team. Run by hand (turn ASSIGN_TEAM_ENABLED off first):
--   npx prisma db execute --file prisma/rollbacks/20261204090000_assign_team.down.sql --schema prisma/schema.prisma
-- Staff added with "Save to Staff list" stay (they are ordinary staff). Sent messages stay in WhatsApp history.

DROP TABLE IF EXISTS "booking_team_messages";
DROP TABLE IF EXISTS "booking_team_members";
DROP TABLE IF EXISTS "booking_teams";
DROP TABLE IF EXISTS "team_message_templates";
DROP TABLE IF EXISTS "team_categories";
DELETE FROM "platform_settings" WHERE "key" = 'team_message_defaults';
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261204090000_assign_team';
