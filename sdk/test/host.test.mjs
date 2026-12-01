import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as cli from "../cli.mjs";
import * as sdk from "../index.mjs";
import { Broker, IN_LINE } from "../tester/broker.mjs";
import { extension } from "../tester/extension.mjs";

// The test host (kit 0.4.0): its broker held to worker-cases.json, which Devlyn's broker
// replays too, and the helper's acts on real programs.

async function scratch(t, name) {
  const directory = await mkdtemp(join(tmpdir(), `devlyn-plugin-host-${name}-`));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
/** A case's line: its text, or its parts joined. */
const written = (line) =>
  typeof line === "string" ? line : line.parts.map((part) => (typeof part === "string" ? part : part.repeat.repeat(part.times))).join("");
/** `value` with each "$folder" as `folder`. */
const placed = (value, folder) => JSON.parse(JSON.stringify(value).replaceAll('"$folder"', JSON.stringify(folder)));

test("the test host answers each line of worker-cases.json as Devlyn's broker does", async () => {
  const { manifest, project, cases } = JSON.parse(await readFile(new URL("./worker-cases.json", import.meta.url), "utf8"));
  sdk.validateManifestV2(manifest);
  const folder = join(tmpdir(), "case-project");
  const defaults = Object.fromEntries(manifest.contributes.settings.map((setting) => [setting.id, setting.default]));
  assert.ok(cases.length >= 15);
  for (const each of cases) {
    const use = {
      manifest,
      project: { name: project.name, folder },
      values: { ...defaults, ...each.settings },
      data: new Map(Object.entries(each.data ?? {})),
      posts: [],
    };
    const broker = new Broker(use);
    each.lines.forEach((line, index) => {
      const said = broker.receive(Buffer.from(`${written(line.in)}\n`), line.at ?? index * 50);
      const answers = said.filter((one) => "write" in one).map((one) => one.write);
      assert.deepEqual(answers, line.out === null ? [] : [placed(line.out, folder)], `${each.name}: line ${index + 1}`);
    });
    const { data, status, posts } = each.after ?? {};
    if (data) assert.deepEqual(Object.fromEntries(use.data), data, each.name);
    if (posts) assert.deepEqual(use.posts, posts, each.name);
    for (const [id, live] of Object.entries(status ?? {})) assert.deepEqual(broker.live.get(id), live, each.name);
  }
});

test("a line is read whatever its chunks, and one past the bound is read to its end first", () => {
  const use = { manifest: { contributes: {} }, project: { name: "p", folder: "/p" }, values: {}, data: new Map(), posts: [] };
  const broker = new Broker(use);
  const request = Buffer.from('{"jsonrpc":"2.0","id":1,"method":"settings.get"}\n');
  const said = [...request].flatMap((byte, at) => broker.receive(Buffer.from([byte]), at * 50));
  assert.deepEqual(said, [{ write: { jsonrpc: "2.0", id: 1, result: { values: {} } } }]);
  assert.deepEqual(broker.receive(Buffer.alloc(IN_LINE + 1, 120), 1e6), [], "not answered before its end");
  const ended = broker.receive(Buffer.from("xx\nstray\n"), 2e6);
  assert.equal(ended[0].write.error.data.code, "too-large");
  assert.deepEqual(ended[1], { stray: "stray" });
  assert.deepEqual(broker.end(3e6), []);
  broker.receive(Buffer.from('{"jsonrpc":"2.0","id":2,"method":"project.get"}'), 4e6);
  assert.deepEqual(broker.end(5e6)[0].write.result, { name: "p", folder: "/p" }, "a last line without its newline");
  broker.close();
  const late = broker.receive(Buffer.from('{"jsonrpc":"2.0","id":3,"method":"project.get"}\n'), 6e6);
  assert.equal(late[0].write.error.data.code, "not-allowed", "an ended instance's call");
});

/** A folder of template `name`, its program `worker` when given. */
async function folder(t, name, worker) {
  const directory = join(await scratch(t, name), name);
  await cli.main(["init", directory, "--template", name]);
  if (worker !== undefined) await writeFile(join(directory, "worker.mjs"), worker);
  return directory;
}

test("a command runs, sets its status item, and its count is kept across a restart", async (t) => {
  const devlyn = await extension({ folder: await folder(t, "commands") });
  assert.deepEqual(devlyn.status("count"), { text: "Counted 0", tone: "ok" });
  assert.equal(await devlyn.run("count"), null);
  await devlyn.run("count");
  assert.equal(devlyn.data("count"), 2);
  await devlyn.restart();
  assert.deepEqual(devlyn.status("count"), { text: "Counted 2", tone: "ok" });
  assert.match(devlyn.output, /Ready: counted 2 so far\./);
  await assert.rejects(devlyn.run("missing"), /contributes\.commands declares count/);
  assert.throws(() => devlyn.status("other"), /declares count/);
  assert.deepEqual(devlyn.refused, []);
  await devlyn.stop();
  assert.deepEqual(devlyn.status("count"), { text: "Counted 0" }, "its declared text once it stops");
});

test("a page's request, a post, a setting and the program's keys reach it as Devlyn sends them", async (t) => {
  const directory = await folder(
    t,
    "worker",
    `import { createInterface } from "node:readline";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "view.request") {
    if (message.params.params.fail) send({ jsonrpc: "2.0", id: message.id, error: { code: 1, message: "no" } });
    else send({ jsonrpc: "2.0", id: message.id, result: { key: process.env.DEVLYN_SECRET_API_KEY, other: process.env.UNPASSED ?? null } });
  } else if (message.method === "settings.changed") {
    send({ jsonrpc: "2.0", method: "view.post", params: { params: message.params.values } });
  }
});
console.error("listening");
`,
  );
  const manifest = JSON.parse(await readFile(join(directory, "plugin.json"), "utf8"));
  manifest.secrets = [{ id: "api-key", label: "API key" }];
  manifest.mainSecrets = ["api-key"];
  await writeFile(join(directory, "plugin.json"), JSON.stringify(manifest));
  process.env.UNPASSED = "never";
  t.after(() => delete process.env.UNPASSED);
  const devlyn = await extension({ folder: directory });
  assert.deepEqual(await devlyn.ask({ hi: 1 }), { key: "test-api-key", other: null });
  await assert.rejects(devlyn.ask({ fail: true }), { outcome: "failed" });
  await devlyn.set("greeting", "Hey");
  assert.deepEqual(devlyn.posts, [{ greeting: "Hey" }]);
  assert.deepEqual(devlyn.settings, { greeting: "Hey" });
  await assert.rejects(devlyn.set("greeting", "a\u0007b"), /does not take/);
  await assert.rejects(devlyn.set("missing", 1), /No setting/);
  await devlyn.stop();
  const keyed = await extension({ folder: directory, secrets: { "api-key": "given" }, settings: { greeting: "Yo" } });
  assert.deepEqual(await keyed.ask({}), { key: "given", other: null });
  assert.deepEqual(keyed.settings, { greeting: "Yo" });
  await keyed.stop();
});

test("a program that ends early, or outlives its input, is said to", async (t) => {
  const crashed = await extension({ folder: await folder(t, "worker", 'console.error("boom");\nprocess.exit(3);\n') });
  assert.equal(crashed.exited.code, 3);
  await assert.rejects(crashed.ask({}), (error) => error.outcome === "worker-off" && /code 3/.test(error.message) && /boom/.test(error.message));
  await crashed.stop();
  const lingering = await extension({ folder: await folder(t, "worker", "setInterval(() => {}, 1000);\n") });
  await assert.rejects(lingering.stop(), /kept running 3 s after its input ended/);
  assert.notEqual(lingering.exited, null, "ended by the host");
});

test("an extension with no program still packs, keeps data and answers a page worker-off", async (t) => {
  const devlyn = await extension({ folder: await folder(t, "panel"), data: { note: "kept" } });
  assert.equal(devlyn.data("note"), "kept");
  assert.equal(devlyn.data("missing"), null);
  await assert.rejects(devlyn.ask({}), { outcome: "worker-off" });
  await assert.rejects(devlyn.run("x"), /declares none/);
  assert.throws(() => devlyn.file("ui/missing.js"), /not packaged/);
  await devlyn.stop();
  await assert.rejects(extension({ folder: await folder(t, "panel"), data: { "": 1 } }), /data:/);
});

test("the sample's panel request is answered by its program on the test host", async () => {
  const sample = fileURLToPath(new URL("../examples/sample/1.1.0", import.meta.url));
  const devlyn = await extension({ folder: sample });
  const counted = await devlyn.ask({ ask: "pings" });
  assert.ok(counted !== undefined);
  assert.deepEqual(devlyn.refused, []);
  await devlyn.stop();
});

test("a project folder given is the program's working folder and its name", async (t) => {
  const project = join(await scratch(t, "project"), "My project");
  await mkdir(project);
  const devlyn = await extension({ folder: await folder(t, "worker"), project });
  assert.match(devlyn.output, /Hello, My project: this is start 1 here\./);
  await devlyn.stop();
});
