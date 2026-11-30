// @ts-check
// One message with a wrong parameter, for Devlyn's own type check of the kit
// (`tsc --noEmit --allowJs --checkJs` over the templates, the sample and this file): if the
// kit's types ever stopped refusing it, the unused directive below would fail that check.

/** @type {import("devlyn-plugin").WorkerRequest} */
// @ts-expect-error: data.get takes its key as text.
export const wrong = { jsonrpc: "2.0", id: 1, method: "data.get", params: { key: 5 } };
