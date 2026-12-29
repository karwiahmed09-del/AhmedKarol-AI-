const ISSUER = "https://token.actions.githubusercontent.com";
const JWKS_URL = "https://token.actions.githubusercontent.com/.well-known/jwks";
const AUDIENCE = "bidlens-ai-agent-runtime";
const REPOSITORY = "karwiahmed09-del/AhmedKarol-AI-";
const OWNER = "karwiahmed09-del";
const REF = "refs/heads/main";
const WORKFLOW_REF = `${REPOSITORY}/.github/workflows/agent-specialist-runtime.yml@${REF}`;
const SUBJECT = `repo:${OWNER}@233340632/AhmedKarol-AI-@1507195777:ref:${REF}`;

type Claims = Record<string, unknown>;
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJsonSegment(value: string): Record<string, unknown> | null {
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function validClaims(claims: Claims, nowSeconds: number): boolean {
  const audience = claims.aud;
  const audiences = typeof audience === "string"
    ? [audience]
    : Array.isArray(audience) ? audience : [];
  const exp = Number(claims.exp);
  const nbf = Number(claims.nbf ?? 0);
  const iat = Number(claims.iat ?? 0);

  const checks = {
    issuer: claims.iss === ISSUER,
    audience: audiences.includes(AUDIENCE),
    subject: claims.sub === SUBJECT,
    repository: claims.repository === REPOSITORY,
    owner: claims.repository_owner === OWNER,
    ref: claims.ref === REF,
    workflow: claims.workflow_ref === WORKFLOW_REF,
    event: claims.event_name === "issues" || claims.event_name === "workflow_dispatch",
    expiry: Number.isFinite(exp) && exp > nowSeconds,
    not_before: !nbf || (Number.isFinite(nbf) && nbf <= nowSeconds + 60),
    issued_at: !iat || (Number.isFinite(iat) && iat <= nowSeconds + 60 && exp - iat <= 600),
  };
  const failed = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
  if (failed.length) console.warn("github_oidc_claims_rejected", failed.join(","));
  return failed.length === 0;
}

/**
 * Verify a short-lived GitHub Actions OIDC token for the one trusted BidLens
 * workflow on main. The caller receives no authority from issue contents.
 */
export async function verifyGitHubActionsOidcToken(
  token: string,
  fetcher: Fetcher = fetch,
  nowMilliseconds = Date.now(),
): Promise<boolean> {
  if (!token || token.length > 8192) { console.warn("github_oidc_rejected", "token_size"); return false; }
  const parts = token.split(".");
  if (parts.length !== 3) { console.warn("github_oidc_rejected", "jwt_parts"); return false; }

  const header = decodeJsonSegment(parts[0]);
  const claims = decodeJsonSegment(parts[1]);
  if (!header || !claims || header.alg !== "RS256" || typeof header.kid !== "string") { console.warn("github_oidc_rejected", "jwt_header_or_payload"); return false; }

  const nowSeconds = Math.floor(nowMilliseconds / 1000);
  if (!validClaims(claims, nowSeconds)) return false;

  try {
    const response = await fetcher(JWKS_URL, { headers: { Accept: "application/json" } });
    if (!response.ok) { console.warn("github_oidc_rejected", "jwks_http_" + response.status); return false; }
    const payload = await response.json() as { keys?: JsonWebKey[] };
    if (!Array.isArray(payload.keys) || payload.keys.length > 20) { console.warn("github_oidc_rejected", "jwks_shape"); return false; }
    const jwk = payload.keys.find((key) =>
      (key as JsonWebKey & { kid?: string; alg?: string; use?: string }).kid === header.kid &&
      key.kty === "RSA" &&
      (key as JsonWebKey & { alg?: string }).alg === "RS256" &&
      (key as JsonWebKey & { use?: string }).use === "sig"
    );
    if (!jwk) { console.warn("github_oidc_rejected", "kid_not_found"); return false; }

    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const signatureValid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1]),
    );
    if (!signatureValid) console.warn("github_oidc_rejected", "signature_invalid");
    return signatureValid;
  } catch (error) {
    console.warn("github_oidc_rejected", error instanceof Error ? error.name : "verification_error");
    return false;
  }
}
