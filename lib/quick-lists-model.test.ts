import { describe, expect, it } from "vitest";
import { applyPatch, carryTicks, computedCents, euros, expiresAt, FOREVER, firstPosition, inOrder, lastPosition, parseEuros, totalCents, itemsOf, keptForever, newList, oneLine, positionFor, split } from "./quick-lists-model";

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

describe("to-dos (V37)", () => {
  const base = () => newList("list-0001", T0, "X list");
  const texts = (xs: { text: string }[]) => xs.map((x) => x.text).join("|");

  it("a to-do is one line: pasted line breaks become spaces, no empty lines", () => {
    expect(oneLine("  Tuntematon sotilas\n\n  Väinö Linna\r\nWSOY 1954  ")).toBe("Tuntematon sotilas Väinö Linna WSOY 1954");
  });

  it("adds at the end; the same id twice (a resend) adds once; empty is refused", () => {
    let list = applyPatch(base(), { add: { id: "item-0001", text: "Kalevala" } }, T1);
    list = applyPatch(list, { add: { id: "item-0002", text: "Kotiliesi\n1956" } }, T1);
    list = applyPatch(list, { add: { id: "item-0001", text: "Kalevala" } }, T1);
    expect(texts(split(list).todo)).toBe("Kalevala|Kotiliesi 1956");
    expect(() => applyPatch(list, { add: { id: "item-0003", text: " \n " } }, T1)).toThrow();
  });

  it("done goes to Done (newest first); undone comes back at the end", () => {
    let list = base();
    for (const [id, text] of [["item-0001", "a"], ["item-0002", "b"], ["item-0003", "c"]]) list = applyPatch(list, { add: { id, text } }, T0);
    list = applyPatch(list, { done: { id: "item-0001", done: true } }, T1);
    list = applyPatch(list, { done: { id: "item-0002", done: true } }, T2);
    expect(texts(split(list).todo)).toBe("c");
    expect(texts(split(list).done)).toBe("b|a");
    list = applyPatch(list, { done: { id: "item-0001", done: false } }, T2);
    expect(texts(split(list).todo)).toBe("c|a");
  });

  it("edits and removes; a change to a to-do that's gone is let go", () => {
    let list = applyPatch(base(), { add: { id: "item-0001", text: "Kalevla" } }, T0);
    list = applyPatch(list, { edit: { id: "item-0001", text: "Kalevala" } }, T1);
    expect(texts(list.items)).toBe("Kalevala");
    expect(() => applyPatch(list, { edit: { id: "item-0001", text: "" } }, T1)).toThrow(/delete it instead/);
    list = applyPatch(list, { remove: { id: "item-0001" } }, T1);
    expect(list.items).toEqual([]);
    expect(applyPatch(list, { done: { id: "item-0001", done: true } }, T2).items).toEqual([]);
  });

  it("any change restarts the 12 hours; Keep until can make it longer", () => {
    const list = applyPatch(newList("list-0001", T0, "X list"), { title: "Y list" }, T1);
    expect(expiresAt(list)).toBe("2026-12-05T23:00:00.000Z");
    const kept = applyPatch(list, { keepUntil: "2026-12-07T21:59:59.999Z" }, T1);
    expect(expiresAt(kept)).toBe("2026-12-07T21:59:59.999Z");
    // A Keep until earlier than the 12 hours doesn't shorten them.
    expect(expiresAt(applyPatch(list, { keepUntil: "2026-12-05T12:00:00.000Z" }, T1))).toBe("2026-12-05T23:00:00.000Z");
  });

  it("Don't expire: never runs out; unticked, back to 12 hours from then", () => {
    const kept = applyPatch(newList("list-0001", T0, "X list"), { keepForever: true }, T1);
    expect(keptForever(kept)).toBe(true);
    expect(expiresAt(kept) > "9000").toBe(true);
    const back = applyPatch(kept, { keepForever: false }, T2);
    expect(keptForever(back)).toBe(false);
    expect(back.keepUntil).toBeNull();
    expect(expiresAt(back)).toBe("2026-12-06T00:00:00.000Z");
  });

  it("refuses Keep until too far ahead", () => {
    expect(() => applyPatch(newList("list-0001", T0, "X list"), { keepUntil: "2027-06-01T00:00:00.000Z" }, T1)).toThrow(/at most/);
  });

  it("a deleted list takes no changes until restored; restoring gives it a fresh 12 hours", () => {
    const withItem = applyPatch(newList("list-0001", T0, "X list"), { add: { id: "item-0001", text: "Kalevala" } }, T0);
    const deleted = applyPatch(applyPatch(withItem, { keepUntil: "2026-12-07T21:59:59.999Z" }, T0), { delete: true }, T1);
    expect(deleted.deletedAt).toBe(T1);
    expect(deleted.deletedReason).toBe("deleted");
    expect(() => applyPatch(deleted, { title: "x" }, T2)).toThrow(/deleted/);
    const back = applyPatch(deleted, { restore: true }, T2);
    expect(back.deletedAt).toBeNull();
    expect(back.keepUntil).toBeNull();
    expect(back.items.map((i) => i.text)).toEqual(["Kalevala"]);
    expect(expiresAt(back)).toBe("2026-12-06T00:00:00.000Z");
  });
});

