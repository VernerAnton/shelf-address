// seed: none
// Lists (docs/spec-corrections.md §37–§39): to-do lists for trips to the
// warehouses, the same on the computer and the phone. Add one thing at a time
// (pasted line breaks become spaces); a tick fills red for 3 seconds, then the
// to-do goes to the list's Done (untick in time and it stays); ⋯ on the
// computer, a long press on the phone, to edit or delete; offline ticks; lists
// from before to-dos converted; 12 hours, Keep until, Don't expire, Deleted
// lists, Done kept 3 days; the lists' order, shared — grip on the computer, Reorder on the
// phone — new and restored lists last (§38).
const { suite, browser, phone, visible, gone, sleep, sql, BASE_URL } = require("./lib.cjs");

const t = suite();
(async () => {
  const { check } = t;
  const b = await browser();
  const page = await phone(b, t);
  const pcCtx = await b.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 } });
  const pc = await pcCtx.newPage();
  pc.setDefaultTimeout(20000);
  pc.on("pageerror", (e) => t.errors.push(String(e)));
  const lists = () => sql("SELECT id, title, text, run_text, keep_until, deleted_at, deleted_reason FROM quick_lists ORDER BY created_at");
  const items = (title) => sql(`SELECT i.text, i.done_at FROM quick_list_items i JOIN quick_lists l ON l.id = i.list_id WHERE l.title = '${title}' ORDER BY i.position`);
  const until = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await fn()) return true;
      } catch {
        // not yet
      }
      await sleep(400);
    }
    return false;
  };
  // Each to-do's text (its first line: the computer's ⋯ comes after it).
  const rowTexts = (scope, name) => scope.getByRole("list", { name, exact: true }).getByRole("listitem").allInnerTexts().then((x) => x.map((s) => s.split("\n")[0].trim()).join(" | "));

  // --- A list from before to-dos (V36): its lines become to-dos; what was ticked goes to Done.
  const now = new Date().toISOString();
  // (Line breaks made in SQL: a "\n" wouldn't survive the trip through the shell.)
  const oldText = "'- Aapinen' || char(10) || '- Bambi' || char(10) || char(10) || '- Cid'";
  sql(`INSERT INTO quick_lists (id, title, text, run_text, run_at, ticks, created_at, updated_at, position) VALUES ('old-list-0001', 'Old list', ${oldText}, ${oldText}, '${now}', '[1]', '${now}', '${now}', 5)`);
  // Two more, as found in the live app: the text box emptied after Run (the phone still had the
  // books), and the text box changed after Run (the phone's ticked books in Done).
  const nl = (...lines) => lines.map((l) => `'${l}'`).join(" || char(10) || ");
  sql(`INSERT INTO quick_lists (id, title, text, run_text, run_at, ticks, created_at, updated_at, position) VALUES ('old-list-0002', 'Emptied', '', ${nl("Pekka", "Quo vadis")}, '${now}', '[]', '${now}', '${now}', 6)`);
  sql(`INSERT INTO quick_lists (id, title, text, run_text, run_at, ticks, created_at, updated_at, position) VALUES ('old-list-0003', 'Changed', ${nl("Nalle Puh")}, ${nl("Oliver Twist", "Ruusun nimi")}, '${now}', '[0]', '${now}', '${now}', 7)`);
  await pc.goto("/lists");
  const emptied = pc.getByRole("region", { name: "Emptied" });
  check("old list, text emptied after Run: the phone's books are the to-dos", (await visible(emptied)) && (await rowTexts(emptied, "To do")) === "Pekka | Quo vadis", await rowTexts(emptied, "To do").catch(() => ""));
  const changed = pc.getByRole("region", { name: "Changed" });
  check("old list, text changed after Run: the text's lines to do, the phone's ticked one in Done", (await rowTexts(changed, "To do")) === "Nalle Puh" && (await visible(changed.getByText("Done (1)"))));
  await changed.getByText("Done (1)").click();
  check("…the ticked one", (await rowTexts(changed, "Done")) === "Oliver Twist", await rowTexts(changed, "Done").catch(() => ""));
  for (const r of [emptied, changed]) {
    await r.getByRole("button", { name: "Delete list" }).click();
    await gone(r);
  }
  const old = pc.getByRole("region", { name: "Old list" });
  check("old list: its lines are to-dos now", (await visible(old)) && (await rowTexts(old, "To do")) === "Aapinen | Cid", await rowTexts(old, "To do").catch(() => ""));
  check("old list: what was ticked is in Done", await visible(old.getByText("Done (1)")));
  check("old list: converted once (its text emptied)", await until(() => { const r = lists().find((l) => l.title === "Old list"); return r.text === "" && r.run_text === null && items("Old list").length === 3; }));
  await old.getByRole("button", { name: "Delete list" }).click();
  await gone(old);

  // --- The computer: a new list, to-dos added one at a time.
  await pc.getByRole("button", { name: "+ New list" }).click();
  check("New list: the title box is ready to type in", await until(() => pc.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Title"), 5000));
  await pc.keyboard.type("X list");
  await pc.keyboard.press("Enter");
  check("Enter in the title: on to adding", await until(() => pc.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Add a to-do"), 3000));
  const x = pc.getByRole("region", { name: "X list" });
  const add = x.getByLabel("Add a to-do");
  // A paste that comes in several lines, with an empty one: one to-do, on one line.
  await add.fill("Tuntematon sotilas\nVäinö Linna\n\nWSOY 1954");
  check("pasted lines become one line", (await add.inputValue()) === "Tuntematon sotilas Väinö Linna WSOY 1954", JSON.stringify(await add.inputValue()));
  await add.press("Enter");
  check("Enter adds it", await visible(x.getByRole("list", { name: "To do" }).getByText("Tuntematon sotilas Väinö Linna WSOY 1954")));
  check("…and the box is empty, ready for the next", (await add.inputValue()) === "");
  await add.fill("Kalevala");
  await x.getByRole("button", { name: "Add", exact: true }).click();
  await add.fill("Seitsemän veljestä");
  await add.press("Enter");
  check("to-dos in the order added", (await rowTexts(x, "To do")) === "Tuntematon sotilas Väinö Linna WSOY 1954 | Kalevala | Seitsemän veljestä", await rowTexts(x, "To do"));
  check("count: 3 to do", /^3 to do$/.test(await x.getByLabel("Count").innerText()));
  check("saved", await until(() => items("X list").length === 3));
  check("no Run, no big text box any more", (await x.getByRole("button", { name: /^Run/ }).count()) === 0 && (await x.getByLabel("List", { exact: true }).count()) === 0);
  check("Add is off while the box is empty", await x.getByRole("button", { name: "Add", exact: true }).isDisabled());

  // --- The phone: the same to-dos.
  await page.goto("/lists");
  // The phone (V37.6): the lists one under another, open as on the computer.
  const px = page.getByRole("region", { name: "X list" });
  const header = (r, name) => r.getByRole("button", { name: new RegExp(`^${name} — (fold|open)$`) });
  check("phone: the list open at once, 3 to do", await visible(px.getByRole("list", { name: "To do" })) && await until(async () => /3 to do · Deleted in 1[12] h/.test(await header(px, "X list").innerText())));
  check("phone: no tapping into a list (no back arrow)", (await page.getByRole("button", { name: "All lists" }).count()) === 0);
  // Its title and keeping are behind ⋯.
  check("phone: Keep until, Don't expire and the bin out of the way", (await px.getByLabel("Keep until").count()) === 0 && (await px.getByRole("button", { name: "Delete list" }).count()) === 0);
  await px.getByRole("button", { name: "Settings for X list" }).click();
  check("⋯: the title, Keep until, Don't expire and the bin", await visible(px.getByLabel("Title", { exact: true })) && await visible(px.getByLabel("Keep until")) && await visible(px.getByRole("checkbox", { name: "Don't expire" })) && await visible(px.getByRole("button", { name: "Delete list" })));
  await px.getByRole("button", { name: "Settings for X list" }).click();
  check("⋯ again: put away", (await px.getByLabel("Keep until").count()) === 0);
  // Fold: the header folds it to one line; the phone remembers.
  await header(px, "X list").click();
  check("tap the header: folded to one line", (await px.getByRole("list", { name: "To do" }).count()) === 0 && (await header(px, "X list").getAttribute("aria-expanded")) === "false");
  await page.reload();
  check("…still folded after a reload", await visible(header(px, "X list")) && (await px.getByRole("list", { name: "To do" }).count()) === 0);
  await header(px, "X list").click();
  check("tap again: open", await visible(px.getByRole("list", { name: "To do" })));
  check("phone: the same to-dos, same look", (await rowTexts(px, "To do")) === "Tuntematon sotilas Väinö Linna WSOY 1954 | Kalevala | Seitsemän veljestä");
  check("phone: no ⋯ (a long press instead)", (await px.getByRole("button", { name: /^Edit / }).count()) === 0);

  // --- Tick: red fill for 3 seconds; untick in time and it stays.
  const kalevala = () => px.getByRole("checkbox", { name: "Kalevala" });
  await kalevala().check();
  check("ticked: crossed out and filling", await visible(px.locator("li", { hasText: "Kalevala" }).locator(".animate-fill"), 1500) && await visible(px.locator("span.line-through", { hasText: "Kalevala" }), 1500));
  // (Only the screen here: a look in the database takes a second or two, and the 3 seconds are running.)
  await sleep(800);
  check("…still on the list a moment later", (await rowTexts(px, "To do")).includes("Kalevala"));
  await kalevala().uncheck();
  check("unticked in time: stays, no fill", (await px.locator(".animate-fill").count()) === 0 && !(await kalevala().isChecked()));
  await sleep(3000);
  check("…and stays put", (await rowTexts(px, "To do")).includes("Kalevala") && items("X list").every((i) => !i.done_at));
  await kalevala().check();
  check("left ticked: off to Done after 3 seconds", await until(async () => !(await rowTexts(px, "To do")).includes("Kalevala"), 6000) && await visible(px.getByText("Done (1)")));
  check("…saved as done", await until(() => items("X list").find((i) => i.text === "Kalevala").done_at));
  check("computer: in Done too", await visible(x.getByText("Done (1)"), 15000) && !(await rowTexts(x, "To do")).includes("Kalevala"));
  check("computer: count says so", /^2 to do · 1 done$/.test(await x.getByLabel("Count").innerText()));

  // Untick in Done: back on the list, at the end.
  await px.getByText("Done (1)").click();
  await px.getByRole("list", { name: "Done" }).getByRole("checkbox", { name: "Kalevala" }).click();
  check("unticked in Done: back on the list, at the end", await until(async () => (await rowTexts(px, "To do")).endsWith("Kalevala"), 3000) && (await px.getByText(/^Done \(/).count()) === 0);

  // --- Long press on the phone: edit.
  const row = px.locator("li", { hasText: "Seitsemän veljestä" });
  const box = await row.boundingBox();
  await row.dispatchEvent("pointerdown", { pointerType: "touch", clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, isPrimary: true });
  await sleep(800);
  await row.dispatchEvent("pointerup", { pointerType: "touch" }).catch(() => {});
  const editBox = px.getByLabel("Edit to-do");
  check("long press: opens it for editing", await visible(editBox, 3000) && (await editBox.inputValue()) === "Seitsemän veljestä");
  await editBox.fill("Seitsemän veljestä\n(2 kpl)");
  check("editing: line breaks become spaces too", (await editBox.inputValue()) === "Seitsemän veljestä (2 kpl)");
  await px.getByRole("button", { name: "Save" }).click();
  check("saved on the phone", await visible(px.getByRole("checkbox", { name: "Seitsemän veljestä (2 kpl)" })));
  check("computer gets the edit", await visible(x.getByRole("checkbox", { name: "Seitsemän veljestä (2 kpl)" }), 15000));
  // A short tap doesn't open it.
  const row2 = px.locator("li", { hasText: "Tuntematon sotilas" });
  await row2.dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });
  await sleep(150);
  await row2.dispatchEvent("pointerup", { pointerType: "touch" });
  await sleep(700);
  check("a short tap doesn't open editing", (await px.getByLabel("Edit to-do").count()) === 0);

  // --- ⋯ on the computer: edit, or delete.
  await x.getByRole("button", { name: "Edit Tuntematon sotilas Väinö Linna WSOY 1954" }).click();
  const pcEdit = x.getByLabel("Edit to-do");
  check("⋯: opens it for editing", await visible(pcEdit) && (await pcEdit.inputValue()) === "Tuntematon sotilas Väinö Linna WSOY 1954");
  await pcEdit.press("Escape");
  check("Esc: leaves it as it was", (await pcEdit.count()) === 0);
  await x.getByRole("button", { name: "Edit Tuntematon sotilas Väinö Linna WSOY 1954" }).click();
  await x.getByRole("button", { name: "Delete to-do" }).click();
  check("delete: gone", await gone(x.getByText(/Tuntematon sotilas/)) && await until(() => items("X list").length === 2));
  check("phone: gone too", await gone(px.getByText(/Tuntematon sotilas/), 15000));

  // --- No signal at the warehouse: the tick still goes to Done, and is sent later.
  await page.context().setOffline(true);
  await kalevala().check();
  check("offline: to Done on the phone anyway", await until(async () => !(await rowTexts(px, "To do")).includes("Kalevala"), 6000));
  check("offline: says it's kept", await visible(page.getByText(/No connection — changes are kept here/)));
  check("offline: not on the server yet", !items("X list").find((i) => i.text === "Kalevala").done_at);
  await page.context().setOffline(false);
  check("back online: sent", await until(() => items("X list").find((i) => i.text === "Kalevala").done_at, 20000));

  // --- The header's count; Keep until.
  check("phone header: 1 to do · 1 done", /1 to do · 1 done/.test(await header(px, "X list").innerText()));
  const inTwoDays = new Date(Date.now() + 2 * 24 * 3600 * 1000);
  const ymd = `${inTwoDays.getFullYear()}-${String(inTwoDays.getMonth() + 1).padStart(2, "0")}-${String(inTwoDays.getDate()).padStart(2, "0")}`;
  await x.getByLabel("Keep until").fill(ymd);
  check("Keep until: kept until that day", await visible(x.getByText(/^Kept until /)));

  // --- A second list; 12 hours; Deleted lists; Restore; Don't expire; Delete.
  await pc.getByRole("button", { name: "+ New list" }).click();
  await sleep(300);
  await pc.keyboard.type("Y list");
  await pc.keyboard.press("Enter");
  await pc.keyboard.type("Kotiliesi 1956");
  await pc.keyboard.press("Enter");
  const y = pc.getByRole("region", { name: "Y list" });
  check("second list beside the first", await until(async () => { const [bx, by] = [await x.boundingBox(), await y.boundingBox()]; return bx && by && Math.abs(bx.y - by.y) < 2; }));
  await until(() => items("Y list").length === 1);
  sql(`UPDATE quick_lists SET updated_at = '${new Date(Date.now() - 13 * 3600 * 1000).toISOString()}' WHERE deleted_at IS NULL`);
  await pc.reload();
  check("kept list stays past 12 hours", await visible(pc.getByRole("region", { name: "X list" })));
  check("the other expired", await gone(pc.getByRole("region", { name: "Y list" })));
  await pc.getByText(/^Deleted lists \(/).click();
  const deleted = pc.getByRole("list", { name: "Deleted lists" });
  check("Deleted lists: says expired, with its to-dos", /Expired .* · 1 to do · Kotiliesi 1956/.test(await deleted.innerText()), await deleted.innerText());
  await deleted.getByRole("listitem").filter({ hasText: "Y list" }).getByRole("button", { name: "Restore" }).click();
  check("Restore: back, to-dos and all", await visible(y.getByRole("checkbox", { name: "Kotiliesi 1956" })));
  check("Restore: it goes last (V37.5)", await until(() => pc.locator("section[data-list-id]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")).join(" | ") === "X list | Y list"), 5000));
  await y.getByRole("checkbox", { name: "Don't expire" }).check();
  check("Don't expire: says so", await visible(y.getByText("Doesn't expire")));
  sql(`UPDATE quick_lists SET updated_at = '${new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString()}' WHERE title = 'Y list'`);
  await pc.reload();
  check("Don't expire: still there a month later", await visible(y.getByText("Doesn't expire")));
  await y.getByRole("checkbox", { name: "Don't expire" }).uncheck();
  check("unticked: 12 hours again", await visible(y.getByText(/Deleted in 1[12] h/)));
  await y.getByRole("button", { name: "Delete list" }).click();
  check("Delete: off the page, into Deleted lists", await gone(y) && await until(() => lists().find((r) => r.title === "Y list").deleted_reason === "deleted"));

  // --- Done to-dos are kept 3 days (V37.3; 30 before); lists deleted 30 days ago go, to-dos with them.
  const daysAgo = (n) => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString();
  sql(`UPDATE quick_list_items SET done_at = '${daysAgo(2.5)}' WHERE done_at IS NOT NULL`);
  await pc.reload();
  check("Done: still there after two and a half days", await visible(x.getByText("Done (1)")) && items("X list").length === 2);
  sql(`UPDATE quick_list_items SET done_at = '${daysAgo(3.1)}' WHERE done_at IS NOT NULL`);
  sql(`UPDATE quick_lists SET deleted_at = '${daysAgo(31)}' WHERE deleted_at IS NOT NULL`);
  await pc.reload();
  await visible(x);
  check("Done: gone after 3 days", await until(() => items("X list").length === 1) && (await x.getByText(/^Done \(/).count()) === 0);
  check("deleted 30 days ago: gone for good, its to-dos too", await until(() => lists().length === 1 && sql("SELECT COUNT(*) AS n FROM quick_list_items")[0].n === 1));

  // --- A new list on the phone.
  await page.getByRole("button", { name: "+ New list" }).click();
  const fresh = page.getByRole("region", { name: "Untitled list" });
  check("phone New list: at the end, its title ready to type", await visible(fresh.getByLabel("Title", { exact: true })) && await until(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Title"), 3000));
  await page.keyboard.type("Phone list");
  await page.keyboard.press("Enter");
  check("…Enter: on to adding", await until(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Add a to-do"), 3000));
  await page.keyboard.type("Yksi");
  await page.keyboard.press("Enter");
  check("phone: added", await visible(page.getByRole("region", { name: "Phone list" }).getByRole("checkbox", { name: "Yksi" })));
  check("computer gets the phone's list", await visible(pc.getByRole("region", { name: "Phone list" }), 15000));

  // --- Order (V36): the same on both; dragged by the grip on the computer, Reorder on the phone
  // (back in V37.5); new lists go last (V37.5).
  const regionsInOrder = () => pc.locator("section[data-list-id]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")).join(" | "));
  // The phone's order: its lists, or (in Reorder) its rows.
  const cardsInOrder = () => page.evaluate(() => [...document.querySelectorAll('[aria-label="Lists"] > section, ul[aria-label="Lists"] > li')].map((e) => e.getAttribute("aria-label") ?? e.innerText.split("\n")[0].trim()).join(" | "));
  check("a new list goes last: the phone's list right", (await regionsInOrder()) === "X list | Phone list", await regionsInOrder());
  const grip = (name) => pc.getByRole("button", { name: `Move ${name}`, exact: true });
  const centre = async (loc) => { const r = await loc.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  await pc.mouse.move(...(await centre(grip("Phone list"))));
  await pc.mouse.down();
  await pc.mouse.move(...(await centre(pc.getByRole("region", { name: "X list" }))), { steps: 12 });
  check("dragging: the others make room at once", await until(async () => (await regionsInOrder()) === "Phone list | X list", 3000));
  // Let go over the other list, away from the grip (V37.2: this let-go went unnoticed in Chrome —
  // the list stayed marked, and the new place was never saved).
  check("while dragging: the list is marked", await pc.getByRole("region", { name: "Phone list" }).evaluate((e) => e.className.includes("ring-2")));
  await pc.mouse.up();
  check("let go: no longer marked", await until(() => pc.getByRole("region", { name: "Phone list" }).evaluate((e) => !e.className.includes("ring-2")), 3000));
  check("let go: saved", await until(() => sql("SELECT title FROM quick_lists WHERE deleted_at IS NULL ORDER BY position").map((r) => r.title).join(",") === "Phone list,X list"));
  await pc.reload();
  check("…and still in that order after a reload", await until(async () => (await regionsInOrder()) === "Phone list | X list", 10000), await regionsInOrder());
  check("phone: the same order", await until(async () => (await cardsInOrder()) === "Phone list | X list", 15000), await cardsInOrder());
  await pc.mouse.move(...(await centre(grip("X list"))));
  await pc.mouse.down();
  await pc.mouse.move(...(await centre(pc.getByRole("region", { name: "Phone list" }))), { steps: 12 });
  await until(async () => (await regionsInOrder()) === "X list | Phone list", 3000);
  await pc.keyboard.press("Escape");
  await pc.mouse.up();
  await sleep(500);
  check("Esc while dragging: nothing moves", (await regionsInOrder()) === "Phone list | X list", await regionsInOrder());
  await grip("X list").focus();
  await pc.keyboard.press("ArrowLeft");
  check("arrow key on the grip: moved one place", await until(async () => (await regionsInOrder()) === "X list | Phone list", 3000));
  check("…the grip keeps the focus", await until(() => pc.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Move X list"), 3000));
  check("phone follows", await until(async () => (await cardsInOrder()) === "X list | Phone list", 15000));
  // Phone: Reorder, ↑ ↓, Done — and the computer follows.
  await page.getByRole("button", { name: "Reorder" }).click();
  check("Reorder: arrows on each list, New list out of the way", await visible(page.getByRole("button", { name: "Move X list down" })) && (await page.getByRole("button", { name: "+ New list" }).count()) === 0);
  check("…the first can't go up, the last can't go down", await page.getByRole("button", { name: "Move X list up" }).isDisabled() && await page.getByRole("button", { name: "Move Phone list down" }).isDisabled());
  await page.getByRole("button", { name: "Move Phone list up" }).click();
  check("↑ moves it up", await until(async () => (await cardsInOrder()) === "Phone list | X list", 3000));
  check("…saved", await until(() => sql("SELECT title FROM quick_lists WHERE deleted_at IS NULL ORDER BY position").map((r) => r.title).join(",") === "Phone list,X list"));
  await page.getByRole("button", { name: "Done" }).click();
  check("Done: back to the lists", await visible(page.getByRole("button", { name: "+ New list" })));
  check("the computer follows the phone", await until(async () => (await regionsInOrder()) === "Phone list | X list", 15000), await regionsInOrder());
  await pc.getByRole("button", { name: "+ New list" }).click();
  await sleep(300);
  await pc.keyboard.type("Z list");
  check("a new list goes last", await until(async () => (await regionsInOrder()) === "Phone list | X list | Z list", 5000), await regionsInOrder());

  // --- A long list (V37.7): on the computer it scrolls inside its column, its rows never squeezed
  // into each other (as they were until V37.7); on the phone it grows.
  const z = pc.getByRole("region", { name: "Z list" });
  await pc.keyboard.press("Enter");
  for (let i = 1; i <= 14; i++) {
    await pc.keyboard.type(`Kirja ${i} — Suomalaisen kansanuskon pitkä nimi, joka menee kahdelle riville - Tekijä Etunimi`);
    await pc.keyboard.press("Enter");
  }
  await until(async () => (await z.getByRole("list", { name: "To do" }).getByRole("listitem").count()) === 14, 5000);
  const layoutOf = (ul) => ul.evaluate((ul) => {
    const rows = [...ul.children].map((li) => li.getBoundingClientRect());
    const texts = [...ul.querySelectorAll("li label > span")].map((sp) => ({ span: sp.getBoundingClientRect(), li: sp.closest("li").getBoundingClientRect() }));
    return {
      overlap: rows.some((r, i) => i > 0 && r.top < rows[i - 1].bottom - 1),
      spill: texts.some(({ span, li }) => span.bottom > li.bottom + 1 || span.top < li.top - 1),
      scrolls: ul.scrollHeight > ul.clientHeight + 1,
    };
  });
  const pcLayout = await layoutOf(z.getByRole("list", { name: "To do" }));
  check("computer, long list: no to-do overlaps another", !pcLayout.overlap && !pcLayout.spill, JSON.stringify(pcLayout));
  check("computer, long list: scrolls inside its column", pcLayout.scrolls, JSON.stringify(pcLayout));
  await z.getByRole("checkbox", { name: /^Kirja 14 / }).scrollIntoViewIfNeeded();
  check("…down to the last one", await z.getByRole("checkbox", { name: /^Kirja 14 / }).isVisible());
  const pz = page.getByRole("region", { name: "Z list" });
  await until(async () => (await pz.getByRole("list", { name: "To do" }).getByRole("listitem").count()) === 14, 15000);
  const phoneLayout = await layoutOf(pz.getByRole("list", { name: "To do" }));
  check("phone, long list: grows, nothing overlapping", !phoneLayout.overlap && !phoneLayout.spill && !phoneLayout.scrolls, JSON.stringify(phoneLayout));

  await b.close();
  t.done();
})().catch(t.crash);
