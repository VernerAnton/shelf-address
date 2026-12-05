import { apiError, NO_STORE } from "@/lib/api";
import { ListError } from "@/lib/quick-lists-model";

/** A ListError is the request's fault and won't succeed if retried (`permanent`); anything else is retried. */
export function listError(error: unknown): Response {
  if (error instanceof ListError) return Response.json({ error: error.message, permanent: true }, { status: error.status, headers: NO_STORE });
  return apiError(error);
}
