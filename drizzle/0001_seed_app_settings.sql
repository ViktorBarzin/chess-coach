-- Default tunables (data-model.md, app_setting) and the one import_status row.
-- ON CONFLICT DO NOTHING keeps values changed in production.
INSERT INTO app_setting VALUES
	('engine.nodes', '200000'),
	('engine.move_nodes', '100000'),
	('weakness.rushed_s', '{"blitz":5,"rapid":10}'),
	('weakness.time_trouble_share', '0.1'),
	('weakness.winning_line', '80')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO import_status (id) VALUES (1) ON CONFLICT DO NOTHING;
