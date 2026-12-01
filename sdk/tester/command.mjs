// `devlyn-plugin test [folder|bundle] [--json]`: the packed extension through five phases — package,
// files, pages, program, tests — from a scratch folder. Exit 0 when every phase passed and, for a
// folder, at least one assertion ran; 1 when the extension failed; 2 when the test could not run.
// On 0 for a folder, <folder>/.devlyn/tested.json records what passed, which Devlyn watches.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { sha256 } from "../index.mjs";
import { packFolder, readBounded, readPackage } from "../pack.mjs";
import { Extension, tail, writeFiles } from "./host.mjs";
import { scan } from "./scan.mjs";

const KIT = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version;
/** How long the program phase holds the program before it ends its input. */
const HOLD = 1000;
/** How long one test may take: a press or a page's request waits 30 s at most. */
const TEST_TIMEOUT = 120000;
/** The oldest Node that runs the tests phase: module hooks and a per-test timeout. */
const OLDEST = [20, 11];
/** The refusals that say the program is wrong, not that Devlyn could not answer. */
const AUTHOR_ERRORS = ["invalid-request", "unknown-method", "invalid-params", "too-large", "too-fast"];
const USAGE = "devlyn-plugin test [folder-or-bundle] [--json]";

/** A test that could not run: exit 2. */
export class CannotRun extends Error {
  exitCode = 2;
}

/** What `manifest` gives, in the words the owner's review uses, one line each. */
export function gives(manifest) {
  if (manifest.schemaVersion === 1) return manifest.commands.map((command) => `Commands: ${command.title}`);
  const contributes = manifest.contributes;
  const run = ({ command, args = [] }) =>
    [command, ...args.map((arg) => (typeof arg === "string" ? arg : arg.file))].join(" ");
  const keys = (ids) => ids.map((id) => manifest.secrets.find((secret) => secret.id === id));
  return [
    ...(contributes.agentCommands ?? []).map((command) => `Commands: ${command.title}`),
    ...(contributes.tools ?? []).map((tool) => `Tools for agents: ${tool.title} (runs ${run(tool.run)})`),
    ...(contributes.skills ?? []).map((skill) => `Skills for agents: ${skill.title}`),
    ...(manifest.main ? [`Background program: ${manifest.main}, which runs while you work in its project`] : []),
    ...keys(manifest.mainSecrets ?? []).map((key) => `Background program: uses the key ${key.label} (${key.id})`),
    ...(contributes.commands ?? []).map((command) => `Command palette: ${command.title}`),
    ...(contributes.panels ?? []).map((panel) => `Panels: ${panel.title}`),
    ...(contributes.editors ?? []).map(
      (editor) => `Shows files: ${editor.title} (${editor.extensions.map((type) => `.${type}`).join(", ")})`,
    ),
    ...((contributes.panels ?? []).length + (contributes.editors ?? []).length ? ["This view can reach the internet."] : []),
    ...(contributes.settings ?? []).map((setting) => `Settings: ${setting.title}`),
    ...(contributes.statusItems ?? []).map((item) => `Status items: ${item.text}`),
    ...(contributes.themes ?? []).map((theme) => `Themes: ${theme.title}`),
    ...(manifest.prerequisites ?? []).map((needed) => `Requires: ${needed.name} (${needed.command})`),
  ];
}

const pass = (name, detail) => ({ name, ok: true, detail, problems: [] });
const fail = (name, detail, problems = []) => ({ name, ok: false, detail, problems });

/** The program phase: `main` started on the test host, held a moment, then its input ended. */
async function program(bundle, files) {
  const main = bundle.manifest.main ?? undefined;
  if (main === undefined) return pass("program", "none");
  let host;
  try {
    host = await Extension.start(bundle, files);
  } catch (error) {
    return fail("program", `${main} did not start`, [error.message]);
  }
  await new Promise((resolve) => setTimeout(resolve, HOLD));
  const problems = [];
  const exited = host.exited;
  const refused = host.refused.filter((each) => AUTHOR_ERRORS.includes(each.name));
  const output = tail(host.output, 8);
  try {
    await host.stop();
  } catch (error) {
    problems.push(error.message);
  }
  for (const { method, name } of refused) problems.push(`Devlyn refused ${method ?? "a line"}: ${name} (devlyn-plugin guide program)`);
  if (exited) {
    const how = exited.failure ? `could not start: ${exited.failure.message}` : `exited with code ${exited.code ?? exited.signal} after ${exited.after} ms`;
    return fail("program", `${main} ${how}`, [...problems, ...output.map((line) => `| ${line}`)]);
  }
  if (problems.length) return fail("program", `${main} ran, but`, [...problems, ...output.map((line) => `| ${line}`)]);
  return pass("program", `${main} ran ${HOLD / 1000} s and ended with its input`);
}

