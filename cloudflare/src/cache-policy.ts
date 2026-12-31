/**
 * Ensure authentication/session responses can never be stored by Workers Cache.
 * Clone the headers and body stream without interpreting or logging either.
 */
export function noStoreResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
