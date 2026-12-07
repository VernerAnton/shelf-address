import { NO_STORE, readJson } from "@/lib/api";
import { allLists, createList } from "@/lib/quick-lists";
import { listError } from "./respond";

/** GET: every quick list, and Deleted lists (docs/spec-corrections.md §37). */
export async function GET() {
  try {
    return Response.json({ ...(await allLists()), now: new Date().toISOString() }, { headers: NO_STORE });
  } catch (error) {
    return listError(error);
  }
}

/** POST {id, title?, text?}: a new list. Idempotent on the id. */
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    return Response.json({ list: await createList(body.id, body.title, body.text, body.position) }, { status: 201, headers: NO_STORE });
  } catch (error) {
    return listError(error);
  }
}
