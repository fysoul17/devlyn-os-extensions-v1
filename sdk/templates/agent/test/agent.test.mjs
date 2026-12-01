import test from "node:test";
import assert from "node:assert/strict";
import { extension } from "devlyn-plugin/test";

// An agent command runs in the owner's own agent, which a test does not start: test what it packs.
test("the command's instructions are packaged and name the note they write", async () => {
  const devlyn = await extension();
  const [command] = devlyn.manifest.contributes.agentCommands;
  assert.match(devlyn.file(command.instructions), /devlyn-welcome\.md/);
  await devlyn.stop();
});
