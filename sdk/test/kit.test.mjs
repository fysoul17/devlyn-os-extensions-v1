import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import * as cli from "../cli.mjs";
import * as sdk from "../index.mjs";

// The author kit: its templates, schema, types and the sample, held to Devlyn's review.

const TEMPLATES = ["agent", "worker", "commands", "panel", "editor", "theme"];
const kit = new URL("../", import.meta.url);
const sample = (version) => fileURLToPath(new URL(`examples/sample/${version}`, kit));
const launch = new URL("./fixtures/launch/", import.meta.url);
const rehearsal = await readFile(new URL("bundles/v2/devlyn.rehearsal-1.0.0.devlyn-plugin", launch));

async function scratch(t, name) {
  const directory = await mkdtemp(join(tmpdir(), `devlyn-plugin-kit-${name}-`));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
async function packed(directory, source) {
  const output = join(directory, `${source.split("/").at(-1)}.devlyn-plugin`);
  await cli.main(["pack", source, output]);
  return sdk.validatePublicationBundleV2(await readFile(output));
}

test("each template inits, validates and packs through the public commands, and teaches its point", async (t) => {
  const directory = await scratch(t, "templates");
  for (const name of TEMPLATES) {
    const source = join(directory, name);
    assert.match(await cli.main(["init", source, "--template", name]), /^Created /, name);
    assert.match(await cli.main(["validate", source]), new RegExp(`^Valid: local\\.${name}@0\\.1\\.0`), name);
    const { manifest, files } = await packed(directory, source);
    const { contributes } = manifest;
    assert.ok((await readFile(join(source, "AGENTS.md"), "utf8")).includes("Run `devlyn-plugin guide`"), name);
    assert.ok(!files.some((file) => file.path === "AGENTS.md" || file.path.startsWith("test/")), `${name}: AGENTS.md and tests are the author's`);
    assert.ok(
      files.every((file) => !/\brequire\(["'](?!node:)/.test(file.content) && !/\bimport\b.*from ["'](?!node:)/.test(file.content)),
      `${name}: plain JavaScript with no dependency`,
    );
    const teaches = {
      agent: () => !manifest.main && contributes.agentCommands.length === 1 && manifest.engines.length > 0,
      worker: () => manifest.main && contributes.settings.length === 1 && !contributes.commands,
      commands: () =>
        manifest.main && contributes.statusItems[0].command === contributes.commands[0].id,
      panel: () => !manifest.main && contributes.panels.length === 1 && contributes.settings.length > 0,
      editor: () => !manifest.main && contributes.editors[0].extensions.includes("csv"),
      theme: () => contributes.themes.length === 1 && Object.keys(contributes).length === 1,
    };
    assert.ok(teaches[name](), `${name} teaches its point`);
  }
});

test("init refuses an unknown template and a folder holding anything but pointers", async (t) => {
  const directory = await scratch(t, "init");
  await assert.rejects(cli.main(["init", join(directory, "x"), "--template", "game"]), /agent, worker, commands, panel, editor, theme/);
  await assert.rejects(cli.main(["init", join(directory, "x"), "--template"]), /devlyn-plugin init/);
  await mkdir(join(directory, "there"));
  await writeFile(join(directory, "there", "notes.txt"), "mine");
  await assert.rejects(cli.main(["init", join(directory, "there"), "--template", "panel"]), /already holds notes\.txt/);
  await mkdir(join(directory, "empty"));
  assert.match(await cli.main(["init", join(directory, "empty"), "--template", "panel"]), /^Created local\.empty /);
});

// Packages Devlyn's own tests install, copied: the kit must take each.
test("the packages Devlyn's own tests use are accepted", async () => {
  const native = new URL("./fixtures/native/", import.meta.url);
  const names = await readdir(native);
  for (const name of names) {
    const bytes = await readFile(new URL(name, native));
    assert.doesNotThrow(() => sdk.validatePublicationBundleV2(bytes), name);
  }
});

test("a raw package file is judged as Devlyn's preview reads it", async (t) => {
  const directory = await scratch(t, "raw");
  const path = join(directory, "package.devlyn-plugin");
  const text = `${rehearsal}`;
  for (const [name, raw, accepted] of [
    ["as packed", text, true],
    ["formatted", JSON.stringify(JSON.parse(text), null, 2), true],
    ["devlyn written twice", text.replace('"devlyn":">=0.6.0"', '"devlyn":">=9.0.0","devlyn":">=0.6.0"'), false],
    ["a newer Devlyn's minimum", text.replace('"devlyn":">=0.6.0"', '"devlyn":">=0.7.0"'), false],
  ]) {
    assert.ok(name === "as packed" || name === "formatted" || raw !== text, name);
    await writeFile(path, raw);
    if (accepted) assert.match(await cli.main(["validate", path]), /^Valid:/, name);
    else await assert.rejects(cli.main(["validate", path]), undefined, name);
  }
  const integer = JSON.parse(text);
  integer.manifest.contributes.settings = [
    { id: "n", title: "N", description: "A whole number.", type: "integer", default: 3 },
  ];
  const written = JSON.stringify(integer);
  await writeFile(path, written);
  assert.match(await cli.main(["validate", path]), /^Valid:/);
  await writeFile(path, written.replace('"default":3', '"default":3.0'));
  await assert.rejects(cli.main(["validate", path]), /3 and not 3\.0/);
  for (const raw of [
    written.replace('"default":3', '"default":-0'),
    written.replace('"default":3', '"default":3,"minimum":-0'),
    // The default satisfies the bound, so the spelling alone is refused.
    written.replace('"default":3', '"default":-1,"maximum":-0'),
  ]) {
    await writeFile(path, raw);
    await assert.rejects(cli.main(["validate", path]), /integer/, raw);
  }
  await writeFile(path, written.replace('"default":3', '"default":-3'));
  assert.match(await cli.main(["validate", path]), /^Valid:/);
});

test("a raw package's size is its bytes, measured once", () => {
  // 1e-6 grows to 0.000001 when written again: Devlyn measures the bytes it was given.
  const bundle = JSON.parse(rehearsal);
  bundle.manifest.contributes.settings = [
    { id: "n", title: "N", description: "A number.", type: "number", default: 0.5 },
  ];
  const pads = ["a", "b", "c", "d"];
  bundle.files.push(...pads.map((name) => ({ path: `pad/${name}.txt`, content: "" })));
  let raw = JSON.stringify(bundle).replace('"default":0.5', '"default":1e-6');
  let room = 4 * 1024 * 1024 - Buffer.byteLength(raw);
  for (const name of pads) {
    // Each packaged file stays within its own 1 MiB.
    const size = Math.min(room, 1024 * 1024);
    raw = raw.replace(`"pad/${name}.txt","content":""`, `"pad/${name}.txt","content":"${"x".repeat(size)}"`);
    room -= size;
  }
  assert.equal(Buffer.byteLength(raw), 4 * 1024 * 1024);
  assert.doesNotThrow(() => sdk.parseBundleV2(raw));
  assert.throws(() => sdk.parseBundleV2(`${raw} `), /4 MiB/);
});

test("a folder's control files are read within Devlyn's 1 MiB plain-file bound", async (t) => {
  const directory = await scratch(t, "control");
  const source = join(directory, "folder");
  await cli.main(["init", source, "--template", "theme"]);
  const manifest = await readFile(join(source, "plugin.json"), "utf8");
  const list = await readFile(join(source, "plugin.files.json"), "utf8");
  const padded = (text, size) => `${text.trimEnd()}${" ".repeat(size - Buffer.byteLength(text.trimEnd()))}`;
  for (const [file, text] of [
    ["plugin.json", manifest],
    ["plugin.files.json", list],
  ]) {
    await writeFile(join(source, file), padded(text, 1024 * 1024));
    assert.match(await cli.main(["validate", source]), /^Valid:/, file);
    await writeFile(join(source, file), padded(text, 1024 * 1024 + 1));
    await assert.rejects(cli.main(["validate", source]), /1 MiB|1048576/, file);
    await writeFile(join(source, file), text);
  }
  // The same bytes through the exported reader: one verdict.
  assert.doesNotThrow(() => sdk.parseManifestV2(padded(manifest, 1024 * 1024)));
  assert.throws(() => sdk.parseManifestV2(padded(manifest, 1024 * 1024 + 1)), /1 MiB/);
  // A version 1 folder keeps SDK 0.1.0's bounds: its plugin.json may pass 1 MiB.
  const v1 = join(directory, "v1");
  await mkdir(join(v1, "skills/write-note"), { recursive: true });
  const welcome = JSON.parse(await readFile(new URL("../../bundles/devlyn.welcome-0.1.0.devlyn-plugin", import.meta.url)));
  await writeFile(join(v1, "plugin.json"), padded(JSON.stringify(welcome.manifest), 2 * 1024 * 1024));
  await writeFile(join(v1, "plugin.files.json"), JSON.stringify(welcome.files.map((file) => file.path)));
  await writeFile(join(v1, welcome.files[0].path), welcome.files[0].content);
  assert.match(await cli.main(["validate", v1]), /^Valid: devlyn\.welcome@0\.1\.0/);
});

test("a packaged text keeps its leading byte-order mark", async (t) => {
  const directory = await scratch(t, "bom");
  const source = join(directory, "folder");
  await cli.main(["init", source, "--template", "theme"]);
  await writeFile(join(source, "README.md"), "\ufeffDusk\n");
  const { files } = await packed(directory, source);
  assert.equal(files[0].content, "\ufeffDusk\n");
});

// The schema is editor help: it names exactly the keys validate takes, and validate decides.
const schema = JSON.parse(await readFile(new URL("schema/manifest.v2.schema.json", kit), "utf8"));

test("the schema names exactly the keys validate takes", () => {
  const at = (path) => path.reduce((node, key) => node[key], schema);
  const contributes = ["properties", "contributes", "properties"];
  const places = {
    manifest: [],
    contributes: ["properties", "contributes"],
    prerequisite: ["properties", "prerequisites", "items"],
    secret: ["properties", "secrets", "items"],
    agentCommand: [...contributes, "agentCommands", "items"],
    input: [...contributes, "agentCommands", "items", "properties", "inputs", "items"],
    tool: [...contributes, "tools", "items"],
    run: [...contributes, "tools", "items", "properties", "run"],
    skill: [...contributes, "skills", "items"],
    setting: [...contributes, "settings", "items"],
    option: [...contributes, "settings", "items", "properties", "options", "items"],
    statusItem: [...contributes, "statusItems", "items"],
    command: [...contributes, "commands", "items"],
    panel: [...contributes, "panels", "items"],
    editor: [...contributes, "editors", "items"],
    theme: [...contributes, "themes", "items"],
  };
  assert.deepEqual(Object.keys(places).sort(), Object.keys(sdk.MANIFEST_KEYS).sort());
  for (const [name, path] of Object.entries(places)) {
    const node = at(path);
    const { required, optional } = sdk.MANIFEST_KEYS[name];
    assert.deepEqual(Object.keys(node.properties).sort(), [...required, ...optional].sort(), name);
    assert.deepEqual([...(node.required ?? [])].sort(), [...required].sort(), name);
    assert.equal(node.additionalProperties, false, name);
  }
  assert.deepEqual(Object.keys(at([...contributes, "themes", "items", "properties", "colors", "properties"])), sdk.THEME_TOKENS);
});

/**
 * A worker of `folder` run on Node as Devlyn runs it, answered as Devlyn answers: a status text
 * past 24 units is refused, as the host refuses it.
 */
async function runWorker(folder, manifest, values, asks) {
  const child = spawn(process.execPath, [join(folder, manifest.main)], { cwd: folder, stdio: "pipe" });
  const sent = [];
  const answers = new Map();
  const result = (message) => {
    switch (message.method) {
      case "project.get":
        return { result: { name: "Case", folder } };
      case "settings.get":
        return { result: { values } };
      case "data.get":
        return { result: { value: null } };
      case "status.set":
        return message.params.text === null || message.params.text.length <= 24
          ? { result: null }
          : { error: { code: -32602, message: "invalid params", data: { code: "invalid-params" } } };
      default:
        return { result: null };
    }
  };
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    sent.push(message);
    if (message.method && message.id !== undefined)
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, ...result(message) })}\n`);
    else if (message.id !== undefined) answers.get(message.id)?.(message);
  });
  const errors = [];
  const started = new Promise((resolve) =>
    createInterface({ input: child.stderr }).on("line", (line) => {
      errors.push(line);
      resolve(line);
    }),
  );
  const ended = new Promise((resolve) => child.once("exit", resolve));
  const within = (promise, what) =>
    Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`no ${what}`)), 10000))]);
  try {
    await within(started, `${manifest.main} start line on stderr`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "settings.changed", params: { values } })}\n`);
    let id = 900;
    for (const [method, params] of asks) {
      const answered = new Promise((resolve) => answers.set(++id, resolve));
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      const answer = await within(answered, `answer to ${method}`);
      assert.ok(!answer.error, `${method}: ${JSON.stringify(answer.error)}`);
    }
  } finally {
    child.stdin.end();
    await within(ended, "exit when stdin ends");
  }
  return { sent, errors };
}

