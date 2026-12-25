import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/** Owner PINs (prototype sign-in): salted scrypt, compared in constant time. */
export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

const NOTHING = `scrypt$${"00".repeat(16)}$${"00".repeat(32)}`;

/** Hashes exactly once even when nothing is stored, so timing does not show whether the person exists. */
export function verifyPin(pin: string, stored: string | null): boolean {
  const [algo, saltHex, hashHex] = (stored ?? NOTHING).split("$");
  if (algo !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected) && stored !== null;
}
