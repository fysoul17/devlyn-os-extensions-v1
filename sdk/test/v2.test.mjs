import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import * as cli from "../cli.mjs";
import * as sdk from "../index.mjs";

// Manifest version 2 (SDK 0.2.0). The shared cases are Devlyn's own
// (`v2-contract-cases.json`, copied). They patch the launch feed and its rehearsal package,
// kept fixed in `fixtures/launch/`: the registry's live feed moves on, and only its own rules
// judge it.

const launch = new URL("./fixtures/launch/", import.meta.url);
const read = (path) => readFile(new URL(path, launch));
const rehearsal = await read("bundles/v2/devlyn.rehearsal-1.0.0.devlyn-plugin");
const welcome = await read("bundles/v2/devlyn.welcome-2.0.0.devlyn-plugin");
const feed = await read("catalog.v2.json");
// The v1 example's mirror, immutable for good by the registry's history rules.
const welcomeV1 = await readFile(
  new URL("../../bundles/devlyn.welcome-0.1.0.devlyn-plugin", import.meta.url),
);
const url = "https://github.com/example/extensions/releases/download/v1.0.0/package.devlyn-plugin";

function patch(value, patches) {
  for (const { pointer, value: replacement } of patches) {
    const keys = pointer.split("/").slice(1);
    const key = keys.pop();
    keys.reduce((target, part) => target[part], value)[key] = replacement;
  }
  return value;
}
async function scratch(t, name) {
  const directory = await mkdtemp(join(tmpdir(), `devlyn-plugin-v2-${name}-`));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
/** A source folder holding `bytes`' manifest and files, as an author keeps it. */
async function folderOf(directory, bytes) {
  const bundle = JSON.parse(bytes);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "plugin.json"), `${JSON.stringify(bundle.manifest, null, 2)}\n`);
  await writeFile(
    join(directory, "plugin.files.json"),
    `${JSON.stringify(bundle.files.map((file) => file.path))}\n`,
  );
  for (const file of bundle.files) {
    await mkdir(dirname(join(directory, file.path)), { recursive: true });
    await writeFile(join(directory, file.path), file.content);
  }
  return directory;
}

test("the shared v2 cases match Devlyn's acceptance", async () => {
  const { cases } = JSON.parse(await readFile(new URL("./v2-contract-cases.json", import.meta.url)));
  for (const item of cases) {
    const source = item.target === "bundle" ? rehearsal : item.target === "feed" ? feed : null;
    assert.ok(source, `unsupported target ${item.target}`);
    const value = patch(JSON.parse(source), item.patches);
    const validate = () =>
      item.target === "bundle" ? sdk.validateBundleV2(value) : sdk.validateFeed(value);
    if (item.accepted) assert.doesNotThrow(validate, item.name);
    else assert.throws(validate, undefined, item.name);
  }
});

test("the launch packages and feed are what 0.2.0 packs and reads", async (t) => {
  const directory = await scratch(t, "launch");
  for (const [name, bytes] of [
    ["welcome", welcome],
    ["rehearsal", rehearsal],
  ]) {
    assert.equal(sdk.validatePublicationBundleV2(bytes).manifest.manifestVersion, 2);
    const source = await folderOf(join(directory, name), bytes);
    assert.match(await cli.main(["validate", source]), /^Valid: devlyn\.\w+@\d/);
    const output = join(directory, `${name}.devlyn-plugin`);
    await cli.main(["pack", source, output]);
    assert.deepEqual(await readFile(output), bytes, name);
    assert.match(await cli.main(["validate", output]), /^Valid:[^\n]*$/);
  }
  const launched = sdk.parseFeed(feed);
  assert.deepEqual(
    launched.listings.map((listing) => `${listing.manifest.id}@${listing.manifest.version}`),
    ["devlyn.welcome@2.0.0", "devlyn.rehearsal@1.0.0"],
  );
});

