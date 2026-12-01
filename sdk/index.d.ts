// Types of the devlyn-plugin kit. A template's or your own JavaScript can use them with
// `// @ts-check` and JSDoc, as `/** @type {import("devlyn-plugin").PageMessage} */`.

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type PluginEngine = "claude" | "codex" | "grok" | "omp";

// Version 1 (SDK 0.1.0's format).
export interface PluginInput {
  id: string;
  label: string;
  type: "text" | "multiline";
  required: boolean;
}
export interface PluginCommand {
  id: string;
  title: string;
  description: string;
  instructions: string;
  inputs: PluginInput[];
}
export interface PluginPrerequisite {
  command: string;
  name: string;
  url: string;
}
export interface Manifest {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  license: string;
  engines: PluginEngine[];
  commands: PluginCommand[];
  prerequisites: PluginPrerequisite[];
}
export type PluginManifest = Manifest;
export interface PluginBundle {
  schemaVersion: 1;
  manifest: Manifest;
  files: { path: string; content: string }[];
}
export interface CatalogEntry {
  manifest: Manifest;
  bundleUrl: string;
  sha256: string;
}
export interface RevokedRelease {
  id: string;
  version: string;
  reason: string;
}
export interface PluginCatalog {
  schemaVersion: 1;
  plugins: CatalogEntry[];
  revoked: RevokedRelease[];
}
export interface PluginSubmission {
  id: string;
  version: string;
  bundleUrl: string;
  sha256: string;
}

// Manifest version 2 (docs/manifest.md).
export interface ToolFileArgument {
  file: string;
}
export type ToolArgument = string | ToolFileArgument;
export interface PluginTool {
  id: string;
  title: string;
  description: string;
  run: { command: string; args?: ToolArgument[] };
  /** Ids of `secrets` this tool receives. */
  secrets?: string[];
}
export interface PluginSecret {
  id: string;
  label: string;
}
export interface PluginSkill {
  id: string;
  title: string;
  description: string;
  /** A packaged file named SKILL.md. */
  path: string;
}
export interface ChoiceOption {
  value: string;
  title: string;
}
export interface PluginSetting {
  id: string;
  title: string;
  description: string;
  type: "string" | "number" | "integer" | "boolean" | "choice";
  default: string | number | boolean;
  minimum?: number;
  maximum?: number;
  options?: ChoiceOption[];
}
export type StatusIcon =
  | "check"
  | "alert"
  | "info"
  | "clock"
  | "play"
  | "pause"
  | "branch"
  | "server"
  | "database"
  | "globe"
  | "terminal"
  | "bot"
  | "package"
  | "star"
  | "bell"
  | "chart";
export interface PluginStatusItem {
  id: string;
  text: string;
  tooltip: string;
  icon: StatusIcon;
  /** The id of a `contributes.commands` entry its press runs; null is none. */
  command?: string | null;
}
export interface PluginAppCommand {
  id: string;
  title: string;
}
export interface PluginPanel {
  id: string;
  title: string;
  page: string;
}
export interface PluginEditor {
  id: string;
  title: string;
  page: string;
  /** File types, a file name's last suffix with no dot, in lower case. */
  extensions: string[];
}
export interface PluginTheme {
  id: string;
  title: string;
  /** Every key of theme-tokens.json, each "#rrggbb". */
  colors: Record<string, string>;
}
export interface ManifestV2 {
  manifestVersion: 2;
  id: string;
  version: string;
  /** ">=x.y.z": the oldest Devlyn the extension needs. */
  devlyn: string;
  name: string;
  description: string;
  license: string;
  engines?: PluginEngine[];
  prerequisites?: PluginPrerequisite[];
  secrets?: PluginSecret[];
  /** The background program, a packaged file run on Devlyn's Node; null is none. */
  main?: string | null;
  /** Ids of `secrets` the background program receives. */
  mainSecrets?: string[];
  contributes: {
    agentCommands?: PluginCommand[];
    tools?: PluginTool[];
    skills?: PluginSkill[];
    settings?: PluginSetting[];
    statusItems?: PluginStatusItem[];
    commands?: PluginAppCommand[];
    panels?: PluginPanel[];
    editors?: PluginEditor[];
    themes?: PluginTheme[];
  };
}
export interface PluginBundleV2 {
  schemaVersion: 2;
  manifest: ManifestV2;
  files: { path: string; content: string }[];
}
export interface CatalogWithdrawal {
  catalog: string;
  id: string;
  /** Left out, every version of the id is withdrawn. */
  version?: string;
  reason: string;
}
export interface CatalogFeed {
  schemaVersion: 2;
  catalog: string;
  revision: number;
  withdrawals: CatalogWithdrawal[];
  listings: { manifest: ManifestV2; bundleUrl: string; sha256: string }[];
}

