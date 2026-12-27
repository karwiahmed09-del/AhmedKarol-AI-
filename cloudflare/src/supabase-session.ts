export interface SupabaseSessionEnv {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
}

export interface VerifiedSession {
  user: { id: string };
}

/**
 * Transitional auth bridge for the existing Supabase-authenticated frontend.
 * The access token is verified by Supabase Auth itself; only the verified user
 * ID is returned to the Worker. No JWT claims or client-supplied user IDs are
 * trusted for authorization.
 */
export async function resolveSupabaseBearerSession(
  headers: Headers,
  env: SupabaseSessionEnv,
  fetcher: typeof fetch = fetch,
): Promise<VerifiedSession | null> {
  const authorization = headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\\s+([A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+)$/i);
  if (!match) return null;

  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return null;

  let base: URL;
  try {
    base = new URL(env.SUPABASE_URL);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" || base.username || base.password) return null;

  let response: Response;
  try {
    response = await fetcher(new URL("/auth/v1/user", base), {
      method: "GET",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${match[1]}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return null;
  }

  if (!response.ok) return null;
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }

  if (
    !payload ||
    typeof payload !== "object" ||
    !("id" in payload) ||
    typeof payload.id !== "string" ||
    payload.id.length < 1 ||
    payload.id.length > 160
  ) return null;

  return { user: { id: payload.id } };
}
