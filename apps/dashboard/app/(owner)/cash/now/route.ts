import { ownerFile } from "@/lib/ownerApi";

/** The same figures as the cash page, for Today to notice a payment while it is open. */
export const GET = () => ownerFile("/api/owner/cash");
