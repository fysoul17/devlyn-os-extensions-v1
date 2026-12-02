// `guide [page]`: the agent's manual and its reference pages, printed from docs/ and the types.
import { readFile } from "node:fs/promises";

export const PAGES = ["manifest", "program", "pages", "publish", "types"];
const KIT = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8")).version;

const read = async (path) => (await readFile(new URL(path, import.meta.url), "utf8")).trim();

/** The types a program, a page and a test use: index.d.ts from manifest version 2 on, and test.d.ts. */
async function types() {
  const declarations = await read("./index.d.ts");
  const [start, end] = ["// Manifest version 2", "export const MAX_BUNDLE_BYTES"].map((mark) => declarations.indexOf(mark));
  if (start === -1 || end === -1) throw new Error("index.d.ts lost the marks guide types prints between");
  return `# Types

A program or a page in JavaScript can name each message's type: start the file with \`// @ts-check\` and write \`/** @type {import("devlyn-plugin").PageMessage} */\`. An editor that resolves devlyn-plugin checks every message you build; the package carries no types.

\`\`\`ts
${declarations.slice(start, end).trim()}
\`\`\`

## devlyn-plugin/test

\`\`\`ts
${await read("./test.d.ts")}
\`\`\``;
}

export async function guide(page) {
  if (page === undefined) return `${await read("./docs/guide.md")}\n\n(devlyn-plugin ${KIT})`;
  if (!PAGES.includes(page)) throw new Error(`No guide page ${JSON.stringify(page)}: use one of ${PAGES.join(", ")}`);
  return page === "types" ? types() : read(`./docs/${page}.md`);
}
