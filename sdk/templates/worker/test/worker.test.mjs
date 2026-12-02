import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

test("each start is counted and greets the project, and the count is kept across a restart", async () => {
  const devlyn = await extension({ settings: { greeting: "Hi" } });
  // The program counts as it starts, on its own time: wait for it.
  await devlyn.until(() => devlyn.output.includes("this is start 1 here."));
  assert.equal(devlyn.data("starts"), 1);
  assert.match(devlyn.output, /Hi, Test project: this is start 1 here\./);
  await devlyn.restart();
  await devlyn.until(() => devlyn.output.includes("this is start 2 here."));
  assert.equal(devlyn.data("starts"), 2);
  await devlyn.stop();
});
