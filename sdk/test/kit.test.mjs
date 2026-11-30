import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import * as cli from "../cli.mjs";
import * as sdk from "../index.mjs";
import { loadSchema, passes } from "./support/schema.mjs";

// The author kit 0.3.0: its templates, schema, types and the sample, held to Devlyn's review.

const TEMPLATES = ["worker", "commands", "panel", "editor", "theme"];
const kit = new URL("../", import.meta.url);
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
    assert.match(await cli.main(["validate", source]), new RegExp(`^Valid: your-name\\.${name}@0\\.1\\.0`), name);
    const { manifest, files } = await packed(directory, source);
    const { contributes } = manifest;
    assert.ok((await readFile(join(source, "AGENTS.md"), "utf8")).includes("plugin.json"), name);
    assert.ok(!files.some((file) => file.path === "AGENTS.md"), `${name}: AGENTS.md is for the author`);
    assert.ok(
      files.every((file) => !/\brequire\(["'](?!node:)/.test(file.content) && !/\bimport\b.*from ["'](?!node:)/.test(file.content)),
      `${name}: plain JavaScript with no dependency`,
    );
    const teaches = {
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

test("init refuses an unknown template and a folder that is there", async (t) => {
  const directory = await scratch(t, "init");
  await assert.rejects(cli.main(["init", join(directory, "x"), "--template", "game"]), /worker, commands, panel, editor, theme/);
  await assert.rejects(cli.main(["init", join(directory, "x"), "--template"]), /devlyn-plugin init/);
  await mkdir(join(directory, "there"));
  await assert.rejects(cli.main(["init", join(directory, "there"), "--template", "panel"]), /EEXIST/);
});

// Packages Devlyn's own tests install, copied: the kit must take each.
test("the packages Devlyn's own tests use are accepted", async () => {
  const native = new URL("./fixtures/native/", import.meta.url);
  const names = await readdir(native);
  assert.equal(names.length, 10);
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
});

const schemaUrl = new URL("schema/manifest.v2.schema.json", kit);
const schema = loadSchema(schemaUrl);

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

// Refusals an editor's schema cannot express: what refers to another key, to the packaged
// files, or to a number's or a version's order. `validate` makes them; the schema helps edit.
const SEMANTIC = new Set([
  "a newer Devlyn's minimum",
  "a tool's file not packaged",
  "a path that leaves the package",
  "nothing contributed and no background program",
  "a background program not packaged",
  "a background program at an unsafe path",
  "engines left out beside a skill",
  "a tool given a secret not declared",
  "mainSecrets without main",
  "mainSecrets naming a secret not declared",
  "a text default with a bidi override",
  "a text default with a zero-width joiner",
  "a number whose minimum is above its maximum",
  "a default above its maximum",
  "a whole number of 2.5",
  "a whole number at 2^53",
  "bounds on a text setting",
  "a switch whose default is text",
  "two options of one value",
  "a choice default not among its options",
  "options on a switch",
  "a skill whose file is not packaged",
  "a status item running a command not declared",
  "a panel page not packaged",
  "two panels of one id",
  "an editor page not packaged",
  "commands without main",
  "two commands of one id",
]);

test("the schema takes every accepted shared case and refuses the refused ones it can express", async () => {
  const { cases } = JSON.parse(await readFile(new URL("./v2-contract-cases.json", import.meta.url)));
  for (const item of cases.filter((each) => each.target === "bundle")) {
    const value = JSON.parse(rehearsal);
    for (const { pointer, value: replacement } of item.patches) {
      const keys = pointer.split("/").slice(1);
      const key = keys.pop();
      keys.reduce((target, part) => target[part], value)[key] = replacement;
    }
    const taken = passes(value.manifest, schema, schemaUrl);
    if (item.accepted) assert.ok(taken, `the schema refuses an accepted case: ${item.name}`);
    else if (!SEMANTIC.has(item.name)) assert.ok(!taken, `the schema takes a refused case: ${item.name}`);
  }
});

/** A worker of `folder` run on Node as Devlyn runs it, answered as Devlyn answers. */
async function runWorker(folder, manifest, asks) {
  const child = spawn(process.execPath, [join(folder, manifest.main)], { cwd: folder, stdio: "pipe" });
  const sent = [];
  const answers = new Map();
  const values = Object.fromEntries((manifest.contributes.settings ?? []).map((setting) => [setting.id, setting.default]));
  const results = {
    "project.get": { name: "Case", folder },
    "settings.get": { values },
    "data.get": { value: null },
    "data.set": null,
    "status.set": null,
  };
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    sent.push(message);
    if (message.method && message.id !== undefined)
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: results[message.method] ?? null })}\n`);
    else if (message.id !== undefined) answers.get(message.id)?.(message);
  });
  const started = new Promise((resolve) => createInterface({ input: child.stderr }).once("line", resolve));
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
  return sent;
}

/** A page of `folder` run on a stub window as Devlyn's view gives it, its scripts its own. */
async function runPage(folder, page, init) {
  const html = await readFile(join(folder, page), "utf8");
  const posted = [];
  const heard = [];
  const handlers = [];
  const stub = () =>
    new Proxy(function stubbed() {}, {
      get: (_, key) => {
        if (key === "addEventListener") return (type, handler) => handlers.push(handler);
        if (key === "value" || key === "textContent") return "Typed note";
        if (key === Symbol.toPrimitive) return () => "";
        return stub();
      },
      set: () => true,
      apply: () => stub(),
    });
  const window = {
    ipc: { postMessage: (text) => posted.push(JSON.parse(text)) },
    addEventListener: (type, handler) => type === "message" && heard.push(handler),
    document: stub(),
  };
  window.window = window;
  const context = createContext({ ...window, window, console, setTimeout, clearTimeout });
  for (const [, script] of html.matchAll(/<script src="([^"]+)"><\/script>/g))
    runInContext(await readFile(join(folder, dirname(page), script), "utf8"), context);
  const deliver = (data) => heard.forEach((handler) => handler({ data }));
  deliver(init);
  deliver({ type: "settings", settings: init.settings });
  for (const message of [...posted]) if (message.id !== undefined) deliver({ type: "answer", id: message.id, result: { value: "Kept" } });
  deliver({ type: "post", params: { pings: 2 } });
  for (const handler of handlers) handler({ preventDefault() {}, target: stub() });
  return posted;
}

// Each program and page runs as Devlyn runs it. Their messages' types are checked by
// `tsc --checkJs` over their JSDoc in Devlyn's own tests; here, that they work.
test("the templates' and the sample's programs and pages run as Devlyn runs them", async (t) => {
  const directory = await scratch(t, "run");
  const sources = TEMPLATES.map((name) => join(directory, name));
  for (const [at, name] of TEMPLATES.entries()) await cli.main(["init", sources[at], "--template", name]);
  sources.push(...["1.0.0", "1.1.0"].map((version) => new URL(`examples/sample/${version}`, kit).pathname));
  const theme = Object.fromEntries(
    ["background", "raised", "text", "muted", "accent", "accentText", "border", "danger", "warning", "success"].map((name) => [name, "#123456"]),
  );
  for (const folder of sources) {
    const manifest = JSON.parse(await readFile(join(folder, "plugin.json"), "utf8"));
    const { contributes } = manifest;
    if (manifest.main) {
      const asks = [
        ...(contributes.commands ?? []).map((command) => ["command.run", { id: command.id }]),
        ...(contributes.panels?.length ? [["view.request", { params: { ask: "pings" } }]] : []),
      ];
      const sent = await runWorker(folder, manifest, asks);
      assert.ok(sent.some((message) => message.method), `${folder}: its program asks nothing`);
    }
    const settings = Object.fromEntries((contributes.settings ?? []).map((setting) => [setting.id, setting.default]));
    for (const view of [...(contributes.panels ?? []), ...(contributes.editors ?? [])]) {
      const document = view.extensions ? { name: "people.csv", type: "csv", text: "name,role\nAda,author" } : undefined;
      const sent = await runPage(folder, view.page, { type: "init", settings, theme, ...(document ? { document } : {}) });
      assert.ok(sent.some((message) => message.type === "ready"), `${folder} ${view.page}: no ready`);
      assert.ok(sent.length > 1 || view.extensions, `${folder} ${view.page}: a panel that asks nothing`);
    }
  }
});

test("the sample's two versions validate and pack as devlyn.sample", async (t) => {
  const directory = await scratch(t, "sample");
  const versions = [];
  for (const version of ["1.0.0", "1.1.0"]) {
    const source = new URL(`examples/sample/${version}`, kit).pathname;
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
