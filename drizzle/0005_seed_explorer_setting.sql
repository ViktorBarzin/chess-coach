-- The least time between two lichess explorer requests (spec 003,
-- explorer.measured-limit), until measured. ON CONFLICT DO NOTHING keeps a
-- value changed in production.
INSERT INTO app_setting VALUES ('explorer.min_interval_ms', '1000') ON CONFLICT DO NOTHING;
