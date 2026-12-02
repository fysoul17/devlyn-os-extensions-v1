// Loaded first in each test file's process by `devlyn-plugin test` (`node --import`): the hooks
// resolve the kit and the counted node:test and node:assert (hooks.mjs), and a CommonJS require
// of node:test or node:assert gets the same counted module (count.mjs).
import { createRequire, register } from "node:module";
import { countedAssert, registrar } from "./count.mjs";

const Module = createRequire(import.meta.url)("node:module");
const ASSERT = ["assert", "node:assert", "assert/strict", "node:assert/strict"];
const load = Module._load;
let test;
Module._load = function (request, ...rest) {
  const loaded = Reflect.apply(load, this, [request, ...rest]);
  if (request === "node:test") return (test ??= registrar(loaded));
  return ASSERT.includes(request) ? countedAssert(loaded) : loaded;
};
const exported = {};
for (const builtin of ["node:test", "node:assert", "node:assert/strict"])
  exported[builtin] = Object.keys(await import(builtin));
register("./hooks.mjs", { parentURL: import.meta.url, data: { exported } });
