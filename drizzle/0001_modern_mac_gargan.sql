ALTER TABLE "dishes" ADD COLUMN "veg_type" text DEFAULT 'veg' NOT NULL;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "prep_minutes" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "rating" double precision DEFAULT 4 NOT NULL;--> statement-breakpoint
ALTER TABLE "restaurants" ADD COLUMN "open_hours" text DEFAULT '10:00-23:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "restaurants" ADD COLUMN "is_open" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "restaurants" ADD COLUMN "price_band" integer DEFAULT 2 NOT NULL;