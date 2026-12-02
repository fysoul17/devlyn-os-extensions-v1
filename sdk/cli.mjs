// The devlyn-plugin command: each command in a module of its own.
import { parseArgs } from "node:util";
import { guide, PAGES } from "./guide.mjs";
import { init, TEMPLATES } from "./init.mjs";
import { pack, validate } from "./pack.mjs";
import { submit } from "./submit.mjs";
import { test } from "./tester/command.mjs";

export { buildBundle } from "./pack.mjs";
export { TEMPLATES };

const HELP = `devlyn-plugin guide [${PAGES.join("|")}]
devlyn-plugin init <folder> --template ${TEMPLATES.join("|")}
devlyn-plugin test [folder-or-bundle] [--json]
devlyn-plugin validate <folder-or-bundle>
devlyn-plugin pack <folder> [output.devlyn-plugin] [--id <publisher.product>] [--version <x.y.z>]
devlyn-plugin submit <bundle> --url <HTTPS-release-asset> [--open]

devlyn-plugin guide is the manual: start there. Node.js 20.11+ (21.2+ on 21) required.`;

/** `args` read as `options` and at most `most` positionals, at least `least`; else the help. */
function read(args, options, least, most) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({ args, options, allowPositionals: true }));
  } catch (error) {
    throw new Error(`${error.message}\n\n${HELP}`);
  }
  if (positionals.length < least || positionals.length > most) throw new Error(HELP);
  return { values, positionals };
}

/** The command's output: its text, or for `test` `{ text, code }`. */
export async function main(args, fetcher = fetch) {
  const [command, ...rest] = args;
  switch (command) {
    case undefined:
    case "help":
    case "--help":
      return HELP;
    case "guide":
      return guide(read(rest, {}, 0, 1).positionals[0]);
    case "init": {
      const { values, positionals } = read(rest, { template: { type: "string" } }, 1, 1);
      if (values.template === undefined) throw new Error(`Choose a template: --template ${TEMPLATES.join("|")}\n\n${HELP}`);
      return init(positionals[0], values.template);
    }
    case "test":
      return test(rest);
    case "validate":
      return validate(read(rest, {}, 1, 1).positionals[0]);
    case "pack": {
      const { values, positionals } = read(rest, { id: { type: "string" }, version: { type: "string" } }, 1, 2);
      const as = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
      return pack(positionals[0], positionals[1], as);
    }
    case "submit": {
      const { values, positionals } = read(rest, { url: { type: "string" }, open: { type: "boolean" } }, 1, 1);
      if (values.url === undefined) throw new Error(HELP);
      return submit(positionals[0], values.url, Boolean(values.open), fetcher);
    }
    default:
      throw new Error(HELP);
  }
}
