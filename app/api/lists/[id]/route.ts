import { NO_STORE, readJson } from "@/lib/api";
import { changeList, patchFrom } from "@/lib/quick-lists";
import { listError } from "../respond";

/** PATCH: one change — title, text, keepUntil, run, tick, delete or restore (lib/quick-lists-model.ts). */
export async function PATCH(request: Request, { params }: RouteContext<"/api/lists/[id]">) {
  try {
    const { id } = await params;
    return Response.json({ list: await changeList(id, patchFrom(await readJson(request))) }, { headers: NO_STORE });
  } catch (error) {
    return listError(error);
  }
}