/** A page element as a page uses it: its text, value, children and click handler, nothing more. */
class Element {
  constructor(tag) {
    Object.assign(this, { tag, textContent: "", value: "", children: [], handlers: {} });
  }
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  addEventListener(type, handler) {
    this.handlers[type] = handler;
  }
  click() {
    this.handlers.click?.({ preventDefault() {} });
  }
}
/**
 * A page of `folder` loaded as Devlyn's view loads it, its packaged scripts run on a document
 * of the elements its HTML names. What it sends is kept; `deliver` gives it a message.
 */
async function loadPage(folder, page) {
  const html = await readFile(join(folder, page), "utf8");
  const elements = new Map([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => [id, new Element(id)]));
  const sent = [];
  const heard = [];
  const style = {};
  const document = {
    getElementById: (id) => elements.get(id) ?? null,
    createElement: (tag) => new Element(tag),
    documentElement: { style: { setProperty: (name, value) => (style[name] = value) } },
  };
  const window = {
    ipc: { postMessage: (text) => sent.push(JSON.parse(text)) },
    addEventListener: (type, handler) => type === "message" && heard.push(handler),
  };
  const context = createContext({ window, document, TextEncoder, JSON, Object, String, Map });
  window.window = window;
  for (const [, script] of html.matchAll(/<script src="([^"]+)"><\/script>/g))
    runInContext(await readFile(join(folder, dirname(page), script), "utf8"), context);
  const deliver = (data) => heard.forEach((handler) => handler({ data }));
  return { sent, deliver, style, byId: (id) => elements.get(id) };
}
const THEME = Object.fromEntries(
  ["background", "raised", "text", "muted", "accent", "accentText", "border", "danger", "warning", "success"].map(
    (name) => [name, "#123456"],
  ),
);
/** The text of each cell of the table an editor drew, row by row. */
function cells(table) {
  return table.children.map((row) => row.children.map((cell) => cell.textContent));
}

