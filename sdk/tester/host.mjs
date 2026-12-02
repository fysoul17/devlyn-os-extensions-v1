// The test host: a packed extension's background program run as Devlyn runs it — `node <main>`
// in the project's folder, with Devlyn's environment and the program's keys — and answered by
// the broker's stand-in. Devlyn's own acts (a press, a page's request, a setting the owner
// changes) are its methods. A test reaches it through `devlyn-plugin/test` (extension.mjs).
import { appendFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { settingAccepts } from "../points.mjs";
import { admissible, Broker, OUT_LINE, STOPPED } from "./broker.mjs";
import { endTree, spawnTree } from "./trees.mjs";

/** How long a program has to end once its input ends, as Devlyn gives it. */
export const GRACE = 3000;
/** How long a press and a page's request wait for the program's answer, as in Devlyn. */
export const COMMAND_WAIT = 30000;
export const ASK_WAIT = 30000;
/** The most requests a page has in flight to its program; past them, `too-fast`. */
export const IN_FLIGHT = 4;
/**
 * When an act is settled: the program quiet this long, waiting at most SETTLE (FIRST for a start).
 * On a loaded system a program answers later, and this process's own timers run late by as much:
 * each millisecond a 20 ms wait overran adds LOADED milliseconds to the quiet it waits for.
 */
const QUIET = 100;
const LOADED = 4;
const FIRST = 2000;
const SETTLE = 5000;
/** The most Output lines kept: the latest. */
const MAX_OUTPUT = 10000;
/** The variables a program is given from this environment, as Devlyn passes them (spec A9.4). */
const PASSED =
  process.platform === "win32"
    ? ["PATH", "PATHEXT", "SystemRoot", "SystemDrive", "windir", "COMSPEC", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
       "USERNAME", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "TEMP", "TMP",
       "DEVLYN_SESSION"]
    : ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TZ", "TMPDIR", "DEVLYN_SESSION"];

/** `bundle`'s files written under `folder`, each at its packaged path. */
export async function writeFiles(bundle, folder) {
  for (const { path, content } of bundle.files) {
    const to = join(folder, ...path.split("/"));
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, content, { flag: "wx" });
  }
}

/** The last `count` lines of `output` that say something: no stack frame, no Node version line. */
export function tail(output, count) {
  return output
    .split("\n")
    .filter((line) => line.trim() && !/^\s+at /.test(line) && !/^Node\.js v/.test(line))
    .slice(-count);
}

/** A refused act of Devlyn's: `outcome` names it as Devlyn's palette or page does. */
function refusal(outcome, message) {
  return Object.assign(new Error(message), { outcome });
}

/** The environment a program with `keys` (id → value) is given: Devlyn's names, then its keys. */
function environment(keys) {
  const listed = (name) =>
    PASSED.some((passed) => (process.platform === "win32" ? passed.toLowerCase() === name.toLowerCase() : passed === name));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => listed(name)));
  for (const [id, key] of Object.entries(keys)) env[`DEVLYN_SECRET_${id.toUpperCase().replaceAll("-", "_")}`] = key;
  return env;
}

/** `promise`'s value, or `late` when `ms` pass first. */
async function within(promise, ms, late) {
  const timer = new AbortController();
  try {
    return await Promise.race([promise, delay(ms, late, { signal: timer.signal })]);
  } finally {
    timer.abort();
  }
}

/** A use's effective settings: each declared default, then `given`, each one a value Devlyn takes. */
function settingValues(settings, given = {}) {
  const values = Object.fromEntries(settings.map((setting) => [setting.id, setting.default]));
  for (const [id, value] of Object.entries(given)) {
    const setting = settings.find((each) => each.id === id);
    if (!setting) throw new Error(`No setting ${JSON.stringify(id)}: the manifest declares ${settings.map((each) => each.id).join(", ") || "none"}`);
    if (!settingAccepts(setting, value)) throw new Error(`Setting ${id} does not take ${JSON.stringify(value)}`);
    values[id] = value;
  }
  return values;
}

export class Extension {
  #use;
  #keys;
  #contents;
  #record;
  #files;
  #owned;
  #child = null;
  #broker = null;
  #exited = null;
  #ended = null;
  #drained = null;
  #heard = null;
  /** Whether the running instance has closed its output: it is ending, its exit to come. */
  #closing = false;
  /** When the running instance was started, and how long it took to say its first word. */
  #begun = 0;
  #startup = null;
  #inFlight = 0;
  #output = [];
  #closed = false;

