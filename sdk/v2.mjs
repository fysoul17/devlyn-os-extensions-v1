// Manifest version 2, its package and the catalog's feed, as Devlyn 0.6.0 takes them
// (extension platform spec A2 to A6). Version 1 keeps its own functions in index.mjs.
import {
  array,
  decode,
  ENGINES,
  files,
  httpsUrl,
  identifier,
  isObject,
  LONE_SURROGATE,
  MAX_BUNDLE_BYTES,
  object,
  pluginId,
  requireValue,
  string,
  unique,
  VERSION,
  validateArtifactUrl,
  validatePath,
  version,
} from "./rules.mjs";

/** The newest Devlyn this SDK knows: a manifest whose `devlyn` names a later one is refused. */
export const DEVLYN_VERSION = "0.6.0";
/** The built-in catalog: its feed and every withdrawal in it name this id. */
export const CATALOG_ID = "devlyn";
/** The longest reason a withdrawal gives, in UTF-8 bytes. */
export const MAX_REASON_BYTES = 200;

const FORMAT = /\p{Cf}/u;
const ALIAS = /^[^.]{1,6}~[0-9]+(?:\.[^.]{0,3})?$/;
const PROGRAM = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const MAX_PARTS = 31;
const MAX_TOOL_ID = 16;
const MAX_ARG_BYTES = 512;

function text(value, max, location) {
  string(value, max, location);
  requireValue(!FORMAT.test(value), `${location}: expected text without format characters`);
  return value;
}
function shape(value, required, optional, location) {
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
function semver(value) {
  const match = VERSION.exec(value);
  return {
    core: match.slice(1, 4).map(BigInt),
    pre: match[4]?.split(".") ?? [],
    build: match[5] ?? "",
  };
}
/** SemVer 2.0.0 precedence: negative when `a` is older than `b`. */
function precedence(a, b) {
  const [x, y] = [semver(a), semver(b)];
  for (let at = 0; at < 3; at++)
    if (x.core[at] !== y.core[at]) return x.core[at] < y.core[at] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let at = 0; at < Math.min(x.pre.length, y.pre.length); at++) {
    const [p, q] = [x.pre[at], y.pre[at]];
    if (p === q) continue;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn) return BigInt(p) < BigInt(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return x.pre.length - y.pre.length;
}
function devlyn(value) {
  requireValue(
    typeof value === "string" && value.startsWith(">="),
    "devlyn: expected >=x.y.z, the oldest Devlyn the extension needs",
  );
  const oldest = value.slice(2);
  version(oldest, "devlyn");
  // The host compares as Rust semver's `Version`: at equal precedence, a minimum carrying build
  // metadata is above this metadata-free version.
  const order = precedence(oldest, DEVLYN_VERSION);
  requireValue(
    order < 0 || (order === 0 && !semver(oldest).build),
    `devlyn: ${value} needs a newer Devlyn than this devlyn-plugin knows (${DEVLYN_VERSION})`,
  );
}
function agentCommand(command) {
  object(command, ["id", "title", "description", "instructions", "inputs"], "agentCommand");
  identifier(command.id, "agentCommand.id");
  text(command.title, 80, "agentCommand.title");
  text(command.description, 500, "agentCommand.description");
  validatePath(command.instructions);
  array(command.inputs, 0, 8, "agentCommand.inputs");
  for (const input of command.inputs) {
    object(input, ["id", "label", "type", "required"], "input");
    identifier(input.id, "input.id");
    text(input.label, 80, "input.label");
    requireValue(
      input.type === "text" || input.type === "multiline",
      "input.type: expected text or multiline",
    );
    requireValue(typeof input.required === "boolean", "input.required: expected boolean");
  }
  unique(
    command.inputs.map((input) => input.id),
    "agentCommand.inputs",
  );
}
function tool(value, programs) {
  shape(value, ["id", "title", "description", "run"], ["secrets"], "tool");
  identifier(value.id, "tool.id");
  requireValue(value.id.length <= MAX_TOOL_ID, `tool.id: expected at most ${MAX_TOOL_ID} characters`);
  text(value.title, 80, "tool.title");
  text(value.description, 500, "tool.description");
  shape(value.run, ["command"], ["args"], "tool.run");
  requireValue(
    programs.includes(value.run.command),
    `tool ${value.id}: run.command must be one of the prerequisites' commands`,
  );
  const args = optional(value.run, "args");
  array(args, 0, 16, "tool.run.args");
  for (const arg of args) {
    if (typeof arg === "string") {
      requireValue(
        Buffer.byteLength(arg, "utf8") <= MAX_ARG_BYTES &&
          !/\p{Cc}/u.test(arg) &&
          !FORMAT.test(arg) &&
          !LONE_SURROGATE.test(arg),
        `tool.run.args: an argument is text of at most ${MAX_ARG_BYTES} bytes without control or format characters`,
      );
    } else {
      object(arg, ["file"], "tool.run.args");
      validatePath(arg.file);
    }
  }
  requireValue(
    value.secrets === undefined || (Array.isArray(value.secrets) && value.secrets.length === 0),
    `tool ${value.id}: secrets must name declared secrets, and this Devlyn delivers none`,
  );
}
/** A list Devlyn defaults when it is left out, and only then: an explicit null is refused. */
function optional(value, key) {
  return value[key] === undefined ? [] : value[key];
}
/** The packaged files a manifest's contributions name. */
function named(manifest) {
  const { agentCommands = [], tools = [] } = manifest.contributes;
  return [
    ...agentCommands.map((command) => command.instructions),
    ...tools.flatMap((each) =>
      optional(each.run, "args")
        .filter((arg) => typeof arg !== "string")
        .map((arg) => arg.file),
    ),
  ];
}
/** Whether `text` holds more than white space and byte-order marks, as Devlyn trims them. */
function hasContent(text) {
  return /[^\s\u0085]/u.test(text);
}
const STRING = /"(?:[^"\\]|\\[^])*"/y;
const LITERAL = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
// Readers of JSON `source` that already parsed, by position. Each value is skipped without
// recursion, so whatever Devlyn ignores is passed over and never judged.
function space(source, at) {
  while (at < source.length && " \t\n\r".includes(source[at])) at++;
  return at;
}
function token(source, at, pattern) {
  pattern.lastIndex = at;
  pattern.exec(source);
  return pattern.lastIndex;
}
/** The span of the value written at `at`. */
function skip(source, at) {
  const start = space(source, at);
  let depth = 0;
  at = start;
  do {
    const c = source[at];
    if (c === '"') at = token(source, at, STRING);
    else if (c === "{" || c === "[") (depth++, at++);
    else if (c === "}" || c === "]") (depth--, at++);
    else if (" \t\n\r,:".includes(c)) at++;
    else at = token(source, at, LITERAL);
  } while (depth > 0);
  return { start, end: at };
}
/**
 * The object written at `at`: the span of each key in `read` (every key when `read` is left
 * out), refused at its second occurrence as Devlyn's exact reader refuses it. A key not read is
 * passed over and nothing of it is kept.
 */
