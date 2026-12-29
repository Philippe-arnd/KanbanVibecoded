-- IF NOT EXISTS: a database made by `drizzle-kit push` (CI, old installs) already has them.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "uid" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tasks_user_id_uid_idx" ON "tasks" USING btree ("user_id","uid");
