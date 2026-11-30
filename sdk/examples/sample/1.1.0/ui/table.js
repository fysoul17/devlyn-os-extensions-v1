// @ts-check
// Devlyn Sample's table, an editor's page (docs/views.md): Devlyn gives it the file it shows with init, as text, and
// keeps the file itself; this page only shows it. It hears messages as "message" events on
// window and sends its own with window.ipc.postMessage.

/** @param {import("devlyn-plugin").PageMessage} message */
const send = (message) => window.ipc.postMessage(JSON.stringify(message));

/**
 * The rows of `text`, comma-separated, a field in double quotes holding commas or quotes.
 * @param {string} text
 */
function parse(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => {
      const fields = [];
      for (const [, quoted, plain] of line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g))
        fields.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
      return fields;
    });
}

/** @param {string[][]} rows */
function draw(rows) {
  const table = /** @type {HTMLTableElement} */ (document.getElementById("rows"));
  table.replaceChildren();
  rows.forEach((fields, at) => {
    const row = document.createElement("tr");
    for (const field of fields) {
      const cell = document.createElement(at === 0 ? "th" : "td");
      cell.textContent = field;
      row.append(cell);
    }
    table.append(row);
  });
}

window.addEventListener("message", (event) => {
  const data = /** @type {import("devlyn-plugin").DevlynMessage} */ (event.data);
  if (data.type !== "init" || !data.document) return;
  for (const [name, value] of Object.entries(data.theme))
    document.documentElement.style.setProperty(`--${name}`, value);
  const name = /** @type {HTMLElement} */ (document.getElementById("name"));
  name.textContent = data.document.name;
  draw(parse(data.document.text));
});

send({ type: "ready" });
