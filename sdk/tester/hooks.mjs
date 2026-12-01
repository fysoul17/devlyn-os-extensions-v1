// Module hooks for a test run of `devlyn-plugin test`. `devlyn-plugin` and `devlyn-plugin/test`
// are the kit running the test, whatever the folder holds. `node:test`, `node:assert` and
// `node:assert/strict` are the running Node's own, made here with the same exports, so that each
// assertion is counted for the test body it runs in (count.mjs).
const kit = {
  "devlyn-plugin": new URL("../index.mjs", import.meta.url).href,
  "devlyn-plugin/test": new URL("./extension.mjs", import.meta.url).href,
};
const count = new URL("./count.mjs", import.meta.url).href;
/** Where a made module lives: never read from disk, its query names the module it stands for. */
const made = new URL("./made.mjs", import.meta.url).href;
const COUNTED = ["node:test", "node:assert", "node:assert/strict"];
/** node:test's registrars whose bodies are counted. */
const BODIES = ["test", "it", "only", "skip", "todo"];

/** Each counted module's export names, read by register.mjs from the running Node. */
let exported;
export async function initialize(data) {
  exported = data.exported;
}

export async function resolve(specifier, context, next) {
  if (Object.hasOwn(kit, specifier)) return { url: kit[specifier], shortCircuit: true };
  const builtin = specifier.startsWith("node:") ? specifier : `node:${specifier}`;
  // A made module reads the real one.
  if (COUNTED.includes(builtin) && !context.parentURL?.startsWith(made))
    return { url: `${made}?${builtin}`, shortCircuit: true };
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (!url.startsWith(`${made}?`)) return next(url, context);
  const builtin = url.slice(made.length + 1);
  const names = exported[builtin].filter((name) => name !== "default");
  const test = builtin === "node:test";
  const wrapped = names.filter((name) => test && BODIES.includes(name));
  const kept = names.filter((name) => !wrapped.includes(name));
  const source = test
    ? [
        `import real, * as named from ${JSON.stringify(builtin)};`,
        `import { registrar } from ${JSON.stringify(count)};`,
        "export default registrar(real);",
        ...wrapped.map((name) => `export const ${name} = registrar(named.${name}, ${JSON.stringify(name)});`),
        `export { ${kept.join(", ")} } from ${JSON.stringify(builtin)};`,
      ]
    : [
        `import real from ${JSON.stringify(builtin)};`,
        `import { countedAssert } from ${JSON.stringify(count)};`,
        "const assert = countedAssert(real);",
        "export default assert;",
        `export const { ${names.join(", ")} } = assert;`,
      ];
  return { format: "module", source: source.join("\n"), shortCircuit: true };
}