  /**
   * `bundle`'s program, its files written under `files`, started on a scratch project with empty
   * data, declared defaults and the key `test-<id>` for each secret, unless `options` says
   * otherwise: `{ project, settings, data, secrets }`. `owned` lists the folders it removes at
   * its stop. `record`, when set, is the file each command the program answered is appended to.
   */
  static async start(bundle, files, options = {}, owned = [], record = undefined) {
    const extension = new Extension(bundle, files, options, owned, record);
    try {
      extension.#use.project = await extension.#project(options.project);
      await extension.#start();
    } catch (error) {
      await extension.stop().catch((stopped) => error.message += `\n${stopped.message}`);
      throw error;
    }
    return extension;
  }

  constructor(bundle, files, options, owned, record) {
    const manifest = bundle.manifest;
    const contributes = manifest.contributes ?? {};
    const data = new Map(Object.entries(options.data ?? {}));
    if (!admissible(data)) throw new Error("data: each key 1–128 characters, each value JSON of at most 64 KiB, at most 256 keys and 1 MiB in all");
    const secrets = { ...options.secrets };
    this.manifest = manifest;
    this.#files = files;
    this.#owned = owned;
    this.#record = record;
    this.#keys = Object.fromEntries((manifest.mainSecrets ?? []).map((id) => [id, secrets[id] ?? `test-${id}`]));
    this.#use = { manifest, project: null, values: settingValues(contributes.settings ?? [], options.settings), data, posts: [] };
    this.#contents = new Map(bundle.files.map((file) => [file.path, file.content]));
  }

