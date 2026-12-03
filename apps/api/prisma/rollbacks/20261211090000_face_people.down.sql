-- Rollback of migrations/20261211090000_face_people. Run by hand, after setting FACE_PEOPLE_ENABLED off:
--   npx prisma db execute --file prisma/rollbacks/20261211090000_face_people.down.sql --schema prisma/schema.prisma
-- Only the People groups and names are lost. Guests, their matches, galleries and the wedding photos stay.

DROP TABLE IF EXISTS "face_person_faces";
DROP TABLE IF EXISTS "face_people";
DROP TABLE IF EXISTS "face_people_photos";
DROP TABLE IF EXISTS "face_guest_faces";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261211090000_face_people';
