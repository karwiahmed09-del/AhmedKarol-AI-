export interface CredentialGuardianBindings {
  SAM_GOV_API_KEY?: string;
  UNGM_CLIENT_ID?: string;
  UNGM_CLIENT_SECRET?: string;
}

export type CredentialService = "sam-gov" | "ungm";

export type CredentialExecution<T> =
  | { status: "unconfigured"; service: CredentialService }
  | { status: "success"; service: CredentialService; value: T };

/**
 * Execute an internal operation with the minimum service credential it needs.
 * The credential is passed only to the callback and is never returned as data.
 * Callbacks must return business results, never credentials or authorization headers.
 */
export async function withServiceCredential<T>(
  bindings: CredentialGuardianBindings,
  service: CredentialService,
  operation: (credential: string | { clientId: string; clientSecret: string }) => Promise<T>,
): Promise<CredentialExecution<T>> {
  if (service === "sam-gov") {
    const apiKey = bindings.SAM_GOV_API_KEY?.trim();
    if (!apiKey) return { status: "unconfigured", service };
    return { status: "success", service, value: await operation(apiKey) };
  }

  const clientId = bindings.UNGM_CLIENT_ID?.trim();
  const clientSecret = bindings.UNGM_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return { status: "unconfigured", service };
  return {
    status: "success",
    service,
    value: await operation({ clientId, clientSecret }),
  };
}

/** Health-safe configuration status. Never returns secret material. */
export function credentialConfigurationStatus(bindings: CredentialGuardianBindings): {
  samGov: "configured" | "missing";
  ungm: "configured" | "missing";
} {
  return {
    samGov: bindings.SAM_GOV_API_KEY?.trim() ? "configured" : "missing",
    ungm: bindings.UNGM_CLIENT_ID?.trim() && bindings.UNGM_CLIENT_SECRET?.trim()
      ? "configured"
      : "missing",
  };
}
