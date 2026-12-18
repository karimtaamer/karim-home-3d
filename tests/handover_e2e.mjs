// Handover app end to end in headless Chrome (393x852, a phone), against tests/handover_dev.py (the real
// api/handover.py -> the real Pages worker -> a fake D1; never the live site):
//   mark box 3 غلط + a note -> the pill says «محفوظ في السحابة» and the box is in the cloud; a fresh browser loads غلط +
//   the note; the issues screen lists it; clear box 3 -> a fresh browser shows it clean. Also: the step counter reads
//   «3 / 9» on one line with «رقم 3» under it, the item screen has no photo button or measured-size inputs, and an
//   offline save syncs by itself when the cloud comes back.
//
//   timeout 170 python3 tests/handover_dev.py 8765 &
//   timeout 150 node tests/handover_e2e.mjs http://127.0.0.1:8765 [shots dir]     # about 30 s
// Needs puppeteer-core (HANDOVER_E2E_PUPPETEER: its package.json) and Chrome (HANDOVER_E2E_CHROME, default /usr/bin/google-chrome).
import { createRequire } from "module";
import fs from "fs";
const require = createRequire(process.env.HANDOVER_E2E_PUPPETEER || "/workspace/kb-qafix-deploy/functions_node/node_modules/puppeteer-core/package.json");
const puppeteer = require("puppeteer-core");

const [BASE = "http://127.0.0.1:8765", OUT = "/tmp/handover-e2e"] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const NOTE = "اختبار مزامنة D1 – العلبة أوطى 5 سم";
const OK_PILL = "محفوظ في السحابة", OFF_PILL = "أوفلاين - هيتزامن تلقائي";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = [];
const check = (c, msg) => { log.push((c ? "PASS " : "FAIL ") + msg); console.log(log[log.length - 1]); };
const ctl = async p => (await fetch(BASE + "/__test/" + p)).json();
const cloud = async () => ((await ctl("state")).state || {}).items || {};
const vp = { width: 393, height: 852, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const errors = [];

const browser = await puppeteer.launch({ executablePath: process.env.HANDOVER_E2E_CHROME || "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox"] });
async function fresh(name) {  // a new browser profile: empty localStorage, no service worker, no cache
  const pg = await (await browser.createBrowserContext()).newPage();
  await pg.setViewport(vp);
  pg.on("pageerror", e => errors.push(`${name}: ${e.message}`));
  pg.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`${name} console: ${m.text()}`); });
  return pg;
}
const pill = pg => pg.evaluate(() => (document.querySelector(".sync") || {}).textContent || "");
const pending = pg => pg.evaluate(() => Object.keys(window.__handover.S().pending).length);
async function until(pg, fn, ms = 15000, ...args) {  // wait for a page condition (true / false at the end)
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await pg.evaluate(fn, ...args).catch(() => false)) return true; await sleep(150); }
  return false;
}
const synced = pg => until(pg, ok => { const s = document.querySelector(".sync"); return !!s && s.textContent === ok && !Object.keys(window.__handover.S().pending).length; }, 15000, OK_PILL);
async function open(pg, hash) {
  await pg.goto(BASE + "/handover/" + hash, { waitUntil: "domcontentloaded", timeout: 20000 });
  await until(pg, () => window.__handover && document.querySelector(".sync") && !/جاري/.test(document.querySelector(".sync").textContent));
}
const shot = (pg, f) => pg.screenshot({ path: `${OUT}/${f}` });

