import type { Db } from "./client";

/**
 * Recording money, correcting a bill and importing all recalculate every open bill of a business. Two at once would
 * lock each other's bills, so each takes this first and they go in turn. Take it before any link, bill or audit entry.
 */
export const lockBusiness = (tx: Db, sellerId: number) => tx.query("select 1 from sellers where id = $1 for no key update", [sellerId]);