test("a v1 folder validates and packs exactly as SDK 0.1.0 packed the published v1 package", async (t) => {
  const directory = await scratch(t, "v1");
  const source = await folderOf(join(directory, "welcome"), welcomeV1);
  assert.equal(await cli.main(["validate", source]), "Valid: devlyn.welcome@0.1.0 (1 files)");
  const output = join(directory, "welcome.devlyn-plugin");
  await cli.main(["pack", source, output]);
  assert.deepEqual(await readFile(output), welcomeV1);
  assert.equal(await cli.main(["validate", output]), "Valid: devlyn.welcome@0.1.0 (1 files)");
  assert.throws(() => sdk.parseBundleV2(welcomeV1), /schemaVersion/);
});

test("init scaffolds an agent command folder that validates, packs and, under a public id, submits", async (t) => {
  const directory = await scratch(t, "init");
  const source = join(directory, "my-extension");
  await cli.main(["init", source, "--template", "agent"]);
  const manifest = JSON.parse(await readFile(join(source, "plugin.json"), "utf8"));
  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.devlyn, `>=${sdk.DEVLYN_VERSION}`);
  assert.deepEqual(Object.keys(manifest.contributes), ["agentCommands"]);
  assert.equal(manifest.id, "local.my-extension");
  await writeFile(join(source, ".env"), "PRIVATE_KEY=do-not-package");
  assert.match(await cli.main(["validate", source]), /^Valid: local\.my-extension@0\.1\.0 \(1 files\)$/);
  const output = join(directory, "release.devlyn-plugin");
  await cli.main(["pack", source, output, "--id", "your-name.welcome"]);
  const bytes = await readFile(output);
  assert.ok(!bytes.includes(Buffer.from("do-not-package")));
  const bundle = sdk.validatePublicationBundleV2(bytes);
  assert.equal(bundle.schemaVersion, 2);
  assert.equal(bundle.files[0].content, await readFile(join(source, "skills/write-note/SKILL.md"), "utf8"));
  assert.throws(() => sdk.parseBundle(bytes), /schemaVersion/);
  const result = await cli.main(["submit", output, "--url", url], async () => new Response(bytes));
  assert.match(result, /nothing has been sent or published/);
  const body = new URL(result.split("\n").at(-1)).searchParams.get("body");
  assert.ok(body.includes(sdk.sha256(bytes)));
  assert.ok(body.includes('"id": "your-name.welcome"'));
});

test("an explicit null is refused where Devlyn's field has a type, through validate and pack", async (t) => {
  const directory = await scratch(t, "null");
  for (const [name, bytes, edit] of [
    ["prerequisites", welcome, (manifest) => (manifest.prerequisites = null)],
    ["args", rehearsal, (manifest) => (manifest.contributes.tools[0].run.args = null)],
  ]) {
    const source = await folderOf(join(directory, name), bytes);
    const manifest = JSON.parse(await readFile(join(source, "plugin.json"), "utf8"));
    edit(manifest);
    await writeFile(join(source, "plugin.json"), JSON.stringify(manifest));
    await assert.rejects(cli.main(["validate", source]), /expected 0\.\.16 entries/, name);
    await assert.rejects(cli.main(["pack", source, join(directory, `${name}.out`)]), /0\.\.16/, name);
  }
});

test("a package file is judged as Devlyn reads its bytes", async (t) => {
  const directory = await scratch(t, "bytes");
  const path = join(directory, "package.devlyn-plugin");
  const formatted = JSON.stringify(JSON.parse(rehearsal), null, 2);
  await writeFile(path, formatted);
  assert.match(await cli.main(["validate", path]), /^Valid:.*\nNoncanonical/);
  for (const [name, raw] of [
    ["schemaVersion written 2.0", formatted.replace('"schemaVersion": 2,', '"schemaVersion": 2.0,')],
    ["manifestVersion written 2.0", formatted.replace('"manifestVersion": 2,', '"manifestVersion": 2.0,')],
    ["a key written twice", formatted.replace('"id": "devlyn.rehearsal",', '"id": "x.y", "id": "devlyn.rehearsal",')],
    ["a key twice in a tool", formatted.replace('"id": "check",', '"id": "other", "id": "check",')],
  ]) {
    assert.notEqual(raw, formatted, name);
    await writeFile(path, raw);
    await assert.rejects(cli.main(["validate", path]), undefined, name);
  }
});

