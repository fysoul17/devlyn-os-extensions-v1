// What a test run of `devlyn-plugin test` counts: each assertion, for the test body it runs in.
// A body that ran to its end, not skipped, with at least one assertion, is what lets a run pass;
// an assertion at module scope or in a hook counts for no test. Each finished body is appended
// to the run's record (DEVLYN_PLUGIN_RECORD) as { test, assertions, skipped }.
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync } from "node:fs";
import { inspect } from "node:util";

const record = process.env.DEVLYN_PLUGIN_RECORD;
/** The test body running now, as `{ name, assertions, skipped }`. */
const current = new AsyncLocalStorage();
/** The calls of node:assert, its strict form and a test's `t.assert` that assert. */
const CALLS = [
  "ok", "fail", "equal", "notEqual", "deepEqual", "notDeepEqual", "deepStrictEqual", "notDeepStrictEqual",
  "strictEqual", "notStrictEqual", "partialDeepStrictEqual", "throws", "doesNotThrow", "rejects",
  "doesNotReject", "ifError", "match", "doesNotMatch",
];
/** Registrars whose function argument is a test body. */
const BODIES = ["test", "it", "only", "skip", "todo"];

/**
 * `call`, each call counted for the test body it runs in. node:assert words a bare `ok(value)`
 * from its caller's source, which would be this wrapper's: it is given its words here instead.
 */
function counting(call, name) {
  return function counted(...args) {
    const test = current.getStore();
    if (test) test.assertions++;
    if (name === "ok" && !args[0] && args.length > 0 && args[1] == null)
      args = [args[0], `The expression evaluated to a falsy value: ${inspect(args[0])}`];
    return Reflect.apply(call, this, args);
  };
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
    const ok = counting(assert, "ok");
    counted.set(assert, new Proxy(assert, {
      apply: (target, self, args) => Reflect.apply(ok, self, args),
      get(target, name) {
        const value = Reflect.get(target, name);
        if (name === "strict") return countedAssert(value);
        if (typeof value !== "function" || !CALLS.includes(name)) return value;
        if (!calls.has(name)) calls.set(name, counting(value, name));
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
  const assert = t.assert;
  if (assert)
    own("assert", new Proxy(assert, {
      get: (target, name) => {
        const value = Reflect.get(target, name);
        return typeof value === "function" && CALLS.includes(name) ? counting(value, name) : value;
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