test("each program starts, answers Devlyn and ends with its input, as Devlyn runs it", async (t) => {
  const directory = await scratch(t, "programs");
  const folders = [];
  for (const name of ["worker", "commands"]) {
    await cli.main(["init", join(directory, name), "--template", name]);
    folders.push(join(directory, name));
  }
  folders.push(sample("1.0.0"), sample("1.1.0"));
  for (const folder of folders) {
    const manifest = JSON.parse(await readFile(join(folder, "plugin.json"), "utf8"));
    const { contributes } = manifest;
    // A label of 24 units: the sample's own caption must not grow with it past 24.
    const values = Object.fromEntries((contributes.settings ?? []).map((setting) => [setting.id, "L".repeat(24)]));
    const asks = [
      ...(contributes.commands ?? []).map((command) => ["command.run", { id: command.id }]),
      ...(contributes.panels?.length ? [["view.request", { params: { ask: "pings" } }]] : []),
    ];
    const { sent, errors } = await runWorker(folder, manifest, values, asks);
    assert.ok(sent.some((message) => message.method), `${folder}: its program asks nothing`);
    for (const message of sent.filter((each) => each.method === "status.set"))
      assert.ok(message.params.text === null || message.params.text.length <= 24, JSON.stringify(message));
    assert.ok(!errors.some((line) => /refused|failed/.test(line)), `${folder}: ${errors.join(" | ")}`);
  }
});