test("submit prepares no review of a v1 package: the catalog takes version 2", async (t) => {
  const directory = await scratch(t, "submit-v1");
  const path = join(directory, "welcome.devlyn-plugin");
  await writeFile(path, welcomeV1);
  await assert.rejects(
    cli.main(["submit", path, "--url", url], async () => assert.fail("no request for a v1 package")),
    /manifest version 2/,
  );
  await writeFile(path, `${welcomeV1}\n`);
  await assert.rejects(
    cli.main(["submit", path, "--url", url], async () => assert.fail("no request")),
    /exact compact pack output/,
  );
});

test("version 1 validators still refuse version 2 shapes", () => {
  const bundle = JSON.parse(rehearsal);
  assert.throws(() => sdk.validateBundle(bundle));
  assert.throws(() => sdk.validateManifest(bundle.manifest));
  const listing = JSON.parse(feed).listings[1];
  assert.throws(() =>
    sdk.validateCatalog({ schemaVersion: 1, plugins: [listing], revoked: [] }),
  );
});

test("a v2 manifest's agent side is refused where Devlyn 0.6.0 cannot honour it", () => {
  const tool = (b) => b.manifest.contributes.tools[0];
  const cases = [
    ["secrets left out", (b) => delete b.manifest.secrets, true],
    ["no secrets declared", (b) => (b.manifest.secrets = []), true],
    ["secrets null", (b) => (b.manifest.secrets = null), false],
    ["prerequisites null", (b) => (b.manifest.prerequisites = null), false],
    ["arguments null", (b) => (tool(b).run.args = null), false],
    ["a tool's secrets null", (b) => (tool(b).secrets = null), false],
    ["tools null", (b) => (b.manifest.contributes.tools = null), false],
    ["agent commands null", (b) => (b.manifest.contributes.agentCommands = null), false],
    // 0.3.0: Devlyn delivers a declared secret to the tools that name it (E7).
    ["a declared secret", (b) => (b.manifest.secrets = [{ id: "key", label: "Key" }]), true],
    [
      "a tool given a declared secret",
      (b) => {
        b.manifest.secrets = [{ id: "key", label: "Key" }];
        tool(b).secrets = ["key"];
      },
      true,
    ],
    ["a tool naming a secret", (b) => (tool(b).secrets = ["key"]), false],
    ["a tool naming no secret", (b) => (tool(b).secrets = []), true],
    ["no skills", (b) => (b.manifest.contributes.skills = []), true],
    ["hooks", (b) => (b.manifest.contributes.hooks = []), false],
    ["a background program not packaged", (b) => (b.manifest.main = "main.js"), false],
    ["nothing contributed", (b) => (b.manifest.contributes = {}), false],
    ["no tools left", (b) => (b.manifest.contributes.tools = []), false],
    ["a command as well", (b) => (b.manifest.contributes.agentCommands = []), true],
    ["a program that is no prerequisite", (b) => (tool(b).run.command = "python3"), false],
    ["a tool id of 16 bytes", (b) => (tool(b).id = "a".repeat(16)), true],
    ["a tool id of 17 bytes", (b) => (tool(b).id = "a".repeat(17)), false],
    ["two tools of one id", (b) => b.manifest.contributes.tools.push(tool(b)), false],
    [
      "five tools",
      (b) =>
        (b.manifest.contributes.tools = ["a", "b", "c", "d", "e"].map((id) => ({ ...tool(b), id }))),
      false,
    ],
    ["no arguments", (b) => delete tool(b).run.args, true],
    ["16 arguments", (b) => (tool(b).run.args = Array(16).fill("x")), true],
    ["17 arguments", (b) => (tool(b).run.args = Array(17).fill("x")), false],
    ["an argument of 512 bytes", (b) => (tool(b).run.args = ["é".repeat(256)]), true],
    ["an argument of 513 bytes", (b) => (tool(b).run.args = [`x${"é".repeat(256)}`]), false],
    ["an argument with a format character", (b) => (tool(b).run.args = ["a\u200eb"]), false],
    ["an argument with a control", (b) => (tool(b).run.args = ["a\nb"]), false],
    ["a file argument with a second key", (b) => (tool(b).run.args = [{ file: "server.js", x: 1 }]), false],
    ["a run with a working folder", (b) => (tool(b).run.cwd = "."), false],
    ["no engines", (b) => (b.manifest.engines = []), false],
    ["engines left out", (b) => delete b.manifest.engines, false],
    ["an engine Devlyn does not seat", (b) => (b.manifest.engines = ["gemini"]), false],
    ["an engine twice", (b) => (b.manifest.engines = ["claude", "claude"]), false],
    ["devlyn left out", (b) => delete b.manifest.devlyn, false],
    ["devlyn without >=", (b) => (b.manifest.devlyn = "0.6.0"), false],
    ["devlyn with a space", (b) => (b.manifest.devlyn = ">= 0.6.0"), false],
    ["devlyn with two parts", (b) => (b.manifest.devlyn = ">=0.6"), false],
    ["a newer Devlyn", (b) => (b.manifest.devlyn = ">=0.6.1"), false],
    ["a prerelease of this Devlyn", (b) => (b.manifest.devlyn = ">=0.6.0-rc.1"), true],
    ["an older Devlyn", (b) => (b.manifest.devlyn = ">=0.5.37"), true],
    // Devlyn orders the host as Rust's semver `Version`: build metadata after precedence.
    ["this Devlyn with build metadata", (b) => (b.manifest.devlyn = ">=0.6.0+vendor.1"), false],
    ["a prerelease with build metadata", (b) => (b.manifest.devlyn = ">=0.6.0-rc.1+vendor.1"), true],
    ["an older Devlyn with build metadata", (b) => (b.manifest.devlyn = ">=0.5.0+vendor.1"), true],
    // Devlyn parses the minimum as SemVer with no length bound; 64 bounds only `version`.
    ["an older Devlyn with long build metadata", (b) => (b.manifest.devlyn = `>=0.5.0+${"a".repeat(80)}`), true],
    ["a later manifest version", (b) => (b.manifest.manifestVersion = 3), false],
    ["a manifest version as text", (b) => (b.manifest.manifestVersion = "2"), false],
    ["a name with a format character", (b) => (b.manifest.name = "Check\u202e"), false],
    ["a name of a byte-order mark", (b) => (b.manifest.name = "\ufeff"), false],
    ["a license of 129 characters", (b) => (b.manifest.license = "x".repeat(129)), false],
    ["a prerequisite over HTTP", (b) => (b.manifest.prerequisites[0].url = "http://nodejs.org"), false],
    ["prerequisites left out", (b) => delete b.manifest.prerequisites, false],
    [
      "a command with a fifth key",
      (b) =>
        (b.manifest.contributes.agentCommands = [
          {
            ...JSON.parse(welcome).manifest.contributes.agentCommands[0],
            hidden: true,
          },
        ]),
      false,
    ],
  ];
  for (const [name, mutate, accepted] of cases) {
    const bundle = JSON.parse(rehearsal);
    mutate(bundle);
    if (bundle.manifest.contributes.agentCommands)
      bundle.files.push({ path: "skills/write-note/SKILL.md", content: "Write a note." });
    const validate = () => sdk.validateBundleV2(bundle);
    if (accepted) assert.doesNotThrow(validate, name);
    else assert.throws(validate, undefined, name);
  }
});

