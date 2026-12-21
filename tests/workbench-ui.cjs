// Run with Node, playwright-core and Chrome after building the frontend.
// The test starts a private FastAPI server backed by temporary files.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { chromium } = require("playwright-core");
const { createInterface } = require("node:readline");
const path = require("node:path");

async function privatePage(t) {
  const root = path.resolve(__dirname, "..");
  const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const server = spawn(python, ["-u", "-c", `
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import socket
import uvicorn
from app import main
main.workspaces.URL = None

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
  await page.route('https://**/*', route => route.abort());
  return page;
}

test('Retaker cohorts survive Excel import, editing, reload and CSV re-import', async t => {
  const page = await privatePage(t);
  const button = name => page.getByRole('button', {name, exact:true});
  const upload = async file => {
    await button('Import / export').click();
    await page.getByLabel('Choose files to upload').setInputFiles(file);
    await button('Import this data').click();
    await page.getByRole('columnheader',{name:'Total saved'}).waitFor();
    await button('Entered data').click();
  };
  const card = page.locator('[id="course:DIT102"]');
  const picker = card.getByRole('group',{name:/Which cohorts have students retaking/});
  const saved = () => page.waitForResponse(r => r.url().endsWith('/api/dataset') && r.request().method()==='PUT' && r.ok());
  await page.goto('/', {waitUntil:'domcontentloaded'});
  // Only the theory row contains DIT-Y2. Both theory and practical must inherit it.
  await upload(path.resolve(__dirname,'../sample/example_small/Demo_Polytechnic_DIT_example.xlsx'));
  await button('Retakers: DIT-Y2').first().waitFor();
  await card.getByRole('button',{name:'Retakers: DIT-Y2'}).click();
  const choice = picker.getByRole('button',{name:'DIT-Y2'});
  assert.equal(await choice.getAttribute('aria-pressed'),'true');
  assert.equal(await picker.getByRole('button',{name:'DIT-Y1'}).count(),0);
  await Promise.all([saved(),choice.click()]);
  await card.getByRole('button',{name:'Add retaker cohorts'}).waitFor();
  await Promise.all([saved(),choice.click()]);
  await page.reload({waitUntil:'domcontentloaded'});
  await button('Entered data').click();
  await card.getByRole('button',{name:'Retakers: DIT-Y2'}).waitFor();
  const rows = (await (await page.request.get('/api/dataset')).json()).sessions.filter(s=>s.code==='DIT102');
  assert.deepEqual(rows.map(s=>s.retaker_cohorts),[['DIT-Y2'],['DIT-Y2']]);
  const archive = await page.request.get('/api/dataset/export-csv.zip');
  const python = path.resolve(__dirname, '../.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const csv = require('node:child_process').execFileSync(python,['-c',
    "import sys,io,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read('sessions.csv'))"],{input:await archive.body()});
  await card.getByRole('button',{name:'Retakers: DIT-Y2'}).click();
  await Promise.all([saved(),choice.click()]);
  await upload({name:'sessions.csv',mimeType:'text/csv',buffer:csv});
  await card.getByRole('button',{name:'Retakers: DIT-Y2'}).click();
  assert.equal(await choice.getAttribute('aria-pressed'),'true');
});

test('Excel import, technical lab attendance, manual assignment and saved bookings', async t => {
  const page = await privatePage(t);
  const api = page.request;
  const read = async () => (await api.get('/api/dataset')).json();
  // Optionally exercise a copy of the coordinator's own workbook. Only GET touches the original.
  const source = process.env.TEST_COPY_LOCAL === '1' ? 'http://127.0.0.1:8000' : '';
  if (!source) {
    const data = await read();
    const base = data.sessions.find(s => s.shared_with);
    const row = { ...base, shared_with: null, required_hours: null, required_practical_hours: null, retaker_cohorts: [] };
    data.sessions = [row, { ...row, id: 'demo2', code: 'LAB02', cohorts: data.cohorts.slice(0, 2), split_by_cohort: true }];
    assert.ok((await api.put('/api/dataset', {data})).ok());
  }
  const file = await api.get(source + '/api/dataset/export.xlsx');
  assert.ok(file.ok());
  await page.goto('/', {waitUntil:'domcontentloaded'});
  const button = name => page.getByRole('button', {name, exact:true});
  await button('Import / export').click();
  await page.getByLabel('Choose files to upload').setInputFiles({name:'copy.xlsx', mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await file.body()});
  await button('Import this data').click();
  await page.getByRole('columnheader',{name:'Total saved'}).waitFor();
  assert.deepEqual(await page.locator('.report th').allTextContents(), ['Category','Total saved']);
  const data = await read();
  const labs = data.rooms.filter(r => r.type === 'technical_lab');
  const lab = labs.find(r => r.name === 'ElectronicsLab') ?? labs.at(-1);
  const rows = data.sessions.filter(s => s.room_type === 'technical_lab' && s.kind === 'practical');
  const shared = rows.find(s => s.split_by_cohort);
  const single = rows.find(s => s.cohorts.length === 1 && !s.shared_with && !s.elective_group);
  console.log('Verified import summary;', rows.length, 'technical lab practicals');
  await button('Review technical labs').click();
  const session = s => page.locator(`[id="session-${s.id}"]`);
  const radio = (root,name) => root.getByRole('radio',{name, exact:true});
  const split = root => radio(root,'Split practical by cohort');
  assert.equal(await page.getByRole('group',{name:'Technical lab attendance'}).count(),rows.length);
  assert.ok(await split(session(single)).isDisabled());
  const row = session(shared);
  assert.ok(await split(row).isChecked());
  const save = async change => Promise.all([page.waitForResponse(r => r.url().endsWith('/api/dataset') && r.request().method()==='PUT' && r.ok()),change()]);
  await save(()=>radio(row,'Share one lab session').check());
  await save(()=>radio(row,'Choose a lab').check());
  const picker = row.getByLabel('Required lab');
  if (await picker.inputValue() !== lab.name) await save(()=>picker.selectOption(lab.name));
  await page.reload({waitUntil:'domcontentloaded'});
  await button('Entered data').click();
  await page.getByRole('button',{name:/^Technical labs \(/}).click();
  assert.equal(await picker.inputValue(),lab.name);
  assert.ok(await radio(row,'Share one lab session').isChecked());
  await save(()=>split(row).check());
  const updated = (await read()).sessions.find(s=>s.id===shared.id);
  assert.ok(updated.split_by_cohort && updated.required_lab===lab.name);
  // Isolate the edited session so unrelated workload errors cannot mask the booking result.
  const isolated = {...data,sessions:[{...updated,required_hours:null,required_practical_hours:null}]};
  assert.ok((await api.put('/api/dataset',{data:isolated})).ok());
  const schedule = await (await api.post('/api/generate',{timeout:60000})).json();
  assert.deepEqual(schedule.sessions.map(s=>s.room),shared.cohorts.map(()=>lab.name));
  console.log('Verified reload and generated bookings:',shared.code,lab.name);
  await button('Data entry').click();
  const form = page.locator('.course-entry');
  await form.locator('.session-fields select').first().selectOption('practical');
  await form.locator('#course-room').selectOption('technical_lab');
  await radio(form,'Choose a lab').check();
  await form.getByLabel('Required lab').selectOption(lab.name);
  assert.ok(await split(form).isDisabled());
  for (const cohort of shared.cohorts) await form.locator('#cohort-select').selectOption(cohort);
  await split(form).check();
  await radio(form,'Automatic').check();
  assert.ok(await split(form).isChecked());
});

test("Enter, save, review, diagnose and correct a shared practical", async t => {
  const page = await privatePage(t);
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const data = async () => (await page.request.get("/api/dataset")).json();
  const saved = (key = "dataset") => page.waitForResponse(response =>
    response.url().endsWith("/api/" + key) && response.request().method() === "PUT" && response.ok());
  // Keep this UI check independent of the time needed to solve the full case study.
  const fixture = await data();
  const session = { ...fixture.sessions[0], required_hours: null, required_practical_hours: null,
    elective_group: null, shared_with: null, hours: 1 };
  const setHours = async hours => {
    const response = await page.request.put("/api/dataset", {
      data: { ...fixture, sessions: [{ ...session, hours }] },
    });
    assert.ok(response.ok());
  };
  await setHours(1);
  await page.goto("/", { waitUntil: "domcontentloaded" });

  await page.getByRole("link", { name: /Timetable$/ }).click();
  const review = page.locator(".data-review");
  await review.locator("summary").click();
  const noTimetable = review.getByText("No timetable has been generated yet.");
  await noTimetable.waitFor();
  await page.getByRole("button", { name: "Generate timetable", exact: true }).first().click();
  await page.locator(".sblock").first().waitFor({ timeout: 45000 });
  await review.getByText(/teaching week/).waitFor();
  assert.equal(await noTimetable.count(), 0);
  const firstReview = await review.innerText();
  await setHours(2);
  await page.reload({ waitUntil: "domcontentloaded" });
  await review.locator("summary").click();
  assert.equal(await review.innerText(), firstReview);
  await page.getByRole("button", { name: "Generate timetable", exact: true }).first().click();
  await page.locator(".sblock").first().waitFor();
  const generatedReview = await review.innerText();
  assert.notEqual(generatedReview, firstReview);
  assert.ok((await page.request.put("/api/dataset", { data: fixture })).ok());
  await page.getByRole("link", { name: /Data$/ }).click();
  await page.reload({ waitUntil: "domcontentloaded" });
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

  await click("Course Units");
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
  await click("Add course unit");
  await page.waitForFunction(() => document.activeElement.name === "course-code");
  assert.ok(await page.locator(".course-entry .field-error").count() > 1);
  await page.locator("[name=course-code]").fill("DL999");
  await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await page.locator("[name=course-code]").inputValue(), "DL999");
  await page.locator("[name=course-name]").fill("Digital Logic and Electronics");
  for (const cohort of ["ECE-Y1", "EEE-Y1"]) await page.locator("#cohort-select").selectOption(cohort);
  const retakers = page.locator('.course-entry .retrow');
  assert.equal(await retakers.locator('[aria-pressed=true]').count(),0);
  await retakers.getByRole('button',{name:'ECE-Y3'}).click();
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
  await pick("+ Co-lecturer", co);
  await pick("+ Co-lecturer", other);
  await click("+ Assistant");
  await modal.getByRole("searchbox").waitFor();
  assert.equal(await page.locator("dialog[open] .staff-results button").count(), source.lecturers.length - 3);
  await page.locator("dialog[open]").getByRole("button", { name: new RegExp("^" + ta + " ") }).click();
  const venue = page.locator("#course-room");
  const split = page.locator('.course-entry .split-practical input[value="separate"]');
  await venue.selectOption("computer_lab");
  assert.equal(await split.count(), 0);
  await venue.selectOption("technical_lab");
  assert.equal(await split.isChecked(), false);
  await split.press("Space");
  assert.equal(await split.isChecked(), true);
  await venue.selectOption("lecture_room");
  assert.equal(await split.count(), 0);
  await venue.selectOption("technical_lab");
  assert.equal(await split.isChecked(), false);
  const requirements = page.locator(".course-entry .requirements input");
  const statuses = page.locator(".course-entry .scheduled tbody td:last-child");
  assert.deepEqual(await statuses.allTextContents(), ["Not checked", "Not checked"]);
  await requirements.last().fill("3");
  assert.equal(await statuses.first().innerText(), "Practical hours met");
  await requirements.first().fill("2");
  await click("Add course unit");
  await page.waitForFunction(() => document.activeElement.getAttribute("aria-label") === "Practical hours per week");
  await requirements.first().fill("3");
  assert.equal(await statuses.first().innerText(), "Hours match");
  await requirements.last().fill("");
  assert.equal(await statuses.first().innerText(), "Hours match");
  await click("+ Session");
  const sessionTime = page.locator('.course-entry .time-window select').first();
  await sessionTime.selectOption('after_lunch');
  await click('Apply to all sessions in this course unit');
  await click("Remove ECE-Y1 from session");
  await fields.nth(0).selectOption("theory");
  await fields.nth(1).selectOption("1");
  assert.deepEqual(await statuses.allTextContents(), ["Hours match", "1 h total over"]);
  await click("Remove session");
  await fields.nth(1).selectOption('4');
  const timeError = page.locator('.course-entry .time-window .field-error');
  assert.match(await timeError.innerText(), /longest available block is 3 h/);
  await click('Add course unit');
  await page.waitForFunction(() => document.activeElement.matches('.time-window select[aria-invalid=true]'));
  assert.equal((await data()).sessions.some(s => s.code === 'DL999'), false);
  await fields.nth(1).selectOption('3');
  assert.equal(await timeError.count(), 0);
  await requirements.first().fill("");
  assert.equal(await statuses.first().innerText(), "Not checked");
  await Promise.all([saved(), click("Add course unit")]);
  const rows = (await data()).sessions.filter(s => s.code === "DL999");
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].cohorts, ["ECE-Y1", "EEE-Y1"]);
  assert.deepEqual(rows[0].retaker_cohorts,['ECE-Y3']);
  assert.deepEqual(rows[0].assistants, [ta]);
  assert.deepEqual(rows[0].co_lecturers, [co, other]);
  assert.equal(rows[0].lecturer, "SH");
  assert.equal(rows[0].required_hours, null);
  assert.equal(rows[0].shared_with, null);
  assert.equal(rows[0].time_window, 'after_lunch');
  assert.equal(rows[0].elective_group, null);
  await page.getByText("✓ DL999 added").waitFor();
  await page.getByText("✓ DL999 added").waitFor({ state: "hidden" });
  await page.getByRole("link", { name: /Timetable$/ }).click();
  await review.locator("summary").click();
  assert.equal(await review.innerText(), generatedReview);
  await page.getByRole("link", { name: /Data$/ }).click();

  await click("Entered data");
  const colour = page.locator("details.colour").first();
  assert.equal(await review.count(), 0);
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
  const expandCourse = () => page.locator('[id="course:DL999"] .course-panel > summary').click();
  await expandCourse();
  const attendance = page.locator('[id="course:DL999"] .split-practical');
  const recordedTime = page.locator('[id="course:DL999"] .time-window select').first();
  assert.equal(await recordedTime.inputValue(), 'after_lunch');
  await Promise.all([saved(), recordedTime.selectOption('')]);
  assert.equal((await data()).sessions[0].time_window, null);
  await Promise.all([saved(), attendance.getByLabel("Split practical by cohort").check()]);
  assert.equal((await data()).sessions[0].split_by_cohort, true);
  await Promise.all([saved(), attendance.getByLabel("Share one lab session").check()]);
  assert.equal((await data()).sessions[0].split_by_cohort, false);
  const total = page.locator('[id="course:DL999"] .requirements input').first();
  for (const value of ["1", "2"]) await total.fill(value);
  await Promise.all([saved(), total.fill("0").then(() => total.blur())]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await click("Entered data");
  await expandCourse();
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
  await expandCourse();
  await total.fill("6");
  await click("Generate timetable");
  await page.waitForURL("**/diagnostics");
  assert.equal((await data()).sessions[0].required_hours, 6);
  await page.getByText("Edit DL999 hours").click();
  const record = page.locator('[id="course:DL999"]');
  await Promise.all([saved(), record.getByRole("button", { name: "Remove lecturer SH" }).click()]);
  const promoted = (await data()).sessions[0];
  assert.equal(promoted.lecturer, co);
  assert.deepEqual(promoted.co_lecturers, [other]);
  await record.getByRole("button", { name: "+ Co-lecturer" }).click();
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
