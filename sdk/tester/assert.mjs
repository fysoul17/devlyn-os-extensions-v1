// `node:assert` (`?legacy`) or `node:assert/strict` (`?strict`), each call counted. At its
// process's end the count joins the run's record (DEVLYN_PLUGIN_RECORD), which
// `devlyn-plugin test` sums: at least one assertion must have run.
import { appendFileSync } from "node:fs";
import real from "node:assert";

let assertions = 0;
const record = process.env.DEVLYN_PLUGIN_RECORD;
if (record) process.on("exit", () => appendFileSync(record, `${JSON.stringify({ assertions })}\n`));

const CALLS = [
  "ok", "fail", "equal", "notEqual", "deepEqual", "notDeepEqual", "deepStrictEqual", "notDeepStrictEqual",
  "strictEqual", "notStrictEqual", "partialDeepStrictEqual", "throws", "doesNotThrow", "rejects",
  "doesNotReject", "ifError", "match", "doesNotMatch",
];
const count = (call) =>
  function counted(...args) {
    assertions++;
    return call.apply(this, args);
  };
const made = new Map();
/** `base` with each call counted: calling it asserts, as `assert(value)` does; the rest is base's. */
function counting(base) {
  if (!made.has(base)) {
    const calls = new Map(CALLS.filter((name) => typeof base[name] === "function").map((name) => [name, count(base[name])]));
    const get = (target, name) => calls.get(name) ?? (name === "strict" ? counting(real.strict) : Reflect.get(base, name));
    made.set(base, new Proxy(count(base), { get }));
  }
  return made.get(base);
}
const assert = counting(new URL(import.meta.url).search === "?strict" ? real.strict : real);
const strict = counting(real.strict);

export default assert;
export const {
  ok, fail, equal, notEqual, deepEqual, notDeepEqual, deepStrictEqual, notDeepStrictEqual, strictEqual,
  notStrictEqual, partialDeepStrictEqual, throws, doesNotThrow, rejects, doesNotReject, ifError, match,
  doesNotMatch, AssertionError,
} = assert;
export { strict };