test("a v2 package's paths stay portable on every system Devlyn runs on", () => {
  const cases = [
    ["a short-name alias folder", ["PROGRA~1/x.js"], false],
    ["a short-name alias file", ["abcdef~12.txt"], false],
    ["seven characters before the tilde", ["abcdefg~1"], true],
    ["31 parts", [`${"a/".repeat(30)}b`], true],
    ["32 parts", [`${"a/".repeat(31)}b`], false],
    ["folders that differ only by case", ["Lib/a.js", "lib/b.js"], false],
    ["files that differ only by case", ["SERVER.js"], false],
    ["a file that is also a folder", ["server.js/x"], false],
    ["a traversal", ["../x.js"], false],
  ];
  for (const [name, paths, accepted] of cases) {
    const bundle = JSON.parse(rehearsal);
    for (const path of paths) bundle.files.push({ path, content: "x" });
    const validate = () => sdk.validateBundleV2(bundle);
    if (accepted) assert.doesNotThrow(validate, name);
    else assert.throws(validate, undefined, name);
  }
  for (const [name, mutate] of [
    ["a tool's file not packaged", (b) => (b.files[0].path = "other.js")],
    ["a tool's file blank", (b) => (b.files[0].content = " \ufeff\n")],
    ["a tool's file of a next-line character", (b) => (b.files[0].content = "\u0085")],
    ["no files", (b) => (b.files = [])],
    ["a file of 1 MiB and a byte", (b) => (b.files[0].content += "x".repeat(1024 * 1024))],
    ["a file holding NUL", (b) => (b.files[0].content += "\u0000")],
    ["a file with a mode", (b) => (b.files[0].mode = 0o755)],
    ["a v1 schema", (b) => (b.schemaVersion = 1)],
  ]) {
    const bundle = JSON.parse(rehearsal);
    mutate(bundle);
    assert.throws(() => sdk.validateBundleV2(bundle), undefined, name);
  }
});

