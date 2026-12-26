/** M66: Web Push. Sent without any content, so the company that carries it (Google, Apple, Mozilla or Microsoft) learns nothing about a bill. */
import { createECDH, createPrivateKey, hkdfSync } from "node:crypto";
import { SignJWT } from "jose";
import type { AlertSender } from "@rinmukti/db";

/** A browser gives us its address, so only the known carriers are ever contacted. */
const CARRIERS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
const HOURS_KEPT = 6;

export function webPush(authSecret: Uint8Array, contact: string, request: typeof fetch = fetch): AlertSender {
  // The key pair comes from AUTH_SECRET, so there is nothing more to set up. A new AUTH_SECRET means turning alerts on again.
  const pair = createECDH("prime256v1");
  pair.setPrivateKey(Buffer.from(hkdfSync("sha256", authSecret, "", "rinmukti web push", 32)));
  const pub = pair.getPublicKey(), part = (b: Buffer) => b.toString("base64url");
  const signer = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: part(pair.getPrivateKey()), x: part(pub.subarray(1, 33)), y: part(pub.subarray(33)) } });
  const allows = (endpoint: string) => {
    const url = URL.parse(endpoint);
    return Boolean(url && url.protocol === "https:" && !url.port && !url.username && CARRIERS.test(url.hostname));
  };
  return {
    key: part(pub),
    allows,
    async send(endpoint) {
      if (!allows(endpoint)) return "gone";
      const token = await new SignJWT({}).setProtectedHeader({ alg: "ES256", typ: "JWT" }).setAudience(new URL(endpoint).origin).setSubject(contact)
        .setExpirationTime("12h").sign(signer);
      const res = await request(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `vapid t=${token}, k=${part(pub)}`, TTL: String(HOURS_KEPT * 3600), Topic: "rinmukti", Urgency: "normal", "Content-Length": "0" },
      });
      await res.body?.cancel();
      return res.ok ? "sent" : res.status === 404 || res.status === 410 ? "gone" : "retry";
    },
  };
}
