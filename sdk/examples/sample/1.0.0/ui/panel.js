// @ts-check
// Devlyn Sample's panel (docs/views.md): it asks its background program how many pings there are
// and hears each new count the program posts.

/** @param {import("devlyn-plugin").PageMessage} message */
const send = (message) => window.ipc.postMessage(JSON.stringify(message));
const label = /** @type {HTMLElement} */ (document.getElementById("label"));
const pings = /** @type {HTMLElement} */ (document.getElementById("pings"));
const state = /** @type {HTMLElement} */ (document.getElementById("state"));
let next = 0;

function askWorker() {
  send({ type: "worker", id: ++next, params: { ask: "pings" } });
}

window.addEventListener("message", (event) => {
  const data = /** @type {import("devlyn-plugin").DevlynMessage} */ (event.data);
  if (data.type === "init") {
    for (const [name, value] of Object.entries(data.theme))
      document.documentElement.style.setProperty(`--${name}`, value);
    label.textContent = String(data.settings.label);
    askWorker();
  } else if (data.type === "settings") {
    label.textContent = String(data.settings.label);
  } else if (data.type === "answer") {
    if (data.error) state.textContent = `No answer: ${data.error}`;
    else pings.textContent = String(/** @type {{ pings: number }} */ (data.result).pings);
  } else if (data.type === "post") {
    pings.textContent = String(/** @type {{ pings: number }} */ (data.params).pings);
  }
});

document.getElementById("ask")?.addEventListener("click", askWorker);
send({ type: "ready" });
