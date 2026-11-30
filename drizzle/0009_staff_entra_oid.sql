ALTER TABLE "staff" ADD COLUMN "entra_oid" text;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_entra_oid_unique" UNIQUE("entra_oid");