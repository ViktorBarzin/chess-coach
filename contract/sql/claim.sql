-- Claim the next engine job of one priority class.
-- $1: the class queue.next_class picks: the lowest priority (0 to 5) with
-- queued work, skipping class 0 while a priority-0 job runs (docs/adr/0005).
-- Classes 0, 1 and 4: oldest job first. Classes 2 and 5 take Player turns.
-- Class 2, the Backfill: the Player whose
-- active linked_account.engine_turn_at is oldest (never served first), then
-- that Player's queued Mistake checks (`moves` jobs) before their next Game
-- (queue.mistakes-before-next-game), each by newest Game first
-- (backfill.newest-first, queue.round-robin); the same statement stamps that
-- Player's turn. derive queues a Game's checks only after the Game finishes,
-- so this claim may take the Player's next Game first and those checks run
-- one Game late. A job with no Player (its Player left and no one else holds
-- its Game) has no turn: it waits for every Player's work in its class.
-- Class 5, the Combination checks of every Mistake not from a new Game
-- (queue.combination-after-backfill, queue.combination-backlog), is ordered
-- and turn-stamped as class 2: the Player whose turn is oldest, then that
-- Player's newest Game first. A claimed `game` job also sets its analysis
-- row to running, stamps started_at, starts plies_done again at 0 and
-- notifies engine_claimed with the job id at commit (005 list.live,
-- report.eta). `started` is joined into the final SELECT so the notify is
-- evaluated whether or not anything reads the CTE.
WITH next AS (
	SELECT j.id
	FROM engine_job j
	LEFT JOIN linked_account a ON a.player_id = j.player_id AND a.active
	LEFT JOIN game g ON g.id = split_part(j.target, ':', 1)
	WHERE j.status = 'queued' AND j.priority = $1::smallint
	ORDER BY
		CASE WHEN $1::smallint IN (2, 5) THEN j.player_id IS NULL END,
		CASE WHEN $1::smallint IN (2, 5) THEN a.engine_turn_at END ASC NULLS FIRST,
		CASE WHEN $1::smallint IN (2, 5) THEN j.player_id END,
		CASE WHEN $1::smallint IN (2, 5) THEN j.kind = 'game' END,
		CASE WHEN $1::smallint IN (2, 5) THEN g.end_time END DESC NULLS LAST,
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
	WHERE $1::smallint IN (2, 5)
		AND linked_account.player_id = claimed.player_id
		AND linked_account.active
),
started AS (
	UPDATE analysis
	SET state = 'running', started_at = now(), plies_done = 0
	FROM claimed
	WHERE claimed.kind = 'game' AND analysis.game_id = claimed.target
	RETURNING pg_notify('engine_claimed', claimed.id::text) AS notified
)
SELECT claimed.* FROM claimed LEFT JOIN started ON true;
