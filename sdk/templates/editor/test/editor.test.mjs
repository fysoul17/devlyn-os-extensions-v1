import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

// A page is not run in a test: test what it packs, and look at it in Devlyn.
test("the table opens .csv files with its packaged script", async () => {
  const devlyn = await extension();
  const editors = devlyn.manifest.contributes.editors;
  assert.ok(editors, "it declares an editor");
  const [editor] = editors;
  assert.deepEqual(editor.extensions, ["csv"]);
  assert.match(devlyn.file(editor.page), /<script src="table\.js"><\/script>/);
  await devlyn.stop();
});
