// @ts-check
// Devlyn Sample's table, an editor's page (docs/views.md): Devlyn gives it the file it shows with init, as text, and
// keeps the file itself; this page only shows it. It hears messages as "message" events on
// window and sends its own with window.ipc.postMessage.

/** @param {import("devlyn-plugin").PageMessage} message */
const send = (message) => window.ipc.postMessage(JSON.stringify(message));

/**
 * The rows of `text`, read in one pass: fields end at commas, records at line ends, and a field
 * in double quotes holds commas, line ends and doubled quotes. A blank line is no row.
 * @param {string} text
 */
function parse(text) {
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let field = "";
  let quoted = false;
  const end = () => {
    if (row.length > 0 || field !== "") rows.push([...row, field]);
    row = [];
    field = "";
  };
  for (let at = 0; at < text.length; at++) {
    const c = text[at];
    if (quoted) {
      if (c === '"' && text[at + 1] === '"') {
        field += '"';
        at++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[at + 1] === "\n") at++;
      end();
    } else field += c;
  }
  end();
  return rows;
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
