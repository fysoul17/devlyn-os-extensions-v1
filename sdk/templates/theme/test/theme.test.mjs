import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

test("Dusk gives a colour for each key", async () => {
  const devlyn = await extension();
  const [theme] = devlyn.manifest.contributes.themes;
  assert.equal(theme.title, "Dusk");
  assert.ok(Object.values(theme.colors).every((colour) => /^#[0-9a-f]{6}$/.test(colour)));
  await devlyn.stop();
});