// The background program's channel (devlyn-plugin guide program): JSON-RPC 2.0, one message a line, the
// program writing to stdout and reading stdin. Its requests, by method, and their results.
export type SettingValue = string | number | boolean;
export interface WorkerRequests {
  "project.get": Record<string, never>;
  "settings.get": Record<string, never>;
  /** Live text with its tone, or `text: null`, with no tone, for the declared text again. */
  "status.set":
    | { id: string; text: string; tone?: "ok" | "warn" | "danger" }
    | { id: string; text: null; tone?: never };
  "data.get": { key: string };
  /** `value` null deletes the key. */
  "data.set": { key: string; value: JsonValue };
}
export interface WorkerResults {
  "project.get": { name: string; folder: string };
  "settings.get": { values: Record<string, SettingValue> };
  "status.set": null;
  "data.get": { value: JsonValue };
  "data.set": null;
}
/** What the program tells Devlyn without an answer. */
export interface WorkerNotices {
  /** To its use's open panels: each hears `{ type: "post", params }`. */
  "view.post": { params: JsonValue };
}
/** Devlyn's requests to the program; it answers each with a result or an error. */
export interface DevlynRequests {
  /** The owner ran a command, from the palette or a status item. */
  "command.run": { id: string };
  /** A panel asked its worker (`{ type: "worker", params }`); the result goes back to it. */
  "view.request": { params: JsonValue };
}
export interface DevlynNotices {
  "settings.changed": { values: Record<string, SettingValue> };
}
/** A request the program sends Devlyn: one line on stdout. */
export type WorkerRequest = {
  [M in keyof WorkerRequests]: { jsonrpc: "2.0"; id: number | string; method: M; params: WorkerRequests[M] };
}[keyof WorkerRequests];
/** A notice the program sends Devlyn. */
export type WorkerNotice = {
  [M in keyof WorkerNotices]: { jsonrpc: "2.0"; method: M; params: WorkerNotices[M] };
}[keyof WorkerNotices];
/** The program's answer to one of Devlyn's requests: a result, or an error of its own. */
export type WorkerAnswer =
  | { jsonrpc: "2.0"; id: number; result: JsonValue }
  | { jsonrpc: "2.0"; id: number; error: { code: number; message: string } };
/** A request Devlyn sends the program. */
export type DevlynRequest = {
  [M in keyof DevlynRequests]: { jsonrpc: "2.0"; id: number; method: M; params: DevlynRequests[M] };
}[keyof DevlynRequests];
/** A notice Devlyn sends the program. */
export type DevlynNotice = {
  [M in keyof DevlynNotices]: { jsonrpc: "2.0"; method: M; params: DevlynNotices[M] };
}[keyof DevlynNotices];
/**
 * Devlyn's answer to one of the program's requests. A line too long to read is answered with
 * `id: null` and the error `too-large`.
 */
export type DevlynAnswer =
  | { jsonrpc: "2.0"; id: number | string; result: WorkerResults[keyof WorkerResults] }
  | { jsonrpc: "2.0"; id: number | string | null; error: WorkerError };
