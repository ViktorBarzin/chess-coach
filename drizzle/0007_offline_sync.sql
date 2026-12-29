-- Spec 004 offline sync: one change counter for every synced row, the
-- writing transaction on each row, log entry versions and tombstones.
-- Additive: the old owned seq sequences stay. Existing data is rewritten
-- only to fill the new columns and to renumber seq, below.
CREATE SEQUENCE "change_seq";--> statement-breakpoint
-- drill, log_entry and repertoire_base each counted seq 1..N on their own
-- sequence, so rows of different tables share values. A pull pages the
-- merged rows by seq alone, so every seq must be unique across them:
-- renumber to m + 3*seq + k, which keeps each table's order, never meets a
-- value already in use (all are <= m) and differs per table by k.
DO $$
DECLARE
	m bigint := greatest(
		(SELECT max("seq") FROM "drill"),
		(SELECT max("seq") FROM "repertoire_base"),
		(SELECT max("seq") FROM "log_entry"),
		0
	);
BEGIN
	UPDATE "drill" SET "seq" = m + 3 * "seq";
	UPDATE "log_entry" SET "seq" = m + 3 * "seq" + 1;
	UPDATE "repertoire_base" SET "seq" = m + 3 * "seq" + 2;
	PERFORM setval('change_seq', greatest(
		(SELECT max("seq") FROM "drill"),
		(SELECT max("seq") FROM "repertoire_base"),
		(SELECT max("seq") FROM "log_entry"),
		1
	));
END;
$$;--> statement-breakpoint
CREATE TABLE "sync_tombstone" (
	"player_id" varchar(255) NOT NULL,
	"table_name" text NOT NULL,
	"key" text NOT NULL,
	"seq" bigint DEFAULT nextval('change_seq') NOT NULL,
	"tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	CONSTRAINT "sync_tombstone_player_id_table_name_key_pk" PRIMARY KEY("player_id","table_name","key")
);
--> statement-breakpoint
ALTER TABLE "drill" ALTER COLUMN "seq" SET DEFAULT nextval('change_seq');--> statement-breakpoint
ALTER TABLE "log_entry" ALTER COLUMN "seq" SET DEFAULT nextval('change_seq');--> statement-breakpoint
ALTER TABLE "repertoire_base" ALTER COLUMN "seq" SET DEFAULT nextval('change_seq');--> statement-breakpoint
ALTER TABLE "app_setting" ADD COLUMN "seq" bigint DEFAULT nextval('change_seq') NOT NULL;--> statement-breakpoint
ALTER TABLE "app_setting" ADD COLUMN "tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "drill" ADD COLUMN "tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "linked_account" ADD COLUMN "seq" bigint DEFAULT nextval('change_seq') NOT NULL;--> statement-breakpoint
ALTER TABLE "linked_account" ADD COLUMN "tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "log_entry" ADD COLUMN "tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "log_entry" ADD COLUMN "v" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "player_game" ADD COLUMN "seq" bigint DEFAULT nextval('change_seq') NOT NULL;--> statement-breakpoint
ALTER TABLE "player_game" ADD COLUMN "tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "repertoire_base" ADD COLUMN "tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "weakness_week" ADD COLUMN "seq" bigint DEFAULT nextval('change_seq') NOT NULL;--> statement-breakpoint
ALTER TABLE "weakness_week" ADD COLUMN "tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
CREATE INDEX "sync_tombstone_player_tx_idx" ON "sync_tombstone" USING btree ("player_id","tx");--> statement-breakpoint
CREATE INDEX "app_setting_tx_idx" ON "app_setting" USING btree ("tx");--> statement-breakpoint
CREATE INDEX "drill_player_tx_idx" ON "drill" USING btree ("player_id","tx");--> statement-breakpoint
CREATE INDEX "linked_account_player_tx_idx" ON "linked_account" USING btree ("player_id","tx");--> statement-breakpoint
CREATE INDEX "log_entry_player_tx_idx" ON "log_entry" USING btree ("player_id","tx");--> statement-breakpoint
CREATE INDEX "player_game_player_tx_idx" ON "player_game" USING btree ("player_id","tx");--> statement-breakpoint
CREATE INDEX "repertoire_base_player_tx_idx" ON "repertoire_base" USING btree ("player_id","tx");--> statement-breakpoint
CREATE INDEX "weakness_week_player_tx_idx" ON "weakness_week" USING btree ("player_id","tx");--> statement-breakpoint
-- An update that changes a synced row, or sets its seq, takes a fresh seq
-- from change_seq and the writing transaction. One that changes only the
-- columns named in TG_ARGV (which the device does not use, or which 003
-- moves without a new version, such as repertoire_base.built_at on an
-- unchanged rebuild) keeps both.
CREATE FUNCTION "sync_touch"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	ignored text[] := array['seq', 'tx'] || coalesce(TG_ARGV, '{}'::text[]);
BEGIN
	IF NEW.seq = OLD.seq AND (to_jsonb(NEW) - ignored) = (to_jsonb(OLD) - ignored) THEN
		NEW.seq := OLD.seq;
		NEW.tx := OLD.tx;
	ELSE
		NEW.seq := nextval('change_seq');
		NEW.tx := pg_current_xact_id();
	END IF;
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "drill_sync_touch" BEFORE UPDATE ON "drill" FOR EACH ROW EXECUTE FUNCTION "sync_touch"();--> statement-breakpoint
CREATE TRIGGER "player_game_sync_touch" BEFORE UPDATE ON "player_game" FOR EACH ROW EXECUTE FUNCTION "sync_touch"();--> statement-breakpoint
CREATE TRIGGER "repertoire_base_sync_touch" BEFORE UPDATE ON "repertoire_base" FOR EACH ROW EXECUTE FUNCTION "sync_touch"('built_at');--> statement-breakpoint
CREATE TRIGGER "weakness_week_sync_touch" BEFORE UPDATE ON "weakness_week" FOR EACH ROW EXECUTE FUNCTION "sync_touch"();--> statement-breakpoint
CREATE TRIGGER "linked_account_sync_touch" BEFORE UPDATE ON "linked_account" FOR EACH ROW EXECUTE FUNCTION "sync_touch"('engine_turn_at', 'backfill_total');--> statement-breakpoint
CREATE TRIGGER "app_setting_sync_touch" BEFORE UPDATE ON "app_setting" FOR EACH ROW EXECUTE FUNCTION "sync_touch"();--> statement-breakpoint
-- A Game bundle carries its Mistakes, flags and Analysis state, so a write
-- to any of them moves every player_game row of that Game. The Python
-- engine needs no change for it.
CREATE FUNCTION "sync_touch_game"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	UPDATE "player_game" SET "seq" = nextval('change_seq'), "tx" = pg_current_xact_id()
	WHERE "game_id" = NEW.game_id;
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "mistake_sync_touch_game" AFTER INSERT OR UPDATE ON "mistake" FOR EACH ROW EXECUTE FUNCTION "sync_touch_game"();--> statement-breakpoint
CREATE TRIGGER "game_flag_sync_touch_game" AFTER INSERT OR UPDATE ON "game_flag" FOR EACH ROW EXECUTE FUNCTION "sync_touch_game"();--> statement-breakpoint
CREATE TRIGGER "analysis_sync_touch_game" AFTER INSERT OR UPDATE ON "analysis" FOR EACH ROW EXECUTE FUNCTION "sync_touch_game"();--> statement-breakpoint
-- A row that leaves a Player leaves a tombstone, unless the Player itself is
-- gone: the cascade of an account deletion writes none. TG_ARGV names the
-- key columns; the key is their values joined by ':', as the pull builds it.
CREATE FUNCTION "sync_tombstone_on_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	old_row jsonb := to_jsonb(OLD);
	parts text[] := '{}';
	col text;
