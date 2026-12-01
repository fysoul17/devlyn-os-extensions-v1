// `init`: a template's files written into a new or nearly empty folder, under a local id.
import { constants } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The templates `init --template` makes, each in templates/<name>/ (docs/manifest.md). */
export const TEMPLATES = ["agent", "worker", "commands", "panel", "editor", "theme"];
/** What a folder may already hold for `init`: the pointers Devlyn writes, and its own marker. */
const POINTERS = ["AGENTS.md", "CLAUDE.md", ".devlyn"];

/** `name` as a product slug: lower-case letters, digits and `-`, starting with a letter. */
export function slug(name) {
  const words = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const named = /^[a-z]/.test(words) ? words : words ? `x-${words}` : "extension";
  return named.slice(0, 64).replace(/-+$/, "");
}

/**
 * Template `name` written into `directory`, which is new, empty or holds only the pointer files:
 * a pointer already there is the folder's own and stays. The id is `local.<folder>`.
 */
export async function init(directory, name) {
  if (!TEMPLATES.includes(name))
    throw new Error(`No template ${JSON.stringify(name)}: use one of ${TEMPLATES.join(", ")}`);
  const target = resolve(directory);
  await mkdir(target, { recursive: true });
  const present = await readdir(target);
  const others = present.filter((entry) => !POINTERS.includes(entry));
  if (others.length > 0)
    throw new Error(
      `${target} already holds ${others.slice(0, 3).join(", ")}: init writes into a new folder, or one that holds only ${POINTERS.join(", ")}`,
    );
  const id = `local.${slug(basename(target))}`;
  const source = new URL(`./templates/${name}/`, import.meta.url);
  for (const entry of await readdir(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const from = join(entry.parentPath ?? entry.path, entry.name);
    const path = relative(fileURLToPath(source), from);
    if (present.includes(path)) continue;
    const to = join(target, path);
    await mkdir(dirname(to), { recursive: true });
    if (path === "plugin.json") await writeFile(to, await named(from, id), { flag: "wx" });
    else await copyFile(from, to, constants.COPYFILE_EXCL);
  }
  return `Created ${id} from the ${name} template in ${target}\nRead its AGENTS.md, then run:\n  devlyn-plugin validate ${JSON.stringify(target)}\n  devlyn-plugin pack ${JSON.stringify(target)}`;
}

/** The template's plugin.json at `path` as written, its top-level id `id`. */
async function named(path, id) {
  const text = await readFile(path, "utf8");
  // Each template writes the manifest's own id first, before any contribution's.
  const written = text.replace(/"id": "[^"]*"/, `"id": ${JSON.stringify(id)}`);
  if (JSON.parse(written).id !== id) throw new Error(`${path}: its first "id" is not the manifest's`);
  return written;
}
