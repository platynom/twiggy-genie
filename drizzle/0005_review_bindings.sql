ALTER TABLE "cart_constraints" ADD COLUMN "cuisine" text;--> statement-breakpoint
ALTER TABLE "cart_constraints" ADD COLUMN "max_spice" integer;--> statement-breakpoint
ALTER TABLE "cart_constraints" ADD COLUMN "max_eta_minutes" integer;--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "ready_digest" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "max_spice" integer;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "max_eta_minutes" integer;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "frozen_snapshot" jsonb;