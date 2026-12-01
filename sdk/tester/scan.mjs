// What `devlyn-plugin test` reads in a package without running it: each script's imports, and
// each page against the header Devlyn serves pages under (docs/pages.md): no inline script, no
// script from the network, every script and style a packaged file.
import { isBuiltin } from "node:module";
import { posix } from "node:path";

const SCRIPT = /\.(?:mjs|cjs|js)$/;
/** Where a script names another module: static imports and exports, import(), require(). */
const NAMES = [
  /^\s*(?:import|export)\b[^;'"`]*?\bfrom\s*(["'])([^"'\n]+)\1/gm,
  /^\s*import\s*(["'])([^"'\n]+)\1/gm,
  /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
  /\brequire\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
];
const URL_LIKE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** The line number of each index of `text`. */
function lines(text) {
  const starts = [0];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  return (index) => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= index) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}
/** Whether the text before a name on its line makes it a comment, as a JSDoc type's import() is. */
const COMMENT = /\/\/|\/\*|^\s*\*/;

/** The package path `reference` names from the file at `from`, or null when it leaves the package. */
function packaged(from, reference) {
  let path = reference.split(/[?#]/)[0];
  try {
    path = decodeURI(path);
  } catch {
    // A malformed escape names the file as written.
  }
  const joined = path.startsWith("/") ? path.slice(1) : posix.join(posix.dirname(from), path);
  const normal = posix.normalize(joined);
  return normal.startsWith("../") || normal === ".." ? null : normal;
}

/** Each module `script` names, with its line. */
function names(script) {
  const text = script.content;
  const lineOf = lines(text);
  return NAMES.flatMap((pattern) =>
    [...text.matchAll(pattern)]
      .filter((match) => !COMMENT.test(text.slice(text.lastIndexOf("\n", match.index) + 1, match.index)))
      .map((match) => ({
        name: match[2],
        line: lineOf(match.index + match[0].indexOf(match[2])),
        required: pattern === NAMES[3],
      })),
  );
}

/** Elements whose content is text to a browser, never markup or a comment. */
const RAW = ["script", "style", "textarea", "title"];
const blank = (text) => text.replace(/[^\n]/g, " ");

/** Where the tag starting at `from` ends: its first `>` outside a quoted attribute value. */
function tagEnd(html, from) {
  let quote = null;
  for (let at = from + 1; at < html.length; at++) {
    const c = html[at];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return at + 1;
  }
  return html.length;
}

/**
 * `html` with each comment blanked, its line ends kept, so nothing in one reads as markup. A
 * comment opens only where markup is read: never inside a tag (a quoted attribute value) or in
 * the text of a script, a style, a textarea or a title.
 */
function uncommented(html) {
  const lower = html.toLowerCase();
  let kept = "";
  for (let at = 0; at < html.length; ) {
    const open = html.indexOf("<", at);
    if (open === -1) return kept + html.slice(at);
    kept += html.slice(at, open);
    if (html.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      at = close === -1 ? html.length : close + 3;
      kept += blank(html.slice(open, at));
      continue;
    }
    at = tagEnd(html, open);
    const tag = html.slice(open, at);
    kept += tag;
    const name = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(tag)?.[1].toLowerCase();
    if (RAW.includes(name) && !tag.endsWith("/>")) {
      const close = lower.indexOf(`</${name}`, at);
      const end = close === -1 ? html.length : close;
      kept += html.slice(at, end);
      at = end;
    }
  }
  return kept;
}

/** Each tag of `html`: its name, attributes, position, and for a script or style its inline text. */
function tags(source) {
  const html = uncommented(source);
  const found = [];
  const lineOf = lines(html);
  const lower = html.toLowerCase();
  for (const match of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g)) {
    const tag = match[1].toLowerCase();
    const attributes = new Map();
    for (const [, name, ...values] of match[2].matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))
      attributes.set(name.toLowerCase(), values.find((value) => value !== undefined) ?? "");
    const after = match.index + match[0].length;
    const close = tag === "script" || tag === "style" ? lower.indexOf(`</${tag}`, after) : -1;
    const inline = close === -1 ? "" : html.slice(after, close);
    found.push({ tag, attributes, line: lineOf(match.index), inline });
  }
  return found;
}

/**
 * What is wrong with `bundle`'s files and pages, as `{ files, pages }`: lists of problems, each a
 * line naming the file, the line and the rule. `pageCount` is how many pages there are.
 */
export function scan(bundle) {
  const contents = new Map(bundle.files.map((file) => [file.path, file.content]));
  const contributes = bundle.manifest.contributes ?? {};
  const pagePaths = [...(contributes.panels ?? []), ...(contributes.editors ?? [])].map((view) => view.page);
  const pages = [];
  const pageScripts = new Set();
  // A script or style a page loads: a packaged file, never one from the network.
  const loads = (from, line, reference, kind) => {
    const where = `${from}:${line}`;
    if (URL_LIKE.test(reference)) return pages.push(`${where}: the ${kind} ${reference} is not a packaged file; Devlyn loads only the package's own`);
    const path = packaged(from, reference);
    if (path === null || !contents.has(path))
      return pages.push(`${where}: the ${kind} ${reference} is not packaged: list it in plugin.files.json`);
    if (kind === "script") pageScripts.add(path);
    if (kind === "style" && !read.has(path)) (read.add(path), imports(path, contents.get(path), 1));
  };
  // Each packaged style is read once, so styles that import each other end.
  const read = new Set();
  // The styles `text` imports, `text` written at `line` of `path`.
  const imports = (path, text, line) => {
    const lineOf = lines(text);
    for (const match of text.matchAll(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1/g))
      loads(path, line + lineOf(match.index) - 1, match[2], "style");
  };
  for (const page of new Set(pagePaths)) {
    const html = contents.get(page);
    for (const { tag, attributes, line, inline } of tags(html)) {
      const where = `${page}:${line}`;
      for (const [name, value] of attributes) {
        if (/^on[a-z]+$/.test(name) && name !== "open") pages.push(`${where}: ${name}= is an inline script, which Devlyn blocks: listen in a packaged script`);
        else if (/^\s*javascript:/i.test(value)) pages.push(`${where}: a javascript: address is an inline script, which Devlyn blocks`);
      }
      if (tag === "script" && attributes.has("src")) loads(page, line, attributes.get("src"), "script");
      else if (tag === "script" && inline.trim())
        pages.push(`${where}: an inline script, which Devlyn blocks: move it into a packaged .js file`);
      else if (tag === "link" && /(?:^|\s)stylesheet(?:\s|$)/i.test(attributes.get("rel") ?? ""))
        loads(page, line, attributes.get("href") ?? "", "style");
      else if (tag === "style") imports(page, inline, line);
    }
  }
  const files = [];
  const queue = [...pageScripts];
  for (const path of queue) {
    for (const { name, line } of names({ content: contents.get(path) })) {
      // A browser resolves only a URL or a path starting ./, ../ or /: a bare name is none.
      if (!URL_LIKE.test(name) && !/^\.{0,2}\//.test(name)) {
        pages.push(`${path}:${line}: it imports ${name}, a bare module name a page cannot load: import a packaged file by its path, as ./${name}.js`);
        continue;
      }
      const target = URL_LIKE.test(name) ? null : packaged(path, name);
      if (target === null || !contents.has(target)) loads(path, line, name, "script");
      else if (!pageScripts.has(target)) (pageScripts.add(target), queue.push(target));
    }
  }
  for (const script of bundle.files.filter((file) => SCRIPT.test(file.path) && !pageScripts.has(file.path))) {
    for (const { name, line, required } of names(script)) {
      const where = `${script.path}:${line}`;
      if (name.startsWith("./") || name.startsWith("../")) {
        const path = packaged(script.path, name);
        const candidates = required ? ["", ".js", ".json", ".cjs", "/index.js"].map((end) => `${path}${end}`) : [path];
        if (path === null || !candidates.some((each) => contents.has(each)))
          files.push(`${where}: it imports ${name}, which plugin.files.json does not list`);
      } else if (!isBuiltin(name))
        files.push(`${where}: it imports ${name}, which is not packaged: Devlyn installs no packages, so use Node's built-ins or package the file`);
    }
  }
  return { files, pages, pageCount: new Set(pagePaths).size };
}
