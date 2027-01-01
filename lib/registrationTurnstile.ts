import { registrationTurnstileAction } from "./registrationTurnstileAction";

export function getRegistrationTurnstileSiteKey() {
  if (!process.env.TURNSTILE_SECRET_KEY?.trim() || !process.env.TURNSTILE_EXPECTED_HOSTNAME?.trim()) {
    return undefined;
  }
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || undefined;
}

export async function verifyRegistrationTurnstile(token: string): Promise<"valid" | "invalid" | "unavailable"> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  const hostname = process.env.TURNSTILE_EXPECTED_HOSTNAME?.trim();
  if (!secret || !hostname || !getRegistrationTurnstileSiteKey()) return "unavailable";
  if (!token || token.length > 2048) return "invalid";

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return "unavailable";

    const result = await response.json();
    if (result.success === false && Array.isArray(result["error-codes"])) {
      const rejectedToken = result["error-codes"].some((code: string) =>
        ["missing-input-response", "invalid-input-response", "timeout-or-duplicate"].includes(code));
      return rejectedToken ? "invalid" : "unavailable";
    }
    if (result.success !== true) return "unavailable";

    return result.hostname === hostname && result.action === registrationTurnstileAction ? "valid" : "invalid";
  } catch {
    return "unavailable";
  }
}