try {
  await ctl("reset");
  await ctl("delay?ms=0");

  // ---------------- A: item 3 – layout checks, then غلط + note
  const A = await fresh("A");
  await open(A, "#/item/3");
  check(await pill(A) === OK_PILL, `A: cloud reachable at start, pill «${await pill(A)}»`);
  await shot(A, "01-item-3.png");
  const ui = await A.evaluate(() => {
    const inputs = [...document.querySelectorAll("input, select")].map(e => ({ id: e.id, type: e.type, shown: !!(e.offsetWidth || e.offsetHeight) && !e.hidden }));
    const ctr = document.querySelector("#wallnav .ctr"), pos = ctr && ctr.querySelector(".pos"), sm = ctr && ctr.querySelector("small"), b = pos && pos.querySelector("b");
    const r = el => el.getBoundingClientRect();
    const lines = el => {  // text lines in el: its glyph boxes grouped by vertical centre (mixed font sizes have different tops)
      const rg = document.createRange(); rg.selectNodeContents(el);
      const cs = [...rg.getClientRects()].map(x => x.top + x.height / 2).sort((p, q) => p - q);
      return cs.filter((y, i) => !i || y - cs[i - 1] > 8).length;
    };
    return {
      inputs, textareas: [...document.querySelectorAll("textarea")].map(t => t.id),
      photo: [...document.querySelectorAll("button, a, label")].some(e => /صورة|صور|كاميرا|📷|📸/.test(e.textContent)),
      measured: /المتقاس|المقاس الفعلي:|قيس/.test(document.querySelector("#app").innerText.replace(/لو غلط أو ناقص اكتب السبب أو المقاس الفعلي/, "")),
      posText: pos && pos.textContent, small: sm && sm.textContent, posLines: pos && lines(pos), smallLines: sm && lines(sm),
      posTop: pos && r(pos).top, smallTop: sm && r(sm).top, posBottom: pos && r(pos).bottom,
      threeLeftOfNine: b && pos && r(b).left - r(pos).left < 4,
      ctrInBar: ctr && r(ctr).top >= r(document.querySelector("#iPrev")).top - 2 && r(ctr).bottom <= r(document.querySelector("#iPrev")).bottom + 2,
    };
  });
  check(ui.textareas.join() === "nt", `item screen: one text box (the note) [${ui.textareas}]`);
  check(ui.inputs.length === 1 && ui.inputs[0].id === "importIn" && ui.inputs[0].type === "file" && !ui.inputs[0].shown,
    `item screen: no inputs except the hidden JSON import #importIn ${JSON.stringify(ui.inputs)}`);
  check(!ui.photo && !ui.measured, "item screen: no photo button, no measured-size fields");
  check(ui.posText === "3 / 9" && ui.small === "رقم 3", `step counter text «${ui.posText}» + «${ui.small}»`);
  check(ui.posLines === 1 && ui.smallLines === 1 && ui.smallTop >= ui.posBottom - 1, `step counter: two lines, «3 / 9» on one line, «رقم 3» under it (${JSON.stringify(ui)})`);
  check(ui.threeLeftOfNine && ui.ctrInBar, "step counter reads 3 then 9 left to right and sits inside the step row");
  await A.click('#wallnav [data-st="bad"]');
  await until(A, () => document.activeElement && document.activeElement.id === "nt", 3000);
  await A.type("#nt", NOTE, { delay: 15 });
  const okA = await synced(A);
  await shot(A, "02-item-3-bad-note-typing.png");
  check(okA, `A: after غلط + note, pill says «${await pill(A)}» (pending ${await pending(A)})`);
  await A.evaluate(() => document.activeElement && document.activeElement.blur());
  await sleep(400);
  await synced(A);
  await shot(A, "03-item-3-bad-saved.png");
  let c = await cloud();
  check(c["3"] && c["3"].status === "bad" && c["3"].note === NOTE, `cloud (D1 row) has box 3 غلط + the note ${JSON.stringify(c["3"])}`);
  check(await pill(A) === OK_PILL, `A: pill «${await pill(A)}»`);

  // ---------------- B: a fresh browser loads it; the issues screen lists it
  const B = await fresh("B");
  await open(B, "#/item/3");
  await until(B, () => document.querySelector('#wallnav [data-st="bad"].on'), 8000);
  const b = await B.evaluate(() => ({ on: [...document.querySelectorAll("#wallnav [data-st].on")].map(x => x.dataset.st), note: document.querySelector("#nt").value }));
  check(b.on.join() === "bad", `fresh browser shows غلط [${b.on}]`);
  check(b.note === NOTE, `fresh browser loaded the note from the cloud [${b.note}]`);
  check(await pill(B) === OK_PILL, `B: pill «${await pill(B)}»`);
  await shot(B, "04-fresh-browser-item-3.png");
  await open(B, "#/issues");
  const iss = await B.evaluate(() => document.querySelector("#app").innerText);
  check(iss.includes(NOTE) && /غلط/.test(iss), "issues screen lists box 3 with the note");
  await shot(B, "05-issues.png");

  // ---------------- A: clear box 3 (note + status) -> the cloud and a fresh browser show it clean
  await open(A, "#/item/3");
  await A.click("#nt", { clickCount: 3 });
  await A.evaluate(() => document.querySelector("#nt").select());
  await A.keyboard.press("Backspace");
  await A.evaluate(() => document.activeElement && document.activeElement.blur());
  await A.click("#stClear");
  const okClear = await synced(A);
  await sleep(300);
  await shot(A, "06-item-3-cleared.png");
  check(okClear, `A: after clearing, pill «${await pill(A)}»`);
  c = await cloud();
  check(c["3"] && c["3"].status === null && c["3"].note === "", `cloud: box 3 cleared (kept as a cleared record) ${JSON.stringify(c["3"])}`);
  const C = await fresh("C");
  await open(C, "#/item/3");
  const cc = await C.evaluate(() => ({ on: [...document.querySelectorAll("#wallnav [data-st].on")].map(x => x.dataset.st), note: document.querySelector("#nt").value,
    cls: document.querySelector(".icard").className }));
  check(!cc.on.length && cc.note === "" && !/s-(ok|bad|miss)/.test(cc.cls), `fresh browser: box 3 clean ${JSON.stringify(cc)}`);
  await shot(C, "07-fresh-browser-item-3-clean.png");
  await open(C, "#/issues");
  check(!(await C.evaluate(() => document.querySelector("#app").innerText)).includes(NOTE), "issues screen no longer lists the note");

  // ---------------- offline -> back online: the queue reaches the cloud by itself
  await ctl("cloud?on=0");
  await open(C, "#/item/4");
  await C.click('#wallnav [data-st="ok"]');
  const off = await until(C, p => document.querySelector(".sync").textContent === p, 8000, OFF_PILL);
  check(off, `cloud down: pill «${await pill(C)}», box 4 kept locally`);
  await shot(C, "08-offline-pill.png");
  await ctl("cloud?on=1");
  const back = await synced(C);  // the app retries after 4 s, 8 s, ...
  c = await cloud();
  check(back && c["4"] && c["4"].status === "ok", `cloud back: synced by itself, pill «${await pill(C)}» ${JSON.stringify(c["4"])}`);
  await C.click("#stClear");
  await synced(C);
  c = await cloud();
  check(c["4"] && c["4"].status === null, "box 4 cleared again");
  await open(C, `#/done/${await C.evaluate(() => window.HD.items.find(i => i.no === 3).wall)}`);
  await shot(C, "09-wall-done-counter.png");

  check(errors.length === 0, `no JS errors ${errors.join(" | ")}`);
} catch (e) {
  check(false, "e2e crashed: " + (e && e.stack || e));
} finally {
  await browser.close();
  const fails = log.filter(l => l.startsWith("FAIL")).length;
  log.push("", fails ? `FAIL – ${fails}` : "PASS – all e2e checks");
  fs.writeFileSync(`${OUT}/test-log.txt`, log.join("\n") + "\n");
  console.log(log[log.length - 1]);
  process.exit(fails ? 1 : 0);
}
