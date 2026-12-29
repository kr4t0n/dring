ALTER TYPE "public"."match_status" ADD VALUE 'scheduled' BEFORE 'active';--> statement-breakpoint
ALTER TYPE "public"."ticket_status" ADD VALUE 'dropped';--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "starts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "dropped_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "matches_status_starts_idx" ON "matches" USING btree ("status","starts_at");--> statement-breakpoint
CREATE INDEX "matches_status_ends_idx" ON "matches" USING btree ("status","ends_at");--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_valid_window" CHECK ("matches"."starts_at" IS NULL OR "matches"."ends_at" IS NULL OR "matches"."ends_at" > "matches"."starts_at");