/** `from`'s regular files copied under `to`, recursively, except the paths `skip` holds. */
async function copyTests(from, to, skip) {
  for (const entry of await readdir(from, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const source = join(entry.parentPath ?? entry.path, entry.name);
    const path = relative(from, source);
    if (skip.has(`test/${path.split("\\").join("/")}`)) continue;
    await mkdir(join(to, relative(from, entry.parentPath ?? entry.path)), { recursive: true });
    await copyFile(source, join(to, path), constants.COPYFILE_EXCL);
  }
}

/** The tests phase: test/*.test.mjs under `node --test`, run from the packed files. */
async function tests(folder, scratch, bundle) {
  const source = join(folder, "test");
  const exists = await lstat(source).then((entry) => entry.isDirectory(), (error) => {
    if (error.code === "ENOENT") return false;
    throw error;
  });
  const names = exists ? (await readdir(source)).filter((name) => name.endsWith(".test.mjs")).sort() : [];
  const summary = { passed: 0, failed: 0, assertions: 0, failures: [] };
  if (names.length === 0)
    return { phase: fail("tests", "no test: write test/<name>.test.mjs with devlyn-plugin/test (devlyn-plugin guide)"), summary, ran: new Set() };
  const files = join(scratch, "files");
  await copyTests(source, join(files, "test"), new Set(bundle.files.map((file) => file.path)));
  const record = join(scratch, "record.jsonl");
  await writeFile(record, "");
  // A run from inside another test run would otherwise speak that runner's protocol, not report.
  const { NODE_TEST_CONTEXT, ...inherited } = process.env;
  const child = spawn(
    process.execPath,
    [
      "--import", new URL("./register.mjs", import.meta.url).href,
      "--test", `--test-timeout=${TEST_TIMEOUT}`,
      "--test-reporter", new URL("./reporter.mjs", import.meta.url).href,
      ...names.map((name) => join("test", name)),
    ],
    {
      cwd: files,
      env: { ...inherited, DEVLYN_PLUGIN_PACKED: scratch, DEVLYN_PLUGIN_RECORD: record },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const events = [];
  const stderr = [];
  let partial = "";
  child.stdout.setEncoding("utf8").on("data", (text) => {
    const lines = (partial + text).split("\n");
    partial = lines.pop();
    for (const line of lines.filter(Boolean)) {
      // The reporter writes JSON lines; anything else is node's own word, kept with its stderr.
      if (line.startsWith("{")) events.push(JSON.parse(line));
      else stderr.push(`${line}\n`);
    }
  });
  child.stderr.setEncoding("utf8").on("data", (text) => stderr.push(text));
  const code = await new Promise((resolve, reject) => {
    child.once("error", (error) => reject(new CannotRun(`node --test could not start: ${error.message}`)));
    child.once("close", resolve);
  });
  const said = [];
  for (const event of events) {
    if (event.type === "test:stderr") said.push(...event.text.split("\n").filter(Boolean));
    else if (event.type === "test:pass" && !event.skipped) summary.passed++;
    else if (event.type === "test:fail") {
      summary.failed++;
      // A file that failed as a whole says why on its stderr.
      const whole = event.name === event.file || event.failure === "test failed";
      const message = whole && said.length ? said.slice(-12).join("\n") : event.failure;
      summary.failures.push({ name: event.name === event.file ? relative(files, event.file) : event.name, message });
    }
  }
  // What the run recorded: each command the program answered, and each test body that ended.
  const ran = new Set();
  let asserted = 0;
  for (const line of (await readFile(record, "utf8")).split("\n").filter(Boolean)) {
    const entry = JSON.parse(line);
    if (Object.hasOwn(entry, "ran")) ran.add(entry.ran);
    else if (Object.hasOwn(entry, "test") && !entry.skipped) {
      summary.assertions += entry.assertions;
      if (entry.assertions > 0) asserted++;
    }
  }
  if (code !== 0 && summary.failed === 0)
    summary.failures.push({ name: "node --test", message: `exited with code ${code}: ${stderr.join("").trim().slice(-2000)}` });
  const count = `${summary.passed} passed, ${summary.assertions} assertion${summary.assertions === 1 ? "" : "s"}`;
  const problems = summary.failures.map(({ name, message }) => `${name}: ${message}`);
  if (summary.failures.length) return { phase: fail("tests", `${summary.failed || 1} failed, ${count}`, problems), summary, ran };
  if (asserted === 0)
    return {
      phase: fail("tests", `${count}: no test that ran to its end asserted anything; assert what the owner asked for inside a test`),
      summary,
      ran,
    };
  return { phase: pass("tests", count), summary, ran };
}

/** The waits, in milliseconds, before each retry of a rename the system refuses for now. */
const RETRIES = [10, 20, 40, 80, 160];
/** How Windows refuses a rename over a file another process has open, such as Devlyn reading it. */
const BUSY = ["EPERM", "EACCES", "EBUSY"];

/** `from` renamed to `to` by `move`, retried with a growing wait while it is refused as busy. */
async function renamed(from, to, move) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await move(from, to);
    } catch (error) {
      if (!BUSY.includes(error.code) || attempt === RETRIES.length) throw error;
      await delay(RETRIES[attempt]);
    }
  }
}

