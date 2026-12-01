// What a test run of `devlyn-plugin test` counts: each assertion, for the test body it runs in.
// A body that ran to its end, not skipped, with at least one assertion, is what lets a run pass;
// an assertion at module scope or in a hook counts for no test. Each finished body is appended
// to the run's record (DEVLYN_PLUGIN_RECORD) as { test, assertions, skipped }.
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync } from "node:fs";

const record = process.env.DEVLYN_PLUGIN_RECORD;
/** The test body running now, as `{ name, assertions, skipped }`. */
const current = new AsyncLocalStorage();
/** The calls of node:assert and its strict form that assert. */
const CALLS = [
  "ok", "fail", "equal", "notEqual", "deepEqual", "notDeepEqual", "deepStrictEqual", "notDeepStrictEqual",
  "strictEqual", "notStrictEqual", "partialDeepStrictEqual", "throws", "doesNotThrow", "rejects",
  "doesNotReject", "ifError", "match", "doesNotMatch",
];
/** Registrars whose function argument is a test body. */
const BODIES = ["test", "it", "only", "skip", "todo"];

/** One assertion, counted for the test body it runs in; outside one it counts for none. */
function asserted() {
  const test = current.getStore();
  if (test) test.assertions++;
}

/**
 * `call`, each call counted. What it asserts and how its message reads stay Node's: the count is
 * taken as the engine looks up the call's trap, and the call itself is Reflect.apply's, a builtin,
 * so no frame of the kit's stands between the test and Node's assertion, which words a message
 * such as `assert(value)`'s from its caller's source.
 */
function counting(call) {
  return new Proxy(call, {
    get apply() {
      asserted();
      return Reflect.apply;
    },
  });
}

const counted = new WeakMap();
/**
 * node:assert or node:assert/strict as a test sees it: calling it, and each of its assertion
 * calls, counted. Node's own objects stay as they are, since its calls compare themselves with
 * them (`match` tells itself from `doesNotMatch` so).
 */
export function countedAssert(assert) {
  if (!counted.has(assert)) {
    const calls = new Map();
    counted.set(assert, new Proxy(assert, {
      // Calling it, as assert(value), asserts: counted as counting() counts.
      get apply() {
        asserted();
        return Reflect.apply;
      },
      get(target, name) {
        const value = Reflect.get(target, name);
        if (name === "strict") return countedAssert(value);
        if (typeof value !== "function" || !CALLS.includes(name)) return value;
        if (!calls.has(name)) calls.set(name, counting(value));
        return calls.get(name);
      },
    }));
  }
  return counted.get(assert);
}

/** The test context `t` of `test`: its own assertions counted, its skip and subtests followed. */
function follow(t, test) {
  if (t === null || typeof t !== "object") return;
  const own = (name, value) => Object.defineProperty(t, name, { value, configurable: true, writable: true });
  for (const name of ["skip", "todo"]) {
    const real = t[name];
    if (typeof real === "function")
      own(name, (...args) => {
        test.skipped = true;
        return Reflect.apply(real, t, args);
      });
  }
  if (typeof t.test === "function") own("test", registrar(t.test.bind(t)));
  // Node 22's t.assert: every call of it asserts, snapshot included.
  const assert = t.assert;
  if (assert)
    own("assert", new Proxy(assert, {
      get: (target, name) => {
        const value = Reflect.get(target, name);
        return typeof value === "function" ? counting(value) : value;
      },
    }));
}

/** A test body `fn` run as `name`'s, its assertions counted, its end recorded. */
function body(fn, name, skipped) {
  const run = function (t, done) {
    const test = { name, assertions: 0, skipped };
    follow(t, test);
    const finished = () => {
      if (record) appendFileSync(record, `${JSON.stringify({ test: name, assertions: test.assertions, skipped: test.skipped })}\n`);
    };
    return current.run(test, () => {
      if (fn.length >= 2)
        return Reflect.apply(fn, this, [t, (error) => (error ? done(error) : (finished(), done()))]);
      const result = Reflect.apply(fn, this, [t]);
      if (typeof result?.then !== "function") return (finished(), result);
      return result.then((value) => (finished(), value));
    });
  };
  // node:test reads a body's arity: one that takes (t, done) ends when it calls done.
  return fn.length >= 2 ? function (t, done) { return Reflect.apply(run, this, [t, done]); } : function (t) { return Reflect.apply(run, this, [t]); };
}

/** node:test's `test` (or `it`, `t.test`): each body it is given counted as one test's. */
export function registrar(real, kind = "test") {
  return new Proxy(real, {
    apply(target, self, args) {
      const name = args.find((arg) => typeof arg === "string") ?? args.find((arg) => typeof arg === "function")?.name ?? "";
      const skipped = kind === "skip" || kind === "todo" || args.some((arg) => arg !== null && typeof arg === "object" && (arg.skip || arg.todo));
      return Reflect.apply(target, self, args.map((arg) => (typeof arg === "function" ? body(arg, name, skipped) : arg)));
    },
    get(target, name) {
      const value = Reflect.get(target, name);
      return BODIES.includes(name) && typeof value === "function" ? registrar(value, name) : value;
    },
  });
}
