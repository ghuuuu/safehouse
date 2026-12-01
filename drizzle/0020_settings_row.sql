-- The household's one settings row, made by the schema rather than a seed.
--
-- `settings` has always been a singleton (id = 1), and the app role may only
-- update it, never insert (0014). Nothing but the test fixture ever inserted
-- the row, so a real vault had none: saving Settings and pressing "I have a
-- copy of the key" each updated zero rows and quietly did nothing.
--
-- Idempotent, so a vault that somehow has the row already is left as it is.
insert into settings (id) values (1) on conflict (id) do nothing;
