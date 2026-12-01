// Devlyn's side of a background program's channel (docs/program.md), as Devlyn's broker answers
// it: the same messages, bounds and refusal codes, line for line. One Broker is one running
// instance; its project, settings, data and posts are the use's, shared across a restart.
// test/worker-cases.json holds the exchanges Devlyn's broker and this one both replay.

/** Calls a program makes a second at most; past them, `too-fast`. */
export const RATE = 20;
/** What one call takes of the rate, and how far ahead of now calls may run: a second's worth. */
const SPACING = 1000 / RATE;
const BURST = SPACING * (RATE - 1);
/** The longest string id a call is answered by, in UTF-8 bytes. */
export const MAX_ID = 64;
/** A data key's and a value's bounds, and the installation's: keys, and its file as written. */
export const MAX_KEY = 128;
export const MAX_VALUE = 64 * 1024;
export const MAX_KEYS = 256;
export const MAX_FILE = 1024 * 1024;
/** A status item's live text, in UTF-16 units. */
const MAX_STATUS = 24;
// The wire's bounds, derived as Devlyn derives them: a `\uXXXX` escape is 6 bytes, and a
// message holds at most 512 around its parameters or result.
const ESCAPED = 6;
const ENVELOPE = 512;
/** The longest line a program sends: the largest `data.set` as written (394,498 bytes). */
export const IN_LINE = ESCAPED * MAX_VALUE + MAX_KEY * ESCAPED + 2 + ENVELOPE;
/** The longest line Devlyn sends, its newline included: 32 settings of 1,000 escaped units. */
const SETTINGS_WIRE = 32 * (64 + 4 + 1000 * ESCAPED + 2) + 2;
export const OUT_LINE = Math.max(SETTINGS_WIRE, MAX_VALUE) + ENVELOPE;

const CODES = {
  "invalid-request": [-32600, "invalid request"],
  "unknown-method": [-32601, "unknown method"],
  "invalid-params": [-32602, "invalid params"],
  "not-allowed": [-32001, "not-allowed"],
  "too-fast": [-32002, "too-fast"],
  "too-large": [-32003, "too-large"],
  unavailable: [-32004, "unavailable"],
};
const TONES = ["ok", "warn", "danger"];
const BLANK = /^[\p{White_Space}﻿]*$/u;
const CONTROL = /\p{Cc}/u;
const FORMAT = /\p{Cf}/u;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

/** A refusal: its name, and for `too-fast` how long to wait. */
const refuse = (name, retryAfterMs) => ({ refused: name, retryAfterMs });
function error({ refused, retryAfterMs }) {
  const [code, message] = CODES[refused];
  const data = retryAfterMs === undefined ? { code: refused } : { code: refused, retryAfterMs };
  return { code, message, data };
}
function answer(id, outcome) {
  return "refused" in outcome
    ? { jsonrpc: "2.0", id, error: error(outcome) }
    : { jsonrpc: "2.0", id, result: outcome.result };
}

/** Text Devlyn takes as a name or a status: 1–`max` UTF-16 units, no control or format character. */
export function bounded(text, max) {
  return !BLANK.test(text) && text.length <= max && !CONTROL.test(text) && !FORMAT.test(text);
}
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** Whether `value` is an object holding every `required` key and no key but those and `optional`. */
function fields(value, required, optional = []) {
  return (
    isObject(value) &&
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
  );
}
/** Whether a request's `id` can be answered: a number, or a string of at most 64 bytes. */
const usable = (id) => typeof id === "number" || (typeof id === "string" && Buffer.byteLength(id) <= MAX_ID);
/** Whether `id` is a whole number Devlyn reads as one of its own request ids. */
const whole = (id) => Number.isSafeInteger(id) && id >= 0;
/** How long `value` is, written as JSON. */
export const rendered = (value) => Buffer.byteLength(JSON.stringify(value));

/** The deepest nesting of arrays and objects Devlyn's JSON reader reads (serde_json's limit). */
const MAX_DEPTH = 127;
/**
 * Whether Devlyn's JSON reader reads `value` as JSON.parse did: it refuses a lone surrogate in a
 * string or a key, a number past a double's range, and nesting past MAX_DEPTH.
 */
function readable(value) {
  for (const pending = [[value, 0]]; pending.length; ) {
    const [each, depth] = pending.pop();
    if (typeof each === "string") {
      if (LONE_SURROGATE.test(each)) return false;
    } else if (typeof each === "number") {
      if (!Number.isFinite(each)) return false;
    } else if (each !== null && typeof each === "object") {
      if (depth === MAX_DEPTH) return false;
      for (const [key, inner] of Object.entries(each)) pending.push([key, depth], [inner, depth + 1]);
    }
  }
  return true;
}
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** A line as a message: a JSON object Devlyn reads, else undefined (a stray print). */
function parse(bytes) {
  let value;
  try {
    value = JSON.parse(utf8.decode(bytes));
  } catch {
    // Not UTF-8, or not JSON: a stray print, as Devlyn keeps it.
    return undefined;
  }
  return isObject(value) && readable(value) ? value : undefined;
}

