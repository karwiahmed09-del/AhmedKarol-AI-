-- Dedicated server-side role for BidLens AI.
-- The login password is provisioned separately in the hosting secret store.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bidlens_app') THEN
    CREATE ROLE bidlens_app NOLOGIN;
  END IF;
END
$$;

GRANT CONNECT ON DATABASE postgres TO bidlens_app;
GRANT USAGE ON SCHEMA public TO bidlens_app;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.opportunities, public.company_profiles, public.content_queue
  TO bidlens_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO bidlens_app;

CREATE POLICY bidlens_app_access ON public.opportunities
  FOR ALL TO bidlens_app USING (true) WITH CHECK (true);
CREATE POLICY bidlens_app_access ON public.company_profiles
  FOR ALL TO bidlens_app USING (true) WITH CHECK (true);
CREATE POLICY bidlens_app_access ON public.content_queue
  FOR ALL TO bidlens_app USING (true) WITH CHECK (true);

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bidlens_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO bidlens_app;
