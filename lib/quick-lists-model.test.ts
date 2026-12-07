import { describe, expect, it } from "vitest";
import { applyPatch, carryTicks, expiresAt, firstPosition, inOrder, itemsOf, keptForever, newList, positionFor, runState } from "./quick-lists-model";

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

describe("order (V36)", () => {
  const l = (id: string, position: number, createdAt = T0) => ({ id, position, createdAt });
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id).join("");

  it("smallest position first; equal ones newest first", () => {
    expect(ids(inOrder([l("a", 2), l("b", 1), l("c", 1, T1)]))).toBe("cba");
  });

  it("a new list goes before all of them", () => {
    expect(firstPosition([l("a", 2), l("b", -3)])).toBe(-4);
    expect(firstPosition([])).toBe(0);
  });

  it("moving puts the list where asked, changing only its own position", () => {
    const lists = [l("a", 0), l("b", 1), l("c", 2), l("d", 3)];
    const place = (id: string, index: number) => ids(inOrder(lists.map((x) => (x.id === id ? { ...x, position: positionFor(lists, id, index) } : x))));
    expect(place("a", 2)).toBe("bcad");
    expect(place("d", 0)).toBe("dabc");
    expect(place("b", 3)).toBe("acdb");
    expect(place("c", 1)).toBe("acbd");
  });

  it("a moved position is kept by applyPatch", () => {
    expect(applyPatch(newList("list-0001", T0), { position: 1.5 }, T1).position).toBe(1.5);
    expect(() => applyPatch(newList("list-0001", T0), { position: Number.NaN }, T1)).toThrow();
  });
});
