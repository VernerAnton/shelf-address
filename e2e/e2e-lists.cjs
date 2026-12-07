// seed: none
// Lists (docs/spec-corrections.md §37): quick lists for trips to the
// warehouses. Made on the computer (title, text box, Run), ticked off on the
// phone; the phone sees the text even before Run; edit after Run needs Run
// again; ticks survive a re-run and no signal; 12 hours, Keep until, Deleted
// lists for 30 days with Restore.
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
  const rows = () => sql("SELECT id, title, text, run_text, ticks, keep_until, deleted_at, deleted_reason FROM quick_lists ORDER BY created_at");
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

  // --- The computer: make two lists side by side.
  await pc.goto("/lists");
  check("computer: Lists, empty to start", await visible(pc.getByText("No lists")));
  await pc.getByRole("button", { name: "+ New list" }).click();
  const titleFocused = await until(() => pc.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Title"), 5000);
  check("New list: the title box is ready to type in", titleFocused);
  await pc.keyboard.type("X list");
  const x = pc.getByRole("region", { name: "X list" });
  await x.getByLabel("List", { exact: true }).fill("- Tuntematon sotilas\n• Seitsemän veljestä\n\n3. Kalevala\n");
  check("not run: says the phone shows it as text", await visible(x.getByText("Not run yet — the phone shows it as text.")));
  check("saved as typed, without Run", await until(() => rows().length === 1 && rows()[0].title === "X list" && rows()[0].text.includes("Kalevala") && rows()[0].run_text === null));

  await pc.getByRole("button", { name: "+ New list" }).click();
  await sleep(300);
  await pc.keyboard.type("Y list");
  const y = pc.getByRole("region", { name: "Y list" });
  await y.getByLabel("List", { exact: true }).fill("Kotiliesi 1956\nPeppi Pitkätossu");
  check("two lists side by side", await until(async () => {
    const [bx, by] = [await x.boundingBox(), await y.boundingBox()];
    return bx && by && Math.abs(bx.y - by.y) < 2 && bx.x !== by.x;
  }));
  check("both saved", await until(() => rows().length === 2 && rows()[1].text.includes("Peppi")));
  check("titles offered again (the earlier titles)", (await pc.locator("#list-titles option").evaluateAll((o) => o.map((e) => e.value))).includes("X list"));

  // --- The phone: both lists; one not run shows the same text box.
  await page.goto("/lists");
  const cards = page.getByRole("list", { name: "Lists" });
  check("phone: both lists", await visible(cards.getByRole("button", { name: /X list/ })) && (await cards.getByRole("button", { name: /Y list/ }).count()) === 1);
  check("phone: X list not run yet, 3 lines", /Not run yet · 3 lines/.test(await cards.getByRole("button", { name: /X list/ }).innerText()));
  check("phone: time left shown", /Deleted in 1[12] h/.test(await cards.getByRole("button", { name: /X list/ }).innerText()));
  await cards.getByRole("button", { name: /X list/ }).click();
  await page.waitForURL(/\?list=/);
  check("phone, not run: the same text box as the computer", (await page.getByLabel("List", { exact: true }).inputValue()).includes("Seitsemän veljestä"));
  check("phone, not run: Run there too", await visible(page.getByRole("button", { name: "Run" })));
  check("phone: no checkboxes before Run", (await page.getByRole("list", { name: "Checklist" }).count()) === 0);

  // --- Run on the computer: checkboxes on the phone.
  await x.getByRole("button", { name: "Run" }).click();
  // The button answers (V35.1): green "✓ Sent to the phone" once the server has it, then Run again.
  check("Run: the button says it was sent", await visible(x.getByRole("button", { name: "✓ Sent to the phone" }), 10000));
  check("…then goes back to Run", await visible(x.getByRole("button", { name: "Run", exact: true }), 10000));
  check("computer after Run: on the phone", await visible(x.getByText(/On the phone as checkboxes ✓ · 0 of 3 ticked/)));
  check("computer after Run: still the text box", (await x.getByLabel("List", { exact: true }).inputValue()).startsWith("- Tuntematon sotilas"));
  check("phone turns to checkboxes by itself", await visible(page.getByRole("list", { name: "Checklist" }).getByRole("checkbox"), 15000));
  const boxes = page.getByRole("list", { name: "Checklist" }).getByRole("listitem");
  check("one checkbox per line, bullets and numbers off", JSON.stringify(await boxes.allInnerTexts()) === JSON.stringify(["Tuntematon sotilas", "Seitsemän veljestä", "Kalevala"]), JSON.stringify(await boxes.allInnerTexts()));
  check("phone: title and 3 of 3 left", await visible(page.getByRole("heading", { name: "X list" })) && /3 of 3 left/.test(await page.getByLabel("Progress").innerText()));
  check("phone: Edit where Run was", await visible(page.getByRole("button", { name: "Edit" })));

  await page.getByRole("checkbox", { name: "Seitsemän veljestä" }).check();
  check("ticked: crossed out", await visible(page.locator("span.line-through", { hasText: "Seitsemän veljestä" })));
  check("ticked: 2 of 3 left", /2 of 3 left/.test(await page.getByLabel("Progress").innerText()));
  check("tick saved", await until(() => rows()[0].ticks === "[1]"));
  check("computer sees the tick by itself", await visible(x.getByText(/1 of 3 ticked/), 15000));

  // --- Edit on the computer after Run: needs Run again.
  await x.getByLabel("List", { exact: true }).fill("Kalevala\nSeitsemän veljestä\nTuntematon sotilas\nTalvisota");
  check("edited after Run: asks to Run again", await visible(x.getByText(/Changed since Run — press Run again to update the phone/)));
  await until(() => rows()[0].text.includes("Talvisota"));
  await sleep(6000);
  check("phone keeps the run list until Run again", (await boxes.count()) === 3);
  await x.getByRole("button", { name: "Run again" }).click();
  check("phone gets the new list", await until(async () => (await boxes.count()) === 4, 15000));
  check("the tick stays on its line after the re-run", await page.getByRole("checkbox", { name: "Seitsemän veljestä" }).isChecked() && !(await page.getByRole("checkbox", { name: "Kalevala" }).isChecked()));

  // --- Edit on the phone: text box, Run, checkboxes again; the computer gets it.
  await page.getByRole("button", { name: "Edit" }).click();
  const phoneBox = page.getByLabel("List", { exact: true });
  check("phone Edit: the text box", (await phoneBox.inputValue()).includes("Talvisota"));
  await phoneBox.fill((await phoneBox.inputValue()) + "\nMaamme-kirja");
  await page.getByRole("button", { name: "Run" }).click();
  check("phone Run: checkboxes again, with the new line", await until(async () => (await boxes.count()) === 5) && (await boxes.last().innerText()) === "Maamme-kirja");
  check("computer shows the phone's edit", await until(async () => (await x.getByLabel("List", { exact: true }).inputValue()).includes("Maamme-kirja"), 15000));
  check("computer: on the phone, nothing to run", await visible(x.getByText(/On the phone as checkboxes ✓ · 1 of 5 ticked/)));

  // --- No signal at the warehouse: ticks kept and sent later.
  await page.context().setOffline(true);
  await page.getByRole("checkbox", { name: "Talvisota" }).check();
  check("offline: the tick shows at once", await page.getByRole("checkbox", { name: "Talvisota" }).isChecked());
  check("offline: says it's kept", await visible(page.getByText(/No connection — changes are kept here/)));
  await sleep(1500);
  check("offline: not on the server yet", JSON.parse(rows()[0].ticks).length === 1);
  await page.context().setOffline(false);
  check("back online: the tick reaches the server", await until(() => JSON.parse(rows()[0].ticks).length === 2, 20000));

  // --- Back arrow: all the lists.
  await page.getByRole("button", { name: "All lists" }).click();
  check("back arrow: all the lists", await visible(cards) && !/\?list=/.test(page.url()));
  check("card shows what's left", /3 of 5 left/.test(await cards.getByRole("button", { name: /X list/ }).innerText()));

  // --- Keep until a day.
  const inTwoDays = new Date(Date.now() + 2 * 24 * 3600 * 1000);
  const ymd = `${inTwoDays.getFullYear()}-${String(inTwoDays.getMonth() + 1).padStart(2, "0")}-${String(inTwoDays.getDate()).padStart(2, "0")}`;
  await x.getByLabel("Keep until").fill(ymd);
  check("Keep until: kept until that day", await visible(x.getByText(/^Kept until /)));
  check("Keep until saved (end of that day)", await until(() => rows()[0].keep_until && Date.parse(rows()[0].keep_until) > Date.now() + 47 * 3600 * 1000));

  // --- 12 hours: both lists "last used" 13 hours ago. The kept one stays; the other expires.
  const ago = new Date(Date.now() - 13 * 3600 * 1000).toISOString();
  sql(`UPDATE quick_lists SET updated_at = '${ago}'`);
  await pc.reload();
  check("kept list stays past 12 hours", await visible(pc.getByRole("region", { name: "X list" })));
  check("the other expired", await gone(pc.getByRole("region", { name: "Y list" })));
  check("expired: in Deleted lists", await visible(pc.getByText("Deleted lists (1)")));
  check("expired: marked in the database", rows()[1].deleted_reason === "expired" && rows()[1].deleted_at);
  await pc.getByText("Deleted lists (1)").click();
  const deleted = pc.getByRole("list", { name: "Deleted lists" });
  check("Deleted lists: says expired, with its lines", /Expired .* · 2 lines · Kotiliesi 1956, Peppi Pitkätossu/.test(await deleted.innerText()));
  await deleted.getByRole("button", { name: "Restore" }).click();
  check("Restore: back in use", await visible(pc.getByRole("region", { name: "Y list" })));
  check("Restore: a fresh 12 hours", await until(() => !rows()[1].deleted_at) && /Deleted in 1[12] h/.test(await pc.getByRole("region", { name: "Y list" }).getByLabel("Kept for").innerText()));

  // --- Don't expire (V35.2): ticked, a list stays however long it's left; unticked, the 12 hours again.
  const yList = pc.getByRole("region", { name: "Y list" });
  await yList.getByRole("checkbox", { name: "Don't expire" }).check();
  check("Don't expire: says so", await visible(yList.getByText("Doesn't expire")));
  check("Don't expire: saved", await until(() => rows()[1].keep_until === "9999-12-31T23:59:59.999Z"));
  sql(`UPDATE quick_lists SET updated_at = '${new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString()}' WHERE title = 'Y list'`);
  await pc.reload();
  check("Don't expire: still there a month later", await visible(yList.getByText("Doesn't expire")) && !rows()[1].deleted_at);
  check("…still ticked after reloading", await yList.getByRole("checkbox", { name: "Don't expire" }).isChecked());
  check("…and no date in Keep until", (await yList.getByLabel("Keep until").inputValue()) === "");
  await page.goto("/lists");
  check("phone card: doesn't expire", /Doesn't expire/.test(await cards.getByRole("button", { name: /Y list/ }).innerText()));
  await yList.getByRole("checkbox", { name: "Don't expire" }).uncheck();
  check("unticked: 12 hours again, from now", await visible(yList.getByText(/Deleted in 1[12] h/)) && await until(() => rows()[1].keep_until === null));
  const bin = yList.getByRole("button", { name: "Delete list" });
  check("Delete is a bin icon (no words)", (await bin.innerText()).trim() === "" && (await bin.locator("svg").count()) === 1);

  // --- Delete: to Deleted lists, not gone.
  await pc.getByRole("region", { name: "Y list" }).getByRole("button", { name: "Delete list" }).click();
  check("Delete: off the page", await gone(pc.getByRole("region", { name: "Y list" })));
  check("Delete: kept in Deleted lists", await until(() => rows()[1].deleted_reason === "deleted"));
  check("phone: the deleted list is off its page too", await gone(cards.getByRole("button", { name: /Y list/ }), 15000));

  // --- After 30 days in Deleted lists: gone for good.
  sql(`UPDATE quick_lists SET deleted_at = '${new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString()}' WHERE deleted_at IS NOT NULL`);
  await pc.reload();
  await visible(pc.getByRole("region", { name: "X list" }));
  check("30 days after deleting: gone for good", await until(() => rows().length === 1));

  // --- A new list on the phone opens it, ready to type.
  await page.getByRole("button", { name: "+ New list" }).click();
  check("phone New list: opens it", await visible(page.getByRole("button", { name: "All lists" })) && /\?list=/.test(page.url()));
  await page.getByLabel("Title").fill("Phone list");
  await page.getByLabel("List", { exact: true }).fill("Yksi\nKaksi");
  await page.getByRole("button", { name: "Run" }).click();
  check("phone New list: Run makes checkboxes", await visible(page.getByRole("checkbox", { name: "Kaksi" })));
  check("computer gets the phone's list", await visible(pc.getByRole("region", { name: "Phone list" }), 15000));

  // --- Order (V36): the same on both; dragged by the grip on the computer, Reorder on the phone.
  const regionsInOrder = () => pc.locator("section[data-list-id]").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")).join(" | "));
  const cardsInOrder = () => cards.getByRole("listitem").allInnerTexts().then((t) => t.map((x) => x.split("\n")[0].trim()).join(" | "));
  check("newest first to start with: the phone's list left", (await regionsInOrder()) === "Phone list | X list", await regionsInOrder());
  const grip = (name) => pc.getByRole("button", { name: `Move ${name}`, exact: true });
  const centre = async (loc) => { const r = await loc.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  // Drag X list by its grip onto the phone's list, and let go.
  await pc.mouse.move(...(await centre(grip("X list"))));
  await pc.mouse.down();
  const [tx, ty] = await centre(pc.getByRole("region", { name: "Phone list" }));
  await pc.mouse.move(tx, ty, { steps: 12 });
  check("dragging: the others make room at once", await until(async () => (await regionsInOrder()) === "X list | Phone list", 3000));
  check("dragging: the list being moved is marked", await pc.getByRole("region", { name: "X list" }).evaluate((e) => e.className.includes("ring-2")));
  await pc.mouse.up();
  check("let go: X list first", (await regionsInOrder()) === "X list | Phone list");
  check("…saved", await until(() => { const r = sql("SELECT title FROM quick_lists WHERE deleted_at IS NULL ORDER BY position"); return r.map((x) => x.title).join(",") === "X list,Phone list"; }));
  await page.goto("/lists");
  check("phone: the same order, top to bottom", await until(async () => (await cardsInOrder()) === "X list | Phone list", 15000), await cardsInOrder());

  // Esc while dragging puts it back.
  await pc.mouse.move(...(await centre(grip("Phone list"))));
  await pc.mouse.down();
  await pc.mouse.move(...(await centre(pc.getByRole("region", { name: "X list" }))), { steps: 12 });
  await until(async () => (await regionsInOrder()) === "Phone list | X list", 3000);
  await pc.keyboard.press("Escape");
  await pc.mouse.up();
  await sleep(500);
  check("Esc while dragging: nothing moves", (await regionsInOrder()) === "X list | Phone list", await regionsInOrder());

  // The grip's arrow keys move it one place, and it keeps the focus.
  await grip("Phone list").focus();
  await pc.keyboard.press("ArrowLeft");
  check("arrow key on the grip: moved one place", await until(async () => (await regionsInOrder()) === "Phone list | X list", 3000));
  check("…the grip keeps the focus", await until(() => pc.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Move Phone list"), 3000));
  check("phone follows", await until(async () => (await cardsInOrder()) === "Phone list | X list", 15000));

  // Phone: Reorder, ↑ ↓, Done.
  await page.getByRole("button", { name: "Reorder" }).click();
  check("Reorder: arrows on each list, New list out of the way", await visible(page.getByRole("button", { name: "Move X list up" })) && (await page.getByRole("button", { name: "+ New list" }).count()) === 0);
  check("…the first can't go up, the last can't go down", await page.getByRole("button", { name: "Move Phone list up" }).isDisabled() && await page.getByRole("button", { name: "Move X list down" }).isDisabled());
  await page.getByRole("button", { name: "Move X list up" }).click();
  check("↑ moves it up", await until(async () => (await cardsInOrder()) === "X list | Phone list", 3000));
  await page.getByRole("button", { name: "Done" }).click();
  check("Done: back to the lists", await visible(page.getByRole("button", { name: "+ New list" })));
  check("computer follows the phone", await until(async () => (await regionsInOrder()) === "X list | Phone list", 15000));

  // A new list goes first.
  await pc.getByRole("button", { name: "+ New list" }).click();
  await sleep(300);
  await pc.keyboard.type("Z list");
  check("a new list goes first", await until(async () => (await regionsInOrder()) === "Z list | X list | Phone list", 5000), await regionsInOrder());

  await b.close();
  t.done();
})().catch(t.crash);
