// Reading a folder into its package, and a package file into its bundle: `validate` and `pack`.
import { constants } from "node:fs";
import { lstat, mkdtemp, open, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  MAX_BUNDLE_BYTES,
  parseBundle,
  parseBundleV2,
  parseManifestV2,
  sha256,
  validateBundle,
  validateBundleV2,
  validateManifest,
  validatePath,
} from "./index.mjs";

/** The largest control file (plugin.json, plugin.files.json) Devlyn reads from a v2 folder. */
const MAX_CONTROL_BYTES = 1024 * 1024;

/** A regular file's bytes, at most `limit`, never through a symbolic link. */
export async function readBounded(path, limit = MAX_BUNDLE_BYTES) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit)
      throw new Error(`${path}: expected a regular file at most ${limit} bytes`);
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > limit) throw new Error(`${path}: file grew beyond ${limit} bytes`);
    return bytes.subarray(0, length);
  } finally {
    await file.close();
  }
}

/** The most one packaged file holds. */
const MAX_FILE_BYTES = 1024 * 1024;

/** A listed file's bytes, read from the folder: never through a symbolic link, nor from outside it. */
async function listedBytes(root, path) {
  let candidate = root;
  for (const segment of path.split("/")) {
    candidate = join(candidate, segment);
    if ((await lstat(candidate)).isSymbolicLink())
      throw new Error(`${path}: symbolic links are not packaged`);
  }
  const resolved = await realpath(candidate);
  const nested = relative(root, resolved);
  if (nested.startsWith(`..${sep}`) || nested === ".." || isAbsolute(nested))
    throw new Error(`${path}: file escapes package directory`);
  return readBounded(candidate, MAX_FILE_BYTES);
}

/**
 * The folder's bundle, validated; its plugin.json as written; and `files`, the SHA-256 of each
 * file read, as the folder held it, by its path: plugin.json, plugin.files.json and every listed
 * file, the files Devlyn reads of a folder. `as` gives the package an id and a version of its
 * own, as `pack --id --version` does; the folder's files stay as they are.
 */
async function readFolder(directory, as = {}) {
  const root = await realpath(directory);
  // Read within version 1's bound to learn the format; version 2's own reader holds it to 1 MiB.
  const bytes = await readBounded(join(root, "plugin.json"), MAX_BUNDLE_BYTES);
  const source = JSON.parse(bytes);
  // A plugin.json naming manifestVersion is version 2; any other is read as SDK 0.1.0 read it.
  const v2 = source !== null && typeof source === "object" && Object.hasOwn(source, "manifestVersion");
  const parsed = v2 ? parseManifestV2(bytes) : validateManifest(source);
  const manifest = { ...parsed, ...as };
  const listed = await readBounded(join(root, "plugin.files.json"), v2 ? MAX_CONTROL_BYTES : MAX_BUNDLE_BYTES);
  // A control file listed as a runtime file is packaged as the bytes already read and parsed.
  const control = new Map([["plugin.json", bytes], ["plugin.files.json", listed]]);
  // A Map keeps every path, `__proto__` too, which assigning to a plain object would drop.
  const read = new Map([...control].map(([path, raw]) => [path, sha256(raw)]));
  const allowlist = JSON.parse(listed);
  if (!Array.isArray(allowlist) || allowlist.length < 1 || allowlist.length > 256)
    throw new Error("plugin.files.json: list 1..256 explicit file paths, not globs or directories");
  const packaged = [];
  let byteCount = 0;
  for (const path of allowlist) {
    validatePath(path);
    const raw = control.get(path) ?? (await listedBytes(root, path));
    if (raw.length > MAX_FILE_BYTES) throw new Error(`${path}: expected a regular file at most ${MAX_FILE_BYTES} bytes`);
    // Version 2 keeps a leading byte-order mark as content, as Devlyn does.
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: v2 }).decode(raw);
    // A listed control file's digest was taken as it was read.
    if (!control.has(path)) read.set(path, sha256(raw));
    byteCount += Buffer.byteLength(content);
    if (byteCount > MAX_BUNDLE_BYTES) throw new Error("bundle exceeds 4 MiB");
    packaged.push({ path, content });
  }
  packaged.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const bundle = v2
    ? validateBundleV2({ schemaVersion: 2, manifest, files: packaged })
    : validateBundle({ schemaVersion: 1, manifest, files: packaged });
  const files = Object.fromEntries([...read].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return { bundle, source: new TextDecoder().decode(bytes), files };
}

/** The folder's bundle, validated as `validate` judges it. */
export async function buildBundle(directory) {
  return (await readFolder(directory)).bundle;
}