/** A program's rate: the time its calls have used up to, in milliseconds. */
class Rate {
  #due = null;
  /** One call at `now`: null when taken, else how long until one is, in whole milliseconds. */
  take(now) {
    const due = Math.max(this.#due ?? now, now);
    const ahead = due - now;
    if (ahead > BURST) return Math.ceil(Math.floor((ahead - BURST) * 1000) / 1000);
    this.#due = due + SPACING;
    return null;
  }
}

/**
 * Whether `data` (a Map) is what an installation may keep: keys and values within their bounds,
 * at most 256 keys and 1 MiB written.
 */
export function admissible(data) {
  return (
    data.size <= MAX_KEYS &&
    [...data].every(([key, value]) => bounded(key, MAX_KEY) && value !== null && rendered(value) <= MAX_VALUE) &&
    rendered({ schemaVersion: 1, values: Object.fromEntries(data) }) <= MAX_FILE
  );
}

/** What a pending request of Devlyn's hears when its instance ends. */
export const STOPPED = Symbol("stopped");

export class Broker {
  #rate = new Rate();
  #next = 0;
  /** Devlyn's requests in hand by id: `command.run`, taken by id alone, and `view.request`. */
  #commands = new Map();
  #asks = new Map();
  /** The line being read: its pieces, its length, and whether it is past the bound. */
  #pieces = [];
  #length = 0;
  #past = false;
  /** Whether this is still the use's running instance: an ended one's calls are `not-allowed`. */
  #current = true;

  /**
   * @param {object} use `manifest`; `project` `{ name, folder }`; `values`, the settings' values;
   *   `data`, a Map; `posts`, the list each valid `view.post` joins.
   */
  constructor(use) {
    this.use = use;
    /** Each declared status item's live text `{ text, tone }`, or null for its declared text. */
    this.live = new Map();
    /** Each refused call: its method where one was named, and the refusal's name. */
    this.refused = [];
  }

