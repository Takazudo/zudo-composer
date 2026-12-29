/* global Response */
// Private service binding only. OUTBOUND is the operator's authenticated sender.
import { normalizeEmail, normalizeCode } from "zudo-composer/hosted-teams";

const rejected = () => new Response(null, { status: 400, headers: { "X-Composer-Mail-Handoff": "rejected" } });
export default {
  async fetch(request, env) {
    if (request.url !== "https://mail.internal/code" || request.method !== "POST" ||
        request.headers.get("content-type") !== "application/json") return rejected();
    const data = await request.json().catch(() => null);
    if (!data || typeof data !== "object" || data.origin !== env.AUTH_ORIGIN || !env.AUTH_ORIGIN ||
        !normalizeEmail(data.email) || normalizeEmail(data.email) !== data.email ||
        !normalizeCode(data.code) || normalizeCode(data.code) !== data.code ||
        Object.keys(data).some(key => !["origin", "email", "code", "purpose"].includes(key))) return rejected();
    let instruction = "Enter this sign-in code in the original form within 15 minutes.";
    if (data.purpose === "password-set") instruction = "Return to the original password form within 15 minutes.";
    else if (data.purpose === "google-link") instruction = "Use the original Google connection form within 10 minutes of starting.";
    else if ("purpose" in data) return rejected();
    if (!env.OUTBOUND || !env.FROM) return rejected();
    try {
      const response = await env.OUTBOUND.fetch("https://sender.internal/send", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.FROM, to: data.email, subject: "Account verification",
          text: [data.origin, instruction, data.code, "Ignore this if you did not request it."].join("\n") }),
      });
      return new Response(null, { status: response.ok ? 202 : 502 });
    } catch { return new Response(null, { status: 502 }); }
  },
};
