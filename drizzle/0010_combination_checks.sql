CREATE TABLE "combination" (
	"game_id" text NOT NULL,
	"ply" smallint NOT NULL,
	"length" smallint NOT NULL,
	"tail_pv" text[] NOT NULL,
	"nodes" integer NOT NULL,
	"engine_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "combination_game_id_ply_pk" PRIMARY KEY("game_id","ply"),
	CONSTRAINT "combination_length_check" CHECK ("combination"."length" between 1 and 3)
);
--> statement-breakpoint
CREATE TABLE "combination_move_eval" (
	"game_id" text NOT NULL,
	"ply" smallint NOT NULL,
	"step" smallint NOT NULL,
	"uci" text NOT NULL,
	"cp" integer,
	"mate" integer,
	"nodes" integer NOT NULL,
	CONSTRAINT "combination_move_eval_game_id_ply_step_uci_pk" PRIMARY KEY("game_id","ply","step","uci")
);
--> statement-breakpoint
CREATE TABLE "combination_step" (
	"game_id" text NOT NULL,
	"ply" smallint NOT NULL,
	"step" smallint NOT NULL,
	"reply" text NOT NULL,
	"fen" text NOT NULL,
	"line_move" text NOT NULL,
	CONSTRAINT "combination_step_game_id_ply_step_pk" PRIMARY KEY("game_id","ply","step"),
	CONSTRAINT "combination_step_step_check" CHECK ("combination_step"."step" between 2 and 3)
);
--> statement-breakpoint
ALTER TABLE "engine_job" DROP CONSTRAINT "engine_job_kind_check";--> statement-breakpoint
ALTER TABLE "engine_job" DROP CONSTRAINT "engine_job_priority_check";--> statement-breakpoint
ALTER TABLE "combination" ADD CONSTRAINT "combination_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combination_move_eval" ADD CONSTRAINT "combination_move_eval_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "combination_step" ADD CONSTRAINT "combination_step_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_job" ADD CONSTRAINT "engine_job_kind_check" CHECK ("engine_job"."kind" in ('game', 'moves', 'position', 'combination'));--> statement-breakpoint
ALTER TABLE "engine_job" ADD CONSTRAINT "engine_job_priority_check" CHECK ("engine_job"."priority" between 0 and 5);