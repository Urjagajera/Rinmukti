import "server-only";
import { cache } from "react";
import type { Permission } from "../../../packages/core/src/roles";
import { ownerGet } from "./ownerApi";
import type { Owner } from "./ownerTypes";

/** Who is signed in and what they may do. Asked once per page. The API checks every request again. */
export const getMe = cache(() => ownerGet<Owner>("/api/owner/me"));
export const mayI = async (permission: Permission) => (await getMe()).may.includes(permission);
