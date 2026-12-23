CREATE TABLE "cart_constraints" (
	"user_id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"group_id" text,
	"portions" integer,
	"cap_inr" integer,
	"diners" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "order_previews" ADD COLUMN "constraint_digest" text;--> statement-breakpoint
ALTER TABLE "cart_constraints" ADD CONSTRAINT "cart_constraints_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;