function members(source, at, location, read) {
  const found = new Map();
  for (at = space(source, at + 1); source[at] !== "}"; at = space(source, at)) {
    if (source[at] === ",") at = space(source, at + 1);
    const end = token(source, at, STRING);
    const key = JSON.parse(source.slice(at, end));
    const value = skip(source, space(source, end) + 1);
    if (!read || read.includes(key)) {
      requireValue(
        !found.has(key),
        `${location}: the key ${JSON.stringify(key)} is written twice in one object`,
      );
      found.set(key, value);
    }
    at = value.end;
  }
  return found;
}
/** The spans of the array written at `at`. */
function items(source, at) {
  const found = [];
  for (at = space(source, at + 1); source[at] !== "]"; at = space(source, at)) {
    if (source[at] === ",") at++;
    const value = skip(source, at);
    found.push(value);
    at = value.end;
  }
  return found;
}
/** Each object in the value at `at` holds every key once: for a package, which Devlyn reads whole. */
function uniqueKeys(source, at, location) {
  if (source[at] === "{") {
    for (const value of members(source, at, location).values()) uniqueKeys(source, value.start, location);
  } else if (source[at] === "[") {
    for (const each of items(source, at)) uniqueKeys(source, each.start, location);
  }
}
/** Every string token of `source`, decoded, is Unicode text: Devlyn reads even an ignored key as one. */
function unicodeTokens(source) {
  for (const [written] of source.matchAll(/"(?:[^"\\]|\\[^])*"/g))
    requireValue(!LONE_SURROGATE.test(JSON.parse(written)), "feed: a string or key holds a lone surrogate");
}
function json(source) {
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new Error(`feed: not JSON (${error.message})`);
  }
}
/** `source` without white space outside strings: what Devlyn compares of a listed manifest. */
function compact(source) {
  return source.replace(/"(?:[^"\\]|\\[^])*"|[ \t\n\r]+/g, (match) =>
    match.startsWith('"') ? match : "",
  );
}

