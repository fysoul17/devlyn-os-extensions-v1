#!/usr/bin/env node
import { main } from "./cli.mjs";

main(process.argv.slice(2)).then(
  (output) => {
    const { text, code = 0 } = typeof output === "string" ? { text: output } : output;
    process.stdout.write(`${text}\n`);
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`devlyn-plugin: ${error.message}\n`);
    process.exitCode = error.exitCode ?? 1;
  },
);
