-- Claim the next engine job of one priority class.
-- $1: the class, the lowest priority (0 to 4) with queued work.
-- Classes 0 and 1: oldest job first. Classes 2 and 3: the Player whose
-- active linked_account.engine_turn_at is oldest (never served first), then
-- that Player's newest Game (backfill.newest-first, queue.round-robin); the
-- same statement stamps that Player's turn. A job with no Player (its Player
-- left and no one else holds its Game) has no turn: it waits for every
-- Player's work in its class. A claimed `game` job also sets its analysis
-- row to running.
WITH next AS (
	SELECT j.id
	FROM engine_job j
	LEFT JOIN linked_account a ON a.player_id = j.player_id AND a.active
	LEFT JOIN game g ON g.id = split_part(j.target, ':', 1)
	WHERE j.status = 'queued' AND j.priority = $1::smallint
	ORDER BY
		CASE WHEN $1::smallint IN (2, 3) THEN j.player_id IS NULL END,
		CASE WHEN $1::smallint IN (2, 3) THEN a.engine_turn_at END ASC NULLS FIRST,
		CASE WHEN $1::smallint IN (2, 3) THEN j.player_id END,
		CASE WHEN $1::smallint IN (2, 3) THEN g.end_time END DESC NULLS LAST,
		j.created_at,
		j.id
	LIMIT 1
	FOR UPDATE OF j SKIP LOCKED
),
claimed AS (
	UPDATE engine_job
	SET status = 'running', attempts = attempts + 1, heartbeat_at = now()
	FROM next
	WHERE engine_job.id = next.id
	RETURNING engine_job.*
),
turn AS (
	UPDATE linked_account
	SET engine_turn_at = now()
	FROM claimed
	WHERE $1::smallint IN (2, 3)
		AND linked_account.player_id = claimed.player_id
		AND linked_account.active
),
started AS (
	UPDATE analysis
	SET state = 'running'
	FROM claimed
	WHERE claimed.kind = 'game' AND analysis.game_id = claimed.target
)
SELECT * FROM claimed;