export function validateManifestV2(value) {
  requireValue(isObject(value), "manifest: expected an object");
  requireValue(
    !(Number.isInteger(value.manifestVersion) && value.manifestVersion > 2),
    "manifest: a later manifestVersion needs a newer devlyn-plugin",
  );
  requireValue(value.manifestVersion === 2, "manifest: expected manifestVersion 2");
  shape(
    value,
    ["manifestVersion", "id", "version", "devlyn", "name", "description", "license", "engines", "contributes"],
    ["prerequisites", "secrets"],
    "manifest",
  );
  pluginId(value.id);
  version(value.version);
  devlyn(value.devlyn);
  text(value.name, 80, "name");
  text(value.description, 1000, "description");
  text(value.license, 128, "license");
  array(value.engines, 1, ENGINES.size, "engines");
  requireValue(
    value.engines.every((engine) => ENGINES.has(engine)),
    "engines: unsupported engine",
  );
  unique(value.engines, "engines");
  const prerequisites = optional(value, "prerequisites");
  array(prerequisites, 0, 16, "prerequisites");
  for (const prerequisite of prerequisites) {
    object(prerequisite, ["command", "name", "url"], "prerequisite");
    requireValue(
      typeof prerequisite.command === "string" &&
        prerequisite.command.length <= 64 &&
        PROGRAM.test(prerequisite.command),
      "prerequisite.command: expected a bare executable name",
    );
    text(prerequisite.name, 80, "prerequisite.name");
    text(prerequisite.url, 2048, "prerequisite.url");
    httpsUrl(prerequisite.url, "prerequisite.url");
  }
  const programs = prerequisites.map((prerequisite) => prerequisite.command);
  unique(programs, "prerequisites");
  requireValue(
    value.secrets === undefined || (Array.isArray(value.secrets) && value.secrets.length === 0),
    "secrets: this Devlyn delivers no secrets to an extension yet; leave secrets out",
  );
  shape(value.contributes, [], ["agentCommands", "tools"], "contributes");
  const { agentCommands = [], tools = [] } = value.contributes;
  array(agentCommands, 0, 32, "contributes.agentCommands");
  array(tools, 0, 4, "contributes.tools");
  requireValue(
    agentCommands.length + tools.length > 0,
    "contributes: expected at least one agent command or tool",
  );
  for (const command of agentCommands) agentCommand(command);
  unique(
    agentCommands.map((command) => command.id),
    "contributes.agentCommands",
  );
  for (const each of tools) tool(each, programs);
  unique(
    tools.map((each) => each.id),
    "contributes.tools",
  );
  return value;
}
export function validateBundleV2(value) {
  object(value, ["schemaVersion", "manifest", "files"], "bundle");
  requireValue(value.schemaVersion === 2, "bundle: expected schemaVersion 2");
  validateManifestV2(value.manifest);
  files(value.files);
  const folders = new Map();
  for (const { path } of value.files) {
    const parts = path.split("/");
    requireValue(parts.length <= MAX_PARTS, `file path: at most ${MAX_PARTS} parts in ${path}`);
    requireValue(
      !parts.some((part) => ALIAS.test(part)),
      `file path: a part of ${path} has the form of a short file-name alias`,
    );
    for (let end = 1; end < parts.length; end++) {
      const folder = parts.slice(0, end).join("/");
      const seen = folders.get(folder.toLowerCase()) ?? folder;
      requireValue(seen === folder, `files: folders ${seen} and ${folder} differ only by case`);
      folders.set(folder.toLowerCase(), folder);
    }
  }
  for (const path of named(value.manifest)) {
    requireValue(
      value.files.some((file) => file.path === path && hasContent(file.content)),
      `${path}: a contribution names it, so it must be a nonempty packaged file with matching case`,
    );
  }
  requireValue(
    Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_BUNDLE_BYTES,
    "bundle exceeds 4 MiB",
  );
  return value;
}
/** A package's bytes, judged as Devlyn reads them: each key once, both versions the integer 2. */
export function parseBundleV2(raw) {
  const source = decode(raw, "bundle");
  const bundle = validateBundleV2(JSON.parse(source));
  const root = space(source, 0);
  uniqueKeys(source, root, "bundle");
  const top = members(source, root, "bundle");
  const written = ({ start, end }) => source.slice(start, end);
  requireValue(
    written(top.get("schemaVersion")) === "2" &&
      written(members(source, top.get("manifest").start, "bundle").get("manifestVersion")) === "2",
    "bundle: write schemaVersion and manifestVersion as the integer 2",
  );
  return bundle;
}
export function validatePublicationBundleV2(raw) {
  // Exact compact bytes hold each key once and both versions as the integer 2.
  const bundle = validateBundleV2(JSON.parse(decode(raw, "bundle")));
  requireValue(
    Buffer.from(raw).equals(Buffer.from(JSON.stringify(bundle))),
    "Publication requires exact compact pack output; repack from source, then upload and submit the new digest",
  );
  return bundle;
}