/**
 * `value` written to `path` whole: a temporary file beside it, then renamed over it by `move`
 * (fs.rename unless a test gives another). A rename that keeps failing leaves `path` as it was.
 */
export async function atomicJson(path, value, move = rename) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  try {
    await renamed(temporary, path, move);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function parsed(args) {
  try {
    const { values, positionals } = parseArgs({ args, options: { json: { type: "boolean" } }, allowPositionals: true });
    if (positionals.length > 1) throw new Error("one folder or bundle at most");
    return { json: Boolean(values.json), target: positionals[0] ?? "." };
  } catch (error) {
    throw new CannotRun(`${error.message}\n${USAGE}`);
  }
}

const described = ({ manifest, files }) =>
  `${manifest.id}@${manifest.version}, ${files.length} file${files.length === 1 ? "" : "s"}`;

/** The package phase: the folder packed in memory, or the bundle read, as Devlyn would read it. */
async function packaged(target, folder) {
  try {
    if (folder) {
      const { bundle, bytes } = await packFolder(target);
      return { bundle, bytes, phase: pass("package", described(bundle)) };
    }
    const bytes = await readBounded(target);
    const bundle = readPackage(bytes);
    return { bundle, bytes, phase: pass("package", described(bundle)) };
  } catch (error) {
    return { phase: fail("package", error.message) };
  }
}

function report(result, json) {
  if (json) return JSON.stringify(result, null, 2);
  const lines = result.phases.map((phase) =>
    [`${phase.ok ? "ok  " : "FAIL"} ${phase.name.padEnd(8)} ${phase.detail}`, ...phase.problems.map((problem) => `       ${problem.split("\n").join("\n       ")}`)].join("\n"),
  );
  if (result.gives.length) lines.push("Gives:", ...result.gives.map((line) => `  ${line}`));
  if (result.untested.length) lines.push(`Untested: ${result.untested.join(", ")} (no test ran these commands)`);
  lines.push(result.ok ? "PASS" : "FAIL");
  return lines.join("\n");
}

export async function test(args) {
  const { json, target } = parsed(args);
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < OLDEST[0] || (major === OLDEST[0] && minor < OLDEST[1]))
    throw new CannotRun(`devlyn-plugin test needs Node ${OLDEST.join(".")} or later; this is ${process.versions.node}`);
  const found = await stat(target).catch((error) => {
    throw new CannotRun(error.code === "ENOENT" ? `No such folder or bundle: ${target}` : error.message);
  });
  const folder = found.isDirectory();
  const result = { schema: 1, ok: false, kit: KIT, id: null, version: null, sha256: null, gives: [], phases: [], tests: null, untested: [] };
  const { bundle, bytes, phase } = await packaged(target, folder);
  result.phases.push(phase);
  if (!phase.ok) return { text: report(result, json), code: 1 };
  Object.assign(result, { id: bundle.manifest.id, version: bundle.manifest.version, sha256: sha256(bytes), gives: gives(bundle.manifest) });
  const scratch = await mkdtemp(join(tmpdir(), "devlyn-plugin-test-")).catch((error) => {
    throw new CannotRun(`No scratch folder: ${error.message}`);
  });
  try {
    try {
      await writeFile(join(scratch, "package.devlyn-plugin"), bytes);
      await writeFiles(bundle, join(scratch, "files"));
    } catch (error) {
      throw new CannotRun(`The packed files could not be written to a scratch folder: ${error.message}`);
    }
    const scanned = scan(bundle);
    const { pageCount } = scanned;
    result.phases.push(
      scanned.files.length
        ? fail("files", "the packed files miss what they import", scanned.files)
        : pass("files", "written to a scratch folder; everything runs from there"),
      scanned.pages.length
        ? fail("pages", "a page breaks Devlyn's page rules (devlyn-plugin guide pages)", scanned.pages)
        : pass("pages", pageCount ? `${pageCount} checked without running: see ${pageCount === 1 ? "it" : "them"} in Devlyn` : "none"),
      await program(bundle, join(scratch, "files")),
    );
    let ran = new Set();
    if (folder) {
      const tested = await tests(target, scratch, bundle);
      result.phases.push(tested.phase);
      result.tests = tested.summary;
      ran = tested.ran;
    }
    result.untested = (bundle.manifest.contributes?.commands ?? []).map((command) => command.id).filter((id) => !ran.has(id));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  result.ok = result.phases.every((each) => each.ok);
  if (result.ok && folder) {
    const marker = join(target, ".devlyn", "tested.json");
    const { id, version, sha256: digest, gives: given } = result;
    try {
      await mkdir(join(target, ".devlyn"), { recursive: true });
      await atomicJson(marker, { schema: 1, kit: KIT, id, version, sha256: digest, gives: given, at: new Date().toISOString() });
    } catch (error) {
      throw new CannotRun(`Every phase passed, but ${marker} was not written: ${error.message}`);
    }
  }
  return { text: report(result, json), code: result.ok ? 0 : 1 };
}
