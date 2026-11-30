// @ts-check
// A background program that handles a command (docs/worker.md). The owner runs `count` from the
// palette or by pressing the status item, and Devlyn sends `command.run`; the program counts in
// its data and sets the item's text and tone live. stderr is Devlyn's Output while you develop.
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
/** @param {import("devlyn-plugin").WorkerAnswer} answer */
function reply(answer) {
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}

async function show() {
  const { value } = await call("data.get", { key: "count" });
  const count = typeof value === "number" ? value : 0;
  await call("status.set", { id: "count", text: `Counted ${count}`, tone: count < 10 ? "ok" : "warn" });
  return count;
}

/** @param {string} command */
async function run(command) {
  if (command !== "count") throw new Error(`no command ${command}`);
  const { value } = await call("data.get", { key: "count" });
  await call("data.set", { key: "count", value: (typeof value === "number" ? value : 0) + 1 });
  return show();
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = /** @type {import("devlyn-plugin").DevlynLine} */ (JSON.parse(line));
  if ("method" in message) {
    if (message.method === "command.run") {
      const { id } = message;
      run(message.params.id).then(
        () => reply({ jsonrpc: "2.0", id, result: null }),
        (error) => {
          console.error(`Count once failed: ${error.message}`);
          reply({ jsonrpc: "2.0", id, error: { code: -32000, message: error.message } });
        },
      );
    }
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

show().then(
  (count) => console.error(`Ready: counted ${count} so far.`),
  (error) => console.error(`Devlyn refused a call: ${error.message}`),
);
