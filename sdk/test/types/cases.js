// @ts-check
// Type cases for Devlyn's own `tsc --noEmit --allowJs --checkJs --strictNullChecks`: each
// positive is a value Devlyn sends or accepts, and each negative, under @ts-expect-error, one
// the host refuses. If the kit's types stop telling them apart, the check fails.

/** @type {import("devlyn-plugin").WorkerRequest} */
export const project = { jsonrpc: "2.0", id: 1, method: "project.get", params: {} };
/** @type {import("devlyn-plugin").WorkerRequest} */
export const reset = { jsonrpc: "2.0", id: 2, method: "status.set", params: { id: "count", text: null } };
/** @type {import("devlyn-plugin").WorkerRequest} */
export const live = { jsonrpc: "2.0", id: 3, method: "status.set", params: { id: "count", text: "Counted 2", tone: "ok" } };
/** @type {import("devlyn-plugin").DevlynAnswer} */
export const tooLarge = { jsonrpc: "2.0", id: null, error: { code: -32003, message: "too-large", data: { code: "too-large" } } };
/** @type {import("devlyn-plugin").ManifestV2} */
export const nullable = {
  manifestVersion: 2,
  id: "your-name.case",
  version: "0.1.0",
  devlyn: ">=0.6.0",
  name: "Case",
  description: "Null main and command, which Devlyn reads as none.",
  license: "MIT",
  main: null,
  contributes: { statusItems: [{ id: "s", text: "Ready", tooltip: "State.", icon: "check", command: null }] },
};

/** @type {import("devlyn-plugin").WorkerRequest} */
// @ts-expect-error: project.get takes no params.
export const projectWithParams = { jsonrpc: "2.0", id: 4, method: "project.get", params: { name: "x" } };
/** @type {import("devlyn-plugin").WorkerRequest} */
// @ts-expect-error: settings.get takes no params.
export const settingsWithParams = { jsonrpc: "2.0", id: 6, method: "settings.get", params: { id: "greeting" } };
/** @type {import("devlyn-plugin").WorkerRequest} */
// @ts-expect-error: a reset to the declared text carries no tone.
export const tonedReset = { jsonrpc: "2.0", id: 5, method: "status.set", params: { id: "count", text: null, tone: "ok" } };
/** @type {import("devlyn-plugin").DevlynAnswer} */
// @ts-expect-error: only an error is answered with a null id.
export const nullResult = { jsonrpc: "2.0", id: null, result: null };
