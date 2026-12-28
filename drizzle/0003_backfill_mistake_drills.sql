-- Mistakes that were ready before 002 shipped get their Mistake Drills
-- (drill.from-mistake). After this, derive adds them as Mistakes turn ready
-- (addMistakeDrills in src/server/drills.server.ts, same columns).
-- ON CONFLICT DO NOTHING makes a rerun change nothing.
INSERT INTO drill (player_id, id, kind, source, area, phase, added_at)
SELECT pg.player_id, 'm:' || m.game_id || ':' || m.ply, 'mistake',
	jsonb_build_object('kind', 'mistake', 'gameId', m.game_id, 'ply', m.ply::int),
	m.area, m.phase, m.created_at
FROM mistake m
JOIN player_game pg ON pg.game_id = m.game_id AND pg.colour = m.colour
WHERE m.ready
ON CONFLICT (player_id, id) DO NOTHING;
