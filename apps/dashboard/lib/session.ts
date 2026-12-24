import "server-only";
import { cookies } from "next/headers";
import { OWNER_COOKIE } from "./ownerApi";

export async function startSession(token: string) {
  (await cookies()).set(OWNER_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
}
