ALTER TABLE "residents" ADD COLUMN "salesforce_id" text;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "salesforce_project_id" text;--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "salesforce_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "residents" ADD CONSTRAINT "residents_salesforce_id_unique" UNIQUE("salesforce_id");--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_salesforce_project_id_unique" UNIQUE("salesforce_project_id");