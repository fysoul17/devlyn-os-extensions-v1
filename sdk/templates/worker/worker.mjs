// @ts-check
// A background program for Devlyn (docs/worker.md). Devlyn runs this file with its own Node, in
// the project's folder, while the owner allows it. It speaks JSON-RPC 2.0, one message a line:
// its requests on stdout, Devlyn's answers and notices on stdin. stderr is the Output Devlyn
// shows while you develop, so print there what you want to see.
import { createInterface } from "node:readline";

/** @typedef {import("devlyn-plugin").WorkerRequests} Requests */
/** @typedef {import("devlyn-plugin").WorkerResults} Results */

let next = 0;
/** @type {Map<number | string, { resolve: (result: any) => void, reject: (error: Error) => void }>} */
const waiting = new Map();

/**
 * Asks Devlyn `method`: resolves with its result, or rejects with its code's name.
 * @template {keyof Requests} M
 * @param {M} method
 * @param {Requests[M]} params
 * @returns {Promise<Results[M]>}
 */
function call(method, params) {
  const id = ++next;
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = /** @type {import("devlyn-plugin").DevlynLine} */ (JSON.parse(line));
  if ("method" in message) {
    if (message.method === "settings.changed")
      console.error(`The greeting is now ${JSON.stringify(message.params.values.greeting)}.`);
    return;
  }
  if ("error" in message) {
    // An id of null: Devlyn could not read one of our lines, which was past the line bound.
    if (message.id === null) console.error(`Devlyn refused a line: ${message.error.data.code}`);
    else {
      waiting.get(message.id)?.reject(new Error(message.error.data.code));
      waiting.delete(message.id);
    }
    return;
  }
  waiting.get(message.id)?.resolve(message.result);
  waiting.delete(message.id);
});

async function start() {
  const project = await call("project.get", {});
  const { values } = await call("settings.get", {});
  const { value } = await call("data.get", { key: "starts" });
  const starts = (typeof value === "number" ? value : 0) + 1;
  await call("data.set", { key: "starts", value: starts });
  console.error(`${values.greeting}, ${project.name}: this is start ${starts} here.`);
}

start().catch((error) => console.error(`Devlyn refused a call: ${error.message}`));