test("publication takes a v2 package only as its exact compact pack output", () => {
  for (const raw of [
    `${rehearsal}\n`,
    JSON.stringify(JSON.parse(rehearsal), null, 2),
    `${rehearsal}`.replace('"schemaVersion":2', '"schemaVersion":2.0'),
    `${rehearsal}`.replace('"schemaVersion":2', '"schemaVersion":1,"schemaVersion":2'),
  ]) {
    assert.throws(() => sdk.validatePublicationBundleV2(raw), /exact compact pack output/);
  }
  assert.throws(() => sdk.parseBundleV2(Buffer.from([0xff])));
});

/** Runs `body` (module code given `sdk` and `text`, the launch feed) in its own process: it must end within 20 s. */
function promptly(body) {
  const index = new URL("../index.mjs", import.meta.url).href;
  const script = `import * as sdk from ${JSON.stringify(index)};\nconst text = ${JSON.stringify(`${feed}`)};\n${body}`;
  return promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], { timeout: 20000 });
}

test("a cyclic feed value is refused at once, before any walk", async () => {
  await promptly(`const value = JSON.parse(text);
value.note = value;
try { sdk.validateFeed(value); } catch { process.exit(0); }
process.exit(2);`);
});

test("keys Devlyn skips are passed over in linear time, however often repeated", async () => {
  await promptly(`const raw = text.replace('"revision": 1,', '"revision": 1,' + '"note": 0,'.repeat(100000));
sdk.parseFeed(raw);`);
});