BEGIN
	IF NOT EXISTS (SELECT 1 FROM "player" WHERE "id" = OLD.player_id) THEN
		RETURN NULL;
	END IF;
	FOREACH col IN ARRAY TG_ARGV LOOP
		parts := parts || (old_row ->> col);
	END LOOP;
	INSERT INTO "sync_tombstone" ("player_id", "table_name", "key")
	VALUES (OLD.player_id, TG_TABLE_NAME, array_to_string(parts, ':'))
	ON CONFLICT ("player_id", "table_name", "key")
	DO UPDATE SET "seq" = nextval('change_seq'), "tx" = pg_current_xact_id();
	RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "player_game_sync_tombstone" AFTER DELETE ON "player_game" FOR EACH ROW EXECUTE FUNCTION "sync_tombstone_on_delete"('game_id');--> statement-breakpoint
CREATE TRIGGER "drill_sync_tombstone" AFTER DELETE ON "drill" FOR EACH ROW EXECUTE FUNCTION "sync_tombstone_on_delete"('id');--> statement-breakpoint
CREATE TRIGGER "linked_account_sync_tombstone" AFTER DELETE ON "linked_account" FOR EACH ROW EXECUTE FUNCTION "sync_tombstone_on_delete"('username');--> statement-breakpoint
CREATE TRIGGER "weakness_week_sync_tombstone" AFTER DELETE ON "weakness_week" FOR EACH ROW EXECUTE FUNCTION "sync_tombstone_on_delete"('week_start', 'candidate');
