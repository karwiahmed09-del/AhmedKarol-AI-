const PWNED_PASSWORDS_RANGE_URL = "https://api.pwnedpasswords.com/range/";

async function sha1Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * Check a password using HIBP's k-anonymity range API.
 * Only the first five hexadecimal characters of the SHA-1 hash leave this Worker;
 * the password and full hash are never sent to the provider.
 */
export async function isPasswordCompromised(
  password: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (typeof password !== "string" || password.length < 8) return false;

  const hash = await sha1Hex(password);
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  const response = await fetcher(`${PWNED_PASSWORDS_RANGE_URL}${prefix}`, {
    method: "GET",
    headers: {
      "Add-Padding": "true",
      "User-Agent": "BidLens-AI-PasswordSecurity/1.0",
    },
  });

  if (!response.ok) throw new Error("PASSWORD_REPUTATION_UNAVAILABLE");

  const entries = (await response.text()).split(/\r?\n/);
  for (const entry of entries) {
    const [candidateSuffix, rawCount] = entry.trim().split(":");
    if (candidateSuffix?.toUpperCase() === suffix && Number(rawCount) > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Run only on password creation/replacement endpoints, never on sign-in.
 * The original Request remains readable because the JSON body is cloned.
 */
export async function checkAuthPasswordRequest(
  request: Request,
  pathname: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean | null> {
  const passwordField =
    pathname.endsWith("/sign-up/email") ? "password" :
    pathname.endsWith("/reset-password") || pathname.endsWith("/change-password") ? "newPassword" :
    null;

  if (!passwordField || request.method !== "POST") return null;

  let payload: Record<string, unknown>;
  try {
    payload = await request.clone().json() as Record<string, unknown>;
  } catch {
    return null;
  }

  const password = payload[passwordField];
  if (typeof password !== "string" || password.length < 8) return null;
  return isPasswordCompromised(password, fetcher);
}
