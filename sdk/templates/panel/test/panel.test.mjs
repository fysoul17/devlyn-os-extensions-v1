import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

// A page is not run in a test: test what it packs, and look at it in Devlyn.
test("the panel's page loads its packaged script, and its heading starts as Notes", async () => {
  const devlyn = await extension();
  const panels = devlyn.manifest.contributes.panels;
  assert.ok(panels, "it declares a panel");
  const page = devlyn.file(panels[0].page);
  assert.match(page, /<script src="panel\.js"><\/script>/);
  assert.equal(devlyn.settings.heading, "Notes");
  await devlyn.stop();
});
