import { Suspense } from "react";
import { ListsScreen } from "./lists-screen";

export const dynamic = "force-dynamic";

/** Lists, in Sections (docs/spec-corrections.md §37). Everything happens on the device: see lists-screen.tsx. */
export default function ListsPage() {
  return (
    <Suspense>
      <ListsScreen />
    </Suspense>
  );
}
