// Module hooks for a test run of `devlyn-plugin test`. `devlyn-plugin` and `devlyn-plugin/test`
// are the kit running the test, whatever the folder holds; `node:assert` and `node:assert/strict`
// are counted copies (assert.mjs), so a run in which nothing asserted cannot pass.
const kit = {
  "devlyn-plugin": new URL("../index.mjs", import.meta.url).href,
  "devlyn-plugin/test": new URL("./extension.mjs", import.meta.url).href,
};
const counted = new URL("./assert.mjs", import.meta.url).href;
const ASSERT = /^(?:node:)?assert(\/strict)?$/;

export async function resolve(specifier, context, next) {
  if (Object.hasOwn(kit, specifier)) return { url: kit[specifier], shortCircuit: true };
  const assert = ASSERT.exec(specifier);
  // The counted copy reads the real module itself.
  if (assert && context.parentURL?.split("?")[0] !== counted)
    return { url: `${counted}?${assert[1] ? "strict" : "legacy"}`, shortCircuit: true };
  return next(specifier, context);
}