describe("order (V36)", () => {
  const l = (id: string, position: number, createdAt = T0) => ({ id, position, createdAt });
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id).join("");

  it("smallest position first; equal ones newest first", () => {
    expect(ids(inOrder([l("a", 2), l("b", 1), l("c", 1, T1)]))).toBe("cba");
  });

  it("a new list goes after all of them (V37.5; before them until then)", () => {
    expect(lastPosition([l("a", 2), l("b", -3)])).toBe(3);
    expect(lastPosition([])).toBe(0);
    expect(firstPosition([l("a", 2), l("b", -3)])).toBe(-4);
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

describe("order lists (V38)", () => {
  const order = () => {
    let l = applyPatch(newList("list-0001", T0, "Kirjasto"), { order: true }, T0);
    l = applyPatch(l, { add: { id: "item-0001", text: "Kalevala" } }, T0);
    l = applyPatch(l, { add: { id: "item-0002", text: "Seitsemän veljestä" } }, T0);
    l = applyPatch(l, { add: { id: "item-0003", text: "Ilman hintaa" } }, T0);
    l = applyPatch(l, { edit: { id: "item-0001", quantity: 3, priceCents: 500 } }, T0);
    l = applyPatch(l, { edit: { id: "item-0002", priceCents: 1250 } }, T0);
    return l;
  };

  it("turning it on: an order list, and it doesn't expire", () => {
    const l = order();
    expect(l.isOrder).toBe(true);
    expect(l.keepUntil).toBe(FOREVER);
  });

  it("prices are per copy: the total is amount × price over every book; no price counts nothing", () => {
    const l = order();
    expect(computedCents(l.items)).toBe(3 * 500 + 1250);
    // Got or not, a book is in the order.
    expect(computedCents(applyPatch(l, { done: { id: "item-0001", done: true } }, T1).items)).toBe(2750);
  });

  it("a deal price is what's paid; null goes back to the calculated total", () => {
    const deal = applyPatch(order(), { dealCents: 2000 }, T1);
    expect(totalCents(deal)).toBe(2000);
    expect(totalCents(applyPatch(deal, { dealCents: null }, T1))).toBe(2750);
  });

  it("amounts and prices are checked", () => {
    expect(() => applyPatch(order(), { edit: { id: "item-0001", quantity: 0 } }, T1)).toThrow(/amount/);
    expect(() => applyPatch(order(), { edit: { id: "item-0001", quantity: 1.5 } }, T1)).toThrow(/amount/);
    expect(() => applyPatch(order(), { edit: { id: "item-0001", priceCents: -1 } }, T1)).toThrow(/price/);
    expect(applyPatch(order(), { edit: { id: "item-0001", priceCents: null } }, T1).items[0].priceCents).toBeNull();
  });

  it("Order finished: the books go to Past orders as they were, the list stays, empty", () => {
    let l = applyPatch(order(), { done: { id: "item-0002", done: true } }, T1);
    l = applyPatch(l, { dealCents: 2500 }, T1);
    const done = applyPatch(l, { finishOrder: { id: "order-0001" } }, T2);
    expect(done.items).toEqual([]);
    expect(done.dealCents).toBeNull();
    expect(done.title).toBe("Kirjasto");
    expect(done.isOrder).toBe(true);
    expect(done.pastOrders).toHaveLength(1);
    const past = done.pastOrders[0];
    expect(past).toMatchObject({ id: "order-0001", finishedAt: T2, computedCents: 2750, dealCents: 2500 });
    expect(past.items.map((i) => `${i.quantity}×${i.text}:${i.priceCents}:${i.had}`)).toEqual(["3×Kalevala:500:false", "1×Ilman hintaa:null:false", "1×Seitsemän veljestä:1250:true"]);
  });

  it("Order finished sent twice (no signal, retried): the second clears nothing added since", () => {
    let l = applyPatch(order(), { finishOrder: { id: "order-0001" } }, T1);
    l = applyPatch(l, { add: { id: "item-0009", text: "Uusi tilaus" } }, T1);
    l = applyPatch(l, { finishOrder: { id: "order-0001" } }, T2);
    expect(l.items.map((i) => i.text)).toEqual(["Uusi tilaus"]);
    expect(l.pastOrders).toHaveLength(1);
  });

  it("prices the Finnish way, and typed either way", () => {
    expect(euros(1250)).toBe("12,50 €");
    expect(euros(123456)).toBe("1 234,56 €");
    expect(parseEuros("12,50")).toBe(1250);
    expect(parseEuros("12.5 €")).toBe(1250);
    expect(parseEuros("7")).toBe(700);
    expect(parseEuros("  ")).toBeNull();
    expect(parseEuros("kymppi")).toBeNaN();
    expect(parseEuros("1,234")).toBeNaN();
  });
});
