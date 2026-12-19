// Run with Node, playwright-core and Chrome after building the frontend.
// The test starts a private FastAPI server backed by temporary files.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { chromium } = require("playwright-core");
const { createInterface } = require("node:readline");
const path = require("node:path");

test("Enter, save, review, diagnose and correct a shared practical", async t => {
  const root = path.resolve(__dirname, "..");
  const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const server = spawn(python, ["-u", "-c", `
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import socket
import uvicorn
from app import main

with TemporaryDirectory() as directory:
    main.DATASET_PATH = Path(directory) / "dataset.json"
    main.RULES_PATH = Path(directory) / "rules.json"
    main.reset_dataset()
    main.reset_rules()
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(main.app, log_level="warning"))
    def stop():
        input()
        server.should_exit = True
    Thread(target=stop, daemon=True).start()
    print(sock.getsockname()[1])
    server.run(sockets=[sock])
  `], { cwd: root, stdio: ["pipe", "pipe", "inherit"] });
  t.after(() => server.stdin.end("\n"));
  const lines = createInterface({ input: server.stdout });
  const [port] = await Promise.race([
    once(lines, "line"),
    once(server, "exit").then(() => { throw new Error("Test server exited"); }),
  ]);
  const origin = "http://127.0.0.1:" + Number(port);
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: origin });
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const data = async () => (await page.request.get("/api/dataset")).json();
  const saved = (key = "dataset") => page.waitForResponse(response =>
    response.url().endsWith("/api/" + key) && response.request().method() === "PUT" && response.ok());
  await page.goto("/", { waitUntil: "domcontentloaded" });

  await click("Rooms");
  const room = page.locator('[name="room-name"]:visible');
  await room.focus();
  const source = await data();
  const suggestions = await page.locator(".suggest-list [role=option]").allTextContents();
  assert.deepEqual(suggestions, source.rooms.slice(0, 6).map(r => r.name));
  await room.press("ArrowDown");
  await room.press("Enter");
  assert.equal(await room.inputValue(), source.rooms[0].name);
  await room.fill("");
  await room.press("Escape");

  await click("Courses");
  const outside = () => page.mouse.click(3, 3);
  const modal = page.locator("dialog[open]");
  for (const action of ["+ Lecturer", "+ Cohort", "+ Room"]) {
    await click(action);
    await modal.waitFor();
    await outside();
    await modal.waitFor({ state: "hidden" });
  }
  await click("+ Assistant");
  await modal.getByRole("searchbox").waitFor();
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "hidden" });
  await click("Add course");
  await page.waitForFunction(() => document.activeElement.name === "course-code");
  assert.ok(await page.locator(".course-entry .field-error").count() > 1);
  await page.locator("[name=course-code]").fill("DL999");
  await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await page.locator("[name=course-code]").inputValue(), "DL999");
  await page.locator("[name=course-name]").fill("Digital Logic and Electronics");
  for (const cohort of ["ECE-Y1", "EEE-Y1"]) await page.locator("#cohort-select").selectOption(cohort);
  const fields = page.locator(".session-fields select");
  await fields.nth(0).selectOption("practical");
  await fields.nth(1).selectOption("3");
  const pick = async (action, id) => {
    await click(action);
    const picker = page.locator("dialog[open]");
    await picker.getByRole("searchbox").fill(id);
    await picker.getByRole("button", { name: new RegExp("^" + id + " ") }).click();
  };
  const [co, other, ta] = source.lecturers.map(l => l.id).filter(id => id !== "SH");
  await pick("+ Lecturer", "SH");
  await pick("+ Lecturer", co);
  await pick("+ Lecturer", other);
  await click("+ Assistant");
  await modal.getByRole("searchbox").waitFor();
  assert.equal(await page.locator("dialog[open] .staff-results button").count(), source.lecturers.length - 3);
  await page.locator("dialog[open]").getByRole("button", { name: new RegExp("^" + ta + " ") }).click();
  await page.locator("#course-room").selectOption("technical_lab");
  const requirements = page.locator(".course-entry .requirements input");
  const statuses = page.locator(".course-entry .scheduled tbody td:last-child");
  assert.deepEqual(await statuses.allTextContents(), ["Not checked", "Not checked"]);
  await requirements.last().fill("3");
  assert.equal(await statuses.first().innerText(), "Practical hours met");
  await requirements.first().fill("2");
  await click("Add course");
  await page.waitForFunction(() => document.activeElement.getAttribute("aria-label") === "Practical hours per week");
  await requirements.first().fill("3");
  assert.equal(await statuses.first().innerText(), "Hours match");
  await requirements.last().fill("");
  assert.equal(await statuses.first().innerText(), "Hours match");
  await click("+ Session");
  await click("Remove ECE-Y1 from session");
  await fields.nth(0).selectOption("theory");
  await fields.nth(1).selectOption("1");
  assert.deepEqual(await statuses.allTextContents(), ["Hours match", "1 h total over"]);
  await click("Remove session");
  await requirements.first().fill("");
  assert.equal(await statuses.first().innerText(), "Not checked");
  await Promise.all([saved(), click("Add course")]);
  const rows = (await data()).sessions.filter(s => s.code === "DL999");
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].cohorts, ["ECE-Y1", "EEE-Y1"]);
  assert.deepEqual(rows[0].assistants, [ta]);
  assert.deepEqual(rows[0].co_lecturers, [co, other]);
  assert.equal(rows[0].lecturer, "SH");
  assert.equal(rows[0].required_hours, null);
  assert.equal(rows[0].shared_with, null);
  assert.equal(rows[0].elective_group, null);
  await page.getByText("✓ DL999 added").waitFor();
  await page.getByText("✓ DL999 added").waitFor({ state: "hidden" });

  await click("Entered data");
  const colour = page.locator("details.colour").first();
  const trigger = colour.locator("summary");
  await trigger.click();
  await colour.locator(".swatches").waitFor();
  await outside();
  assert.equal(await colour.getAttribute("open"), null);
  await trigger.click();
  await colour.locator(".sw").first().focus();
  await page.keyboard.press("Escape");
  assert.equal(await colour.getAttribute("open"), null);
  assert.ok(await trigger.evaluate(el => el === document.activeElement));
  const total = page.locator(".requirements input:visible").first();
  for (const value of ["1", "2", "0"]) await total.fill(value);
  await Promise.all([saved(), total.blur()]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await click("Entered data");
  assert.equal(await total.inputValue(), "0");
  const practical = page.locator(".requirements input:visible").nth(1);
  await practical.fill("3");
  await click("Generate timetable");
  await page.waitForFunction(() => document.activeElement.getAttribute("aria-label") === "Practical hours per week");
  await practical.fill("");
  await Promise.all([saved(), practical.blur()]);
  assert.equal((await data()).sessions[0].required_practical_hours, null);
  await page.getByRole("button", { name: /^Lecturers/ }).click();
  const staff = page.locator(".trow.staff").filter({ has: page.locator('input[value="SH"]') });
  const teaching = source.sessions.filter(s => s.lecturer === "SH");
  const hours = teaching.reduce((sum, s) => sum + s.hours, 0);
  assert.deepEqual(await staff.locator("span").allTextContents(), [hours + 3 + " h", String(teaching.length + 1)]);
  await staff.locator(".trash").click();
  const deletion = page.locator(".delete-resource[open]");
  assert.equal(await deletion.locator("li").count(), teaching.length + 1);
  assert.match(await deletion.innerText(), /DL999/);
  await outside();
  await deletion.waitFor({ state: "hidden" });
  await staff.locator(".trash").click();
  await deletion.getByText("Cancel").click();
  assert.ok((await data()).lecturers.some(l => l.id === "SH"));
  await page.getByRole("button", { name: /^Cohorts/ }).click();
  for (const cohort of rows[0].cohorts) {
    const record = page.locator(".trow.cohorts").filter({ has: page.locator('input[value="' + cohort + '"]') });
    assert.equal(Number(await record.locator("span").innerText()), source.sessions.filter(s => s.cohorts.includes(cohort)).length + 1);
  }
  await click("Generate timetable");
  await page.waitForURL("**/diagnostics");
  await page.getByText("Edit DL999 hours").click();
  await page.waitForFunction(() => document.activeElement.closest(".requirements"));
  await page.route("**/api/dataset", route => route.request().method() === "PUT"
    ? route.fulfill({ status: 503, json: { detail: "Test save failure" } }) : route.continue());
  await total.fill("3");
  await total.blur();
  await page.getByText("Retry", { exact: true }).waitFor();
  await page.unroute("**/api/dataset");
  await Promise.all([saved(), click("Retry")]);
  assert.equal((await data()).sessions[0].required_hours, 3);

  await page.getByRole("link", { name: /Rules/ }).click();
  await Promise.all([saved("rules"), click("+ Add blocked period")]);
  await Promise.all([saved("rules"), page.locator(".block .trash").last().click()]);
  await page.getByRole("link", { name: /Data$/ }).click();
  await click("Entered data");
  await total.fill("6");
  await click("Generate timetable");
  await page.waitForURL("**/diagnostics");
  assert.equal((await data()).sessions[0].required_hours, 6);
  await page.getByText("Edit DL999 hours").click();
  const record = page.locator('[id="course:DL999"]');
  await Promise.all([saved(), record.getByRole("button", { name: "Remove primary SH" }).click()]);
  const promoted = (await data()).sessions[0];
  assert.equal(promoted.lecturer, co);
  assert.deepEqual(promoted.co_lecturers, [other]);
  await record.getByRole("button", { name: "+ Lecturer" }).click();
  const picker = page.locator("dialog[open]");
  await picker.getByText("Register new lecturer").click();
  await picker.locator("[name=lecturer-initials]").fill("NEW99");
  await picker.locator("[name=lecturer-full-name]").fill("New Lecturer");
  await Promise.all([saved(), picker.getByRole("button", { name: "Add lecturer" }).click()]);
  assert.deepEqual((await data()).sessions[0].co_lecturers, [other, "NEW99"]);

  const remove = async (kind, id) => {
    await click("Delete " + kind + " " + id);
    await Promise.all([saved(), deletion.getByText("Delete " + kind, { exact: true }).click()]);
  };
  await page.getByRole("button", { name: /^Lecturers/ }).click();
  await remove("lecturer", "NEW99");
  assert.deepEqual((await data()).sessions[0].co_lecturers, [other]);
  await remove("lecturer", "SH");
  assert.ok(!(await data()).sessions.some(s => s.lecturer === "SH"));
  await page.getByRole("button", { name: /^Rooms/ }).click();
  const before = (await data()).sessions.length;
  await remove("room", "Room910");
  assert.equal((await data()).sessions.length, before);
  await Promise.all([saved("rules"), remove("room", "ComputerLab")]);
  assert.ok(!(await data()).sessions.some(s => s.room_type === "computer_lab"));
  const rules = await (await page.request.get("/api/rules")).json();
  assert.ok(!rules.unavailability.some(b => b.room === "ComputerLab"));
  await page.getByRole("button", { name: /^Cohorts/ }).click();
  await click("Delete cohort ECE-Y1");
  assert.match(await deletion.innerText(), /DL999/);
  await page.keyboard.press("Escape");
  await remove("cohort", "ECE-Y1");
  const remaining = await data();
  assert.ok(!remaining.cohorts.includes("ECE-Y1"));
  assert.ok(!remaining.sessions.some(s => s.cohorts.includes("ECE-Y1") || s.retaker_cohorts.includes("ECE-Y1")));
});