/** One line the program reads on stdin. */
export type DevlynLine = DevlynRequest | DevlynNotice | DevlynAnswer;
export type ErrorName =
  | "invalid-request"
  | "unknown-method"
  | "invalid-params"
  | "not-allowed"
  | "too-fast"
  | "too-large"
  | "unavailable";
export interface WorkerError {
  code: -32600 | -32601 | -32602 | -32001 | -32002 | -32003 | -32004;
  message: string;
  /** `retryAfterMs` comes with too-fast. */
  data: { code: ErrorName; retryAfterMs?: number };
}

// A view's page (devlyn-plugin guide pages): it sends with window.ipc.postMessage(JSON.stringify(message))
// and hears each of Devlyn's messages as a "message" event on window, in event.data.
export type PageMessage =
  | { type: "ready" }
  | { type: "link"; url: string }
  | { type: "data.get"; id: number | string; key: string }
  | { type: "data.set"; id: number | string; key: string; value: JsonValue }
  | { type: "worker"; id: number | string; params: JsonValue };
/** Devlyn's own colours, each "#rrggbb". */
export interface ThemeColors {
  background: string;
  raised: string;
  text: string;
  muted: string;
  accent: string;
  accentText: string;
  border: string;
  danger: string;
  warning: string;
  success: string;
}
export type DevlynMessage =
  | {
      type: "init";
      settings: Record<string, SettingValue>;
      theme: ThemeColors;
      /** An editor's file, read only. */
      document?: { name: string; type: string; text: string };
    }
  | { type: "settings"; settings: Record<string, SettingValue> }
  | { type: "answer"; id: number | string; result?: JsonValue; error?: string }
  | { type: "post"; params: JsonValue };

declare global {
  interface Window {
    /** A view's page sends Devlyn each message as `window.ipc.postMessage(JSON.stringify(message))`. */
    ipc: { postMessage(message: string): void };
  }
}

export const MAX_BUNDLE_BYTES: number;
export const DEVLYN_VERSION: string;
export const CATALOG_ID: string;
export const MAX_REASON_BYTES: number;
export const REGISTRY_REPOSITORY: string;
export const THEME_TOKENS: string[];
export const MANIFEST_KEYS: Record<string, { required: string[]; optional: string[] }>;
export function validateManifest(value: unknown): Manifest;
export function validateBundle(value: unknown): PluginBundle;
export function parseBundle(raw: string | Uint8Array): PluginBundle;
export function validatePublicationBundle(raw: string | Uint8Array): PluginBundle;
export function validateCatalog(value: unknown): PluginCatalog;
export function validateSubmission(value: unknown): PluginSubmission;
/** The publisher of the ids `init` gives: private to one Devlyn, never in the catalog. */
export const LOCAL_PUBLISHER: string;
/** A catalog id: `publisher.product`, never under LOCAL_PUBLISHER. */
export function validatePublicId(value: unknown): string;
export function validatePath(value: unknown): string;
export function validateArtifactUrl(value: unknown): string;
export function validateSourceArtifactUrl(value: unknown): string;
export function downloadArtifact(url: string, fetcher?: typeof fetch): Promise<Uint8Array>;
export function sha256(bytes: string | Uint8Array): string;
export function validateManifestV2(value: unknown): ManifestV2;
export function parseManifestV2(raw: string | Uint8Array): ManifestV2;
export function validateBundleV2(value: unknown): PluginBundleV2;
export function parseBundleV2(raw: string | Uint8Array): PluginBundleV2;
export function validatePublicationBundleV2(raw: string | Uint8Array): PluginBundleV2;
export function validateFeed(value: unknown): CatalogFeed;
export function parseFeed(raw: string | Uint8Array): CatalogFeed;
export function parseFeedHistory(raw: string | Uint8Array): {
  revision: number;
  withdrawals: CatalogWithdrawal[];
};
