export interface GitHubOAuthEnvironment {
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
}

export const AUTH_ACCOUNT_LINKING_OPTIONS = {
  disableImplicitLinking: true,
} as const;

/**
 * Return the GitHub provider only when both credentials are configured.
 * Never expose a partially configured provider to Better Auth or the UI.
 */
export function getGitHubSocialProvider(env: GitHubOAuthEnvironment) {
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return undefined;
  return { github: { clientId, clientSecret } };
}

export function isGitHubOAuthConfigured(env: GitHubOAuthEnvironment): boolean {
  return getGitHubSocialProvider(env) !== undefined;
}
