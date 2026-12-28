import { ownerFile } from "@/lib/ownerApi";

export const GET = (request: Request) => ownerFile(`/api/owner/history/csv${new URL(request.url).search}`);
