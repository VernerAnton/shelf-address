import { describe, expect, it } from "vitest";
import { applyPatch, carryTicks, expiresAt, itemsOf, keptForever, newList, runState } from "./quick-lists-model";

const T0 = "2026-12-05T10:00:00.000Z";
const T1 = "2026-12-05T11:00:00.000Z";
const T2 = "2026-12-05T12:00:00.000Z";

describe("itemsOf", () => {
  it("makes one item per line, skipping blank lines", () => {
    expect(itemsOf("Tuntematon sotilas\n\n  Seitsemän veljestä  \r\nKalevala\n")).toEqual(["Tuntematon sotilas", "Seitsemän veljestä", "Kalevala"]);
  });
  it("takes off bullets, numbers and empty checkboxes", () => {
    expect(itemsOf("- one\n• two\n3. three\n4) four\n[ ] five\n* six")).toEqual(["one", "two", "three", "four", "five", "six"]);
  });
  it("keeps numbers that are part of the title", () => {
    expect(itemsOf("1984\n2001: Avaruusseikkailu")).toEqual(["1984", "2001: Avaruusseikkailu"]);
  });
});

describe("carryTicks", () => {
  it("keeps ticks on items still on the list, wherever they moved", () => {
    expect(carryTicks(["a", "b", "c"], [0, 2], ["c", "new", "a"])).toEqual([0, 2]);
  });
  it("drops ticks of items taken off", () => {
    expect(carryTicks(["a", "b"], [1], ["a"])).toEqual([]);
  });
  it("a line on the list twice keeps as many ticks as it had", () => {
    expect(carryTicks(["a", "a", "b"], [0], ["a", "a", "b"])).toEqual([0]);
  });
});

describe("applyPatch", () => {
  const base = () => newList("list-0001", T0, "X list", "one\ntwo\nthree");

  it("isn't on the phone until run; Run sends the text", () => {
    const list = base();
    expect(runState(list)).toBe("not-run");
    const run = applyPatch(list, { run: true }, T1);
    expect(run.runText).toBe("one\ntwo\nthree");
    expect(run.runAt).toBe(T1);
    expect(runState(run)).toBe("on-phone");
    expect(runState(applyPatch(run, { text: "one\ntwo" }, T2))).toBe("changed");
  });

  it("ticks belong to their Run: a tick from an earlier one is ignored", () => {
    let list = applyPatch(base(), { run: true }, T1);
    list = applyPatch(list, { tick: { runAt: T1, index: 1, checked: true } }, T1);
    expect(list.ticks).toEqual([1]);
    list = applyPatch(list, { tick: { runAt: T0, index: 0, checked: true } }, T2);
    expect(list.ticks).toEqual([1]);
    list = applyPatch(list, { tick: { runAt: T1, index: 1, checked: false } }, T2);
    expect(list.ticks).toEqual([]);
  });

  it("running again keeps the ticks of unchanged lines", () => {
    let list = applyPatch(base(), { run: true }, T1);
    list = applyPatch(list, { tick: { runAt: T1, index: 1, checked: true } }, T1);
    list = applyPatch(list, { text: "zero\none\ntwo\nthree" }, T2);
    expect(list.ticks).toEqual([1]); // the phone still shows the old Run
    list = applyPatch(list, { run: true }, T2);
    expect(list.ticks).toEqual([2]); // "two" is now third
  });

  it("any change restarts the 12 hours; Keep until can make it longer", () => {
    const list = applyPatch(base(), { title: "Y list" }, T1);
    expect(expiresAt(list)).toBe("2026-12-05T23:00:00.000Z");
    const kept = applyPatch(list, { keepUntil: "2026-12-07T21:59:59.999Z" }, T1);
    expect(expiresAt(kept)).toBe("2026-12-07T21:59:59.999Z");
    // A Keep until earlier than the 12 hours doesn't shorten them.
    expect(expiresAt(applyPatch(list, { keepUntil: "2026-12-05T12:00:00.000Z" }, T1))).toBe("2026-12-05T23:00:00.000Z");
  });

  it("Don't expire: never runs out; unticked, back to 12 hours from then", () => {
    const kept = applyPatch(base(), { keepForever: true }, T1);
    expect(keptForever(kept)).toBe(true);
    expect(expiresAt(kept) > "9000").toBe(true);
    const back = applyPatch(kept, { keepForever: false }, T2);
    expect(keptForever(back)).toBe(false);
    expect(back.keepUntil).toBeNull();
    expect(expiresAt(back)).toBe("2026-12-06T00:00:00.000Z");
  });

  it("refuses Keep until too far ahead", () => {
    expect(() => applyPatch(base(), { keepUntil: "2027-06-01T00:00:00.000Z" }, T1)).toThrow(/at most/);
  });

  it("a deleted list takes no changes until restored; restoring gives it a fresh 12 hours", () => {
    const deleted = applyPatch(applyPatch(base(), { keepUntil: "2026-12-07T21:59:59.999Z" }, T0), { delete: true }, T1);
    expect(deleted.deletedAt).toBe(T1);
    expect(deleted.deletedReason).toBe("deleted");
    expect(() => applyPatch(deleted, { text: "x" }, T2)).toThrow(/deleted/);
    const back = applyPatch(deleted, { restore: true }, T2);
    expect(back.deletedAt).toBeNull();
    expect(back.keepUntil).toBeNull();
    expect(back.text).toBe("one\ntwo\nthree");
    expect(expiresAt(back)).toBe("2026-12-06T00:00:00.000Z");
  });
});
