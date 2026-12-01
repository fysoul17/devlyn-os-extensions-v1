// `devlyn-plugin/test`: what a test in an extension's test/ folder imports. `extension()` starts
// the packed extension on the test host (host.mjs); every one still running is stopped after the
// test file's last test.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { packFolder, readPackage } from "../pack.mjs";
import { Extension, writeFiles } from "./host.mjs";

const started = new Set();
after(async () => {
  const stopped = await Promise.allSettled([...started].map((each) => each.stop()));
  const failed = stopped.filter((each) => each.status === "rejected").map((each) => each.reason);
  if (failed.length) throw new AggregateError(failed, failed.map((each) => each.message).join("\n"));
});

/** `bundle`'s files written to a new scratch folder, which its extension removes at its stop. */
async function extracted(bundle) {
  const files = await mkdtemp(join(tmpdir(), "devlyn-plugin-files-"));
  await writeFiles(bundle, files).catch(async (error) => {
    await rm(files, { recursive: true, force: true });
    throw error;
  });
  return files;
}

/**
 * The extension, packed, its program started on the test host from a fresh extraction of the
 * package: no test file and nothing unpackaged is beside it. Under `devlyn-plugin test` it is the
 * package that command identified, and each command the program answers counts toward that run;
 * else `options.folder` (the working folder) packed now, counting toward no run.
 */
export async function extension(options = {}) {
  const packed = options.folder === undefined ? process.env.DEVLYN_PLUGIN_PACKED : undefined;
  const bundle = packed
    ? readPackage(await readFile(join(packed, "package.devlyn-plugin")))
    : (await packFolder(options.folder ?? process.cwd())).bundle;
  const files = await extracted(bundle);
  const record = packed ? process.env.DEVLYN_PLUGIN_RECORD : undefined;
  const each = await Extension.start(bundle, files, options, [files], record);
  started.add(each);
  return each;
}