test("each editor shows a .csv's cells as written, a quoted newline and a leading empty field too", async (t) => {
  const directory = await scratch(t, "editors");
  await cli.main(["init", join(directory, "editor"), "--template", "editor"]);
  const text = 'name,note\r\n,"line one\nline two"\n"a, b","say ""hi"""\n';
  for (const folder of [join(directory, "editor"), sample("1.0.0"), sample("1.1.0")]) {
    const manifest = JSON.parse(await readFile(join(folder, "plugin.json"), "utf8"));
    const page = await loadPage(folder, manifest.contributes.editors[0].page);
    assert.deepEqual(page.sent, [{ type: "ready" }], folder);
    page.deliver({ type: "init", settings: {}, theme: THEME, document: { name: "notes.csv", type: "csv", text } });
    assert.deepEqual(
      cells(page.byId("rows")),
      [
        ["name", "note"],
        ["", "line one\nline two"],
        ["a, b", 'say "hi"'],
      ],
      folder,
    );
    assert.equal(page.byId("name").textContent, "notes.csv");
    // One column: a quoted empty field is a record; a blank line is none.
    page.deliver({ type: "init", settings: {}, theme: THEME, document: { name: "one.csv", type: "csv", text: 'name\n""\n\nAda\n' } });
    assert.deepEqual(cells(page.byId("rows")), [["name"], [""], ["Ada"]], folder);
    assert.equal(page.style["--accent"], "#123456");
    assert.deepEqual(page.sent, [{ type: "ready" }], `${folder}: a viewer sends nothing more`);
  }
});