/** A package file's bundle: version 2 when it says so, else version 1 as SDK 0.1.0 read it. */
export function readPackage(bytes) {
  let schema;
  try {
    schema = JSON.parse(bytes)?.schemaVersion;
  } catch {
    // Not JSON: version 1's reader says why.
  }
  return schema === 2 ? parseBundleV2(bytes) : parseBundle(bytes);
}

/**
 * What a key looks like, by kind: a package is public once published, so `pack` refuses a file
 * holding any of these. The list is short on purpose (docs/manifest.md names it).
 */
export const KEY_SHAPES = [
  ["a private key", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["a GitHub token", /(?<![A-Za-z0-9_])(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ["an API key", /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/],
  ["a Slack token", /(?<![A-Za-z0-9_])xox[bp]-[A-Za-z0-9-]{10,}/],
  ["an AWS access key", /(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![A-Za-z0-9])/],
];

/** The first key-shaped line of `text` as `{ line, kind }`, or null. The value is never kept. */
function keyShaped(text) {
  const lines = text.split("\n");
  for (let at = 0; at < lines.length; at++) {
    const found = KEY_SHAPES.find(([, shape]) => shape.test(lines[at]));
    if (found) return { line: at + 1, kind: found[0] };
  }
  return null;
}

/** `text` with everything shaped like a key replaced, for a message that may quote it. */
export function redacted(text) {
  return KEY_SHAPES.reduce((said, [, shape]) => said.replace(new RegExp(shape.source, "g"), "[redacted]"), text);
}

const PUBLIC = "A package is public once published: keep keys out of it and declare a secret instead (devlyn-plugin guide manifest).";

/**
 * Refuses a package that would publish something shaped like a key: in a file's path or text,
 * in plugin.json as written (`source`, when there is one, to name its line), or in the manifest
 * as it is emitted, escapes decoded and --id and --version applied.
 */
export function scanKeys(bundle, source) {
  for (const { path, content } of bundle.files) {
    const named = keyShaped(path);
    if (named) throw new Error(`${redacted(path)}: this path looks like ${named.kind}. ${PUBLIC}`);
    const found = keyShaped(content);
    if (found) throw new Error(`${path}:${found.line}: this looks like ${found.kind}. ${PUBLIC}`);
  }
  const written = source === undefined ? null : keyShaped(source);
  if (written) throw new Error(`plugin.json:${written.line}: this looks like ${written.kind}. ${PUBLIC}`);
  const emitted = keyShaped(JSON.stringify(bundle.manifest));
  if (emitted) throw new Error(`plugin.json: a value of the manifest looks like ${emitted.kind}. ${PUBLIC}`);
}

/**
 * The folder packed as `pack` packs it: validated, given `as`'s id and version, refused when it
 * lists a file under test/ or would publish something shaped like a key; with `files`, each file
 * read and its SHA-256 (readFolder). No message it gives shows what looks like a key.
 */
export async function packFolder(directory, as = {}) {
  try {
    const { bundle, source, files } = await readFolder(directory, as);
    const tests = bundle.files.find((file) => file.path.startsWith("test/"));
    if (tests)
      throw new Error(`${tests.path}: test/ holds the extension's tests and is never packaged; list only runtime files in plugin.files.json`);
    scanKeys(bundle, source);
    return { bundle, bytes: Buffer.from(JSON.stringify(bundle)), files };
  } catch (error) {
    const message = redacted(error.message);
    throw message === error.message ? error : Object.assign(new Error(message), { code: error.code });
  }
}

export async function validate(target) {
  const bytes = (await lstat(target)).isDirectory() ? null : await readBounded(target);
  const bundle = bytes === null ? await buildBundle(target) : readPackage(bytes);
  const publication =
    bytes !== null && !bytes.equals(Buffer.from(JSON.stringify(bundle)))
      ? "\nNoncanonical source JSON: repack before publication. Native local import may reject noncanonical numeric or duplicate-field representations."
      : "";
  return `Valid: ${bundle.manifest.id}@${bundle.manifest.version} (${bundle.files.length} files)${publication}`;
}

export async function pack(directory, output, as) {
  const { bundle, bytes } = await packFolder(directory, as);
  const name = `${bundle.manifest.id}-${bundle.manifest.version}.devlyn-plugin`;
  // A release (--id or --version) goes to a new folder of its own, outside the source, so a pack
  // after a repair is a new file.
  const release = Object.keys(as).length > 0 && output === undefined;
  const path = release ? join(await mkdtemp(join(tmpdir(), "devlyn-plugin-pack-")), name) : resolve(output ?? name);
  // Exclusive create makes a repeated pack reviewable; a published version is immutable.
  await writeFile(path, bytes, { flag: "wx" });
  return `Packed ${path}\nSHA256 ${sha256(bytes)}\nRun devlyn-plugin test on this file before you submit it.`;
}
