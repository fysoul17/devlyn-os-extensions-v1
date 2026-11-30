// A reader of the JSON Schema subset the kit's editor schemas use, so a test can hold the
// schemas to the shared cases with no dependency: type, const, enum, required, properties,
// additionalProperties false, items, oneOf, min/maxItems, uniqueItems, min/maxLength,
// pattern, minProperties, and $ref to a sibling file.
import { readFileSync } from "node:fs";

export function loadSchema(url) {
  return JSON.parse(readFileSync(url, "utf8"));
}

/** Whether `value` passes `schema`; `base` resolves a `$ref`. */
export function passes(value, schema, base) {
  if (schema.$ref) return passes(value, loadSchema(new URL(schema.$ref, base)), base);
  if (schema.oneOf && schema.oneOf.filter((each) => passes(value, each, base)).length !== 1) return false;
  if ("const" in schema && value !== schema.const) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  if (schema.type && !typed(value, schema.type)) return false;
  if (typeof value === "string") {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) return false;
    if (schema.maxLength !== undefined && length > schema.maxLength) return false;
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) return false;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return false;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return false;
    if (schema.uniqueItems && new Set(value.map((each) => JSON.stringify(each))).size !== value.length) return false;
    if (schema.items && !value.every((each) => passes(each, schema.items, base))) return false;
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) return false;
    if (schema.required && !schema.required.every((key) => keys.includes(key))) return false;
    const properties = schema.properties ?? {};
    if (schema.additionalProperties === false && !keys.every((key) => key in properties)) return false;
    for (const key of keys) if (key in properties && !passes(value[key], properties[key], base)) return false;
  }
  return true;
}
function typed(value, type) {
  if (Array.isArray(type)) return type.some((each) => typed(value, each));
  switch (type) {
    case "object":
      return value !== null && typeof value === "object" && !Array.isArray(value);
    case "array":
      return Array.isArray(value);
    case "integer":
      return Number.isInteger(value);
    case "null":
      return value === null;
    default:
      return typeof value === type;
  }
}
