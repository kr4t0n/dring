CREATE TABLE "registration_invite_managers" (
	"invite_id" uuid NOT NULL,
	"manager_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_invite_managers_invite_id_manager_id_pk" PRIMARY KEY("invite_id","manager_id")
);
--> statement-breakpoint
CREATE TABLE "user_managers" (
	"user_id" uuid NOT NULL,
	"manager_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_managers_user_id_manager_id_pk" PRIMARY KEY("user_id","manager_id"),
	CONSTRAINT "user_managers_no_self" CHECK ("user_managers"."user_id" <> "user_managers"."manager_id")
);
--> statement-breakpoint
ALTER TABLE "registration_invites" DROP CONSTRAINT "registration_invites_manager_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_manager_id_users_id_fk";
--> statement-breakpoint
DROP INDEX "users_manager_id_idx";--> statement-breakpoint
ALTER TABLE "registration_invite_managers" ADD CONSTRAINT "registration_invite_managers_invite_id_registration_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."registration_invites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration_invite_managers" ADD CONSTRAINT "registration_invite_managers_manager_id_users_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_managers" ADD CONSTRAINT "user_managers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_managers" ADD CONSTRAINT "user_managers_manager_id_users_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "registration_invite_managers_manager_id_idx" ON "registration_invite_managers" USING btree ("manager_id");--> statement-breakpoint
CREATE INDEX "user_managers_manager_id_idx" ON "user_managers" USING btree ("manager_id");--> statement-breakpoint
INSERT INTO "registration_invite_managers" ("invite_id", "manager_id")
SELECT "id", "manager_id" FROM "registration_invites"
WHERE "manager_id" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "user_managers" ("user_id", "manager_id")
SELECT "id", "manager_id" FROM "users"
WHERE "manager_id" IS NOT NULL AND "id" <> "manager_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "registration_invites" DROP COLUMN "manager_id";--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN "manager_id";