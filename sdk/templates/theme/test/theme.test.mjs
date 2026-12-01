import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

test("Dusk gives a colour for each key", async () => {
  const devlyn = await extension();
  const themes = devlyn.manifest.contributes.themes;
  assert.ok(themes, "it declares a theme");
  const [theme] = themes;
  assert.equal(theme.title, "Dusk");
  assert.ok(Object.values(theme.colors).every((colour) => /^#[0-9a-f]{6}$/.test(colour)));
  await devlyn.stop();
});
