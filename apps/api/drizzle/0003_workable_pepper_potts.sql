CREATE TYPE "public"."user_approval_status" AS ENUM('approved', 'pending', 'rejected');--> statement-breakpoint
CREATE TABLE "registration_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"roles" jsonb DEFAULT '["annotator"]'::jsonb NOT NULL,
	"max_uses" integer DEFAULT 1 NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"require_approval" boolean DEFAULT true NOT NULL,
	"allowed_email_domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_invites_uses_check" CHECK ("registration_invites"."used_count" >= 0 AND "registration_invites"."max_uses" >= 1 AND "registration_invites"."used_count" <= "registration_invites"."max_uses")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "canonical_email" text;--> statement-breakpoint
UPDATE "users" SET "canonical_email" = CASE
	WHEN split_part(lower(trim("email")), '@', 2) IN ('gmail.com', 'googlemail.com')
		THEN replace(split_part(split_part(lower(trim("email")), '@', 1), '+', 1), '.', '') || '@gmail.com'
	ELSE split_part(split_part(lower(trim("email")), '@', 1), '+', 1) || '@' || split_part(lower(trim("email")), '@', 2)
END WHERE "canonical_email" IS NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "canonical_email" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "approval_status" "user_approval_status" DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "invite_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "registered_ip" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "registered_device_id" text;--> statement-breakpoint
ALTER TABLE "registration_invites" ADD CONSTRAINT "registration_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "registration_invites_code_unique" ON "registration_invites" USING btree ("code");--> statement-breakpoint
CREATE INDEX "registration_invites_created_at_idx" ON "registration_invites" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_invite_id_registration_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."registration_invites"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_canonical_email_unique" ON "users" USING btree ("canonical_email");