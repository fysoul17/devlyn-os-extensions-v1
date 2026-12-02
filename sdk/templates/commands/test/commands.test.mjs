import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

test("Count once counts on the status item, and the count is kept across a restart", async () => {
  const devlyn = await extension();
  assert.equal(devlyn.status("count").text, "Counted 0");
  await devlyn.run("count");
  await devlyn.run("count");
  assert.deepEqual(devlyn.status("count"), { text: "Counted 2", tone: "ok" });
  await devlyn.restart();
  // The program shows the kept count as it starts, on its own time: wait for it.
  await devlyn.until(() => devlyn.status("count").text === "Counted 2");
  assert.equal(devlyn.data("count"), 2);
  await devlyn.stop();
});
