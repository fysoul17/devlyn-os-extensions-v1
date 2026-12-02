// devlyn-plugin/test: the extension's packed program on a test host that answers as Devlyn does.
import type { JsonValue, ManifestV2, SettingValue } from "./index.js";

export interface ExtensionOptions {
  /** The folder to pack. Under `devlyn-plugin test`, the package it packed; else the working folder. */
  folder?: string;
  /** The folder the program runs in and `project.get` names; a scratch folder by default. */
  project?: string;
  /** Setting values by id, in place of the declared defaults. */
  settings?: Record<string, SettingValue>;
  /** The use's data before the program starts, by key; empty by default. */
  data?: Record<string, JsonValue>;
  /** Each key by secret id; the text `test-<id>` by default. */
  secrets?: Record<string, string>;
}
/** A refused act, named as Devlyn's palette or page names it. */
export interface Refusal extends Error {
  outcome: "failed" | "timed-out" | "stopped" | "worker-off" | "too-fast" | "too-large";
}
export interface Extension {
  readonly manifest: ManifestV2;
  /** The owner runs a command (`command.run`): the program's result; rejects with a Refusal. */
  run(command: string): Promise<JsonValue>;
  /** A page asks the program (`view.request`): its answer; rejects with a Refusal. */
  ask(params: JsonValue): Promise<JsonValue>;
  /** The owner changes a setting: the program hears `settings.changed`. */
  set(setting: string, value: SettingValue): Promise<void>;
  /** A status item as the status row shows it: its live text and tone, or its declared text. */
  status(id: string): { text: string; tone?: "ok" | "warn" | "danger" };
  /** The value the use keeps under `key`, or null. */
  data(key: string): JsonValue;
  /** Until `check()` holds, asked every 20 ms: for what the program does on its own time. Rejects after `ms` (10 s). */
  until(check: () => unknown, ms?: number): Promise<void>;
  readonly settings: Record<string, SettingValue>;
  /** Each `view.post`'s params, in order. */
  readonly posts: JsonValue[];
  /** The program's Output: its stderr, and each stdout line that is not a message. */
  readonly output: string;
  /** Each call Devlyn refused this run of the program, by method and code name. */
  readonly refused: { method: string | null; name: string }[];
  /** How the program ended, once it has. */
  readonly exited: { code: number | null; signal: string | null; after: number; failure?: Error } | null;
  /** A packaged file's text. */
  file(path: string): string;
  /** Ends the program and starts it again: the same data and settings. */
  restart(): Promise<void>;
  /** Ends the program; rejects if it does not end within 3 s of its input's end. */
  stop(): Promise<void>;
}
export function extension(options?: ExtensionOptions): Promise<Extension>;
