// @ts-check
// Devlyn Sample's background program (docs/worker.md): it counts pings in its data, shows them
// on its status item, tells its open views, and answers the panel's question. stderr is Output.
// The owner's label is the panel's to show: a status text holds at most 24 characters, so the
// item keeps a short caption of its own.
import { createInterface } from "node:readline";

/** @typedef {import("devlyn-plugin").WorkerRequests} Requests */
/** @typedef {import("devlyn-plugin").WorkerResults} Results */

let next = 0;
/** @type {Map<number | string, { resolve: (result: any) => void, reject: (error: Error) => void }>} */
const waiting = new Map();

/** @param {import("devlyn-plugin").WorkerRequest | import("devlyn-plugin").WorkerNotice | import("devlyn-plugin").WorkerAnswer} message */
function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}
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
async function pings() {
  const { value } = await call("data.get", { key: "pings" });
  return typeof value === "number" ? value : 0;
}
/** @param {number} count */
async function show(count) {
  await call("status.set", { id: "pings", text: `Pings ${count > 999999 ? "999999+" : count}`, tone: "ok" });
  write({ jsonrpc: "2.0", method: "view.post", params: { params: { pings: count } } });
}
async function ping() {
  const count = (await pings()) + 1;
  await call("data.set", { key: "pings", value: count });
  await show(count);
}
/**
 * Answers Devlyn's request `id` with what `work` gives, or an error.
 * @param {number} id
 * @param {Promise<import("devlyn-plugin").JsonValue>} work
 */
function serve(id, work) {
  work.then(
    (result) => write({ jsonrpc: "2.0", id, result }),
    (error) => {
      console.error(`Sample: ${error.message}`);
      write({ jsonrpc: "2.0", id, error: { code: -32000, message: error.message } });
    },
  );
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = /** @type {import("devlyn-plugin").DevlynLine} */ (JSON.parse(line));
  if (!("method" in message)) {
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
  } else if (message.method === "command.run") {
    serve(message.id, ping().then(() => null));
  } else if (message.method === "view.request") {
    serve(message.id, pings().then((count) => ({ pings: count })));
  }
});

pings()
  .then(show)
  .then(
    () => console.error("Sample: ready."),
    (error) => console.error(`Sample: Devlyn refused a call: ${error.message}`),
  );
