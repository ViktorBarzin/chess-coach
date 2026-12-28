CREATE TABLE "drill" (
	"player_id" varchar(255) NOT NULL,
	"id" text NOT NULL,
	"kind" text NOT NULL,
	"source" jsonb NOT NULL,
	"area" text,
	"phase" text,
	"added_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	"seq" bigserial NOT NULL,
	CONSTRAINT "drill_player_id_id_pk" PRIMARY KEY("player_id","id"),
	CONSTRAINT "drill_seq_unique" UNIQUE("seq"),
	CONSTRAINT "drill_kind_check" CHECK ("drill"."kind" in ('mistake', 'puzzle', 'opening')),
	CONSTRAINT "drill_area_check" CHECK ("drill"."area" in ('opening', 'middlegame', 'endgame', 'rushed', 'time_trouble', 'missed_wins')),
	CONSTRAINT "drill_phase_check" CHECK ("drill"."phase" in ('opening', 'middlegame', 'endgame'))
);
--> statement-breakpoint
CREATE TABLE "push_subscription" (
	"endpoint" text PRIMARY KEY NOT NULL,
	"player_id" varchar(255) NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "puzzle" (
	"id" text PRIMARY KEY NOT NULL,
	"fen" text NOT NULL,
	"moves" text[] NOT NULL,
	"rating" integer NOT NULL,
	"themes" text[] NOT NULL,
	"popularity" integer NOT NULL,
	"plays" integer NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reminder_sent" (
	"player_id" varchar(255) NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminder_sent_player_id_day_pk" PRIMARY KEY("player_id","day")
);
--> statement-breakpoint
ALTER TABLE "drill" ADD CONSTRAINT "drill_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_sent" ADD CONSTRAINT "reminder_sent_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drill_player_seq_idx" ON "drill" USING btree ("player_id","seq");--> statement-breakpoint
CREATE INDEX "push_subscription_player_idx" ON "push_subscription" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "puzzle_themes_idx" ON "puzzle" USING gin ("themes");--> statement-breakpoint
CREATE INDEX "puzzle_rating_idx" ON "puzzle" USING btree ("rating");