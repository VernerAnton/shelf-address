import { ComingSoon } from "@/components/coming-soon";

/*
 * BookOps (docs/spec-corrections.md §30) is asleep since V37.4 (§40): this
 * page only says it's coming. Nothing is deleted — the whole of it is still
 * here (bookops-screen.tsx for the computer, bookops-phone.tsx for the phone,
 * the API under app/api/extract/bookops, lib/bookops*, its table) and its test
 * is kept in e2e/asleep/. To wake it, put back what this page was:
 *
 *   import { headers } from "next/headers";
 *   import { isPhone } from "@/lib/device";
 *   import { BookOpsPhone } from "./bookops-phone";
 *   import { BookOpsScreen } from "./bookops-screen";
 *
 *   export default async function BookOpsPage() {
 *     if (isPhone((await headers()).get("user-agent"))) {
 *       return (
 *         <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pt-6 pb-6">
 *           <h1 className="text-2xl font-semibold tracking-tight">BookOps</h1>
 *           <BookOpsPhone />
 *         </main>
 *       );
 *     }
 *     return (
 *       <main className="mx-auto flex w-full max-w-[96rem] flex-1 flex-col gap-4 px-4 pt-6 pb-6 lg:px-6">
 *         <h1 className="text-2xl font-semibold tracking-tight">BookOps</h1>
 *         <BookOpsScreen />
 *       </main>
 *     );
 *   }
 *
 * and move e2e/asleep/e2e-bookops.cjs back to e2e/ (git history has it all too:
 * this page before V37.4 is in commit 0a164e1).
 */
export default function BookOpsPage() {
  return (
    <ComingSoon
      title="BookOps"
      body="Coming soon. BookOps — listing books from a photo of the cover, the phone as a barcode scanner — is resting for now, and will be back."
    />
  );
}
