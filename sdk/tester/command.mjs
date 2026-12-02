// `devlyn-plugin test [folder|bundle] [--json]`: the packed extension through five phases —
// package, files, pages, program, tests — each program run from an extraction of the packed
// bytes. Exit 0 when every phase passed and, for a folder, a finished test asserted; 1 when the
// extension failed; 2 when the run could not complete or be recorded. On 0 for a folder,
// <folder>/.devlyn/tested.json records what passed, which Devlyn watches.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { sha256 } from "../index.mjs";
import { packFolder, readBounded, readPackage, redacted, scanKeys } from "../pack.mjs";
import { Extension, writeFiles } from "./host.mjs";
import { scan } from "./scan.mjs";
import { endTree, killTree, onInterrupt, spawnTree } from "./trees.mjs";

const KIT = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version;
/** The program phase's startup check: how long the program runs before its input ends. */
const HOLD = 1000;
/** How long one test may take: a press or a page's request waits 30 s at most. */
const TEST_TIMEOUT = 120000;
/** How long the whole tests phase may take. */
const RUN_DEADLINE = 10 * 60 * 1000;
/** Whether this Node runs the tests phase: module hooks and --test-timeout, which 21 gained in 21.2. */
function supported([major, minor]) {
  return major > 21 || (major === 21 && minor >= 2) || (major === 20 && minor >= 11);
}
/**
 * The refusals that say the program is wrong, not that Devlyn could not answer. `too-fast` is not
 * one: a program may wait retryAfterMs and try again, which its tests judge.
 */
const AUTHOR_ERRORS = ["invalid-request", "unknown-method", "invalid-params", "too-large"];
const USAGE = "devlyn-plugin test [folder-or-bundle] [--json]";
/** How the system says it could not read or write, which is the runner's failure, not the extension's. */
const RUNNER_IO = ["EACCES", "EPERM", "EIO", "EMFILE", "ENFILE", "ENOMEM", "ENOSPC", "EBUSY", "EAGAIN"];

/** A run that could not complete or be recorded: exit 2. */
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
    ...(contributes.tools ?? []).map((tool) => {
      const given = keys(tool.secrets ?? []).map((key) => `${key.label} (${key.id})`);
      return `Tools for agents: ${tool.title} (runs ${run(tool.run)}${given.length ? `; uses the key${given.length > 1 ? "s" : ""} ${given.join(", ")}` : ""})`;
    }),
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

/**
 * The program phase: `main` started on the test host, held for a startup check, then ended as
 * Devlyn ends it. How it ended is read after its end, with its Output read to the end: a program
 * that fails later, at a command or a timer, needs a test that reaches it.
 */
async function program(bundle, files) {
  const main = bundle.manifest.main ?? undefined;
  if (main === undefined) return pass("program", "none");
  // A system error (it has a code: a scratch project not made, a spawn refused, a folder not
  // removed, a tree that would not end) is the runner's; the rest is how the program behaved.
  const runner = (error) => new CannotRun(`The run could not be completed: ${error.message}`);
  let host;
  try {
    host = await Extension.start(bundle, files);
  } catch (error) {
    if (error.code !== undefined) throw runner(error);
    return fail("program", `${main} did not start`, [error.message]);
  }
  // A program the system would not start is stopped at once: stop() removes its scratch project,
  // and gives the system's error, with its code.
  if (!host.exited?.failure) await delay(HOLD);
  const early = host.exited;
  const problems = [];
  try {
    await host.stop();
  } catch (error) {
    if (error.code !== undefined) throw runner(error);
    problems.push(...error.message.split("\n"));
  }
  for (const { method, name } of host.refused.filter((each) => AUTHOR_ERRORS.includes(each.name)))
    problems.push(`Devlyn refused ${method ?? "a line"}: ${name} (devlyn-plugin guide program)`);
  if (early) return fail("program", `${main} ended during its startup check`, problems);
  if (problems.length) return fail("program", `${main} passed its startup check, but`, problems);
  return pass("program", `${main} passed its ${HOLD / 1000} s startup check and ended with its input`);
}

/** The entries of a run's record. */
const entries = (written) => written.split("\n").filter(Boolean).map((line) => JSON.parse(line));
/** The trees a run's record (its entries) names as started by a test and not ended by it. */
function unended(recorded) {
  const ended = new Set(recorded.filter((entry) => Object.hasOwn(entry, "ended")).map((entry) => entry.ended));
  return recorded.filter((entry) => Object.hasOwn(entry, "tree") && !ended.has(entry.tree)).map((entry) => entry.tree);
}

