// The contribution points of a manifest beside the agent's (host 0.6.0): skills, settings,
// status items, commands, panels, editors and themes. Each check refuses what Devlyn's review
// refuses, in the author's words. See docs/manifest.md.
import { readFileSync } from "node:fs";
import {
  array,
  FORMAT,
  identifier,
  isObject,
  LONE_SURROGATE,
  requireValue,
  shape,
  text,
  unique,
  validatePath,
} from "./rules.mjs";

/** Every key a theme gives, in Devlyn's order: the terminal's 13, then the code editor's 11. */
export const THEME_TOKENS = Object.keys(
  JSON.parse(readFileSync(new URL("./theme-tokens.json", import.meta.url), "utf8")).tokens,
);
/** The icons a status item may name: Devlyn's own. */
export const STATUS_ICONS = [
  "check",
  "alert",
  "info",
  "clock",
  "play",
  "pause",
  "branch",
  "server",
  "database",
  "globe",
  "terminal",
  "bot",
  "package",
  "star",
  "bell",
  "chart",
];
/** Each point's keys, required and optional, as `validate` takes them (and the schema names). */
export const KEYS = {
  skill: { required: ["id", "title", "description", "path"], optional: [] },
  setting: { required: ["id", "title", "description", "type", "default"], optional: ["minimum", "maximum", "options"] },
  option: { required: ["value", "title"], optional: [] },
  statusItem: { required: ["id", "text", "tooltip", "icon"], optional: ["command"] },
  command: { required: ["id", "title"], optional: [] },
  panel: { required: ["id", "title", "page"], optional: [] },
  editor: { required: ["id", "title", "page", "extensions"], optional: [] },
  theme: { required: ["id", "title", "colors"], optional: [] },
};
function keyed(value, name, location = name) {
  shape(value, KEYS[name].required, KEYS[name].optional, location);
}
const KINDS = ["string", "number", "integer", "boolean", "choice"];
const MAX_SAFE = 2 ** 53 - 1;
const CONTROL = /\p{Cc}/u;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/u;
const FILE_TYPE = /^[a-z0-9]{1,16}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

function ids(list, location) {
  unique(
    list.map((each) => each.id),
    location,
  );
}
/** A page: a packaged path ending `.html` (Devlyn serves it under its own header). */
function page(value, location) {
  validatePath(value);
  requireValue(value.endsWith(".html"), `${location}: a page is a packaged file ending .html`);
}

export function skills(list) {
  array(list, 0, 16, "contributes.skills");
  for (const skill of list) {
    keyed(skill, "skill");
    identifier(skill.id, "skill.id");
    text(skill.title, 80, "skill.title");
    text(skill.description, 500, "skill.description");
    validatePath(skill.path);
    requireValue(
      skill.path.split("/").at(-1) === "SKILL.md",
      `skill ${skill.id}: its path names a file SKILL.md`,
    );
  }
  ids(list, "contributes.skills");
}

