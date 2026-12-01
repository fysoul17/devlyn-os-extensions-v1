import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import * as cli from "../cli.mjs";
import * as sdk from "../index.mjs";

// Kit 0.4.0's commands: init in a folder of pointers, pack --id --version, and the refusals of
// key-shaped files and local ids.

const bin = fileURLToPath(new URL("../bin.mjs", import.meta.url));
const run = promisify(execFile);
const url = "https://github.com/example/extensions/releases/download/v1.0.0/x.devlyn-plugin";

async function scratch(t, name) {
  const directory = await mkdtemp(join(tmpdir(), `devlyn-plugin-command-${name}-`));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("pack --id --version packs under a public id and leaves the folder's own files as they are", async (t) => {
  const directory = await scratch(t, "pack");
  const folder = join(directory, "counter");
  await cli.main(["init", folder, "--template", "commands"]);
  const before = await readFile(join(folder, "plugin.json"), "utf8");
  const output = join(directory, "out.devlyn-plugin");
  assert.match(await cli.main(["pack", folder, output, "--id", "acme.counter", "--version", "1.2.0"]), /^Packed /);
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

test("pack refuses a file that looks like a key, naming the file and line, never the value", async (t) => {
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