test("the panel template shows its heading and note, keeps a note and refuses one past 64 KiB", async (t) => {
  const directory = await scratch(t, "panel");
  const folder = join(directory, "panel");
  await cli.main(["init", folder, "--template", "panel"]);
  const page = await loadPage(folder, "ui/panel.html");
  page.deliver({ type: "init", settings: { heading: "Ideas" }, theme: THEME });
  assert.equal(page.byId("heading").textContent, "Ideas");
  const [, get] = page.sent;
  assert.deepEqual(get, { type: "data.get", id: get.id, key: "note" });
  page.deliver({ type: "answer", id: get.id, result: { value: "Kept text" } });
  assert.equal(page.byId("note").value, "Kept text");
  page.deliver({ type: "settings", settings: { heading: "Plans" } });
  assert.equal(page.byId("heading").textContent, "Plans");

  page.byId("note").value = "Short";
  page.byId("keep").click();
  const set = page.sent.at(-1);
  assert.deepEqual(set, { type: "data.set", id: set.id, key: "note", value: "Short" });
  page.deliver({ type: "answer", id: set.id, result: null });
  assert.equal(page.byId("state").textContent, "Kept.");

  const before = page.sent.length;
  page.byId("note").value = "x".repeat(64 * 1024);
  page.byId("keep").click();
  assert.equal(page.sent.length, before, "a note past 64 KiB is not sent");
  assert.match(page.byId("state").textContent, /too long/i);

  // Only the latest Keep speaks: an earlier write's answer never covers a later attempt.
  page.byId("note").value = "First";
  page.byId("keep").click();
  const first = page.sent.at(-1);
  page.byId("note").value = "y".repeat(64 * 1024);
  page.byId("keep").click();
  page.deliver({ type: "answer", id: first.id, result: null });
  assert.match(page.byId("state").textContent, /too long/i, "the refused attempt is the latest");
  page.byId("note").value = "Second";
  page.byId("keep").click();
  const second = page.sent.at(-1);
  page.byId("note").value = "Third";
  page.byId("keep").click();
  const third = page.sent.at(-1);
  page.deliver({ type: "answer", id: third.id, error: "unavailable" });
  assert.match(page.byId("state").textContent, /unavailable/);
  page.deliver({ type: "answer", id: second.id, result: null });
  assert.match(page.byId("state").textContent, /unavailable/, "an earlier success says nothing");
  page.byId("note").value = "Fourth";
  page.byId("keep").click();
  const fourth = page.sent.at(-1);
  page.byId("note").value = "Fifth";
  page.byId("keep").click();
  const fifth = page.sent.at(-1);
  page.deliver({ type: "answer", id: fifth.id, result: null });
  assert.equal(page.byId("state").textContent, "Kept.");
  page.deliver({ type: "answer", id: fourth.id, error: "unavailable" });
  assert.equal(page.byId("state").textContent, "Kept.", "an earlier error says nothing");

  page.byId("guide").click();
  assert.deepEqual(page.sent.at(-1), {
    type: "link",
    url: "https://github.com/fysoul17/devlyn-os-extensions-v1#build-a-plugin",
  });
});

