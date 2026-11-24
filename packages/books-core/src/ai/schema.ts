import { z } from "zod";

type JsonObject = Record<string, unknown>;

const isObject = (v: unknown): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

/** Throws when an object schema allows extra keys or leaves a property out of `required`. */
function checkStrict(node: unknown, path: string): void {
  if (Array.isArray(node)) {
    node.forEach((item, i) => {
      checkStrict(item, `${path}[${i}]`);
    });
    return;
  }
  if (!isObject(node)) return;
  if (node.type === "object" || isObject(node.properties)) {
    if (node.additionalProperties !== false) {
      throw new Error(`AI schema at ${path || "the root"} must not allow extra properties`);
    }
    const required = Array.isArray(node.required) ? node.required : [];
    for (const key of Object.keys(isObject(node.properties) ? node.properties : {})) {
      if (!required.includes(key)) {
        throw new Error(`AI schema property ${path}.${key} must be required (write optional fields as .nullable())`);
      }
    }
  }
  for (const [key, value] of Object.entries(node)) checkStrict(value, `${path}.${key}`);
}

/**
 * The zod schema as a strict JSON Schema: every object closed (`additionalProperties: false`) and every property
 * required, which is what Claude Code's `--json-schema`, Codex's `--output-schema` and OpenAI's strict mode accept.
 * Throws when the schema isn't strict (optional fields must be written as `.nullable()`).
 */
export function toStrictJsonSchema(schema: z.ZodType): object {
  const json = z.toJSONSchema(schema);
  checkStrict(json, "");
  return json;
}

/**
 * The schema without its top-level `$schema` dialect line. Claude Code's `--json-schema` validator rejects the
 * draft 2020-12 URL zod writes there (live check 2026-11-24: "no schema with key or ref"), and Google's examples omit it.
 */
export function withoutDialect(schema: object): object {
  const { $schema: _dialect, ...rest } = schema as Record<string, unknown>;
  return rest;
}
