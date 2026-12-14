// seed: none
// Order lists (docs/spec-corrections.md §42): a list for one customer's order.
// Order list on: it doesn't expire; To get and We have; an amount and an
// optional price per copy on each book; the total at the top, which a deal
// price can be typed over; We have isn't cleared after 3 days; Order finished
// (asked first) clears the books into Past orders (30 days) and keeps the list.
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
  const listRow = () => sql("SELECT id, is_order, deal_cents, keep_until FROM quick_lists WHERE title = 'Kirjasto'")[0];
  const items = () => sql("SELECT i.text, i.quantity, i.price_cents, i.done_at FROM quick_list_items i JOIN quick_lists l ON l.id = i.list_id WHERE l.title = 'Kirjasto' ORDER BY i.position");
  const pastOrders = () => sql("SELECT o.items, o.computed_cents, o.deal_cents FROM quick_list_orders o JOIN quick_lists l ON l.id = o.list_id WHERE l.title = 'Kirjasto'");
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
  const rowTexts = (scope, name) => scope.getByRole("list", { name, exact: true }).getByRole("listitem").allInnerTexts().then((x) => x.map((s) => s.split("\n")[0].trim()).join(" | "));

  // --- The computer: a list made an order list.
  await pc.goto("/lists");
  await pc.getByRole("button", { name: "+ New list" }).click();
  await until(() => pc.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Title"), 5000);
  await pc.keyboard.type("Kirjasto");
  const k = pc.getByRole("region", { name: "Kirjasto" });
  check("an ordinary list: no Total", await visible(k) && (await k.getByLabel("Total", { exact: true }).count()) === 0);
  await k.getByRole("checkbox", { name: "Order list" }).check();
  check("Order list: a Total at the top", await visible(k.getByLabel("Total", { exact: true })));
  check("Order list: it doesn't expire", await k.getByRole("checkbox", { name: "Don't expire" }).isChecked() && await visible(k.getByText("Doesn't expire")));
  check("…saved", await until(() => listRow()?.is_order === 1 && listRow().keep_until === "9999-12-31T23:59:59.999Z"));
  const add = k.getByLabel("Add a to-do");
  check("adding says books", (await add.getAttribute("placeholder")) === "Add a book…");
  for (const book of ["Kalevala", "Seitsemän veljestä", "Ilman hintaa"]) {
    await add.fill(book);
    await add.press("Enter");
  }
  check("To get: the books", (await rowTexts(k, "To get")) === "Kalevala | Seitsemän veljestä | Ilman hintaa", await rowTexts(k, "To get"));
  check("each with an amount of 1 and no price", (await k.getByLabel("Amount of Kalevala").inputValue()) === "1" && (await k.getByLabel("Price of Kalevala").inputValue()) === "");

  // --- Amount and price per copy; the total adds them up.
  await k.getByLabel("Amount of Kalevala").fill("3");
  await k.getByLabel("Price of Kalevala").fill("5");
  await k.getByLabel("Price of Kalevala").press("Enter");
  await k.getByLabel("Price of Seitsemän veljestä").fill("12.5");
  await k.getByLabel("Price of Seitsemän veljestä").press("Tab");
  check("prices shown the Finnish way", (await k.getByLabel("Price of Kalevala").inputValue()) === "5,00" && (await k.getByLabel("Price of Seitsemän veljestä").inputValue()) === "12,50");
  check("total: 3 × 5,00 + 12,50 = 27,50", await until(async () => (await k.getByLabel("Total", { exact: true }).inputValue()) === "27,50", 3000), await k.getByLabel("Total", { exact: true }).inputValue());
  check("count line: to get, we have, and the total", /3 to get · 0 we have · 27,50 €/.test(await k.getByLabel("Count").innerText()));
  check("saved: amount and price in cents", await until(() => { const r = items(); return r[0].quantity === 3 && r[0].price_cents === 500 && r[1].price_cents === 1250 && r[2].price_cents === null; }));
  await k.getByLabel("Price of Ilman hintaa").fill("viisi");
  await k.getByLabel("Price of Ilman hintaa").press("Enter");
  check("a price that isn't one: not kept", (await k.getByLabel("Price of Ilman hintaa").inputValue()) === "" && items()[2].price_cents === null);

  // --- A deal price over the total.
  await k.getByLabel("Total", { exact: true }).fill("25");
  await k.getByLabel("Total", { exact: true }).press("Enter");
  check("deal: the total is what was typed", (await k.getByLabel("Total", { exact: true }).inputValue()) === "25,00");
  check("…with the calculated one beside it", await visible(k.getByText("Deal · calculated 27,50 €")));
  check("…saved", await until(() => listRow().deal_cents === 2500));
  await k.getByRole("button", { name: "Use calculated" }).click();
  check("Use calculated: back to 27,50", await until(async () => (await k.getByLabel("Total", { exact: true }).inputValue()) === "27,50", 3000) && await until(() => listRow().deal_cents === null));
  await k.getByLabel("Total", { exact: true }).fill("25,00");
  await k.getByLabel("Total", { exact: true }).press("Enter");
  await until(() => listRow().deal_cents === 2500);

  // --- The phone: the same order; tick into We have.
  await page.goto("/lists");
  const pk = page.getByRole("region", { name: "Kirjasto" });
  check("phone: the order, amounts and prices", await visible(pk.getByLabel("Amount of Kalevala")) && (await pk.getByLabel("Amount of Kalevala").inputValue()) === "3" && (await pk.getByLabel("Price of Kalevala").inputValue()) === "5,00");
  check("phone: the deal total", (await pk.getByLabel("Total", { exact: true }).inputValue()) === "25,00" && /25,00 €/.test(await pk.getByLabel("Count").innerText()));
  await pk.getByRole("checkbox", { name: "Seitsemän veljestä" }).check();
  check("ticked: off to We have after 3 seconds", await until(async () => (await rowTexts(pk, "We have")) === "Seitsemän veljestä", 7000));
  check("We have isn't crossed out", (await pk.getByRole("list", { name: "We have" }).locator(".line-through").count()) === 0);
  check("…saved", await until(() => items()[1].done_at));
  check("computer: We have too", await until(async () => (await rowTexts(k, "We have").catch(() => "")) === "Seitsemän veljestä", 15000));
  check("the total still counts every book", (await k.getByLabel("Total", { exact: true }).inputValue()) === "25,00" && /2 to get · 1 we have/.test(await k.getByLabel("Count").innerText()));

  // We have stays (Done in an ordinary list goes after 3 days).
  sql(`UPDATE quick_list_items SET done_at = '${new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString()}' WHERE done_at IS NOT NULL`);
  await pc.reload();
  check("We have: still there after 5 days", await visible(k.getByRole("list", { name: "We have" })) && items().length === 3);

  // --- Order finished: asked first.
  pc.once("dialog", (d) => d.dismiss());
  await k.getByRole("button", { name: "Order finished" }).click();
  await sleep(500);
  check("Order finished, then Cancel: nothing cleared", items().length === 3 && (await rowTexts(k, "To get")) === "Kalevala | Ilman hintaa");
  let asked = "";
  pc.once("dialog", (d) => {
    asked = d.message();
    d.accept();
  });
  await k.getByRole("button", { name: "Order finished" }).click();
  check("asks first", /Order finished\?/.test(asked), asked);
  check("OK: the books cleared, the list stays", await until(async () => (await k.getByRole("listitem").filter({ hasText: "Kalevala" }).count()) === 0, 5000) && await visible(k.getByText("No books yet — add the first below.")));
  check("…its title, Order list and Don't expire kept", (await k.getByLabel("Title", { exact: true }).inputValue()) === "Kirjasto" && await k.getByRole("checkbox", { name: "Order list" }).isChecked() && await k.getByRole("checkbox", { name: "Don't expire" }).isChecked());
  check("…the total back to nothing", (await k.getByLabel("Total", { exact: true }).inputValue()) === "" && (await k.getByText(/^Deal/).count()) === 0);
  check("saved: no books, no deal, one past order", await until(() => items().length === 0 && listRow().deal_cents === null && pastOrders().length === 1));
  const past = pastOrders()[0];
  check("past order: as it was — books, amounts, prices, what we had, the deal", past.computed_cents === 2750 && past.deal_cents === 2500 && JSON.parse(past.items).map((i) => `${i.quantity}×${i.text}:${i.priceCents}:${i.had}`).join("|") === "3×Kalevala:500:false|1×Ilman hintaa:null:false|1×Seitsemän veljestä:1250:true", past.items);
  await k.getByText("Past orders (1)").click();
  const pastList = k.getByRole("list", { name: "Past orders" });
  check("Past orders: date, books, the total paid (deal)", /· 5 books · 25,00 € \(deal\)/.test(await pastList.innerText()), await pastList.innerText());
  await pastList.locator("summary").first().click();
  check("…opened: each book as it was", /3 × Kalevala — 5,00 € each \(not got\)/.test(await pastList.innerText()) && /Seitsemän veljestä — 12,50 €$/m.test(await pastList.innerText()), await pastList.innerText());
  check("phone: emptied too", await until(async () => (await pk.getByRole("checkbox", { name: "Kalevala" }).count()) === 0, 15000));

  // --- The next order, in the same list.
  await add.fill("Uusi kirja");
  await add.press("Enter");
  check("the next order starts in the same list", (await rowTexts(k, "To get")) === "Uusi kirja");

  // --- Past orders go after 30 days.
  sql(`UPDATE quick_list_orders SET finished_at = '${new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString()}'`);
  await pc.reload();
  await visible(k);
  check("past orders: gone after 30 days", await until(() => pastOrders().length === 0) && (await k.getByText(/^Past orders/).count()) === 0);

  // --- Order list off: an ordinary list again.
  await k.getByRole("checkbox", { name: "Order list" }).uncheck();
  check("Order list off: no Total, no amounts", await gone(k.getByLabel("Total", { exact: true })) && (await k.getByLabel("Amount of Uusi kirja").count()) === 0 && (await rowTexts(k, "To do")) === "Uusi kirja");

  await b.close();
  t.done();
})().catch(t.crash);
