const DETAILS = ["name", "contact", "phone", "email", "gstin", "city", "language", "legalName", "businessType", "registeredAddress", "udyamReference", "preferredDays"] as const;
/** What was typed into DetailsForm. */
export const readForm = (fd: FormData) => Object.fromEntries(DETAILS.filter(f => fd.has(f)).map((f) => [f, String(fd.get(f) ?? "")]));