function withdrawal(entry) {
  shape(entry, ["catalog", "id", "reason"], ["version"], "feed withdrawal");
  requireValue(entry.catalog === CATALOG_ID, `feed withdrawal: expected catalog ${CATALOG_ID}`);
  pluginId(entry.id);
  if (Object.hasOwn(entry, "version")) version(entry.version, "feed withdrawal version");
  text(entry.reason, MAX_REASON_BYTES, "feed withdrawal reason");
  requireValue(
    Buffer.byteLength(entry.reason, "utf8") <= MAX_REASON_BYTES,
    `feed withdrawal reason: at most ${MAX_REASON_BYTES} bytes`,
  );
}
/** Every string and key in `value` is Unicode text: Devlyn reads even an ignored key as one. */
function unicode(value) {
  for (const pending = [value]; pending.length; ) {
    const each = pending.pop();
    if (typeof each === "string")
      requireValue(!LONE_SURROGATE.test(each), "feed: a string or key holds a lone surrogate");
    else if (each !== null && typeof each === "object")
      for (const [key, inner] of Object.entries(each)) pending.push(key, inner);
  }
}
/**
 * `catalog.v2.json` as the registry publishes it: what Devlyn 0.6.0 reads (a key it does not
 * know is ignored), with every withdrawal and listing strict and one listing an id.
 */
export function validateFeed(value) {
  requireValue(isObject(value), "feed: expected an object");
  // Serialized before it is walked, so a cyclic or oversized value is refused at once.
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch (error) {
    throw new Error(`feed: expected JSON data (${error.message})`);
  }
  requireValue(Buffer.byteLength(serialized, "utf8") <= MAX_BUNDLE_BYTES, "feed exceeds 4 MiB");
  unicode(value);
  checkFeed(value);
  return value;
}
function checkFeed(value) {
  requireValue(
    !(Number.isInteger(value.schemaVersion) && value.schemaVersion > 2),
    "feed.schemaVersion: a newer feed than this devlyn-plugin reads",
  );
  requireValue(value.schemaVersion === 2, "feed.schemaVersion: expected 2");
  requireValue(value.catalog === CATALOG_ID, `feed.catalog: expected ${CATALOG_ID}`);
  requireValue(
    Number.isSafeInteger(value.revision) && value.revision >= 0,
    "feed.revision: expected a whole number",
  );
  requireValue(Array.isArray(value.withdrawals), "feed.withdrawals: expected a list");
  for (const entry of value.withdrawals) withdrawal(entry);
  requireValue(Array.isArray(value.listings), "feed.listings: expected a list");
  for (const listing of value.listings) {
    object(listing, ["manifest", "bundleUrl", "sha256"], "feed listing");
    validateManifestV2(listing.manifest);
    validateArtifactUrl(listing.bundleUrl);
    requireValue(
      typeof listing.sha256 === "string" && /^[a-f0-9]{64}$/.test(listing.sha256),
      "feed listing sha256: expected 64 lowercase hexadecimal characters",
    );
  }
  unique(
    value.listings.map((listing) => listing.manifest.id),
    "feed.listings",
  );
}
/**
 * A feed's bytes, judged as Devlyn reads them. What it reads holds each key once, writes
 * `schemaVersion` and `revision` as integers and each listed manifest as its package holds it,
 * since Devlyn compares the two as written. A key it skips is skipped here too: its value is
 * only checked to be Unicode text.
 */
export function parseFeed(raw) {
  const source = decode(raw, "feed");
  const value = json(source);
  requireValue(isObject(value), "feed: expected an object");
  unicodeTokens(source);
  const read = ["schemaVersion", "catalog", "revision", "withdrawals", "listings"];
  const top = members(source, space(source, 0), "feed", read);
  const [schema, , revision, withdrawals, listings] = read.map((key) => top.get(key));
  // The bytes bound the size, so the value is not serialized again.
  checkFeed(value);
  const written = ({ start, end }) => source.slice(start, end);
  requireValue(written(schema) === "2", "feed.schemaVersion: write the integer 2");
  requireValue(
    /^(?:0|[1-9]\d*)$/.test(written(revision)),
    "feed.revision: write a whole number in digits",
  );
  for (const each of items(source, withdrawals.start)) members(source, each.start, "feed withdrawal");
  items(source, listings.start).forEach((each, at) => {
    const found = members(source, each.start, "feed listing");
    const { manifest } = value.listings[at];
    requireValue(
      compact(written(found.get("manifest"))) === JSON.stringify(manifest),
      `feed listing ${manifest.id}@${manifest.version}: write its manifest exactly as its package holds it`,
    );
  });
  return value;
}
/**
 * A trusted feed's history alone: its revision and withdrawals, each written once. Its listings
 * were admitted under the rules of their day and are not judged.
 */
export function parseFeedHistory(raw) {
  const source = decode(raw, "feed");
  const value = json(source);
  requireValue(isObject(value), "feed: expected an object");
  members(source, space(source, 0), "feed", ["revision", "withdrawals"]);
  requireValue(
    Number.isSafeInteger(value.revision) && Array.isArray(value.withdrawals),
    "feed: expected a revision and a withdrawals list",
  );
  return { revision: value.revision, withdrawals: value.withdrawals };
}
