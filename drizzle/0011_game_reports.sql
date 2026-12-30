CREATE TABLE "import_check" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" varchar(64) NOT NULL,
	"started_by" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"failure" text,
	CONSTRAINT "import_check_started_by_check" CHECK ("import_check"."started_by" in ('app', 'player'))
);
--> statement-breakpoint
CREATE TABLE "import_check_game" (
	"check_id" uuid NOT NULL,
	"game_id" text NOT NULL,
	CONSTRAINT "import_check_game_check_id_game_id_pk" PRIMARY KEY("check_id","game_id")
);
--> statement-breakpoint
CREATE TABLE "import_check_push" (
	"check_id" uuid NOT NULL,
	"player_id" varchar(255) NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_check_push_check_id_player_id_pk" PRIMARY KEY("check_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "analysis" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "analysis" ADD COLUMN "plies_done" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "analysis" ADD COLUMN "budget" text;--> statement-breakpoint
ALTER TABLE "linked_account" ADD COLUMN "check_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "import_check_game" ADD CONSTRAINT "import_check_game_check_id_import_check_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."import_check"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_check_game" ADD CONSTRAINT "import_check_game_game_id_game_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."game"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_check_push" ADD CONSTRAINT "import_check_push_check_id_import_check_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."import_check"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_check_push" ADD CONSTRAINT "import_check_push_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_check_username_started_idx" ON "import_check" USING btree ("username","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "import_check_game_game_idx" ON "import_check_game" USING btree ("game_id");--> statement-breakpoint
ALTER TABLE "analysis" ADD CONSTRAINT "analysis_budget_check" CHECK ("analysis"."budget" in ('deep', 'fast'));--> statement-breakpoint
-- 001 analysis.new-game-search (docs/adr/0005): 2,000,000 nodes on 4 threads,
-- only where the 0008 default still stands, so a value changed in production stays.
UPDATE "app_setting" SET "value" = '2000000'::jsonb WHERE "key" = 'engine.deep_nodes' AND "value" = '1000000'::jsonb;--> statement-breakpoint
INSERT INTO "app_setting" ("key", "value") VALUES ('engine.deep_threads', '4'::jsonb) ON CONFLICT DO NOTHING;--> statement-breakpoint
-- The engine keeper writes plies_done every 15 s and the claim writes
-- started_at. Only the analysis columns a Game bundle carries (state,
-- derived_at, budget) may move player_game.seq, or every device would pull
-- a running Game's bundle again on each heartbeat.
DROP TRIGGER "analysis_sync_touch_game" ON "analysis";--> statement-breakpoint
CREATE TRIGGER "analysis_sync_touch_game" AFTER INSERT ON "analysis" FOR EACH ROW EXECUTE FUNCTION "sync_touch_game"();--> statement-breakpoint
CREATE TRIGGER "analysis_sync_touch_game_update" AFTER UPDATE ON "analysis" FOR EACH ROW
	WHEN (OLD."state" IS DISTINCT FROM NEW."state" OR OLD."derived_at" IS DISTINCT FROM NEW."derived_at" OR OLD."budget" IS DISTINCT FROM NEW."budget")
	EXECUTE FUNCTION "sync_touch_game"();--> statement-breakpoint
-- check_requested_at is not on the device: a tap must not resend the linked_account row.
DROP TRIGGER "linked_account_sync_touch" ON "linked_account";--> statement-breakpoint
CREATE TRIGGER "linked_account_sync_touch" BEFORE UPDATE ON "linked_account" FOR EACH ROW EXECUTE FUNCTION "sync_touch"('engine_turn_at', 'backfill_total', 'check_requested_at');--> statement-breakpoint
-- Research R4: Analyses from before 005 are deep when searched at 1,000,000 nodes or more.
UPDATE "analysis" SET "budget" = CASE WHEN "nodes" >= 1000000 THEN 'deep' ELSE 'fast' END WHERE "nodes" IS NOT NULL AND "budget" IS NULL;--> statement-breakpoint
-- Research R3: every device pulls every Game bundle again, now with moves and quick.
UPDATE "player_game" SET "seq" = nextval('change_seq'), "tx" = pg_current_xact_id();