/** A number of the setting's kind: finite; a whole number written whole, within ±(2^53 − 1). */
function numeric(kind, value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  return Number.isInteger(value) ? Math.abs(value) <= MAX_SAFE : kind === "number";
}
/** A value the owner may type in a text setting: at most 1000 units, no control or bidi control. */
function textValue(value) {
  return (
    typeof value === "string" &&
    value.length <= 1000 &&
    !CONTROL.test(value) &&
    !BIDI.test(value) &&
    !LONE_SURROGATE.test(value)
  );
}
/** Whether `setting` takes `value`, as Devlyn judges a value before it stores one. */
export function settingAccepts(setting, value) {
  switch (setting.type) {
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return textValue(value);
    case "choice":
      return typeof value === "string" && setting.options.some((option) => option.value === value);
    default:
      return (
        numeric(setting.type, value) &&
        (setting.minimum === undefined || setting.minimum <= value) &&
        (setting.maximum === undefined || value <= setting.maximum)
      );
  }
}
export function settings(list) {
  array(list, 0, 32, "contributes.settings");
  for (const setting of list) {
    keyed(setting, "setting");
    identifier(setting.id, "setting.id");
    text(setting.title, 80, "setting.title");
    text(setting.description, 500, "setting.description");
    requireValue(KINDS.includes(setting.type), `setting ${setting.id}: its type is one of ${KINDS.join(", ")}`);
    const ranged = setting.type === "number" || setting.type === "integer";
    for (const bound of ["minimum", "maximum"]) {
      if (Object.hasOwn(setting, bound))
        requireValue(
          ranged && numeric(setting.type, setting[bound]),
          `setting ${setting.id}: only a number or a whole number has a ${bound}, a number of its kind`,
        );
    }
    if (Object.hasOwn(setting, "minimum") && Object.hasOwn(setting, "maximum"))
      requireValue(setting.minimum <= setting.maximum, `setting ${setting.id}: its minimum is at most its maximum`);
    if (setting.type === "choice") {
      array(setting.options, 2, 16, `setting ${setting.id}: options`);
      for (const option of setting.options) {
        keyed(option, "option");
        text(option.value, 64, "option.value");
        text(option.title, 80, "option.title");
      }
      unique(
        setting.options.map((option) => option.value),
        `setting ${setting.id}: options`,
      );
    } else {
      requireValue(!Object.hasOwn(setting, "options"), `setting ${setting.id}: only a choice has options`);
    }
    requireValue(
      settingAccepts(setting, setting.default) &&
        !(typeof setting.default === "string" && FORMAT.test(setting.default)),
      `setting ${setting.id}: its default is a value of its type that it takes, without format characters`,
    );
  }
  ids(list, "contributes.settings");
}

export function commands(list, main) {
  array(list, 0, 16, "contributes.commands");
  requireValue(list.length === 0 || main, "contributes.commands: commands are run by the background program main names");
  for (const command of list) {
    keyed(command, "command");
    identifier(command.id, "command.id");
    text(command.title, 80, "command.title");
  }
  ids(list, "contributes.commands");
}

export function statusItems(list, commandIds) {
  array(list, 0, 2, "contributes.statusItems");
  for (const item of list) {
    keyed(item, "statusItem");
    identifier(item.id, "statusItem.id");
    text(item.text, 24, "statusItem.text");
    text(item.tooltip, 500, "statusItem.tooltip");
    requireValue(STATUS_ICONS.includes(item.icon), `status item ${item.id}: its icon is one of ${STATUS_ICONS.join(", ")}`);
    // Devlyn reads a command written null as none.
    if (item.command !== undefined && item.command !== null)
      requireValue(commandIds.includes(item.command), `status item ${item.id}: it runs a command contributes.commands declares`);
  }
  ids(list, "contributes.statusItems");
}

export function panels(list) {
  array(list, 0, 4, "contributes.panels");
  for (const panel of list) {
    keyed(panel, "panel");
    identifier(panel.id, "panel.id");
    text(panel.title, 80, "panel.title");
    page(panel.page, `panel ${panel.id}`);
  }
  ids(list, "contributes.panels");
}

export function editors(list) {
  array(list, 0, 4, "contributes.editors");
  for (const editor of list) {
    keyed(editor, "editor");
    identifier(editor.id, "editor.id");
    text(editor.title, 80, "editor.title");
    page(editor.page, `editor ${editor.id}`);
    array(editor.extensions, 1, 8, `editor ${editor.id}: extensions`);
    requireValue(
      editor.extensions.every((type) => typeof type === "string" && FILE_TYPE.test(type)),
      `editor ${editor.id}: a file type is 1 to 16 lower-case letters or digits, with no dot`,
    );
  }
  ids(list, "contributes.editors");
}

export function themes(list) {
  array(list, 0, 4, "contributes.themes");
  for (const theme of list) {
    keyed(theme, "theme");
    identifier(theme.id, "theme.id");
    text(theme.title, 80, "theme.title");
    requireValue(isObject(theme.colors), `theme ${theme.id}: colors is an object`);
    const given = Object.keys(theme.colors);
    requireValue(
      given.length === THEME_TOKENS.length &&
        THEME_TOKENS.every((token) => typeof theme.colors[token] === "string" && HEX.test(theme.colors[token])),
      `theme ${theme.id}: colors gives every key of theme-tokens.json, and no other, each as #rrggbb`,
    );
  }
  ids(list, "contributes.themes");
}
