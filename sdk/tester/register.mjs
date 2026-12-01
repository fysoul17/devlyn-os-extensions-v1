// Loaded first in each test file's process by `devlyn-plugin test` (`node --import`): the
// hooks below resolve the kit's own modules and count each assertion.
import { register } from "node:module";

register("./hooks.mjs", import.meta.url);
