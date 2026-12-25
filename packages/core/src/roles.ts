/** M49: what each person in a business may do. One table, used by the API to refuse and by the dashboard to hide. */
export const ROLES = {
  OWNER: { label: "Owner", about: "Everything, including rules and the team." },
  ACCOUNTANT: { label: "Accountant", about: "Bills, buyers, payments and cash. Sees rules and credit limits." },
  COLLECTIONS: { label: "Collections", about: "Calls, reminders and buyer contacts. Does not see cash or credit limits." },
  VIEWER: { label: "Viewer", about: "Sees everything, changes nothing. Suits an outside accountant." },
} as const;
export type Role = keyof typeof ROLES;

const EVERY = ["OWNER", "ACCOUNTANT", "COLLECTIONS", "VIEWER"] as const;
export const PERMISSIONS = {
  /** Bills, buyers, payments, tasks, disputes and history. */
  read: EVERY,
  /** Your own PIN and which notifications you have read. */
  self: EVERY,
  bills: ["OWNER", "ACCOUNTANT"],
  contacts: ["OWNER", "ACCOUNTANT", "COLLECTIONS"],
  /** Reminders, calls, WhatsApp and closing tasks. */
  collect: ["OWNER", "COLLECTIONS"],
  /** Add proof and reply on a dispute. */
  prepare: ["OWNER", "ACCOUNTANT", "COLLECTIONS"],
  /** Resolve a dispute, accept an installment plan. */
  approve: ["OWNER"],
  /** Every buyer's bills and payments in one file, and the accountant's copy. */
  accounts: ["OWNER", "ACCOUNTANT", "VIEWER"],
  cashRead: ["OWNER", "ACCOUNTANT", "VIEWER"],
  cashWrite: ["OWNER", "ACCOUNTANT"],
  creditRead: ["OWNER", "ACCOUNTANT", "VIEWER"],
  creditWrite: ["OWNER"],
  rulesRead: ["OWNER", "ACCOUNTANT", "VIEWER"],
  rulesWrite: ["OWNER"],
  team: ["OWNER"],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, permission: Permission): boolean => (PERMISSIONS[permission] as readonly Role[]).includes(role);
