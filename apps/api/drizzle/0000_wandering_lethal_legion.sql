CREATE TYPE "public"."artifact_category" AS ENUM('slides', 'sheet', 'html');--> statement-breakpoint
CREATE TYPE "public"."artifact_status" AS ENUM('ready', 'archived', 'invalid');--> statement-breakpoint
CREATE TYPE "public"."canonical_overall_choice" AS ENUM('A', 'B', 'tie', 'both_bad');--> statement-breakpoint
CREATE TYPE "public"."display_order" AS ENUM('AB', 'BA');--> statement-breakpoint
CREATE TYPE "public"."match_status" AS ENUM('draft', 'active', 'completed', 'archived');--> statement-breakpoint
CREATE TYPE "public"."match_type" AS ENUM('model_vs_model', 'multi_model_pool', 'same_model_trials');--> statement-breakpoint
CREATE TYPE "public"."raw_overall_choice" AS ENUM('left', 'right', 'tie', 'both_bad');--> statement-breakpoint
CREATE TYPE "public"."review_decision" AS ENUM('approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."ticket_status" AS ENUM('open', 'assigned', 'in_progress', 'submitted', 'in_review', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('annotator', 'reviewer', 'viewer', 'admin');--> statement-breakpoint
CREATE TABLE "annotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_item_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"match_pair_id" uuid NOT NULL,
	"annotator_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"raw_overall_choice" "raw_overall_choice" NOT NULL,
	"canonical_overall_choice" "canonical_overall_choice" NOT NULL,
	"raw_dimension_scores" jsonb NOT NULL,
	"canonical_dimension_scores" jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"time_spent_ms" integer DEFAULT 0 NOT NULL,
	"is_draft" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"category" "artifact_category" DEFAULT 'slides' NOT NULL,
	"domain" text NOT NULL,
	"task_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"model_id" uuid NOT NULL,
	"trial" integer DEFAULT 1 NOT NULL,
	"generated_at" timestamp with time zone NOT NULL,
	"source_s3_key" text NOT NULL,
	"source_mime_type" text NOT NULL,
	"preview_manifest" jsonb NOT NULL,
	"status" "artifact_status" DEFAULT 'ready' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judge_annotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"judge_run_id" uuid NOT NULL,
	"match_pair_id" uuid NOT NULL,
	"display_order" "display_order" NOT NULL,
	"raw_overall_choice" "raw_overall_choice" NOT NULL,
	"canonical_overall_choice" "canonical_overall_choice" NOT NULL,
	"raw_dimension_scores" jsonb NOT NULL,
	"canonical_dimension_scores" jsonb NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judge_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"judge_model" text NOT NULL,
	"rubric_template_id" uuid NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "match_pairs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"artifact_a_id" uuid NOT NULL,
	"artifact_b_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_pairs_ordered_artifacts" CHECK ("match_pairs"."artifact_a_id" < "match_pairs"."artifact_b_id")
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"category" "artifact_category" DEFAULT 'slides' NOT NULL,
	"rubric_template_id" uuid NOT NULL,
	"match_type" "match_type" DEFAULT 'multi_model_pool' NOT NULL,
	"split_config" jsonb NOT NULL,
	"status" "match_status" DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "models" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"provider" text DEFAULT 'unknown' NOT NULL,
	"version" text DEFAULT 'latest' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"prompt_text" text NOT NULL,
	"system_prompt" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rubric_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category" "artifact_category" DEFAULT 'slides' NOT NULL,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"require_note" boolean DEFAULT false NOT NULL,
	"dimensions" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_key" text NOT NULL,
	"category" "artifact_category" DEFAULT 'slides' NOT NULL,
	"domain" text NOT NULL,
	"title" text NOT NULL,
	"reference_s3_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ticket_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"match_pair_id" uuid NOT NULL,
	"item_order" integer NOT NULL,
	"display_order" "display_order" NOT NULL,
	"is_consistency_check" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ticket_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"decision" "review_decision" NOT NULL,
	"summary_comment" text DEFAULT '' NOT NULL,
	"item_feedback" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"sequence_number" integer NOT NULL,
	"annotator_id" uuid,
	"reviewer_id" uuid,
	"status" "ticket_status" DEFAULT 'open' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"assigned_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role" "user_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_user_id_role_pk" PRIMARY KEY("user_id","role")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_ticket_item_id_ticket_items_id_fk" FOREIGN KEY ("ticket_item_id") REFERENCES "public"."ticket_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_match_pair_id_match_pairs_id_fk" FOREIGN KEY ("match_pair_id") REFERENCES "public"."match_pairs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_annotator_id_users_id_fk" FOREIGN KEY ("annotator_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifacts" ADD CONSTRAINT "artifacts_model_id_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."models"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_annotations" ADD CONSTRAINT "judge_annotations_judge_run_id_judge_runs_id_fk" FOREIGN KEY ("judge_run_id") REFERENCES "public"."judge_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_annotations" ADD CONSTRAINT "judge_annotations_match_pair_id_match_pairs_id_fk" FOREIGN KEY ("match_pair_id") REFERENCES "public"."match_pairs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_runs" ADD CONSTRAINT "judge_runs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judge_runs" ADD CONSTRAINT "judge_runs_rubric_template_id_rubric_templates_id_fk" FOREIGN KEY ("rubric_template_id") REFERENCES "public"."rubric_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_pairs" ADD CONSTRAINT "match_pairs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_pairs" ADD CONSTRAINT "match_pairs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_pairs" ADD CONSTRAINT "match_pairs_prompt_id_prompts_id_fk" FOREIGN KEY ("prompt_id") REFERENCES "public"."prompts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_pairs" ADD CONSTRAINT "match_pairs_artifact_a_id_artifacts_id_fk" FOREIGN KEY ("artifact_a_id") REFERENCES "public"."artifacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_pairs" ADD CONSTRAINT "match_pairs_artifact_b_id_artifacts_id_fk" FOREIGN KEY ("artifact_b_id") REFERENCES "public"."artifacts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_rubric_template_id_rubric_templates_id_fk" FOREIGN KEY ("rubric_template_id") REFERENCES "public"."rubric_templates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matches" ADD CONSTRAINT "matches_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompts" ADD CONSTRAINT "prompts_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_items" ADD CONSTRAINT "ticket_items_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_items" ADD CONSTRAINT "ticket_items_match_pair_id_match_pairs_id_fk" FOREIGN KEY ("match_pair_id") REFERENCES "public"."match_pairs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_reviews" ADD CONSTRAINT "ticket_reviews_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_reviews" ADD CONSTRAINT "ticket_reviews_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_annotator_id_users_id_fk" FOREIGN KEY ("annotator_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "annotations_ticket_item_revision_unique" ON "annotations" USING btree ("ticket_item_id","revision");--> statement-breakpoint
CREATE INDEX "annotations_match_idx" ON "annotations" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "annotations_match_pair_idx" ON "annotations" USING btree ("match_pair_id");--> statement-breakpoint
CREATE INDEX "annotations_ticket_revision_idx" ON "annotations" USING btree ("ticket_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "artifacts_task_prompt_model_trial_unique" ON "artifacts" USING btree ("task_id","prompt_id","model_id","trial");--> statement-breakpoint
CREATE INDEX "artifacts_category_domain_idx" ON "artifacts" USING btree ("category","domain");--> statement-breakpoint
CREATE INDEX "artifacts_model_idx" ON "artifacts" USING btree ("model_id");--> statement-breakpoint
CREATE UNIQUE INDEX "judge_annotations_run_pair_order_unique" ON "judge_annotations" USING btree ("judge_run_id","match_pair_id","display_order");--> statement-breakpoint
CREATE UNIQUE INDEX "match_pairs_canonical_unique" ON "match_pairs" USING btree ("match_id","artifact_a_id","artifact_b_id");--> statement-breakpoint
CREATE INDEX "match_pairs_match_idx" ON "match_pairs" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "matches_status_idx" ON "matches" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "models_name_unique" ON "models" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "prompts_task_version_unique" ON "prompts" USING btree ("task_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "rubric_templates_name_version_unique" ON "rubric_templates" USING btree ("name","version");--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_external_key_unique" ON "tasks" USING btree ("external_key");--> statement-breakpoint
CREATE INDEX "tasks_category_domain_idx" ON "tasks" USING btree ("category","domain");--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_items_ticket_order_unique" ON "ticket_items" USING btree ("ticket_id","item_order");--> statement-breakpoint
CREATE INDEX "ticket_items_ticket_idx" ON "ticket_items" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "ticket_items_match_pair_idx" ON "ticket_items" USING btree ("match_pair_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_reviews_ticket_revision_unique" ON "ticket_reviews" USING btree ("ticket_id","revision");--> statement-breakpoint
CREATE INDEX "ticket_reviews_reviewer_idx" ON "ticket_reviews" USING btree ("reviewer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_match_seq_unique" ON "tickets" USING btree ("match_id","sequence_number");--> statement-breakpoint
CREATE INDEX "tickets_annotator_status_idx" ON "tickets" USING btree ("annotator_id","status");--> statement-breakpoint
CREATE INDEX "tickets_reviewer_status_idx" ON "tickets" USING btree ("reviewer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique" ON "users" USING btree ("email");