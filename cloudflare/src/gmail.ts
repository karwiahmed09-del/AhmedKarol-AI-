export interface GmailEnv {
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_OAUTH_REFRESH_TOKEN?: string;
  GMAIL_FROM?: string;
}

type MailMessage = {
  to: string;
  subject: string;
  text: string;
};

function required(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`GMAIL_CONFIGURATION_MISSING:${name}`);
  return value.trim();
}

function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

function cleanHeader(value: string): string {
  return value.replace(/[\\r\\n]+/g, " ").trim();
}

async function getAccessToken(env: GmailEnv): Promise<string> {
  const clientId = required(env.GOOGLE_OAUTH_CLIENT_ID, "GOOGLE_OAUTH_CLIENT_ID");
  const clientSecret = required(env.GOOGLE_OAUTH_CLIENT_SECRET, "GOOGLE_OAUTH_CLIENT_SECRET");
  const refreshToken = required(env.GOOGLE_OAUTH_REFRESH_TOKEN, "GOOGLE_OAUTH_REFRESH_TOKEN");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!response.ok) {
    // Do not include Google's response body: it can contain credential diagnostics.
    throw new Error(`GMAIL_TOKEN_REFRESH_FAILED:${response.status}`);
  }

  const payload = (await response.json()) as { access_token?: string };
  if (!payload.access_token) throw new Error("GMAIL_ACCESS_TOKEN_MISSING");
  return payload.access_token;
}

export async function sendGmail(env: GmailEnv, message: MailMessage): Promise<void> {
  const from = cleanHeader(required(env.GMAIL_FROM, "GMAIL_FROM"));
  const to = cleanHeader(message.to);
  const subject = cleanHeader(message.subject);

  if (!to || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(to)) {
    throw new Error("GMAIL_RECIPIENT_INVALID");
  }
  if (!subject) throw new Error("GMAIL_SUBJECT_MISSING");

  const accessToken = await getAccessToken(env);
  const mime = [
    `From: BidLens-AI <${from}>`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: 8bit",
    "",
    message.text,
  ].join("\\r\\n");

  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw: encodeBase64Url(mime) }),
  });

  if (!response.ok) {
    throw new Error(`GMAIL_SEND_FAILED:${response.status}`);
  }
}
