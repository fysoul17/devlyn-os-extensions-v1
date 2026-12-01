import {
  array,
  decode,
  ENGINES,
  files,
  httpsUrl,
  identifier,
  MAX_BUNDLE_BYTES,
  object,
  pluginId,
  requireValue,
  string,
  unique,
  validateArtifactUrl,
  validatePath,
  version,
} from "./rules.mjs";

export { MAX_BUNDLE_BYTES, sha256, validateArtifactUrl, validatePath } from "./rules.mjs";
export * from "./v2.mjs";
export const REGISTRY_REPOSITORY = "fysoul17/devlyn-os-extensions-v1";
export function validateSourceArtifactUrl(value) {
  validateArtifactUrl(value);
  const url = new URL(value);
  requireValue(
    !value.includes("?") &&
      ((url.hostname === "github.com" &&
        /^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/.test(url.pathname)) ||
        (url.hostname === "raw.githubusercontent.com" &&
          /^\/[^/]+\/[^/]+\/[^/]+\/.+/.test(url.pathname))),
    "Submission requires a stable public GitHub release asset or raw content URL without query parameters; do not submit private or signed download links",
  );
  return value;
}
export async function downloadArtifact(url, fetcher = fetch) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    validateArtifactUrl(url);
    const response = await fetcher(url, {
      redirect: "manual",
      credentials: "omit",
      signal: AbortSignal.timeout(15000),
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      requireValue(location, "Artifact redirect has no Location");
      url = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Artifact download failed: HTTP ${response.status}`);
    }
    requireValue(response.body, "Artifact response has no body");
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        requireValue(length <= MAX_BUNDLE_BYTES, "Artifact exceeds 4 MiB");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
    return Buffer.concat(chunks);
  }
  throw new Error("Artifact exceeded five redirects");
}
export function validateManifest(value) {
  object(
    value,
    [
      "schemaVersion",
      "id",
      "name",
      "version",
      "description",
      "license",
      "engines",
      "commands",
      "prerequisites",
    ],
    "manifest",
  );
  requireValue(value.schemaVersion === 1, "manifest: unsupported schemaVersion");
  pluginId(value.id);
  version(value.version);
  string(value.name, 80, "name");
  string(value.description, 1000, "description");
  string(value.license, 128, "license");
  array(value.engines, 1, 4, "engines");
  requireValue(
    value.engines.every((engine) => ENGINES.has(engine)),
    "engines: unsupported engine",
  );
  unique(value.engines, "engines");
  array(value.commands, 1, 32, "commands");
  for (const command of value.commands) {
    object(command, ["id", "title", "description", "instructions", "inputs"], "command");
    identifier(command.id, "command.id");
    string(command.title, 80, "command.title");
    string(command.description, 500, "command.description");
    validatePath(command.instructions);
    array(command.inputs, 0, 8, "command.inputs");
    for (const input of command.inputs) {
      object(input, ["id", "label", "type", "required"], "input");
      identifier(input.id, "input.id");
      string(input.label, 80, "input.label");
      requireValue(
        input.type === "text" || input.type === "multiline",
        "input.type: expected text or multiline",
      );
      requireValue(typeof input.required === "boolean", "input.required: expected boolean");
    }
    unique(
      command.inputs.map((input) => input.id),
      "command.inputs",
    );
  }
  unique(
    value.commands.map((command) => command.id),
    "commands",
  );
  array(value.prerequisites, 0, 16, "prerequisites");
  for (const prerequisite of value.prerequisites) {
    object(prerequisite, ["command", "name", "url"], "prerequisite");
    requireValue(
      typeof prerequisite.command === "string" &&
        prerequisite.command.length <= 64 &&
        /^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(prerequisite.command),
      "prerequisite.command: expected a bare executable name",
    );
    string(prerequisite.name, 80, "prerequisite.name");
    httpsUrl(prerequisite.url, "prerequisite.url");
  }
  unique(
    value.prerequisites.map((prerequisite) => prerequisite.command),
    "prerequisites",
  );
  return value;
}
export function validateBundle(value) {
  object(value, ["schemaVersion", "manifest", "files"], "bundle");
  requireValue(value.schemaVersion === 1, "bundle: unsupported schemaVersion");
  validateManifest(value.manifest);
  files(value.files);
  for (const command of value.manifest.commands) {
    requireValue(
      value.files.some((file) => file.path === command.instructions && file.content.trim()),
      `command ${command.id}: instructions must name a nonempty packaged file with matching case`,
    );
  }
  requireValue(
    Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_BUNDLE_BYTES,
    "bundle exceeds 4 MiB",
  );
  return value;
}
export function parseBundle(raw) {
  return validateBundle(JSON.parse(decode(raw, "bundle")));
}
export function validatePublicationBundle(raw) {
  const bundle = parseBundle(raw);
  requireValue(
    Buffer.from(raw).equals(Buffer.from(JSON.stringify(bundle))),
    "Publication requires exact compact pack output; repack from source, then upload and submit the new digest",
  );
  return bundle;
}
/** The publisher of the id `init` gives a folder: private to one Devlyn, never in the catalog. */
export const LOCAL_PUBLISHER = "local";
/** A catalog id: `publisher.product`, never under the local publisher. */
export function validatePublicId(value) {
  pluginId(value);
  requireValue(
    !value.startsWith(`${LOCAL_PUBLISHER}.`),
    `id: ${value} is a local id, private to one Devlyn. Pack with --id <publisher.product> to publish (devlyn-plugin guide publish).`,
  );
  return value;
}
export function validateSubmission(value) {
  object(value, ["id", "version", "bundleUrl", "sha256"], "submission");
  validatePublicId(value.id);
  version(value.version);
  validateArtifactUrl(value.bundleUrl);
  requireValue(
    typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256),
    "sha256: expected 64 lowercase hexadecimal characters",
  );
  return value;
}
export function validateCatalog(value) {
  object(value, ["schemaVersion", "plugins", "revoked"], "catalog");
  requireValue(value.schemaVersion === 1, "catalog: unsupported schemaVersion");
  array(value.plugins, 0, 256, "catalog.plugins");
  array(value.revoked, 0, 1024, "catalog.revoked");
  for (const entry of value.plugins) {
    object(entry, ["manifest", "bundleUrl", "sha256"], "catalog entry");
    validateManifest(entry.manifest);
    validateSubmission({
      id: entry.manifest.id,
      version: entry.manifest.version,
      bundleUrl: entry.bundleUrl,
      sha256: entry.sha256,
    });
  }
  unique(
    value.plugins.map((entry) => entry.manifest.id),
    "catalog.plugins",
  );
  for (const entry of value.revoked) {
    object(entry, ["id", "version", "reason"], "revoked release");
    pluginId(entry.id);
    version(entry.version);
    string(entry.reason, 1000, "revoked.reason");
  }
  unique(
    value.revoked.map((entry) => `${entry.id}@${entry.version}`),
    "catalog.revoked",
  );
  requireValue(
    !value.plugins.some((entry) =>
      value.revoked.some(
        (revoked) => revoked.id === entry.manifest.id && revoked.version === entry.manifest.version,
      ),
    ),
    "catalog: an active release is revoked",
  );
  requireValue(
    Buffer.byteLength(JSON.stringify(value), "utf8") <= MAX_BUNDLE_BYTES,
    "catalog exceeds 4 MiB",
  );
  return value;
}