test("a published feed is plain JSON whose withdrawals and listings are strict", () => {
  const text = `${feed}`;
  for (const [name, raw] of [
    ["a repeated key", text.replace('"revision": 1,', '"revision": 0, "revision": 1,')],
    ["a key twice in a listing", text.replace('"sha256": "5106', '"sha256": "x", "sha256": "5106')],
    [
      "a key twice in a withdrawal",
      text.replace(
        '"withdrawals": []',
        '"withdrawals": [{"catalog": "devlyn", "id": "a.b", "id": "a.c", "reason": "x"}]',
      ),
    ],
    ["a revision in a longer form", text.replace('"revision": 1,', '"revision": 1e0,')],
    ["a revision of -0", text.replace('"revision": 1,', '"revision": -0,')],
    ["schemaVersion written 2.0", text.replace('"schemaVersion": 2,', '"schemaVersion": 2.0,')],
    [
      "a listed manifest not as packaged",
      text.replace('"name": "Rehearsal check"', '"name": "Rehearsal \\u0063heck"'),
    ],
    ["an unknown key of a lone surrogate", text.replace('"revision": 1,', '"revision": 1, "\\ud800": 1,')],
    [
      "a lone surrogate a later ignored key overwrites",
      text.replace('"revision": 1,', '"revision": 1, "note": {"x": "\\ud800", "x": "ok"},'),
    ],
    [
      "an unknown value of a lone surrogate",
      text.replace('"revision": 1,', '"revision": 1, "note": ["\\udc00"],'),
    ],
    ["a byte-order mark", `\ufeff${text}`],
    ["more than 4 MiB", `${text}${" ".repeat(4 * 1024 * 1024)}`],
  ]) {
    assert.notEqual(raw, text, name);
    assert.throws(() => sdk.parseFeed(raw), /feed/, name);
  }
  for (const [name, raw] of [
    ["compact", JSON.stringify(JSON.parse(text))],
    [
      "a character escaped outside the listings",
      text.replace('"catalog": "devlyn"', '"catalog": "\\u0064evlyn"'),
    ],
    [
      "an ordinary unknown key",
      text.replace('"revision": 1,', '"revision": 1, "mirrors": {"note": "\\u00e9"},'),
    ],
    // Devlyn skips what it does not read: a repeated key or deep nesting there is not judged.
    ["a key twice inside an ignored key", text.replace('"revision": 1,', '"revision": 1, "note": {"x": 1, "x": 2},')],
    [
      "deep nesting inside an ignored key",
      text.replace('"revision": 1,', `"revision": 1, "note": ${"[".repeat(20000)}${"]".repeat(20000)},`),
    ],
  ]) {
    assert.notEqual(raw, text, name);
    assert.doesNotThrow(() => sdk.parseFeed(raw), name);
  }
  const withdrawal = { catalog: "devlyn", id: "devlyn.gone", version: "1.0.0", reason: "Unsafe." };
  const cases = [
    ["a reason of 200 bytes", (f) => f.withdrawals.push({ ...withdrawal, reason: "é".repeat(100) }), true],
    ["a reason of 201 bytes", (f) => f.withdrawals.push({ ...withdrawal, reason: `x${"é".repeat(100)}` }), false],
    ["an empty reason", (f) => f.withdrawals.push({ ...withdrawal, reason: "" }), false],
    ["a reason with a format character", (f) => f.withdrawals.push({ ...withdrawal, reason: "a\u202eb" }), false],
    ["a version with v", (f) => f.withdrawals.push({ ...withdrawal, version: "v1.0.0" }), false],
    ["an id that is no publisher.product", (f) => f.withdrawals.push({ ...withdrawal, id: "gone" }), false],
    ["a withdrawal that is no object", (f) => f.withdrawals.push("devlyn.gone"), false],
    ["a revision of 0", (f) => (f.revision = 0), true],
    ["a revision past exact integers", (f) => (f.revision = 2 ** 53), false],
    ["no listings", (f) => (f.listings = []), true],
    ["listings left out", (f) => delete f.listings, false],
    ["a listing with a fourth key", (f) => (f.listings[0].note = "x"), false],
    ["a listing over HTTP", (f) => (f.listings[0].bundleUrl = f.listings[0].bundleUrl.replace("https", "http")), false],
    ["a digest in capitals", (f) => (f.listings[0].sha256 = f.listings[0].sha256.toUpperCase()), false],
    ["two listings of one id", (f) => f.listings.push(f.listings[0]), false],
    ["a listing needing a newer Devlyn", (f) => (f.listings[1].manifest.devlyn = ">=9.0.0"), false],
  ];
  for (const [name, mutate, accepted] of cases) {
    const value = JSON.parse(feed);
    mutate(value);
    if (accepted) assert.doesNotThrow(() => sdk.validateFeed(value), name);
    else assert.throws(() => sdk.validateFeed(value), undefined, name);
  }
});