/** `path`'s lstat, or null when nothing is there. */
async function found(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** What a test's copy of the folder leaves out: Devlyn's marker and history; installed packages are linked. */
const UNCOPIED = [".devlyn", ".git", "node_modules"];

/**
 * `folder` copied to `copy` for its tests to run in, so a write or a teardown of theirs never
 * touches the owner's folder. Links are copied as written, so one within the folder stays within
 * the copy; node_modules, when there is one, is linked rather than copied.
 */
async function copied(folder, copy) {
  await cp(folder, copy, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (path) => !UNCOPIED.includes(relative(folder, path).split(sep)[0]),
  });
  const modules = join(folder, "node_modules");
  if (await found(modules)) await symlink(modules, join(copy, "node_modules"), "junction");
}

/**
 * The tests phase: test/*.test.mjs under `node --test`, run in a scratch copy of the folder. Each
 * extension they start runs from its own extraction of the package (DEVLYN_PLUGIN_PACKED).
 */
async function tests(folder, scratch) {
  const source = join(folder, "test");
  const names = (await found(source))?.isDirectory() ? (await readdir(source)).filter((name) => name.endsWith(".test.mjs")).sort() : [];
  const summary = { passed: 0, failed: 0, assertions: 0, failures: [] };
  if (names.length === 0)
    return { phase: fail("tests", "no test: write test/<name>.test.mjs with devlyn-plugin/test (devlyn-plugin guide)"), summary, ran: new Set() };
  const copy = join(scratch, "folder");
  await copied(folder, copy);
  const record = join(scratch, "record.jsonl");
  await writeFile(record, "");
  // A run from inside another test run would otherwise speak that runner's protocol, not report.
  const { NODE_TEST_CONTEXT, ...inherited } = process.env;
  const child = spawnTree(
    process.execPath,
    [
      "--import", new URL("./register.mjs", import.meta.url).href,
      "--test", `--test-timeout=${TEST_TIMEOUT}`,
      "--test-reporter", new URL("./reporter.mjs", import.meta.url).href,
      ...names.map((name) => join("test", name)),
    ],
    {
      cwd: copy,
      env: { ...inherited, DEVLYN_PLUGIN_PACKED: scratch, DEVLYN_PLUGIN_RECORD: record },
      stdio: ["ignore", "pipe", "pipe"],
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
  // Interrupted, the run ends what its tests recorded as a finished run does (the runner's own tree
  // ends with this process's trees). Released however the run ends, before its scratch goes.
  const release = onInterrupt(() => {
    for (const pid of unended(entries(readFileSync(record, "utf8")))) killTree(pid);
  });
  let late = false;
  let code;
  let records;
  try {
    const deadline = setTimeout(() => {
      late = true;
      killTree(child.pid);
    }, RUN_DEADLINE);
    code = await new Promise((resolve, reject) => {
      child.once("error", (error) => reject(new CannotRun(`node --test could not start: ${error.message}`)));
      child.once("close", resolve);
    }).finally(() => clearTimeout(deadline));
    // Every process of the run ends before test returns: the runner's own tree, and each tree a
    // test started and did not end itself (a test killed at its deadline cannot).
    records = entries(await readFile(record, "utf8"));
    try {
      for (const pid of [child.pid, ...unended(records)]) await endTree(pid);
    } catch (error) {
      throw new CannotRun(`The run could not be completed: ${error.message}`);
    }
  } finally {
    release();
  }
  const said = [];
  for (const event of events) {
    if (event.type === "test:stderr") said.push(...event.text.split("\n").filter(Boolean));
    else if (event.type === "test:pass" && !event.skipped) summary.passed++;
    else if (event.type === "test:fail") {
      summary.failed++;
      // A file that failed as a whole says why on its stderr.
      const whole = event.name === event.file || event.failure === "test failed";
      const message = whole && said.length ? said.slice(-12).join("\n") : event.failure;
      // A file that failed as a whole is named by its path; the helper's own hook by what it did.
      const path = event.name === event.file ? relative(copy, event.file) : null;
      const name = path === null ? event.name : path.startsWith("..") ? "devlyn-plugin/test, stopping each extension still running" : path;
      summary.failures.push({ name, message });
    }
  }
  // What the run recorded: each command the program answered, and each test body that ended.
  const ran = new Set();
  let asserted = 0;
  for (const entry of records) {
    if (Object.hasOwn(entry, "ran")) ran.add(entry.ran);
    else if (Object.hasOwn(entry, "test") && !entry.skipped) {
      summary.assertions += entry.assertions;
      if (entry.assertions > 0) asserted++;
    }
  }
  if (late)
    summary.failures.push({ name: "node --test", message: `the tests did not finish within ${RUN_DEADLINE / 60000} minutes` });
  else if (code !== 0 && summary.failed === 0)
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
      const { bundle, bytes, files } = await packFolder(target);
      return { bundle, bytes, files, phase: pass("package", described(bundle)) };
    }
    const bytes = await readBounded(target);
    const bundle = readPackage(bytes);
    scanKeys(bundle);
    return { bundle, bytes, phase: pass("package", described(bundle)) };
  } catch (error) {
    // The system failing to read is the runner's; a file missing or refused is the extension's.
    if (RUNNER_IO.includes(error.code))
      throw new CannotRun(`The run could not be completed: the package could not be read (${redacted(error.message)})`);
    return { phase: fail("package", redacted(error.message)) };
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
  if (!supported(process.versions.node.split(".").map(Number)))
    throw new CannotRun(`devlyn-plugin test needs Node 20.11 or later, and 21.2 or later on 21; this is ${process.versions.node}`);
  const given = await stat(target).catch((error) => {
    throw new CannotRun(error.code === "ENOENT" ? `No such folder or bundle: ${target}` : error.message);
  });
  const folder = given.isDirectory();
  // Absolute from here on: the test's copy links its node_modules by this path, and `.` would
  // make the link point at itself.
  const root = resolve(target);
  const result = { schema: 1, ok: false, kit: KIT, id: null, version: null, sha256: null, gives: [], phases: [], tests: null, untested: [] };
  const { bundle, bytes, files, phase } = await packaged(root, folder);
  result.phases.push(phase);
  if (!phase.ok) return { text: report(result, json), code: 1 };
  Object.assign(result, { id: bundle.manifest.id, version: bundle.manifest.version, sha256: sha256(bytes), gives: gives(bundle.manifest) });
  const scratch = await mkdtemp(join(tmpdir(), "devlyn-plugin-test-")).catch((error) => {
    throw new CannotRun(`The run could not be completed: no scratch folder (${error.message})`);
  });
  try {
    await phases(result, bundle, bytes, scratch, folder ? root : null);
  } catch (error) {
    // An extension's failure is a phase's result; what is thrown is the runner's own.
    throw error instanceof CannotRun ? error : new CannotRun(`The run could not be completed: ${error.message}`);
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch((error) => {
      throw new CannotRun(`The run could not be completed: its scratch folder was not removed (${error.message})`);
    });
  }
  result.ok = result.phases.every((each) => each.ok);
  if (result.ok && folder) await mark(root, result, files);
  return { text: report(result, json), code: result.ok ? 0 : 1 };
}

/** The phases after package, on the packed files written under `scratch`; tests for a `folder`. */
async function phases(result, bundle, bytes, scratch, folder) {
  await writeFile(join(scratch, "package.devlyn-plugin"), bytes);
  await writeFiles(bundle, join(scratch, "files"));
  const scanned = scan(bundle);
  const { pageCount } = scanned;
  result.phases.push(
    scanned.files.length
      ? fail("files", "the packed files miss what they import", scanned.files)
      : pass("files", "extracted to a scratch folder, which the program runs from"),
    scanned.pages.length
      ? fail("pages", "a page breaks Devlyn's page rules (devlyn-plugin guide pages)", scanned.pages)
      : pass("pages", pageCount ? `${pageCount} checked without running: see ${pageCount === 1 ? "it" : "them"} in Devlyn` : "none"),
    await program(bundle, join(scratch, "files")),
  );
  let ran = new Set();
  if (folder !== null) {
    const tested = await tests(folder, scratch);
    result.phases.push(tested.phase);
    result.tests = tested.summary;
    ran = tested.ran;
  }
  result.untested = (bundle.manifest.contributes?.commands ?? []).map((command) => command.id).filter((id) => !ran.has(id));
}

/**
 * The pass recorded in `folder`'s .devlyn/tested.json, which Devlyn watches: with `files`, the
 * SHA-256 of each file the pack read, by its path, as the run read them, so Devlyn applies the
 * revision only while the folder still holds those bytes. .devlyn must be a folder of its own:
 * a link or a junction there is refused, never followed.
 */
async function mark(folder, result, files) {
  const own = join(folder, ".devlyn");
  const marker = join(own, "tested.json");
  const { id, version, sha256: digest, gives: given } = result;
  try {
    const there = await found(own);
    if (there === null) await mkdir(own);
    else if (!there.isDirectory()) throw new Error(`${own} is a link or a file, not a folder of its own`);
    await atomicJson(marker, { schema: 1, kit: KIT, id, version, sha256: digest, gives: given, files, at: new Date().toISOString() });
  } catch (error) {
    throw new CannotRun(`Every phase passed, but the run could not be recorded: ${marker} was not written (${error.message})`);
  }
}
