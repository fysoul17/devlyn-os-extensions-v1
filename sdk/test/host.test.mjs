import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as cli from "../cli.mjs";
import * as sdk from "../index.mjs";
import { Broker, IN_LINE } from "../tester/broker.mjs";
import { extension } from "../tester/extension.mjs";
import { endTree } from "../tester/trees.mjs";

// The test host (kit 0.4.0): its broker held to worker-cases.json, which Devlyn's broker
// replays too, and the helper's acts on real programs.

async function scratch(t, name) {
  const directory = await mkdtemp(join(tmpdir(), `devlyn-plugin-host-${name}-`));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
/** `value` with each string "<folder>" as `folder`. */
const placed = (value, folder) => JSON.parse(JSON.stringify(value).replaceAll('"<folder>"', JSON.stringify(folder)));
/** A fresh use of `manifest` in `project`: its program allowed, its data empty, `values` stored. */
function use(manifest, project, values = {}) {
  const defaults = (manifest.contributes?.settings ?? []).map((setting) => [setting.id, setting.default]);
  return { manifest, project, values: { ...Object.fromEntries(defaults), ...values }, data: new Map(), posts: [] };
}
/** What `broker` answers to `lines`, each read at the time `at` gives it (0 by default). */
function answers(broker, lines, at = () => 0) {
  const said = lines.flatMap((line, index) => broker.receive(Buffer.from(`${line}\n`), at(index)));
  return said.filter((one) => "write" in one).map((one) => one.write);
}
const request = (id, method, params) => JSON.stringify({ jsonrpc: "2.0", id, method, ...(params && { params }) });
const refused = (id, code, name, extra = {}) => ({ jsonrpc: "2.0", id, error: { code, message: name, data: { code: name, ...extra } } });

test("the test host answers each case of worker-cases.json as Devlyn's broker does", async () => {
  const file = JSON.parse(await readFile(new URL("./worker-cases.json", import.meta.url), "utf8"));
  assert.equal(file.schema, 1);
  sdk.validateManifestV2(file.manifest);
  const folder = join(tmpdir(), "case-project");
  assert.ok(file.cases.length >= 15);
  for (const { name, in: lines, out } of file.cases) {
    const broker = new Broker(use(file.manifest, { name: file.project.name, folder }));
    // As the broker's replay reads them: the lines joined, the last one ended by the output's end.
    const said = [...broker.receive(Buffer.from(lines.join("\n")), 0), ...broker.end(0)];
    assert.deepEqual(said.filter((one) => "write" in one).map((one) => one.write), placed(out, folder), name);
  }
});

// Rules the shared file leaves out — the rate and the bounds, which need time or long lines, and
// state no answer shows — held to the broker's own tests (broker/tests.rs) here.
test("past 20 messages a second, too-fast with retryAfterMs; answers, notices and ids that cannot be answered count", () => {
  const manifest = { contributes: {} };
  const project = { name: "p", folder: "/p" };
  const broker = new Broker(use(manifest, project));
  const asked = answers(broker, Array(25).fill(request(1, "project.get")));
  assert.equal(asked.filter((answer) => "result" in answer).length, 20);
  assert.deepEqual(asked.slice(20), Array(5).fill(refused(1, -32002, "too-fast", { retryAfterMs: 50 })));
  assert.ok("result" in answers(broker, [request(1, "project.get")], () => 50)[0], "answered after the wait");
  const flooded = new Broker(use(manifest, project));
  const strays = answers(flooded, Array(25).fill("ready"));
  assert.deepEqual(strays, [], "a stray print does not count");
  const noise = ['{"jsonrpc":"2.0","id":1,"result":null}', '{"jsonrpc":"2.0","method":"project.get"}', '{"jsonrpc":"2.0","id":true,"method":"project.get"}'];
  assert.equal(answers(flooded, Array(6).fill(noise).flat()).length, 6, "only the unanswerable ids are answered");
  const last = answers(flooded, [request(1, "project.get"), request(2, "project.get"), request(3, "project.get"), '{"jsonrpc":"2.0","id":null,"method":"project.get"}']);
  assert.deepEqual(last.slice(2), [refused(3, -32002, "too-fast", { retryAfterMs: 50 }), refused(null, -32002, "too-fast", { retryAfterMs: 50 })]);
});

test("a line of 394,498 bytes is read and a longer one is too-large; a value is bounded as stored", () => {
  const broker = new Broker(use({ contributes: {} }, { name: "p", folder: "/p" }));
  const spaced = (index) => index * 50;
  const fill = (length) => `{"x":"${"x".repeat(length - 8)}"}`;
  assert.deepEqual(answers(broker, [fill(IN_LINE), `${fill(IN_LINE)} `, request(7, "settings.get")], spaced), [
    refused(null, -32003, "too-large"),
    { jsonrpc: "2.0", id: 7, result: { values: {} } },
  ]);
  const set = (id, key, value) => `{"jsonrpc":"2.0","id":${id},"method":"data.set","params":{"key":"${key}","value":"${value}"}}`;
  const results = answers(
    broker,
    [set(1, "v", "x".repeat(65534)), set(2, "v", "x".repeat(65535)), set(3, "w", "\\u0078".repeat(65534)), set(4, "w", "\\u0078".repeat(65535))],
    spaced,
  ).map((answer) => answer.error?.data.code ?? "ok");
  assert.deepEqual(results, ["ok", "too-large", "ok", "too-large"]);
});

test("an installation keeps at most 256 keys and a 1 MiB file", () => {
  const many = new Broker(use({ contributes: {} }, { name: "p", folder: "/p" }));
  const keys = Array.from({ length: 257 }, (_, n) => request(n + 1, "data.set", { key: `k${n}`, value: true }));
  const kept = answers(many, keys, (index) => index * 50);
  assert.equal(kept.filter((answer) => "result" in answer).length, 256);
  assert.deepEqual(kept[256], refused(257, -32003, "too-large"));
  const large = new Broker(use({ contributes: {} }, { name: "p", folder: "/p" }));
  const values = Array.from({ length: 16 }, (_, n) => request(n + 1, "data.set", { key: `k${String(n).padStart(2, "0")}`, value: "x".repeat(65534) }));
  const filled = answers(large, values, (index) => index * 50);
  assert.equal(filled.filter((answer) => "result" in answer).length, 15);
  assert.deepEqual(filled[15], refused(16, -32003, "too-large"));
});

test("settings.get gives stored values over defaults; status.set's live text, and view.post's params, as Devlyn keeps them", () => {
  const manifest = {
    contributes: {
      settings: [{ id: "mode", type: "string", default: "fast" }],
      statusItems: [{ id: "count", text: "Count" }],
    },
  };
  const state = use(manifest, { name: "p", folder: "/p" }, { mode: "slow" });
  const broker = new Broker(state);
  assert.deepEqual(answers(broker, [request(1, "settings.get")])[0].result, { values: { mode: "slow" } });
  answers(broker, [request(2, "status.set", { id: "count", text: "Hi", tone: "warn" })]);
  assert.deepEqual(broker.live.get("count"), { text: "Hi", tone: "warn" });
  answers(broker, [request(3, "status.set", { id: "count", text: "Hi", tone: null })]);
  assert.deepEqual(broker.live.get("count"), { text: "Hi" });
  answers(broker, [request(4, "status.set", { id: "count", text: null })]);
  assert.equal(broker.live.get("count"), null, "its declared text again");
  answers(broker, [
    '{"jsonrpc":"2.0","method":"view.post","params":{"params":{"count":3}}}',
    '{"jsonrpc":"2.0","method":"view.post","params":{"params":null}}',
    '{"jsonrpc":"2.0","method":"view.post","params":{"params":1,"x":2}}',
    '{"jsonrpc":"2.0","method":"view.post","params":{"params":3},"x":1}',
  ]);
  assert.deepEqual(state.posts, [{ count: 3 }, null]);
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
  await devlyn.until(() => devlyn.status("count").tone === "ok");
  assert.deepEqual(devlyn.status("count"), { text: "Counted 0", tone: "ok" });
  assert.equal(await devlyn.run("count"), null);
  await devlyn.run("count");
  assert.equal(devlyn.data("count"), 2);
  await devlyn.restart();
  await devlyn.until(() => devlyn.output.includes("Ready: counted 2 so far."));
  assert.deepEqual(devlyn.status("count"), { text: "Counted 2", tone: "ok" });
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
  await assert.rejects(crashed.stop(), /exited with code 3 after \d+ ms, before it was stopped\. Output:\nboom/);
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
  await devlyn.until(() => devlyn.output.includes("this is start 1 here."));
  assert.match(devlyn.output, /Hello, My project: this is start 1 here\./);
  await devlyn.stop();
});

test("an instance is retired as Devlyn retires one: its calls refused, then its input closed", async (t) => {
  const directory = await folder(
    t,
    "commands",
    `import { createInterface } from "node:readline";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "command.run") send({ jsonrpc: "2.0", id: 7, method: "data.set", params: { key: "pressed", value: true } });
  else if (message.id === 7) console.error("pressed: " + (message.error?.data.code ?? "kept"));
});
// The last words at shutdown: Devlyn has already let this instance go, so neither is kept.
process.stdin.on("end", () => {
  send({ jsonrpc: "2.0", id: 9, method: "data.set", params: { key: "final", value: 1 } });
  send({ jsonrpc: "2.0", method: "view.post", params: { params: "last word" } });
});
`,
  );
  const devlyn = await extension({ folder: directory });
  const pressed = devlyn.run("count");
  // The press is in hand once the program says its data.set was kept: wait for its word, not a time.
  for (const end = Date.now() + 10000; !devlyn.output.includes("pressed: kept"); ) {
    if (Date.now() > end) assert.fail(`the press never reached the program; Output: ${devlyn.output}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const stopping = devlyn.restart();
  await assert.rejects(pressed, { outcome: "stopped" }, "a press in hand hears that its instance stopped");
  await stopping;
  assert.equal(devlyn.data("final"), null);
  assert.deepEqual(devlyn.posts, [], "no page hears an instance that has been let go");
  assert.equal(devlyn.data("pressed"), true);
  await devlyn.stop();
});

test("a program that throws as its input closes fails its stop", async (t) => {
  const devlyn = await extension({
    folder: await folder(t, "worker", 'process.stdin.resume();\nprocess.stdin.on("end", () => {\n  console.error("closing");\n  process.exit(4);\n});\n'),
  });
  await assert.rejects(devlyn.stop(), /exited with code 4 after \d+ ms, after its input closed\. Output:\nclosing/);
});

test(
  "a tree whose last processes have exited but are not reaped yet has ended",
  { skip: process.platform === "win32" && "a Windows tree has no process group" },
  async () => {
    // A tree leader that exits while this process cannot reap it: macOS answers EPERM, not ESRCH,
    // for a group that holds only such a process, which a loaded system shows for longer.
    const leader = spawn("/bin/sh", ["-c", "exit 0"], { detached: true, stdio: "ignore" });
    const exited = new Promise((resolve) => leader.once("exit", resolve));
    for (const until = Date.now() + 300; Date.now() < until; );
    await endTree(leader.pid);
    await exited;
  },
);

test("a loaded system's late waits lengthen the quiet an act waits for", async (t) => {
  // A program whose calls come 150 ms apart, started while this process runs 150 ms late: the
  // host's own late timers tell it to wait out the gaps, as a loaded system's would.
  const directory = await folder(
    t,
    "worker",
    `import { createInterface } from "node:readline";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
let next = 0;
createInterface({ input: process.stdin }).on("line", () => {
  if (++next <= 4) setTimeout(() => send({ jsonrpc: "2.0", id: next, method: "data.set", params: { key: "step", value: next } }), 150);
});
send({ jsonrpc: "2.0", id: 0, method: "data.set", params: { key: "step", value: 0 } });
`,
  );
  const load = setInterval(() => {
    for (const until = Date.now() + 150; Date.now() < until; );
  }, 20);
  let devlyn;
  try {
    devlyn = await extension({ folder: directory });
  } finally {
    clearInterval(load);
  }
  assert.equal(devlyn.data("step"), 4);
  await devlyn.stop();
});

test("a program that has closed its output is waited for until it exits", async (t) => {
  // It says its last word and ends its output, then takes 400 ms to exit: longer than a quiet moment.
  const devlyn = await extension({
    folder: await folder(t, "worker", 'console.error("leaving");\nprocess.stdout.end();\nsetTimeout(() => process.exit(3), 400);\n'),
  });
  assert.equal(devlyn.exited?.code, 3);
  await assert.rejects(devlyn.stop(), /exited with code 3/);
});

test("a program that was slow to start is waited out at its own pace", async (t) => {
  // 600 ms to its first word, then a call every 400 ms: a loaded system's child looks so, while
  // this process itself is not late at all.
  const directory = await folder(
    t,
    "worker",
    `import { createInterface } from "node:readline";
for (const end = Date.now() + 600; Date.now() < end; );
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
let next = 0;
createInterface({ input: process.stdin }).on("line", () => {
  if (++next <= 3) setTimeout(() => send({ jsonrpc: "2.0", id: next, method: "data.set", params: { key: "step", value: next } }), 400);
});
send({ jsonrpc: "2.0", id: 0, method: "data.set", params: { key: "step", value: 0 } });
`,
  );
  const devlyn = await extension({ folder: directory });
  assert.equal(devlyn.data("step"), 3);
  await devlyn.stop();
});

test("until waits for what the program does on its own time, and says what never came", async (t) => {
  const devlyn = await extension({
    folder: await folder(t, "worker", 'setTimeout(() => console.error("late word"), 2500);\nprocess.stdin.resume();\nprocess.stdin.on("end", () => process.exit(0));\n'),
  });
  await devlyn.until(() => devlyn.output.includes("late word"));
  await assert.rejects(devlyn.until(() => devlyn.output.includes("never"), 200), /Not so within 0\.2 s: .*never.*Output:\nlate word/s);
  await devlyn.stop();
});
