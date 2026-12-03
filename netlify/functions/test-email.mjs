
// Protected Resend email test.
//
// Sends one test email from onboarding@resend.dev to the address stored in
// RESEND_TEST_TO. Every request must carry the private access key stored in
// TEST_EMAIL_SECRET, otherwise nothing is sent.
//
// Usage (POST only):
//   curl -X POST https://<site>/.netlify/functions/test-email \
//        -H "Authorization: Bearer <your TEST_EMAIL_SECRET value>"
//
// Secrets are only read from Netlify environment variables and are never
// returned in responses or written to logs.

import { createHash, timingSafeEqual } from "node:crypto";

const SENDER = "Bridge Of Hope International <onboarding@resend.dev>";
const RESEND_ENDPOINT = "https://api.resend.com/emails";

function reply(status, success, message, extra = {}, headers = {}) {
  return Response.json(
    { success, message, ...extra },
    {
      status,
      headers: { "Cache-Control": "no-store", ...headers }
    }
  );
}

// Constant-time comparison so the access key cannot be guessed by timing.
function sameSecret(provided, expected) {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function readAccessKey(req) {
  const auth = req.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return (req.headers.get("x-test-email-key") || "").trim();
}

// Safe, secret-free explanations for common Resend failures.
function describeResendFailure(status) {
  if (status === 401 || status === 403) {
    return "Resend rejected the request. Check that RESEND_API_KEY is valid and that RESEND_TEST_TO is the email address of your Resend account (the onboarding@resend.dev test sender can only deliver to that address).";
  }
  if (status === 422 || status === 400) {
    return "Resend rejected the email details. Check that RESEND_TEST_TO contains one valid email address.";
  }
  if (status === 429) {
    return "Resend rate limit reached. Please wait a minute and try again.";
  }
  return "Resend could not send the test email. Please try again later.";
}

export default async (req) => {
  if (req.method !== "POST") {
    return reply(405, false, "Method not allowed. Use POST.", {}, { Allow: "POST" });
  }

  const accessSecret = Netlify.env.get("TEST_EMAIL_SECRET");
  if (!accessSecret) {
    return reply(
      503,
      false,
      "The email test is disabled because its access key (TEST_EMAIL_SECRET) is not configured."
    );
  }

  const providedKey = readAccessKey(req);
  if (!providedKey || !sameSecret(providedKey, accessSecret)) {
    return reply(401, false, "Unauthorized. A valid access key is required.");
  }

  const apiKey = Netlify.env.get("RESEND_API_KEY");
  const recipient = (Netlify.env.get("RESEND_TEST_TO") || "").trim();

  const missing = [];
  if (!apiKey) missing.push("RESEND_API_KEY");
  if (!recipient) missing.push("RESEND_TEST_TO");
  if (missing.length) {
    return reply(
      500,
      false,
      `Email configuration is incomplete. Missing: ${missing.join(", ")}.`
    );
  }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: SENDER,
        to: [recipient],
        subject: "Bridge Of Hope - Email Test",
        html: `
          <h2>Email Test Successful</h2>
          <p>This is a test email from the Bridge Of Hope International website.</p>
          <p>Your Netlify and Resend email connection is working.</p>
        `,
        text:
          "Email Test Successful\n\n" +
          "This is a test email from the Bridge Of Hope International website.\n" +
          "Your Netlify and Resend email connection is working."
      }),
      signal: AbortSignal.timeout(15000)
    });

    let result = {};
    try {
      result = await response.json();
    } catch {
      result = {};
    }

    if (!response.ok) {
      // Log only the status and Resend's error type — never keys or addresses.
      console.error("Resend error", {
        status: response.status,
        name: typeof result.name === "string" ? result.name : "unknown"
      });

      return reply(502, false, describeResendFailure(response.status), {
        resendStatus: response.status
      });
    }

    return reply(200, true, "Test email sent successfully.", {
      emailId: typeof result.id === "string" ? result.id : undefined
    });
  } catch (error) {
    const timedOut = error && error.name === "TimeoutError";
    console.error("Email function error", { type: error && error.name });

    return reply(
      timedOut ? 504 : 500,
      false,
      timedOut
        ? "Resend did not respond in time. Please try again."
        : "Unable to send the test email due to a server error."
    );
  }
};