test("the sample's panel shows its label, asks its program and hears each new count", async () => {
  for (const version of ["1.0.0", "1.1.0"]) {
    const page = await loadPage(sample(version), "ui/panel.html");
    page.deliver({ type: "init", settings: { label: "L".repeat(24) }, theme: THEME });
    assert.equal(page.byId("label").textContent, "L".repeat(24));
    const ask = page.sent.at(-1);
    assert.deepEqual(ask, { type: "worker", id: ask.id, params: { ask: "pings" } });
    page.deliver({ type: "answer", id: ask.id, result: { pings: 3 } });
    assert.equal(page.byId("pings").textContent, "3");
    page.deliver({ type: "post", params: { pings: 4 } });
    assert.equal(page.byId("pings").textContent, "4");
    page.deliver({ type: "answer", id: ask.id, error: "worker-off" });
    assert.match(page.byId("state").textContent, /worker-off/);
  }
});

test("the sample's two versions validate and pack as devlyn.sample", async (t) => {
  const directory = await scratch(t, "sample");
  const versions = [];
  for (const version of ["1.0.0", "1.1.0"]) {
    const source = sample(version);
    const out = join(directory, `sample-${version}.devlyn-plugin`);
    await cli.main(["pack", source, out]);
    const { manifest } = sdk.validatePublicationBundleV2(await readFile(out));
    assert.equal(manifest.id, "devlyn.sample");
    versions.push(manifest.version);
    const { contributes } = manifest;
    assert.ok(manifest.main && contributes.settings.length && contributes.commands.length);
    assert.equal(contributes.statusItems[0].command, contributes.commands[0].id);
    assert.ok(contributes.panels.length === 1 && contributes.editors[0].extensions.includes("csv"));
  }
  assert.deepEqual(versions, ["1.0.0", "1.1.0"]);
});
