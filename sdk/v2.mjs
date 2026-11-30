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
  return { core: match.slice(1, 4).map(BigInt), pre: match[4]?.split(".") ?? [] };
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
  requireValue(
    precedence(oldest, DEVLYN_VERSION) <= 0,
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
  const args = value.run.args ?? [];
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
/** The packaged files a manifest's contributions name. */
function named(manifest) {
  const { agentCommands = [], tools = [] } = manifest.contributes;
  return [
    ...agentCommands.map((command) => command.instructions),
    ...tools.flatMap((each) =>
      (each.run.args ?? []).filter((arg) => typeof arg !== "string").map((arg) => arg.file),
    ),
  ];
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
  const prerequisites = value.prerequisites ?? [];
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
      value.files.some((file) => file.path === path && file.content.trim()),
      `${path}: a contribution names it, so it must be a nonempty packaged file with matching case`,
    );
  }
  requireValue(
    Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_BUNDLE_BYTES,
    "bundle exceeds 4 MiB",
  );
  return value;
}
export function parseBundleV2(raw) {
  return validateBundleV2(JSON.parse(decode(raw, "bundle")));
}
export function validatePublicationBundleV2(raw) {
  const bundle = parseBundleV2(raw);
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
/**
 * `catalog.v2.json` as the registry publishes it: what Devlyn 0.6.0 reads (a key it does not
 * know is ignored), with every withdrawal and listing strict and one listing an id.
 */
export function validateFeed(value) {
  requireValue(isObject(value), "feed: expected an object");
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
  requireValue(
    Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_BUNDLE_BYTES,
    "feed exceeds 4 MiB",
  );
  return value;
}
/**
 * A feed's bytes: plain JSON, so every reader sees what the registry checked. Outside strings
 * only whitespace may differ from its compact form: no repeated key, and every number and
 * string in its shortest form.
 */
export function parseFeed(raw) {
  const source = decode(raw, "feed");
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new Error(`feed: not JSON (${error.message})`);
  }
  const compact = source.replace(/"(?:[^"\\]|\\[^])*"|[ \t\n\r]+/g, (match) =>
    match.startsWith('"') ? match : "",
  );
  requireValue(
    compact === JSON.stringify(value),
    "feed: write plain JSON: no repeated keys, and numbers and strings in their shortest form",
  );
  return validateFeed(value);
}
