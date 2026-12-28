const DETAILS = ["name", "contact", "phone", "email", "gstin", "city", "language"] as const;
/** What was typed into DetailsForm. */
export const readForm = (fd: FormData) => Object.fromEntries(DETAILS.map((f) => [f, String(fd.get(f) ?? "")]));
