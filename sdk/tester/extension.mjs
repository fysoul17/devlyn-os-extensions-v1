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

/**
 * The extension, packed, its program started on the test host. Under `devlyn-plugin test` it is
 * the package that command packed; else `options.folder` (the working folder) packed now.
 */
export async function extension(options = {}) {
  const packed = options.folder === undefined ? process.env.DEVLYN_PLUGIN_PACKED : undefined;
  let bundle;
  let files;
  const owned = [];
  if (packed) {
    bundle = readPackage(await readFile(join(packed, "package.devlyn-plugin")));
    files = join(packed, "files");
  } else {
    ({ bundle } = await packFolder(options.folder ?? process.cwd()));
    files = await mkdtemp(join(tmpdir(), "devlyn-plugin-files-"));
    owned.push(files);
    await writeFiles(bundle, files).catch(async (error) => {
      await rm(files, { recursive: true, force: true });
      throw error;
    });
  }
  const each = await Extension.start(bundle, files, options, owned, process.env.DEVLYN_PLUGIN_RECORD);
  started.add(each);
  return each;
}
