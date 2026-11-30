// Rules both package formats share. Version 1's are as SDK 0.1.0 wrote them.
import { createHash } from "node:crypto";

export const MAX_BUNDLE_BYTES = 4 * 1024 * 1024;
export const ENGINES = new Set(["claude", "codex", "grok", "omp"]);
export const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
export const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
export const FORMAT = /\p{Cf}/u;
const IDENTIFIER = /^[a-z][a-z0-9-]{0,63}$/;
const PLUGIN_ID = /^[a-z][a-z0-9-]{0,63}\.[a-z][a-z0-9-]{0,63}$/;
const MAX_FILE_BYTES = 1024 * 1024;
const HOSTS = new Set([
  "github.com",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

export function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}
export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function object(value, keys, location) {
  requireValue(isObject(value), `${location}: expected an object`);
  const actual = Object.keys(value);
  requireValue(
    actual.length === keys.length && actual.every((key) => keys.includes(key)),
    `${location}: expected exactly ${keys.join(", ")}`,
  );
}
export function string(value, max, location) {
  requireValue(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= max &&
      !/\p{Cc}/u.test(value) &&
      !LONE_SURROGATE.test(value),
    `${location}: expected nonempty text, at most ${max} characters, without controls`,
  );
  return value;
}
// Version 2 text: version 1's, and no format character (Unicode Cf), which can hide text.
export function text(value, max, location) {
  string(value, max, location);
  requireValue(!FORMAT.test(value), `${location}: expected text without format characters`);
  return value;
}
export function shape(value, required, optional, location) {
  requireValue(isObject(value), `${location}: expected an object`);
  const keys = Object.keys(value);
  requireValue(
    required.every((key) => keys.includes(key)) &&
      keys.every((key) => required.includes(key) || optional.includes(key)),
    `${location}: expected ${
      required.length
        ? `${required.join(", ")}${optional.length ? `, optionally ${optional.join(", ")}` : ""}`
        : `only ${optional.join(", ")}`
    }`,
  );
}
/** A list Devlyn defaults when it is left out, and only then: an explicit null is refused. */
export function optional(value, key) {
  return value[key] === undefined ? [] : value[key];
}
export function array(value, min, max, location) {
  requireValue(
    Array.isArray(value) && value.length >= min && value.length <= max,
    `${location}: expected ${min}..${max} entries`,
  );
}
export function unique(values, location) {
  requireValue(new Set(values).size === values.length, `${location}: duplicate entries`);
}
export function identifier(value, location) {
  requireValue(
    typeof value === "string" && IDENTIFIER.test(value),
    `${location}: expected lowercase identifier`,
  );
}
export function pluginId(value) {
  requireValue(
    typeof value === "string" && PLUGIN_ID.test(value),
    "id: expected publisher.product (lowercase letters, digits and hyphens)",
  );
}
/** Whether `value` is SemVer, each core number within Rust's u64, of any length. */
export function isSemver(value) {
  const match = typeof value === "string" && VERSION.exec(value);
  return Boolean(match) && match.slice(1, 4).every((part) => BigInt(part) <= 18446744073709551615n);
}
/** A release's version: SemVer of at most 64 characters. */
export function version(value, location = "version") {
  string(value, 64, location);
  requireValue(isSemver(value), `${location}: expected SemVer without a v prefix`);
}
export function httpsUrl(value, location) {
  string(value, 2048, location);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${location}: invalid URL`);
  }
  requireValue(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !value.includes("#") &&
      !url.port &&
      !value.includes("\\") &&
      !/\s/.test(value),
    `${location}: expected HTTPS URL without credentials, fragment or custom port`,
  );
  return url;
}
export function validateArtifactUrl(value) {
  const url = httpsUrl(value, "bundleUrl");
  requireValue(HOSTS.has(url.hostname), "bundleUrl: use GitHub release or content infrastructure");
  return value;
}
export function validatePath(value) {
  requireValue(
    typeof value === "string" &&
      value.length > 0 &&
      value.length <= 240 &&
      /^[\x20-\x7e]+$/.test(value) &&
      !/[<>:"|?*\\]/.test(value),
    "file path: expected a portable relative ASCII path (maximum 240 characters)",
  );
  for (const segment of value.split("/")) {
    requireValue(
      segment &&
        !/^[ .]|[ .]$/.test(segment) &&
        !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment),
      `file path: unsafe segment in ${value}`,
    );
  }
  return value;
}
/** A package's `files`: version 1's rules, which version 2 extends. */
export function files(value) {
  array(value, 1, 256, "files");
  const paths = new Set();
  for (const file of value) {
    object(file, ["path", "content"], "file");
    validatePath(file.path);
    requireValue(
      typeof file.content === "string" &&
        Buffer.byteLength(file.content, "utf8") <= MAX_FILE_BYTES &&
        !file.content.includes("\u0000") &&
        !LONE_SURROGATE.test(file.content),
      `file ${file.path}: expected valid UTF-8 text, at most 1 MiB, without NUL`,
    );
    const folded = file.path.toLowerCase();
    requireValue(!paths.has(folded), `files: case-insensitive collision at ${file.path}`);
    paths.add(folded);
  }
  for (const path of paths) {
    const segments = path.split("/");
    while (segments.length > 1) {
      segments.pop();
      requireValue(!paths.has(segments.join("/")), `files: file/directory collision at ${path}`);
    }
  }
}
/** `raw` as text: at most `limit` (4 MiB) UTF-8 bytes, a byte-order mark kept so JSON refuses it. */
export function decode(raw, location, limit = MAX_BUNDLE_BYTES) {
  requireValue(
    (typeof raw === "string" || raw instanceof Uint8Array) && Buffer.byteLength(raw) <= limit,
    `${location} exceeds ${limit / (1024 * 1024)} MiB or is not UTF-8 bytes`,
  );
  return typeof raw === "string"
    ? raw
    : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
}
export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
