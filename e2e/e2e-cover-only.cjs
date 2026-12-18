// seed: none
// Just the front cover (docs/spec-corrections.md §43): on the phone's Extract,
// "Take a photo of the front cover" above "Take a photo of the text", for books
// that need only the cover picture. It's a saved text of its own — no text,
// the cover — on the computer; a photo of the back can still follow for the
// same book; Start over puts it in Earlier texts.
const { suite, browser, phone, visible, sleep, sql, BASE_URL } = require("./lib.cjs");

const AI_TEXT = "Väinö Linnan romaani kertoo suomalaisesta konekiväärikomppaniasta jatkosodassa.";

const t = suite();
(async () => {
  const { check } = t;
  const b = await browser();
  const page = await phone(b, t);
  const pc = await (await b.newContext({ baseURL: BASE_URL, viewport: { width: 1280, height: 860 } })).newPage();
  pc.setDefaultTimeout(20000);
  pc.on("pageerror", (e) => t.errors.push(String(e)));
  const rows = () => sql("SELECT id, text, cover_key FROM saved_texts ORDER BY created_at");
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
  const logIn = async (p) => {
    const form = p.getByRole("form", { name: "AI reading login" });
    await form.getByLabel(/access code/).fill("test-code");
    await form.getByRole("button", { name: "Log in" }).click();
  };
  // A front cover straight from a phone camera.
  const photo = (p, colour, lines) =>
    p.evaluate(([colour, lines]) => {
      const c = document.createElement("canvas");
      c.width = 1500;
      c.height = 2000;
      const x = c.getContext("2d");
      x.fillStyle = colour;
      x.fillRect(0, 0, 1500, 2000);
      x.fillStyle = "#fff";
      x.font = "bold 120px Georgia, serif";
      lines.forEach((l, i) => x.fillText(l, 150, 600 + i * 160));
      return c.toDataURL("image/jpeg", 0.9).split(",")[1];
    }, [colour, lines]).then((b64) => ({ name: "IMG.jpg", mimeType: "image/jpeg", buffer: Buffer.from(b64, "base64") }));

  // Logged in on the phone.
  await page.goto("/extract");
  await logIn(page);
  await visible(page.getByText(/Read by AI/));
  const coverOnly = page.getByRole("button", { name: "Take a photo of the front cover" });
  const textButton = page.getByRole("button", { name: "Take a photo of the text" });
  check("phone: 'Take a photo of the front cover' is there", await visible(coverOnly));
  const [a, b2] = [await coverOnly.boundingBox(), await textButton.boundingBox()];
  check("…above 'Take a photo of the text'", a && b2 && a.y + a.height <= b2.y + 1, JSON.stringify({ a, b2 }));

  // Just the front cover: the camera, then it's saved for the computer — no text needed.
  const camera = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
  await coverOnly.click();
  check("tap: the camera opens", Boolean(await camera));
  await page.getByLabel("Front cover only photo").setInputFiles(await photo(page, "#7a2e22", ["TUNTEMATON", "SOTILAS"]));
  check("phone: says the front cover is saved for the computer", await visible(page.getByRole("status", { name: "Front cover saved" }).getByText("✓ Front cover saved for the computer"), 20000));
  check("stored: one saved text, no text, the cover", await until(() => { const r = rows(); return r.length === 1 && r[0].text === "" && r[0].cover_key; }), JSON.stringify(rows()));
  check("phone: the button gives way (the cover can be retaken below)", (await coverOnly.count()) === 1 && (await page.getByRole("region", { name: "Front cover" }).count()) === 1);
  check("phone: the text can still follow, and Start over is there", await visible(textButton) && await visible(page.getByRole("button", { name: "Start over" })));

  // The computer: an entry of its own, with the cover.
  await pc.goto("/extract/saved");
  await logIn(pc);
  const list = pc.locator("[aria-label='Saved texts']");
  check("computer: listed as 'Front cover only'", await visible(list.getByRole("button", { name: /Front cover only/ }), 15000));
  check("computer: its cover shown, to copy or download", await visible(pc.getByRole("figure", { name: "Front cover" }).getByRole("img", { name: "Front cover" })) && await visible(pc.getByRole("button", { name: "Copy picture" })));

  // The back can still follow for the same book: same saved text, now with words.
  await page.getByLabel("Text photo").setInputFiles(await photo(page, "#f3eee2", ["anything"]));
  check("phone: the back read too", await page.waitForFunction(() => /konekiväärikomppaniasta/.test(document.querySelector("textarea")?.value ?? ""), null, { timeout: 30000 }).then(() => true, () => false));
  check("…the same saved text: words and the cover together", await until(() => { const r = rows(); return r.length === 1 && r[0].text === AI_TEXT && r[0].cover_key; }), JSON.stringify(rows()));
  check("computer: the text joins the cover", await visible(list.getByRole("button", { name: /Väinö Linnan romaani/ }), 15000));

  // Start over, then a cover-only book: kept in Earlier texts on the phone.
  const again = page.waitForEvent("filechooser", { timeout: 5000 }).catch(() => null);
  await page.getByRole("button", { name: "Start over" }).click();
  await again;
  check("after Start over: the front cover button is back", await visible(coverOnly));
  await page.getByLabel("Front cover only photo").setInputFiles(await photo(page, "#1d5c8c", ["KALEVALA"]));
  await visible(page.getByText("✓ Front cover saved for the computer"), 20000);
  await page.getByRole("button", { name: "Start over" }).click();
  await sleep(500);
  check("two saved texts now", await until(() => rows().length === 2 && rows()[1].text === "" && rows()[1].cover_key));
  const showEarlier = page.getByRole("button", { name: /Earlier texts/ });
  if (await showEarlier.count()) await showEarlier.click();
  check("phone: Earlier texts lists it as 'Front cover only'", await visible(page.getByText("Front cover only")));

  await b.close();
  t.done();
})().catch(t.crash);
