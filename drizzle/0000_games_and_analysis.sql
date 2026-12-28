CREATE TABLE "analysis" (
	"game_id" text PRIMARY KEY NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"nodes" integer,
	"engine_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"derived_at" timestamp with time zone,
	CONSTRAINT "analysis_state_check" CHECK ("analysis"."state" in ('queued', 'running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "app_setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chesscom_archive" (
	"username" varchar(64) NOT NULL,
	"month" text NOT NULL,
	"etag" text,
	"complete" boolean DEFAULT false NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chesscom_archive_username_month_pk" PRIMARY KEY("username","month"),
	CONSTRAINT "chesscom_archive_month_check" CHECK ("chesscom_archive"."month" ~ '^[0-9]{4}/[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "engine_job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"player_id" varchar(255),
	"priority" smallint NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"handbacks" smallint DEFAULT 0 NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "engine_job_kind_check" CHECK ("engine_job"."kind" in ('game', 'moves', 'position')),
	CONSTRAINT "engine_job_priority_check" CHECK ("engine_job"."priority" between 0 and 4),
	CONSTRAINT "engine_job_status_check" CHECK ("engine_job"."status" in ('queued', 'running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "game" (
	"id" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"white" varchar(64) NOT NULL,
	"black" varchar(64) NOT NULL,
	"white_rating" integer NOT NULL,
	"black_rating" integer NOT NULL,
	"time_class" text NOT NULL,
	"time_control" text NOT NULL,
	"end_time" timestamp with time zone NOT NULL,
	"white_result" text NOT NULL,
	"black_result" text NOT NULL,
	"moves" text[] NOT NULL,
	"clocks_cs" integer[],
	"pgn" text NOT NULL,
	CONSTRAINT "game_time_class_check" CHECK ("game"."time_class" in ('blitz', 'rapid'))
);
--> statement-breakpoint
CREATE TABLE "game_flag" (
	"game_id" text NOT NULL,
	"colour" text NOT NULL,
	"peak_win" real NOT NULL,
	"missed_win" boolean NOT NULL,
	"result" text NOT NULL,
	CONSTRAINT "game_flag_game_id_colour_pk" PRIMARY KEY("game_id","colour"),
	CONSTRAINT "game_flag_colour_check" CHECK ("game_flag"."colour" in ('white', 'black')),
	CONSTRAINT "game_flag_result_check" CHECK ("game_flag"."result" in ('win', 'draw', 'loss'))
);
--> statement-breakpoint
CREATE TABLE "import_status" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"delayed_until" timestamp with time zone,
	"backoff_s" integer DEFAULT 0 NOT NULL,
	"last_status" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_status_one_row_check" CHECK ("import_status"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "linked_account" (
	"player_id" varchar(255) NOT NULL,
	"username" varchar(64) NOT NULL,
	"active" boolean NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"set_aside_at" timestamp with time zone,
	"backfill_total" integer,
	"backfill_state" text DEFAULT 'running' NOT NULL,
	"last_check_at" timestamp with time zone,
	"engine_turn_at" timestamp with time zone,
	CONSTRAINT "linked_account_player_id_username_pk" PRIMARY KEY("player_id","username"),
	CONSTRAINT "linked_account_backfill_state_check" CHECK ("linked_account"."backfill_state" in ('running', 'done')),
	CONSTRAINT "linked_account_username_lower_check" CHECK ("linked_account"."username" = lower("linked_account"."username"))
);
--> statement-breakpoint
CREATE TABLE "log_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"player_id" varchar(255) NOT NULL,
	"seq" bigserial NOT NULL,
	"kind" text NOT NULL,
	"made_at" timestamp with time zone NOT NULL,
	"device_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "log_entry_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
CREATE TABLE "mistake" (
	"game_id" text NOT NULL,
	"ply" smallint NOT NULL,
	"colour" text NOT NULL,
	"fen" text NOT NULL,
	"played" text NOT NULL,
	"best" text NOT NULL,
	"win_before" real NOT NULL,
	"win_after" real NOT NULL,
	"loss" real NOT NULL,
	"phase" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"area" text NOT NULL,
	"clock_left_cs" integer,
	"spent_cs" integer,
	"ready" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mistake_game_id_ply_pk" PRIMARY KEY("game_id","ply"),
	CONSTRAINT "mistake_colour_check" CHECK ("mistake"."colour" in ('white', 'black')),
	CONSTRAINT "mistake_phase_check" CHECK ("mistake"."phase" in ('opening', 'middlegame', 'endgame')),
	CONSTRAINT "mistake_area_check" CHECK ("mistake"."area" in ('opening', 'middlegame', 'endgame', 'rushed', 'time_trouble', 'missed_wins'))
);
--> statement-breakpoint
CREATE TABLE "move_eval" (
	"game_id" text NOT NULL,
	"ply" smallint NOT NULL,
	"uci" text NOT NULL,
	"cp" integer,
	"mate" integer,
	"nodes" integer NOT NULL,
	CONSTRAINT "move_eval_game_id_ply_uci_pk" PRIMARY KEY("game_id","ply","uci")
);
--> statement-breakpoint
CREATE TABLE "player" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "player_game" (
	"player_id" varchar(255) NOT NULL,
	"game_id" text NOT NULL,
	"username" varchar(64) NOT NULL,
	"colour" text NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "player_game_player_id_game_id_pk" PRIMARY KEY("player_id","game_id"),
	CONSTRAINT "player_game_colour_check" CHECK ("player_game"."colour" in ('white', 'black')),
	CONSTRAINT "player_game_source_check" CHECK ("player_game"."source" in ('backfill', 'new'))
);
--> statement-breakpoint
CREATE TABLE "position_eval" (
	"game_id" text NOT NULL,
	"ply" smallint NOT NULL,
	"cp" integer,
	"mate" integer,
	"best" text,
	"pv" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "position_eval_game_id_ply_pk" PRIMARY KEY("game_id","ply")
);
--> statement-breakpoint
CREATE TABLE "weakness_week" (
	"player_id" varchar(255) NOT NULL,
	"week_start" date NOT NULL,
	"candidate" text NOT NULL,
	"cost" real NOT NULL,
	"games" integer NOT NULL,
	"thresholds" jsonb NOT NULL,
	"picked" boolean NOT NULL,
	CONSTRAINT "weakness_week_player_id_week_start_candidate_pk" PRIMARY KEY("player_id","week_start","candidate"),
	CONSTRAINT "weakness_week_candidate_check" CHECK ("weakness_week"."candidate" in ('opening', 'middlegame', 'endgame', 'rushed', 'time_trouble', 'missed_wins'))
);
--> statement-breakpoint
CREATE TABLE "access_requests" (
	"sub" varchar(255) PRIMARY KEY NOT NULL,
	"username" varchar(255) NOT NULL,
	"email" varchar(320),
	"name" varchar(255),
	"status" varchar(16) NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" varchar(255),
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth_account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "auth_session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "auth_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "auth_verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_checks" (
	"sub" varchar(255) PRIMARY KEY NOT NULL,
	"username" varchar(255) NOT NULL,
	"member" boolean NOT NULL,
	"admin" boolean NOT NULL,
	"source" varchar(16) NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "analysis" ADD CONSTRAINT "analysis_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engine_job" ADD CONSTRAINT "engine_job_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_flag" ADD CONSTRAINT "game_flag_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linked_account" ADD CONSTRAINT "linked_account_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "log_entry" ADD CONSTRAINT "log_entry_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mistake" ADD CONSTRAINT "mistake_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "move_eval" ADD CONSTRAINT "move_eval_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game" ADD CONSTRAINT "player_game_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_game" ADD CONSTRAINT "player_game_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_eval" ADD CONSTRAINT "position_eval_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weakness_week" ADD CONSTRAINT "weakness_week_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_auth_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "engine_job_queued_target_idx" ON "engine_job" USING btree ("kind","target") WHERE "engine_job"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "engine_job_claim_idx" ON "engine_job" USING btree ("status","priority","created_at");--> statement-breakpoint
CREATE INDEX "game_white_end_time_idx" ON "game" USING btree ("white","end_time");--> statement-breakpoint
CREATE INDEX "game_black_end_time_idx" ON "game" USING btree ("black","end_time");--> statement-breakpoint
CREATE UNIQUE INDEX "linked_account_one_active_idx" ON "linked_account" USING btree ("player_id") WHERE "linked_account"."active";--> statement-breakpoint
CREATE INDEX "linked_account_username_idx" ON "linked_account" USING btree ("username");--> statement-breakpoint
CREATE INDEX "log_entry_player_kind_made_idx" ON "log_entry" USING btree ("player_id","kind","made_at");--> statement-breakpoint
CREATE INDEX "player_game_player_username_idx" ON "player_game" USING btree ("player_id","username");--> statement-breakpoint
CREATE INDEX "player_game_game_idx" ON "player_game" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "auth_account_user_id_idx" ON "auth_account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_account_provider_subject_key" ON "auth_account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "auth_session_user_id_idx" ON "auth_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_verification_identifier_idx" ON "auth_verification" USING btree ("identifier");