  /** The answers and stray prints of the program's output `chunk`, read at `now`, in order. */
  receive(chunk, now) {
    const said = [];
    for (let start = 0; start <= chunk.length; ) {
      const end = chunk.indexOf(10, start);
      const piece = chunk.subarray(start, end === -1 ? chunk.length : end);
      this.#length += piece.length;
      if (this.#length > IN_LINE) this.#past = true;
      else this.#pieces.push(piece);
      if (end === -1) break;
      said.push(...this.#line(now));
      start = end + 1;
    }
    return said;
  }

  /** What the end of the program's output says: its last line, if one was left unended. */
  end(now) {
    return this.#length > 0 || this.#past ? this.#line(now) : [];
  }

  #line(now) {
    const bytes = Buffer.concat(this.#pieces);
    const past = this.#past;
    this.#pieces = [];
    this.#length = 0;
    this.#past = false;
    if (past) {
      // Read to its end first, then answered with no id: Devlyn does not read a line that long.
      this.refused.push({ method: null, name: "too-large" });
      return [{ write: answer(null, refuse("too-large")) }];
    }
    return this.handle(bytes, now);
  }

  /** One whole line (no newline) at `now`: its answer to write, or its stray print, or nothing. */
  handle(bytes, now) {
    const message = parse(bytes);
    const stray = () => [{ stray: new TextDecoder().decode(bytes).replace(/\r$/, "") }];
    if (message === undefined) return stray();
    const [named, called] = [Object.hasOwn(message, "id"), Object.hasOwn(message, "method")];
    if (!named && !called) return stray();
    const wait = this.#rate.take(now);
    const fast = wait === null ? null : refuse("too-fast", wait);
    if (named && called) {
      const id = usable(message.id) ? message.id : null;
      const outcome = fast ?? (id === null ? refuse("invalid-request") : this.#call(message));
      if ("refused" in outcome)
        this.refused.push({ method: typeof message.method === "string" ? message.method : null, name: outcome.refused });
      return [{ write: answer(id, outcome) }];
    }
    // A response to a `command.run` in hand is taken by its id, whatever the rate.
    const taken = named && whole(message.id) && this.#commands.has(message.id);
    if (taken) {
      this.#commands.get(message.id)(message);
      this.#commands.delete(message.id);
    } else if (fast === null) this.#heard(message);
    return [];
  }

  /** A notice, or a response to a `view.request`: what is well formed is taken, the rest dropped. */
  #heard(message) {
    if (message.jsonrpc !== "2.0") return;
    if (Object.hasOwn(message, "method")) {
      if (!fields(message, ["jsonrpc", "method"], ["params"]) || typeof message.method !== "string") return;
      const params = message.params ?? null;
      // Delivered only while this is the use's running instance, as Devlyn admits it.
      if (message.method === "view.post" && fields(params, ["params"]) && this.#current) this.use.posts.push(params.params);
      return;
    }
    const asked = whole(message.id) ? this.#asks.get(message.id) : undefined;
    const [result, failed] = [Object.hasOwn(message, "result"), Object.hasOwn(message, "error")];
    if (!asked || Object.keys(message).length !== 3 || result === failed) return;
    this.#asks.delete(message.id);
    asked(result ? { result: message.result } : { error: message.error });
  }

  /** The method table: no parameter names another use. */
  #call(message) {
    if (
      !fields(message, ["jsonrpc", "id", "method"], ["params"]) ||
      typeof message.jsonrpc !== "string" ||
      typeof message.method !== "string" ||
      message.jsonrpc !== "2.0"
    )
      return refuse("invalid-request");
    const params = message.params ?? {};
    const { project, values, data } = this.use;
    switch (message.method) {
      // Each is judged in Devlyn's order: its parameters, then whether the use is still live.
      case "project.get":
        if (!fields(params, [])) return refuse("invalid-params");
        return this.#refusal() ?? { result: { name: project.name, folder: project.folder } };
      case "settings.get":
        if (!fields(params, [])) return refuse("invalid-params");
        return this.#refusal() ?? { result: { values: { ...values } } };
      case "status.set":
        return this.#status(params);
      case "data.get":
        if (!fields(params, ["key"]) || typeof params.key !== "string" || !bounded(params.key, MAX_KEY))
          return refuse("invalid-params");
        return this.#refusal() ?? { result: { value: structuredClone(data.get(params.key) ?? null) } };
      case "data.set":
        if (!fields(params, ["key", "value"]) || typeof params.key !== "string" || !bounded(params.key, MAX_KEY))
          return refuse("invalid-params");
        return this.#refusal() ?? this.#set(params.key, params.value);
      default:
        return refuse("unknown-method");
    }
  }

  /** `status.set`: a declared item's live text and tone, or `text: null` for its declared text. */
  #status(params) {
    if (!fields(params, ["id", "text"], ["tone"]) || typeof params.id !== "string") return refuse("invalid-params");
    const tone = params.tone ?? null;
    if (tone !== null && !TONES.includes(tone)) return refuse("invalid-params");
    const { text } = params;
    const valid = text === null ? tone === null : typeof text === "string" && bounded(text, MAX_STATUS);
    if (!valid) return refuse("invalid-params");
    const refused = this.#refusal();
    if (refused) return refused;
    const items = this.use.manifest.contributes?.statusItems ?? [];
    if (!items.some((item) => item.id === params.id)) return refuse("invalid-params");
    this.live.set(params.id, text === null ? null : { text, ...(tone === null ? {} : { tone }) });
    return { result: null };
  }

  /** `not-allowed` once this instance has ended, else nothing. */
  #refusal() {
    return this.#current ? null : refuse("not-allowed");
  }

  /** `data.set`: `value` kept under `key`, or the key deleted for null, within every bound. */
  #set(key, value) {
    const { data } = this.use;
    if (value !== null && rendered(value) > MAX_VALUE) return refuse("too-large");
    const next = new Map(data);
    if (value === null) {
      if (!next.delete(key)) return { result: null };
    } else next.set(key, structuredClone(value));
    if (next.size > MAX_KEYS || rendered({ schemaVersion: 1, values: Object.fromEntries(next) }) > MAX_FILE)
      return refuse("too-large");
    data.clear();
    for (const [name, kept] of next) data.set(name, kept);
    return { result: null };
  }

  /**
   * Devlyn's request `method` with `params` (`command.run` or `view.request`): its line, and what
   * the program answers — its response, or STOPPED when this instance ends first.
   */
  request(method, params) {
    const id = ++this.#next;
    const waiting = method === "command.run" ? this.#commands : this.#asks;
    const answered = new Promise((resolve) => waiting.set(id, resolve));
    return { id, line: { jsonrpc: "2.0", id, method, params }, answered };
  }

  /** Request `id` let go (its deadline passed): a late answer is dropped. */
  forget(id) {
    this.#commands.delete(id);
    this.#asks.delete(id);
  }

  /** The instance ended: no call of it is admitted from here, and each request in hand hears STOPPED. */
  close() {
    this.#current = false;
    for (const waiting of [this.#commands, this.#asks]) {
      for (const resolve of waiting.values()) resolve(STOPPED);
      waiting.clear();
    }
  }
}
