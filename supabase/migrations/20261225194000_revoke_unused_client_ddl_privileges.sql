-- Remove database-administration privileges from client-facing roles.
-- Row Level Security does not protect against TRUNCATE, and browser clients
-- never need REFERENCES or TRIGGER privileges. Keep normal DML grants intact.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- Prevent future PostgreSQL-owned public tables from inheriting those privileges.
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from anon, authenticated;
