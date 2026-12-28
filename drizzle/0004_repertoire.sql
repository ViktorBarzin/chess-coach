CREATE TABLE "explorer_cache" (
	"position_key" text NOT NULL,
	"band" smallint NOT NULL,
	"body" jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "explorer_cache_position_key_band_pk" PRIMARY KEY("position_key","band")
);
--> statement-breakpoint
CREATE TABLE "repertoire_base" (
	"player_id" varchar(255) NOT NULL,
	"colour" text NOT NULL,
	"tree" jsonb NOT NULL,
	"built_at" timestamp with time zone NOT NULL,
	"inputs_hash" text NOT NULL,
	"seq" bigserial NOT NULL,
	CONSTRAINT "repertoire_base_player_id_colour_pk" PRIMARY KEY("player_id","colour"),
	CONSTRAINT "repertoire_base_seq_unique" UNIQUE("seq"),
	CONSTRAINT "repertoire_base_colour_check" CHECK ("repertoire_base"."colour" in ('white', 'black'))
);
--> statement-breakpoint
CREATE TABLE "repertoire_eval" (
	"position_key" text PRIMARY KEY NOT NULL,
	"cp" integer,
	"mate" integer,
	"best" text,
	"pv" text[] DEFAULT '{}'::text[] NOT NULL,
	"nodes" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "repertoire_base" ADD CONSTRAINT "repertoire_base_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;