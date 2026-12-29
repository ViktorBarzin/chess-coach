-- The new-Game budget (spec 001 analysis.deep-new-games, docs/adr/0003): a
-- priority-0 `game` job is searched at engine.deep_nodes, every other one at
-- engine.nodes. ON CONFLICT DO NOTHING keeps a value changed in production.
INSERT INTO app_setting VALUES ('engine.deep_nodes', '1000000') ON CONFLICT DO NOTHING;
