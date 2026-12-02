// @ts-check
// A panel's page (devlyn-plugin guide pages). Devlyn serves it from the package under its own header, so its
// scripts and styles are packaged files, never inline. It hears Devlyn's messages as "message"
// events on window and sends its own with window.ipc.postMessage; an answer carries its id.

/** @param {import("devlyn-plugin").PageMessage} message */
const send = (message) => window.ipc.postMessage(JSON.stringify(message));
const heading = /** @type {HTMLElement} */ (document.getElementById("heading"));
const note = /** @type {HTMLTextAreaElement} */ (document.getElementById("note"));
const state = /** @type {HTMLElement} */ (document.getElementById("state"));
/** @type {Map<number | string, { then: (result: any) => void, fail: (error: string) => void }>} */
const waiting = new Map();
let next = 0;
/** Each Keep press, refused here or sent: only the latest one says how it went. */
let attempt = 0;

/**
 * Sends the message `make` builds with a new id; `then` hears its answer's result, `fail` its
 * error.
 * @param {(id: number) => import("devlyn-plugin").PageMessage} make
 * @param {(result: any) => void} then
 * @param {(error: string) => void} fail
 */
function ask(make, then, fail) {
  const id = ++next;
  waiting.set(id, { then, fail });
  send(make(id));
}

window.addEventListener("message", (event) => {
  const data = /** @type {import("devlyn-plugin").DevlynMessage} */ (event.data);
  if (data.type === "init") {
    for (const [name, value] of Object.entries(data.theme))
      document.documentElement.style.setProperty(`--${name}`, value);
    heading.textContent = String(data.settings.heading);
    ask(
      (id) => ({ type: "data.get", id, key: "note" }),
      (result) => {
        note.value = typeof result.value === "string" ? result.value : "";
      },
      (error) => {
        state.textContent = `Devlyn refused it: ${error}`;
      },
    );
  } else if (data.type === "settings") {
    heading.textContent = String(data.settings.heading);
  } else if (data.type === "answer") {
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) asked?.fail(data.error);
    else asked?.then(data.result);
  }
});

/** The most a kept value may take, written as JSON: Devlyn keeps at most 64 KiB. */
const MAX_VALUE = 64 * 1024;

document.getElementById("keep")?.addEventListener("click", () => {
  const mine = ++attempt;
  const value = note.value;
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_VALUE) {
    state.textContent = "Too long to keep: a note holds at most 64 KiB.";
    return;
  }
  state.textContent = "Keeping...";
  ask(
    (id) => ({ type: "data.set", id, key: "note", value }),
    () => {
      if (mine === attempt) state.textContent = "Kept.";
    },
    (error) => {
      if (mine === attempt) state.textContent = `Devlyn refused it: ${error}`;
    },
  );
});
// A link opens in the owner's browser only when they click it.
document.getElementById("guide")?.addEventListener("click", (event) => {
  event.preventDefault();
  send({ type: "link", url: "https://github.com/fysoul17/devlyn-os-extensions-v1#build-a-plugin" });
});

send({ type: "ready" });
