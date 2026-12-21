/** Errors the API maps to HTTP status codes. Kept in their own module so any service can use them. */
export class ForbiddenError extends Error {}
export class NotFoundError extends Error {}
/** The request is understood but breaks a business rule (task already done, invoice already paid, ...). */
export class RuleError extends Error {}
