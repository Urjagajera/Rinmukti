/**
 * RBI Special Mention Account buckets (circular RBI/2021-2022/125, 12 Nov 2021):
 *   SMA-0: up to 30 days overdue
 *   SMA-1: more than 30 and up to 60 days
 *   SMA-2: more than 60 and up to 90 days
 *   NPA:   beyond the NPA threshold (90 days for banks; NBFCs follow their applicable norm,
 *          so the threshold is configurable).
 */
export type SmaBucket = "SMA_0" | "SMA_1" | "SMA_2" | "NPA";

export function classifySma(dpd: number, npaDpdThreshold = 90): SmaBucket {
  if (!Number.isInteger(dpd) || dpd <= 0) {
    throw new RangeError(`dpd must be a positive integer for an overdue account, got ${dpd}`);
  }
  if (dpd > npaDpdThreshold) return "NPA";
  if (dpd > 60) return "SMA_2";
  if (dpd > 30) return "SMA_1";
  return "SMA_0";
}

/**
 * Default classification. The PS asks that a borrower with more missed EMIs is flagged as a
 * default and that the rule is configurable. A case is a default when EITHER the number of
 * missed EMIs reaches the threshold OR the account has crossed the NPA threshold.
 */
export interface DefaultRule {
  missedEmisThreshold: number;
  npaDpdThreshold: number;
}

export const DEFAULT_RULE: DefaultRule = { missedEmisThreshold: 3, npaDpdThreshold: 90 };

export interface DefaultDecision {
  isDefault: boolean;
  reason: string | null;
}

export function classifyDefault(
  account: { missedEmis: number; dpd: number },
  rule: DefaultRule = DEFAULT_RULE,
): DefaultDecision {
  const reasons: string[] = [];
  if (account.missedEmis >= rule.missedEmisThreshold) {
    reasons.push(`${account.missedEmis} missed EMIs (threshold ${rule.missedEmisThreshold})`);
  }
  if (account.dpd > rule.npaDpdThreshold) {
    reasons.push(`${account.dpd} days past due (NPA threshold ${rule.npaDpdThreshold})`);
  }
  return { isDefault: reasons.length > 0, reason: reasons.length ? reasons.join("; ") : null };
}

export function parseDefaultRule(value: unknown): DefaultRule {
  const v = (value ?? {}) as Partial<DefaultRule>;
  const missed = Number(v.missedEmisThreshold);
  const npa = Number(v.npaDpdThreshold);
  return {
    missedEmisThreshold: Number.isInteger(missed) && missed > 0 ? missed : DEFAULT_RULE.missedEmisThreshold,
    npaDpdThreshold: Number.isInteger(npa) && npa > 0 ? npa : DEFAULT_RULE.npaDpdThreshold,
  };
}
