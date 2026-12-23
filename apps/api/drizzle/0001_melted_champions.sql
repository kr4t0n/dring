ALTER TABLE "artifacts" ALTER COLUMN "generated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "artifacts" ALTER COLUMN "source_s3_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "artifacts" ALTER COLUMN "source_mime_type" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "dataset" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "job_id" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "trial_run_id" text;--> statement-breakpoint
ALTER TABLE "artifacts" ADD COLUMN "handoff_matched" boolean;--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "alias" text;--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "reasoning_effort" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "dataset" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "task_type" text;--> statement-breakpoint
CREATE INDEX "artifacts_dataset_idx" ON "artifacts" USING btree ("dataset");--> statement-breakpoint
CREATE INDEX "artifacts_external_id_idx" ON "artifacts" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "tasks_dataset_idx" ON "tasks" USING btree ("dataset");