  async #project(folder) {
    if (folder !== undefined) return { name: basename(folder), folder };
    const made = await mkdtemp(join(tmpdir(), "devlyn-project-"));
    this.#owned.push(made);
    return { name: "Test project", folder: made };
  }

  /** Starts the program, if there is one, and waits until it has settled. */
  async #start() {
    if (this.#closed) throw new Error("This extension was stopped: start a new one with extension()");
    const main = this.manifest.main ?? undefined;
    if (main === undefined) return;
    const broker = new Broker(this.#use);
    const child = spawnTree(process.execPath, [join(this.#files, ...main.split("/"))], {
      cwd: this.#use.project.folder,
      env: environment(this.#keys),
      stdio: "pipe",
    });
    [this.#child, this.#broker, this.#exited, this.#heard, this.#closing] = [child, broker, null, null, false];
    [this.#begun, this.#startup] = [performance.now(), null];
    const begun = performance.now();
    this.#ended = new Promise((resolve) => {
      const ended = (code, signal, failure) => {
        if (this.#exited) return;
        this.#exited = { code, signal, after: Math.round(performance.now() - begun), failure };
        broker.close();
        resolve();
      };
      child.once("exit", (code, signal) => ended(code, signal));
      child.once("error", (failure) => ended(null, null, failure));
    });
    // Its streams closed: every line it wrote has been read.
    this.#drained = new Promise((resolve) => {
      child.once("close", resolve);
      child.once("error", resolve);
    });
    child.stdout.on("data", (chunk) => this.#take(child, broker.receive(chunk, performance.now())));
    child.stdout.once("end", () => {
      if (child === this.#child) this.#closing = true;
      this.#take(child, broker.end(performance.now()));
    });
    let partial = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (text) => {
      this.#hear();
      const lines = (partial + text).split("\n");
      partial = lines.pop();
      for (const line of lines) this.#print(line.replace(/\r$/, ""));
    });
    child.stderr.once("end", () => partial && this.#print(partial));
    // Writing to a program that has ended fails; the end itself is what the test reads.
    child.stdin.on("error", (failure) => {
      if (failure.code !== "EPIPE" && failure.code !== "EOF") this.#print(`[devlyn-plugin test] the program's input failed: ${failure.message}`);
    });
    await this.#settle(true);
  }

  #print(line) {
    this.#output.push(line);
    if (this.#output.length > MAX_OUTPUT) this.#output.shift();
  }

  /** The running instance was heard now. */
  #hear() {
    this.#heard = performance.now();
    this.#startup ??= this.#heard - this.#begun;
  }

  /** What `child`'s broker said: its answers written back to that instance, its strays kept. */
  #take(child, said) {
    this.#hear();
    for (const each of said) {
      if ("stray" in each) this.#print(each.stray);
      else this.#send(child, each.write);
    }
  }

  #send(child, message) {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  /**
   * Until the program has been quiet a moment, or has ended; a start waits for its first word. The
   * moment grows with the load the program runs under: it is at least as long as this run of the
   * program took to say its first word (on a loaded system its first reactions come as slowly),
   * and grows with how late this process's own waits run. A program that has closed its output is
   * ending: its exit is waited for, not a quiet moment.
   */
  async #settle(start = false) {
    const begun = performance.now();
    let late = 0;
    for (;;) {
      const now = performance.now();
      if (this.#exited || now - begun >= SETTLE) return;
      // A program that has closed its output is ending: its exit follows, and is waited for.
      if (!this.#closing) {
        if (start && this.#heard === null) {
          if (now - begun >= FIRST) return;
        } else if (now - Math.max(this.#heard ?? begun, begun) >= Math.max(QUIET + LOADED * late, this.#startup ?? 0)) return;
      }
      await delay(20);
      late = Math.max(late, performance.now() - now - 20);
    }
  }

  /** How the program ended, if it has: `{ code, signal, after, failure }`. */
  get exited() {
    return this.#exited;
  }

  /** The calls Devlyn refused this program, each `{ method, name }`. */
  get refused() {
    return this.#broker?.refused ?? [];
  }

  #live() {
    if (!this.#child) throw refusal("worker-off", "This extension has no background program (main)");
    if (this.#exited) {
      throw refusal("worker-off", `The program is not running: it ${this.#how()}. Output:\n${tail(this.output, 8).join("\n")}`);
    }
  }

  /** Runs `command` as the owner's press does (`command.run`): its result, or its failure. */
  async run(command) {
    const declared = (this.manifest.contributes?.commands ?? []).map((each) => each.id);
    if (!declared.includes(command))
      throw new Error(`No command ${JSON.stringify(command)}: contributes.commands declares ${declared.join(", ") || "none"}`);
    this.#live();
    const { id, line, answered } = this.#broker.request("command.run", { id: command });
    this.#send(this.#child, line);
    const response = await within(answered, COMMAND_WAIT, null);
    if (response === null) {
      this.#broker.forget(id);
      throw refusal("timed-out", `${command}: the program did not answer within ${COMMAND_WAIT / 1000} s`);
    }
    if (response === STOPPED) throw refusal("stopped", `${command}: the program stopped before it answered`);
    // The program answered it: the command ran, whatever its outcome.
    if (this.#record) appendFileSync(this.#record, `${JSON.stringify({ ran: command })}\n`);
    if (!Object.hasOwn(response, "result")) {
      const said = typeof response.error?.message === "string" ? response.error.message : "it answered with no result";
      throw refusal("failed", `${command} failed: ${said}`);
    }
    await this.#settle();
    return response.result;
  }

  /** Asks the program as a page does (`{ type: "worker", params }`): its result, or why not. */
  async ask(params) {
    if (JSON.stringify(params) === undefined) throw new TypeError("ask takes a JSON value");
    this.#live();
    if (this.#inFlight >= IN_FLIGHT) throw refusal("too-fast", `A page has at most ${IN_FLIGHT} requests in flight`);
    const { id, line, answered } = this.#broker.request("view.request", { params });
    if (Buffer.byteLength(JSON.stringify(line)) + 1 > OUT_LINE) {
      this.#broker.forget(id);
      throw refusal("too-large", `The request is past Devlyn's bound of ${OUT_LINE} bytes`);
    }
    this.#send(this.#child, line);
    this.#inFlight++;
    let response;
    try {
      response = await within(answered, ASK_WAIT, null);
    } finally {
      this.#inFlight--;
    }
    if (response === null) {
      this.#broker.forget(id);
      throw refusal("timed-out", `The program did not answer within ${ASK_WAIT / 1000} s`);
    }
    if (response === STOPPED) throw refusal("stopped", "The program stopped before it answered");
    if ("error" in response) throw refusal("failed", `The program answered an error: ${JSON.stringify(response.error)}`);
    await this.#settle();
    return response.result;
  }

  /** Sets `setting` to `value` as the owner does: the program hears `settings.changed`. */
  async set(setting, value) {
    const settings = this.manifest.contributes?.settings ?? [];
    const values = settingValues(settings, { ...this.#use.values, [setting]: value });
    if (values[setting] === this.#use.values[setting]) return;
    this.#use.values = values;
    if (!this.#child || this.#exited) return;
    this.#send(this.#child, { jsonrpc: "2.0", method: "settings.changed", params: { values } });
    await this.#settle();
  }

  /** A status item as Devlyn shows it now: `{ text, tone }`, its declared text when none is live. */
  status(id) {
    const items = this.manifest.contributes?.statusItems ?? [];
    const item = items.find((each) => each.id === id);
    if (!item) throw new Error(`No status item ${JSON.stringify(id)}: the manifest declares ${items.map((each) => each.id).join(", ") || "none"}`);
    const live = this.#child && !this.#exited ? this.#broker.live.get(id) : undefined;
    return live ? { ...live } : { text: item.text };
  }

  /**
   * Until `check()` holds: what the program does on its own time — its start, a timer, a retry —
   * can come after an act has settled. Asked every 20 ms; rejects after `ms` with the program's
   * Output.
   */
  async until(check, ms = 10000) {
    for (const end = performance.now() + ms; !(await check()); await delay(20))
      if (performance.now() > end)
        throw new Error(`Not so within ${ms / 1000} s: ${check}. Output:\n${tail(this.output, 8).join("\n")}`);
  }

  /** The value the use keeps under `key`, or null. */
  data(key) {
    return structuredClone(this.#use.data.get(key) ?? null);
  }

  /** The settings' values as the program is given them. */
  get settings() {
    return { ...this.#use.values };
  }

  /** Each `view.post` the program sent, its params, in order. */
  get posts() {
    return structuredClone(this.#use.posts);
  }

  /** The program's Output: its stderr, and each line on stdout that is not a message. */
  get output() {
    return this.#output.join("\n");
  }

  /** A packaged file's text. */
  file(path) {
    if (!this.#contents.has(path)) throw new Error(`${path} is not packaged: list it in plugin.files.json`);
    return this.#contents.get(path);
  }

  /** How the program ended, in words: `exited with code 1 after 120 ms`. */
  #how() {
    const { code, signal, after, failure } = this.#exited;
    if (failure) return `could not start: ${failure.message}`;
    return `${signal ? `was ended by ${signal}` : `exited with code ${code}`} after ${after} ms`;
  }

  /**
   * The program ended as Devlyn retires an instance: no call of it is admitted from here and each
   * request in hand hears that it stopped, then its input closes; GRACE to end, then killed. Its
   * whole process tree is ended with it. Ending with an error, or by a signal, or not ending, is
   * a failure, its Output read to the end.
   */
  async #end() {
    const child = this.#child;
    if (!child) return;
    const ran = !this.#exited;
    let lingered = false;
    if (ran) {
      this.#broker.close();
      child.stdin.end();
      lingered = (await within(this.#ended, GRACE, false)) === false;
    }
    // Whatever it started goes with it, as Devlyn's process guard or Job ends it.
    if (child.pid !== undefined) await endTree(child.pid);
    await this.#ended;
    await within(this.#drained, GRACE, false);
    if (lingered)
      throw new Error(`The program kept running ${GRACE / 1000} s after its input ended, so Devlyn would end it: end it when stdin closes.`);
    const { code, signal, failure } = this.#exited;
    if (code !== 0 || signal || failure) {
      const when = ran ? "after its input closed" : "before it was stopped";
      const error = new Error(`The program ${this.#how()}, ${when}. Output:\n${tail(this.output, 8).join("\n")}`);
      // A start the system refused keeps its code: the runner's failure, not the program's.
      throw failure?.code === undefined ? error : Object.assign(error, { code: failure.code });
    }
  }

  /** Stops the program and starts it again: the same data and settings, a new instance. */
  async restart() {
    await this.#end();
    await this.#start();
  }

  /** Stops the program, if it runs, and removes the scratch folders this extension made. */
  async stop() {
    if (this.#closed) return;
    this.#closed = true;
    try {
      await this.#end();
    } finally {
      await Promise.all(this.#owned.map((folder) => rm(folder, { recursive: true, force: true })));
    }
  }
}
