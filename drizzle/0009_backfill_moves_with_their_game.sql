-- Backfill Mistake checks (`moves` jobs) share the Backfill's class 2, so a
-- Player's checks run before their next Backfill Game (spec 001
-- queue.mistakes-before-next-game). Queued checks from class 3 join it.
UPDATE engine_job SET priority = 2 WHERE kind = 'moves' AND priority = 3 AND status = 'queued';
