export type TurnstileVerification = { success: boolean; reason?: string };

/**
 * Verify a browser-issued Cloudflare Turnstile token before authentication.
 * The token is supplied in a dedicated header so Better Auth's JSON payload
 * remains unchanged. Verification fails closed when the secret/provider is
 * unavailable, the token is absent, or the hostname does not match.
 */
export async function verifyTurnstileToken(
  request: Request,
  secret: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<TurnstileVerification> {
  if (!secret || secret.length < 20) return { success: false, reason: "secret_unavailable" };

  const token = request.headers.get("X-Turnstile-Token")?.trim() ?? "";
  if (!token || token.length > 2048) return { success: false, reason: "token_missing_or_invalid" };

  const body = new URLSearchParams({ secret, response: token });
  const remoteIp = request.headers.get("CF-Connecting-IP")?.trim();
  if (remoteIp) body.set("remoteip", remoteIp);

  try {
    const response = await fetcher("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return { success: false, reason: "provider_unavailable" };
    const result = await response.json() as { success?: boolean; hostname?: string };
    const expectedHostname = new URL(request.url).hostname;
    if (result.success !== true) return { success: false, reason: "token_rejected" };
    if (result.hostname !== expectedHostname) return { success: false, reason: "hostname_mismatch" };
    return { success: true };
  } catch {
    return { success: false, reason: "provider_unavailable" };
  }
}
