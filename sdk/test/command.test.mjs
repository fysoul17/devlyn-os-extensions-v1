import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import childProcess from "node:child_process";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import * as cli from "../cli.mjs";
import * as sdk from "../index.mjs";
import { packFolder } from "../pack.mjs";
import { atomicJson, gives } from "../tester/command.mjs";

// Kit 0.4.0's commands: guide, test, init in a folder of pointers, pack --id --version, and the
// refusals of key-shaped files and local ids.

const bin = fileURLToPath(new URL("../bin.mjs", import.meta.url));
const { version: KIT } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const run = promisify(execFile);
const url = "https://github.com/example/extensions/releases/download/v1.0.0/x.devlyn-plugin";

async function scratch(t, name) {
  const directory = await mkdtemp(join(tmpdir(), `devlyn-plugin-command-${name}-`));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
/** `devlyn-plugin ...args` as a process: its exit code and output. */
async function kit(...args) {
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args]);
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}
const marker = (folder) => join(folder, ".devlyn", "tested.json");

test("guide prints the manual and each page; types come from the kit's own declarations", async () => {
  const manual = await cli.main(["guide"]);
  assert.match(manual, /^# Make a Devlyn extension/);
  assert.match(manual, /init \. --template <name>/);
  assert.ok(manual.endsWith(`(devlyn-plugin ${KIT})`));
  for (const page of ["manifest", "program", "pages", "publish"])
    assert.equal(await cli.main(["guide", page]), (await readFile(new URL(`../docs/${page}.md`, import.meta.url), "utf8")).trim());
  const types = await cli.main(["guide", "types"]);
  assert.match(types, /export type PageMessage/);
  assert.match(types, /export function extension\(options\?: ExtensionOptions\)/);
  assert.ok(!types.includes("schemaVersion: 1"), "no version 1 types");
  await assert.rejects(cli.main(["guide", "worker"]), /manifest, program, pages, publish, types/);
  const publish = await cli.main(["guide", "publish"]);
  assert.match(publish, /pack \. --id <publisher\.product> --version <x\.y\.z>/);
  assert.match(publish, /GitHub account/);
  assert.match(publish, /Never change plugin\.json's `id`/);
  assert.doesNotMatch(publish, /1\.0\.0|GitHub name/, "no rule the registry does not make");
  assert.match(manual, /\*\*사용\*\* \(Use\)[^]*applied by itself[^]*\*\*다시 확인\*\* \(Review again\)/);
  assert.match(manual, /Tests run as you, with your environment and access/);
  for (const pointer of ["README.md", "docs/develop.md"]) {
    const text = await readFile(new URL(`../${pointer}`, import.meta.url), "utf8");
    assert.ok(text.split("\n").length <= 15 && !/만들기|tested\.json|--template/.test(text), `${pointer} is a pointer`);
  }
  for (const page of ["", "manifest", "program", "pages", "publish"]) {
    const text = await cli.main(page ? ["guide", page] : ["guide"]);
    assert.ok(!/Better Auth|schemaVersion: 1|registry\.mjs/.test(text), `${page || "guide"}: no v1, paid or operator text`);
  }
});

test("each template inits into a folder of pointers and passes test, which writes tested.json", async (t) => {
  const directory = await scratch(t, "templates");
  for (const name of cli.TEMPLATES) {
    const folder = join(directory, `My ${name}`);
    await mkdir(join(folder, ".devlyn"), { recursive: true });
    await writeFile(join(folder, "AGENTS.md"), "Devlyn's pointer\n");
    await writeFile(join(folder, "CLAUDE.md"), "@AGENTS.md\n");
    assert.match(await cli.main(["init", folder, "--template", name]), new RegExp(`^Created local\\.my-${name} `));
    assert.equal(await readFile(join(folder, "AGENTS.md"), "utf8"), "Devlyn's pointer\n", "a pointer there stays");
    const { code, stdout } = await kit("test", folder);
    assert.equal(code, 0, `${name}:\n${stdout}`);
    assert.match(stdout, /\nPASS$/m, name);
    const tested = JSON.parse(await readFile(marker(folder), "utf8"));
    const packed = Buffer.from(JSON.stringify(await cli.buildBundle(folder)));
    assert.deepEqual(Object.keys(tested), ["schema", "kit", "id", "version", "sha256", "gives", "files", "at"]);
    const listed = JSON.parse(await readFile(join(folder, "plugin.files.json"), "utf8"));
    const read = ["plugin.json", "plugin.files.json", ...listed].sort();
    assert.deepEqual(Object.keys(tested.files), read, name);
    for (const path of read) assert.equal(tested.files[path], sdk.sha256(await readFile(join(folder, ...path.split("/")))), path);
    assert.deepEqual([tested.schema, tested.kit, tested.id, tested.sha256], [1, KIT, `local.my-${name}`, sdk.sha256(packed)]);
    assert.ok(tested.gives.length > 0 && !Number.isNaN(Date.parse(tested.at)), name);
    assert.ok(!(await readdir(join(folder, ".devlyn"))).some((file) => file.endsWith(".tmp")), "no temporary file left");
  }
});

test("--json is one versioned object, and each phase says why it failed", async (t) => {
  const directory = await scratch(t, "json");
  const folder = join(directory, "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  const passed = JSON.parse((await kit("test", folder, "--json")).stdout);
  assert.deepEqual(Object.keys(passed), ["schema", "ok", "kit", "id", "version", "sha256", "gives", "phases", "tests", "untested"]);
  assert.deepEqual(passed.phases.map((phase) => [phase.name, phase.ok]), ["package", "files", "pages", "program", "tests"].map((name) => [name, true]));
  assert.deepEqual(passed.gives, [
    "Background program: worker.mjs, which runs while you work in its project",
    "Command palette: Count once",
    "Status items: Counted 0",
  ]);
  assert.equal(passed.tests.failed, 0);
  assert.ok(passed.tests.assertions >= 3);
  assert.deepEqual(passed.untested, []);
  const good = await readFile(marker(folder), "utf8");

  // A worker that always shows 0: it starts and ends cleanly, and its test fails.
  const worker = await readFile(join(folder, "worker.mjs"), "utf8");
  await writeFile(join(folder, "worker.mjs"), worker.replace("(typeof value === \"number\" ? value : 0) + 1", "0"));
  const zero = await kit("test", folder, "--json");
  assert.equal(zero.code, 1);
  const failed = JSON.parse(zero.stdout);
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.phases.filter((phase) => !phase.ok).map((phase) => phase.name), ["tests"]);
  assert.match(failed.tests.failures[0].message, /Counted 0/);
  assert.equal(await readFile(marker(folder), "utf8"), good, "the last good marker stays");

  // A broken program: it fails at start, and the program phase says how.
  await writeFile(join(folder, "worker.mjs"), 'import "./missing.mjs";\n');
  const broken = await kit("test", folder);
  assert.equal(broken.code, 1);
  assert.match(broken.stdout, /^FAIL files {4}the packed files miss what they import\n {7}worker\.mjs:1: it imports \.\/missing\.mjs/m);
  assert.match(broken.stdout, /^FAIL program {2}worker\.mjs ended during its startup check\n {7}The program exited with code 1 after \d+ ms, before it was stopped/m);
  assert.match(broken.stdout, /ERR_MODULE_NOT_FOUND/);

  // A test that asserts nothing, and a command no test runs.
  await writeFile(join(folder, "worker.mjs"), worker);
  await writeFile(join(folder, "test", "commands.test.mjs"), 'import test from "node:test";\ntest("nothing", () => {});\n');
  const empty = await kit("test", folder);
  assert.equal(empty.code, 1);
  assert.match(empty.stdout, /^FAIL tests {4}1 passed, 0 assertions: no test that ran to its end asserted anything/m);
  assert.match(empty.stdout, /^Untested: count \(no test ran these commands\)$/m);

  // No test at all.
  await rm(join(folder, "test"), { recursive: true });
  const none = await kit("test", folder);
  assert.equal(none.code, 1);
  assert.match(none.stdout, /^FAIL tests {4}no test: write test\/<name>\.test\.mjs/m);
  assert.equal(await readFile(marker(folder), "utf8"), good);
});

test("a page that breaks Devlyn's page rules fails the pages phase, by page and line", async (t) => {
  const folder = join(await scratch(t, "pages"), "panel");
  await cli.main(["init", folder, "--template", "panel"]);
  const page = join(folder, "ui", "panel.html");
  const html = await readFile(page, "utf8");
  await writeFile(page, html.replace("</body>", '<script>alert(1)</script>\n<script src="https://cdn.example/x.js"></script>\n</body>'));
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 1);
  assert.match(stdout, /^FAIL pages {4}a page breaks Devlyn's page rules/m);
  assert.match(stdout, /ui\/panel\.html:\d+: an inline script, which Devlyn blocks/);
  assert.match(stdout, /ui\/panel\.html:\d+: the script https:\/\/cdn\.example\/x\.js is not a packaged file/);
});

test("a bundle runs the first four phases; test could not run is exit 2", async (t) => {
  const directory = await scratch(t, "bundle");
  const folder = join(directory, "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  const bundle = join(directory, "acme.counter-1.0.0.devlyn-plugin");
  await cli.main(["pack", folder, bundle, "--id", "acme.counter", "--version", "1.0.0"]);
  const result = JSON.parse((await kit("test", bundle, "--json")).stdout);
  assert.equal(result.ok, true);
  assert.deepEqual(result.phases.map((phase) => phase.name), ["package", "files", "pages", "program"]);
  assert.deepEqual([result.id, result.version, result.tests, result.untested], ["acme.counter", "1.0.0", null, ["count"]]);
  assert.equal(result.sha256, sdk.sha256(await readFile(bundle)));
  await assert.rejects(stat(marker(folder)), { code: "ENOENT" }, "a bundle writes no marker");
  for (const args of [["test", join(directory, "nowhere")], ["test", folder, "--bogus"], ["test", folder, bundle]]) {
    const { code, stderr } = await kit(...args);
    assert.equal(code, 2, args.join(" "));
    assert.match(stderr, /^devlyn-plugin: /);
  }
  const corrupt = join(directory, "corrupt.devlyn-plugin");
  await writeFile(corrupt, "{}");
  const unreadable = await kit("test", corrupt);
  assert.equal(unreadable.code, 1);
  assert.match(unreadable.stdout, /^FAIL package/m);
});

test("pack --id --version packs under a public id and leaves the folder's own files as they are", async (t) => {
  const directory = await scratch(t, "pack");
  const folder = join(directory, "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  const before = await readFile(join(folder, "plugin.json"), "utf8");
  const output = join(directory, "out.devlyn-plugin");
  assert.match(await cli.main(["pack", folder, output, "--id", "acme.counter", "--version", "1.2.0"]), /Run devlyn-plugin test/);
  const { manifest } = sdk.validatePublicationBundleV2(await readFile(output));
  assert.deepEqual([manifest.id, manifest.version], ["acme.counter", "1.2.0"]);
  assert.equal(await readFile(join(folder, "plugin.json"), "utf8"), before);
  await assert.rejects(cli.main(["pack", folder, join(directory, "bad"), "--id", "Acme"]), /publisher\.product/);
  await assert.rejects(cli.main(["pack", folder, join(directory, "bad"), "--version", "v1"]), /SemVer/);
  await assert.rejects(cli.main(["pack", folder, "--name", "x"]), /Unknown option '--name'/);
  const local = join(directory, "local.devlyn-plugin");
  await cli.main(["pack", folder, local]);
  const bytes = await readFile(local);
  await assert.rejects(
    cli.main(["submit", local, "--url", url], async () => assert.fail("no request for a local id")),
    /local\.counter is a local id/,
  );
  const published = await cli.main(["submit", output, "--url", url], async () => new Response(await readFile(output)));
  assert.match(published, /nothing has been sent or published/);
  assert.throws(() => sdk.validatePublicId("local.counter"), /local id/);
  assert.equal(sdk.validatePublicId("acme.counter"), "acme.counter");
  assert.ok(bytes.length > 0);
});

test("pack and test refuse a file that looks like a key, naming the file and line, never the value", async (t) => {
  const directory = await scratch(t, "keys");
  const keys = [
    ["-----BEGIN OPENSSH PRIVATE KEY-----", "a private key"],
    [`ghp_${"a1".repeat(18)}`, "a GitHub token"],
    [`github_pat_${"A1_".repeat(10)}`, "a GitHub token"],
    [`sk-proj-${"x9".repeat(12)}`, "an API key"],
    ["xoxb-1234567890-abcdef", "a Slack token"],
    ["AKIAABCDEFGHIJKLMNOP", "an AWS access key"],
  ];
  for (const [index, [key, kind]] of keys.entries()) {
    const folder = join(directory, `k${index}`);
    await cli.main(["init", folder, "--template", "worker"]);
    await writeFile(join(folder, "worker.mjs"), `// line one\nconst token = "${key}";\n`);
    const error = await cli.main(["pack", folder, join(directory, `k${index}.out`)]).then(() => null, (failure) => failure);
    assert.match(error?.message ?? "", new RegExp(`^worker\\.mjs:2: this looks like ${kind}\\.`), key);
    assert.ok(!error.message.includes(key), "the value is never named");
    const { code, stdout } = await kit("test", folder);
    assert.equal(code, 1);
    assert.match(stdout, /^FAIL package  worker\.mjs:2: this looks like/m);
  }
  const folder = join(directory, "manifest");
  await cli.main(["init", folder, "--template", "worker"]);
  const manifest = JSON.parse(await readFile(join(folder, "plugin.json"), "utf8"));
  manifest.description = "Uses AKIAABCDEFGHIJKLMNOP to read.";
  await writeFile(join(folder, "plugin.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await assert.rejects(cli.main(["pack", folder, join(directory, "m.out")]), /^Error: plugin\.json:\d+: this looks like an AWS access key/);
  for (const harmless of ["task-runner-for-the-desk", "risk-assessment-is-not-a-key", "sk-short"]) {
    await writeFile(join(folder, "plugin.json"), `${JSON.stringify({ ...manifest, description: harmless }, null, 2)}\n`);
    await rm(join(directory, "h.out"), { force: true });
    await cli.main(["pack", folder, join(directory, "h.out")]);
  }
  assert.match(await cli.main(["validate", folder]), /^Valid:/, "validate stays as it is");
});

test("init writes into a new or nearly empty folder, under local.<folder>", async (t) => {
  const directory = await scratch(t, "init");
  assert.equal((await import("../init.mjs")).slug("Café Counter 2!"), "cafe-counter-2");
  assert.equal((await import("../init.mjs")).slug("2048"), "x-2048");
  assert.equal((await import("../init.mjs")).slug("카운터"), "extension");
  const here = join(directory, "here");
  await mkdir(here);
  const { code, stdout } = await run(process.execPath, [bin, "init", ".", "--template", "agent"], { cwd: here }).then((done) => ({ code: 0, ...done }));
  assert.equal(code, 0);
  assert.match(stdout, /^Created local\.here from the agent template/);
  const manifest = JSON.parse(await readFile(join(here, "plugin.json"), "utf8"));
  assert.equal(manifest.id, "local.here");
  assert.deepEqual(Object.keys(manifest.contributes), ["agentCommands"]);
  await assert.rejects(cli.main(["init", here, "--template", "agent"]), /already holds/);
  await assert.rejects(cli.main(["init", join(directory, "x")]), /Choose a template: --template agent\|worker/);
  await assert.rejects(cli.main(["init", join(directory, "x"), "--template", "game"]), /agent, worker, commands, panel, editor, theme/);
});

test("tested.json's rename is retried while the system refuses it as busy, then left as it was", async (t) => {
  const directory = await scratch(t, "rename");
  const path = join(directory, "tested.json");
  await writeFile(path, "last good\n");
  const failing = (codes) => {
    const tries = [];
    const move = async (from, to) => {
      tries.push(from);
      const code = codes[tries.length - 1];
      if (code) throw Object.assign(new Error(`${code}: refused`), { code });
      await rename(from, to);
    };
    return { tries, move };
  };
  // Windows refuses a rename over a file Devlyn has open: a few tries later it goes through.
  const busy = failing(["EPERM", "EBUSY", "EACCES"]);
  await atomicJson(path, { ok: true }, busy.move);
  assert.equal(busy.tries.length, 4);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { ok: true });
  // Refused every time: it gives up after its retries, and the last good file stays.
  await writeFile(path, "last good\n");
  const held = failing(Array(10).fill("EBUSY"));
  await assert.rejects(atomicJson(path, { ok: false }, held.move), { code: "EBUSY" });
  assert.equal(held.tries.length, 6);
  // Another failure is not retried.
  const other = failing(["EXDEV"]);
  await assert.rejects(atomicJson(path, { ok: false }, other.move), { code: "EXDEV" });
  assert.equal(other.tries.length, 1);
  assert.equal(await readFile(path, "utf8"), "last good\n");
  assert.deepEqual(await readdir(directory), ["tested.json"], "no temporary file is left");
});

test("only a test that ran to its end, not skipped, and asserted lets a run pass, in any assertion style", async (t) => {
  const directory = await scratch(t, "asserted");
  const folder = join(directory, "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  const head = 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { extension } from "devlyn-plugin/test";\n';
  const verdict = async (body) => {
    await writeFile(join(folder, "test", "commands.test.mjs"), `${head}${body}\n`);
    const { code, stdout } = await kit("test", folder, "--json");
    return { code, result: JSON.parse(stdout) };
  };
  const tests = (result) => result.phases.find((phase) => phase.name === "tests");
  for (const body of [
    'assert.equal(1, 1);\ntest("counts", { skip: true }, () => assert.ok(false));',
    'test.skip("counts", () => assert.ok(true));',
    'test("counts", (t) => {\n  assert.ok(true);\n  t.skip("later");\n});',
    'test("counts", () => {});\ntest.todo("later", () => assert.ok(true));',
  ]) {
    const { code, result } = await verdict(body);
    assert.equal(code, 1, body);
    assert.match(tests(result).detail, /no test that ran to its end asserted anything/, body);
  }
  const counted = [
    'import { createRequire } from "node:module";\nconst cjs = createRequire(import.meta.url)("node:assert");\ntest("counts", () => cjs.equal(1, 1));',
    'import { equal } from "node:assert";\ntest("counts", async () => {\n  await Promise.resolve();\n  equal(1, 1);\n});',
    'test("outer", async (t) => {\n  await t.test("inner", () => assert(true));\n});',
    'import { it, describe } from "node:test";\ndescribe("suite", () => it("counts", (t, done) => {\n  assert.ok(true);\n  done();\n}));',
  ];
  counted.push(
    'import { createRequire } from "node:module";\nconst { test: cjs } = createRequire(import.meta.url)("node:test");\ncjs("counts", () => assert.equal(1, 1));',
  );
  // Node 22's t.assert: each of its calls counts, a registered or snapshot one too.
  if (typeof (await import("node:test")).assert?.register === "function")
    counted.push(
      'import { assert as testAssert } from "node:test";\ntestAssert.register("isOne", (value) => assert.equal(value, 1));\n' +
        'test("counts", (t) => t.assert.isOne(1));',
    );
  for (const body of counted) {
    const { code, result } = await verdict(body);
    assert.equal(code, 0, `${body}\n${JSON.stringify(result.phases)}`);
  }
  // What an assertion says is Node's own, from the test's source, with no frame of the kit's between.
  const { result } = await verdict('test("counts", () => {\n  const value = 0;\n  assert(value === 1);\n});');
  assert.match(tests(result).problems[0], /The expression evaluated to a falsy value:\s+assert\(value === 1\)/);
});

test("a command counts as tested only when the program answered it", async (t) => {
  const folder = join(await scratch(t, "coverage"), "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  await writeFile(join(folder, "worker.mjs"), 'process.exit(0);\n');
  await writeFile(
    join(folder, "test", "commands.test.mjs"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { extension } from "devlyn-plugin/test";\n' +
      'test("runs", async () => {\n  const devlyn = await extension();\n  await assert.rejects(devlyn.run("count"), { outcome: "worker-off" });\n});\n',
  );
  const { stdout } = await kit("test", folder, "--json");
  assert.deepEqual(JSON.parse(stdout).untested, ["count"]);
});

test("a program that fails as its input closes fails the program phase, its Output read to the end", async (t) => {
  const folder = join(await scratch(t, "closing"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  const worker = await readFile(join(folder, "worker.mjs"), "utf8");
  await writeFile(
    join(folder, "worker.mjs"),
    `${worker}\nprocess.stdin.on("end", () => {\n  console.error("closing badly");\n  throw new Error("the close broke");\n});\n`,
  );
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 1);
  assert.match(stdout, /^FAIL program {2}worker\.mjs passed its startup check, but\n {7}The program exited with code 1 after \d+ ms, after its input closed/m);
  assert.match(stdout, /closing badly/);
  assert.match(stdout, /Error: the close broke/);
});

test("the extension runs from its packed files alone: test/ is never packaged, nor beside the program", async (t) => {
  const folder = join(await scratch(t, "packed-only"), "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  await writeFile(join(folder, "test", "fixture.mjs"), "export const start = 41;\n");
  // A worker that reaches for a test fixture lazily, by a name the files phase cannot read.
  const worker = await readFile(join(folder, "worker.mjs"), "utf8");
  await writeFile(
    join(folder, "worker.mjs"),
    worker.replace(
      "async function run(command) {",
      'async function run(command) {\n  const fixture = ["test", "fixture.mjs"].join("/");\n  await import(`./${fixture}`);',
    ),
  );
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 1, stdout);
  assert.match(stdout, /^ok {3}files/m);
  assert.match(stdout, /^FAIL tests/m);
  assert.match(stdout, /Cannot find module .*test\/fixture\.mjs/);
  await writeFile(join(folder, "plugin.files.json"), '["worker.mjs","test/fixture.mjs"]');
  await assert.rejects(cli.main(["pack", folder, join(folder, "..", "x.devlyn-plugin")]), /^Error: test\/fixture\.mjs: test\/ holds the extension's tests and is never packaged/);
});

/** Whether process `pid` still runs. */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

test(
  "no process a program or a test started outlives the run, even when the run fails",
  { skip: process.platform === "win32" && "on Windows only a tree whose leader still runs is reached" },
  async (t) => {
    const folder = join(await scratch(t, "trees"), "counter");
    await cli.main(["init", folder, "--template", "commands"]);
    const lingering = (file) =>
      `import { spawn } from "node:child_process";\nimport { appendFileSync } from "node:fs";\n` +
      `const left = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });\n` +
      `left.unref();\nappendFileSync(${JSON.stringify(file)}, left.pid + "\\n");\n`;
    const pids = join(folder, "..", "pids");
    const worker = await readFile(join(folder, "worker.mjs"), "utf8");
    await writeFile(join(folder, "worker.mjs"), `${lingering(pids)}${worker}`);
    await writeFile(
      join(folder, "test", "commands.test.mjs"),
      `${lingering(pids)}import test from "node:test";\nimport assert from "node:assert/strict";\nimport { extension } from "devlyn-plugin/test";\n` +
        'test("fails", async () => {\n  const devlyn = await extension();\n  await devlyn.run("count");\n  assert.equal(devlyn.status("count").text, "never");\n});\n',
    );
    const { code, stdout, stderr } = await kit("test", folder);
    assert.equal(code, 1, `${stdout}\n${stderr}`);
    const started = (await readFile(pids, "utf8")).split("\n").filter(Boolean).map(Number);
    assert.equal(started.length, 3, "the program phase's, the test's program's and the test file's own");
    assert.deepEqual(started.filter(alive), []);
  },
);

test("what is published is scanned: escaped manifest values, --id, paths and a bundle's files, never quoted", async (t) => {
  const directory = await scratch(t, "emitted");
  const folder = join(directory, "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  const key = "AKIAABCDEFGHIJKLMNOP";
  const out = (name) => join(directory, `${name}.devlyn-plugin`);
  const refused = async (args, pattern) => {
    const error = await cli.main(args).then(() => null, (failure) => failure);
    assert.match(error?.message ?? "", pattern, args.join(" "));
    assert.ok(!error.message.includes(key) && !error.message.includes("sk-abcdefghijklmnopqrstuv"), "never quoted");
  };
  const manifest = await readFile(join(folder, "plugin.json"), "utf8");
  // Written with an escape, it is the key once read, and pack would emit it as is.
  await writeFile(join(folder, "plugin.json"), manifest.replace('"license": "MIT"', '"license": "AKI\\u0041ABCDEFGHIJKLMNOP"'));
  await refused(["pack", folder, out("escaped")], /^plugin\.json: a value of the manifest looks like an AWS access key/);
  await writeFile(join(folder, "plugin.json"), manifest);
  await refused(["pack", folder, out("id"), "--id", "acme.sk-abcdefghijklmnopqrstuv"], /a value of the manifest looks like an API key/);
  await mkdir(join(folder, "notes"));
  await writeFile(join(folder, "notes", `${key}.txt`), "notes");
  await writeFile(join(folder, "plugin.files.json"), JSON.stringify(["worker.mjs", `notes/${key}.txt`]));
  await refused(["pack", folder, out("path")], /^notes\/\[redacted\]\.txt: this path looks like an AWS access key/);
  await writeFile(join(folder, "plugin.files.json"), JSON.stringify(["worker.mjs", ` notes/${key}.txt`]));
  await refused(["pack", folder, out("invalid")], /unsafe segment in  notes\/\[redacted\]\.txt/);
  // A bundle given to test is scanned as pack scans a folder.
  await writeFile(join(folder, "plugin.files.json"), '["worker.mjs"]');
  const bundle = await cli.buildBundle(folder);
  bundle.files[0].content += `\n// ${key}\n`;
  await writeFile(out("bundle"), JSON.stringify(bundle));
  const { code, stdout } = await kit("test", out("bundle"));
  assert.equal(code, 1);
  assert.match(stdout, /^FAIL package  worker\.mjs:\d+: this looks like an AWS access key/m);
  assert.ok(!stdout.includes(key));
});

test("the pages phase reads pages as a browser would: no comment is markup, styles may import each other", async (t) => {
  const folder = join(await scratch(t, "browser"), "panel");
  await cli.main(["init", folder, "--template", "panel"]);
  const page = join(folder, "ui", "panel.html");
  const html = await readFile(page, "utf8");
  await writeFile(page, html.replace("</body>", "<!-- An example, not markup: <script>alert(1)</script> -->\n</body>"));
  await writeFile(join(folder, "ui", "panel.css"), '@import "more.css";\nbody { margin: 0; }\n');
  await writeFile(join(folder, "ui", "more.css"), '@import "panel.css";\n');
  await writeFile(join(folder, "plugin.files.json"), '["ui/panel.css","ui/more.css","ui/panel.html","ui/panel.js"]');
  const passed = await kit("test", folder);
  assert.equal(passed.code, 0, passed.stdout);
  const script = join(folder, "ui", "panel.js");
  await writeFile(script, `import { draw } from "charting";\n${await readFile(script, "utf8")}`);
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 1);
  assert.match(stdout, /ui\/panel\.js:1: it imports charting, a bare module name a page cannot load/);
});

test("a run that cannot complete or be recorded is exit 2: an unreadable package, a linked .devlyn", async (t) => {
  const directory = await scratch(t, "runner");
  const folder = join(directory, "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  const elsewhere = join(directory, "elsewhere");
  await mkdir(elsewhere);
  await symlink(elsewhere, join(folder, ".devlyn"), process.platform === "win32" ? "junction" : "dir");
  const linked = await kit("test", folder);
  assert.equal(linked.code, 2, linked.stdout);
  assert.match(linked.stderr, /^devlyn-plugin: Every phase passed, but the run could not be recorded: .*is a link or a file, not a folder of its own/);
  assert.deepEqual(await readdir(elsewhere), [], "nothing written through the link");
  await rm(join(folder, ".devlyn"));
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    await chmod(join(folder, "worker.mjs"), 0o000);
    const unreadable = await kit("test", folder);
    await chmod(join(folder, "worker.mjs"), 0o644);
    assert.equal(unreadable.code, 2);
    assert.match(unreadable.stderr, /^devlyn-plugin: The run could not be completed: the package could not be read \(EACCES/);
  }
  const { engines } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(engines, { node: ">=20.11 <21 || >=21.2" }, "the floor test needs: --test-timeout came to 21 in 21.2");
  const lock = JSON.parse(await readFile(new URL("../../package-lock.json", import.meta.url), "utf8"));
  assert.deepEqual(lock.packages.sdk.engines, engines, "the workspace lockfile says the same");
});

test("Gives names each tool's keys; a release packs to a new file outside the folder", async (t) => {
  const manifest = {
    manifestVersion: 2,
    contributes: {
      tools: [
        { id: "search", title: "Search", run: { command: "node", args: [{ file: "tool.mjs" }] }, secrets: ["api-key", "token"] },
        { id: "plain", title: "Plain", run: { command: "node" } },
      ],
    },
    secrets: [
      { id: "api-key", label: "API key" },
      { id: "token", label: "Token" },
    ],
  };
  assert.deepEqual(gives(manifest), [
    "Tools for agents: Search (runs node tool.mjs; uses the keys API key (api-key), Token (token))",
    "Tools for agents: Plain (runs node)",
  ]);
  const folder = join(await scratch(t, "release"), "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  const before = await readdir(folder);
  const packed = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const said = await cli.main(["pack", folder, "--id", "acme.counter", "--version", "1.2.0"]);
    packed.push(said.match(/^Packed (.+)$/m)[1]);
  }
  t.after(() => Promise.all(packed.map((path) => rm(join(path, ".."), { recursive: true, force: true }))));
  assert.notEqual(packed[0], packed[1], "a pack after a repair is a new file");
  for (const path of packed) {
    assert.ok(!path.startsWith(folder), path);
    assert.equal(sdk.validatePublicationBundleV2(await readFile(path)).manifest.id, "acme.counter");
  }
  assert.deepEqual(await readdir(folder), before, "the folder is left as it was");
});

test("tested.json maps each file the run read to its bytes: an edit after a pass changes the folder's, not the marker's", async (t) => {
  const folder = join(await scratch(t, "files"), "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  // A byte-order mark is content to Devlyn and to the map: the bytes as read, not as decoded.
  const worker = await readFile(join(folder, "worker.mjs"));
  await writeFile(join(folder, "worker.mjs"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), worker]));
  {
    const passed = await kit("test", folder);
    assert.equal(passed.code, 0, `${passed.stdout}\n${passed.stderr}`);
  }
  const marked = JSON.parse(await readFile(marker(folder), "utf8"));
  assert.deepEqual(marked.files, (await packFolder(folder)).files, "the folder as it was read");
  assert.equal(marked.files["worker.mjs"], sdk.sha256(await readFile(join(folder, "worker.mjs"))));
  await writeFile(join(folder, "worker.mjs"), `${worker}\n// an edit after the pass\n`);
  const now = (await packFolder(folder)).files;
  assert.notEqual(now["worker.mjs"], marked.files["worker.mjs"], "the folder's map moved");
  assert.equal(now["plugin.json"], marked.files["plugin.json"]);
  assert.deepEqual(JSON.parse(await readFile(marker(folder), "utf8")), marked, "the marker did not");
});

test("tested.json's files keeps every path the folder lists, __proto__ included", async (t) => {
  const folder = join(await scratch(t, "proto"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  await writeFile(join(folder, "__proto__"), "a file of its own\n");
  await writeFile(join(folder, "plugin.files.json"), '["worker.mjs","__proto__"]');
  const { files } = await packFolder(folder);
  assert.ok(Object.hasOwn(files, "__proto__"));
  assert.deepEqual(Object.keys(files), ["__proto__", "plugin.files.json", "plugin.json", "worker.mjs"]);
  {
    const passed = await kit("test", folder);
    assert.equal(passed.code, 0, `${passed.stdout}\n${passed.stderr}`);
  }
  const marked = JSON.parse(await readFile(marker(folder), "utf8"));
  assert.equal(marked.files.__proto__, sdk.sha256(await readFile(join(folder, "__proto__"))));
  assert.deepEqual(Object.keys(marked.files), Object.keys(files));
});

test("a control file listed as a runtime file is packaged from the bytes already read, not opened again", async (t) => {
  const folder = join(await scratch(t, "control"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  await writeFile(join(folder, "plugin.files.json"), '["worker.mjs","plugin.json","plugin.files.json"]');
  const opened = [];
  const open = fsp.open;
  t.mock.method(fsp, "open", function (path, ...rest) {
    opened.push(String(path));
    return Reflect.apply(open, this, [path, ...rest]);
  });
  syncBuiltinESMExports();
  let packed;
  try {
    packed = await packFolder(folder);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  for (const control of ["plugin.json", "plugin.files.json"]) {
    assert.equal(opened.filter((path) => path.endsWith(`${sep}${control}`)).length, 1, `${control} is read once`);
    const raw = await readFile(join(folder, control));
    assert.equal(packed.bundle.files.find((file) => file.path === control).content, raw.toString("utf8"));
    assert.equal(packed.files[control], sdk.sha256(raw));
  }
  assert.ok(opened.some((path) => path.endsWith(`${sep}worker.mjs`)), "the mock saw the pack's reads");
});

test("tests run in a copy of the folder: a write or a teardown of theirs leaves the owner's folder as it was", async (t) => {
  const folder = join(await scratch(t, "copy"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  await mkdir(join(folder, "fixtures"));
  await writeFile(join(folder, "fixtures", "in.txt"), "kept\n");
  await writeFile(
    join(folder, "test", "teardown.test.mjs"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { readFile, rm, writeFile } from "node:fs/promises";\n' +
      'test("writes and tears down where it runs", async () => {\n  assert.equal(await readFile("./fixtures/in.txt", "utf8"), "kept\\n");\n' +
      '  await writeFile("./out.txt", "written");\n  await rm("./plugin.json");\n  await rm("./fixtures", { recursive: true });\n});\n',
  );
  const listing = async () => (await readdir(folder, { recursive: true })).filter((path) => !path.startsWith(".devlyn")).sort();
  const before = await listing();
  const manifest = await readFile(join(folder, "plugin.json"), "utf8");
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 0, stdout);
  assert.deepEqual(await listing(), before);
  assert.equal(await readFile(join(folder, "plugin.json"), "utf8"), manifest);
});

test("importing the kit arms no handler; an interrupted run ends every process its tests started", async (t) => {
  const listeners = () => ["SIGINT", "SIGTERM", "SIGHUP", "exit"].map((name) => process.listenerCount(name)).join(" ");
  const probe = `const before = (${listeners})(); await import(${JSON.stringify(new URL("../cli.mjs", import.meta.url).href)});` +
    ` await import(${JSON.stringify(new URL("../tester/host.mjs", import.meta.url).href)}); console.log(before === (${listeners})());`;
  assert.equal((await run(process.execPath, ["--input-type=module", "-e", probe])).stdout.trim(), "true");
  if (process.platform === "win32") return t.skip("signals interrupt a Windows run differently");
  const folder = join(await scratch(t, "interrupted"), "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  const pids = join(folder, "..", "pids");
  const worker = await readFile(join(folder, "worker.mjs"), "utf8");
  await writeFile(
    join(folder, "worker.mjs"),
    'import { spawn } from "node:child_process";\nimport { appendFileSync } from "node:fs";\n' +
      'const left = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });\n' +
      // Said once the host has answered it: the host that started it has recorded its tree by then.
      `left.unref();\nprocess.stdin.once("data", () => appendFileSync(${JSON.stringify(pids)}, process.pid + " " + left.pid + "\\n"));\n${worker}`,
  );
  await writeFile(
    join(folder, "test", "commands.test.mjs"),
    'import test from "node:test";\nimport { extension } from "devlyn-plugin/test";\n' +
      'test("waits", async () => {\n  await extension();\n  await new Promise((resolve) => setTimeout(resolve, 60000));\n});\n',
  );
  const cli2 = spawn(process.execPath, [bin, "test", folder], { stdio: "ignore" });
  const ended = new Promise((resolve) => cli2.once("exit", (code, signal) => resolve(signal)));
  // Interrupted once the test's own program has been answered: the program phase's and the test's.
  // (An interrupt between a spawn and its record, a window of moments, is outside this test.)
  const started = async () => (await readFile(pids, "utf8").catch(() => "")).split("\n").filter(Boolean);
  for (const end = Date.now() + 60000; (await started()).length < 2; await new Promise((resolve) => setTimeout(resolve, 50)))
    if (Date.now() > end) assert.fail("the test's program never started");
  cli2.kill("SIGINT");
  assert.equal(await ended, "SIGINT");
  const left = (await started()).flatMap((line) => line.split(" ").map(Number));
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if (error.code === "ESRCH") return false;
      throw error;
    }
  };
  // Killed at once; each is gone as soon as the system has taken it down.
  for (const end = Date.now() + 10000; left.some(alive); await new Promise((resolve) => setTimeout(resolve, 50)))
    if (Date.now() > end) assert.fail(`still running: ${left.filter(alive).join(", ")}`);
});

test("a comment opens only where markup is read: one inside an attribute hides no script", async (t) => {
  const folder = join(await scratch(t, "attribute"), "panel");
  await cli.main(["init", folder, "--template", "panel"]);
  const page = join(folder, "ui", "panel.html");
  const html = await readFile(page, "utf8");
  await writeFile(
    page,
    html.replace(
      "</body>",
      '<img alt="a <!-- in a value" src="data:,">\n<script src="missing.js"></script>\n<script>// <!-- a script\'s text</script>\n</body>',
    ),
  );
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 1);
  // The <img> takes the line </body> was on; the two scripts follow it.
  const lines = html.slice(0, html.indexOf("</body>")).split("\n").length;
  assert.match(stdout, new RegExp(`ui/panel\\.html:${lines + 1}: the script missing\\.js is not packaged`));
  assert.match(stdout, new RegExp(`ui/panel\\.html:${lines + 2}: an inline script, which Devlyn blocks`));
});

test("a system error in the program phase is the runner's: exit 2, not the extension's failure", async (t) => {
  const folder = join(await scratch(t, "program-io"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  // The run's scratch folder is made; the program phase's scratch project is refused.
  const mkdtemp = fsp.mkdtemp;
  let made = 0;
  t.mock.method(fsp, "mkdtemp", function (...args) {
    if (++made === 2) return Promise.reject(Object.assign(new Error("ENOSPC: no space left on device, mkdtemp"), { code: "ENOSPC" }));
    return Reflect.apply(mkdtemp, this, args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(cli.main(["test", folder]), (error) => error.exitCode === 2 && /could not be completed: ENOSPC/.test(error.message));
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(made, 2);
});

test("a program that meets the rate and waits as Devlyn asks passes its startup check", async (t) => {
  const folder = join(await scratch(t, "rate"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  // 25 calls at once: those past the rate are too-fast, each tried again once retryAfterMs has passed.
  await writeFile(
    join(folder, "worker.mjs"),
    `import { createInterface } from "node:readline";
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const waiting = new Map();
const call = (id) => new Promise((resolve) => {
  waiting.set(id, resolve);
  send({ jsonrpc: "2.0", id, method: "data.set", params: { key: "k" + id, value: id } });
});
createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  const resolve = waiting.get(message.id);
  if (!resolve) return;
  waiting.delete(message.id);
  if (message.error?.data.code === "too-fast") setTimeout(() => call(message.id).then(resolve), message.error.data.retryAfterMs);
  else resolve();
});
Promise.all(Array.from({ length: 25 }, (_, at) => call(at + 1))).then(() => console.error("all kept"));
`,
  );
  await writeFile(
    join(folder, "test", "worker.test.mjs"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { extension } from "devlyn-plugin/test";\n' +
      'test("keeps all 25", async () => {\n  const devlyn = await extension();\n' +
      '  // Its retries run on its own timers: wait for its word that all are kept, not for a time.\n' +
      '  for (const end = Date.now() + 20000; !devlyn.output.includes("all kept"); await new Promise((resolve) => setTimeout(resolve, 20)))\n' +
      '    if (Date.now() > end) assert.fail(devlyn.output);\n  assert.equal(devlyn.data("k25"), 25);\n' +
      '  assert.ok(devlyn.refused.filter((each) => each.name === "too-fast").length >= 5);\n  await devlyn.stop();\n});\n',
  );
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /^ok {3}program/m);
});

test("test with no argument, inside the folder: its tests import what the folder installed", async (t) => {
  const folder = join(await scratch(t, "default"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  await mkdir(join(folder, "node_modules", "helper"), { recursive: true });
  await writeFile(join(folder, "node_modules", "helper", "package.json"), '{"name":"helper","type":"module","exports":"./index.js"}');
  await writeFile(join(folder, "node_modules", "helper", "index.js"), "export const one = 1;\n");
  await writeFile(
    join(folder, "test", "helper.test.mjs"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { one } from "helper";\ntest("imports it", () => assert.equal(one, 1));\n',
  );
  const { stdout } = await run(process.execPath, [bin, "test"], { cwd: folder });
  assert.match(stdout, /^ok {3}tests {4}2 passed/m);
  assert.match(stdout, /\nPASS\n?$/);
});

/** The child_process.spawn calls of `run`, the `refused`-th made with a folder that is not there. */
async function refusingSpawn(t, refused, run) {
  const spawned = childProcess.spawn;
  let calls = 0;
  t.mock.method(childProcess, "spawn", function (command, args, options) {
    const given = ++calls === refused ? { ...options, cwd: join(tmpdir(), "devlyn-plugin-nowhere") } : options;
    return Reflect.apply(spawned, this, [command, args, given]);
  });
  syncBuiltinESMExports();
  try {
    return await run();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
}

test("a program the system will not start is the runner's failure, and leaves no scratch project", async (t) => {
  const folder = join(await scratch(t, "refused"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  const temporary = await scratch(t, "refused-tmp");
  const kept = process.env.TMPDIR;
  process.env.TMPDIR = temporary;
  try {
    await refusingSpawn(t, 1, () =>
      assert.rejects(cli.main(["test", folder]), (error) => error.exitCode === 2 && /could not be completed: .*ENOENT/.test(error.message)),
    );
  } finally {
    // Unset where it was unset (Linux CI): assigning undefined would set the text "undefined".
    if (kept === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = kept;
  }
  assert.deepEqual((await readdir(temporary)).filter((name) => name.startsWith("devlyn-project-")), []);
});

test("a run that fails leaves no signal handler behind", async (t) => {
  const folder = join(await scratch(t, "released"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  const listeners = () => ["SIGINT", "SIGTERM", "SIGHUP"].map((name) => process.listenerCount(name)).join(" ");
  const before = listeners();
  // The program phase's spawn goes through; the tests runner's is refused.
  await refusingSpawn(t, 2, () => assert.rejects(cli.main(["test", folder]), (error) => error.exitCode === 2));
  assert.equal(listeners(), before);
});

test("t.assert.snapshot counts as an assertion, where Node has it", async (t) => {
  if (typeof (await import("node:test")).snapshot === "undefined") return t.skip("this Node has no snapshots");
  const folder = join(await scratch(t, "snapshot"), "worker");
  await cli.main(["init", folder, "--template", "worker"]);
  await writeFile(join(folder, "test", "worker.test.mjs"), 'import test from "node:test";\ntest("snaps", (t) => t.assert.snapshot({ a: 1 }));\n');
  await writeFile(join(folder, "test", "worker.test.mjs.snapshot"), 'exports[`snaps 1`] = `\n{\n  "a": 1\n}\n`;\n');
  const { code, stdout } = await kit("test", folder);
  assert.equal(code, 0, stdout);
  assert.match(stdout, /^ok {3}tests {4}1 passed, 1 assertion$/m);
});
