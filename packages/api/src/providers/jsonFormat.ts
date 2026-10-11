/** A reply forced into a JSON schema, on providers whose chat endpoint enforces one (OpenAI-compatible
 * `response_format: json_schema` — OpenAI, Kimi, LM Studio and other custom servers). DeepSeek only gets plain
 * JSON mode (deepseek.ts); others ignore it. The prompt must spell out the shape, and the caller validates. */
export interface JsonFormat { name: string; schema: object }

export const responseFormat = (json?: JsonFormat) =>
  json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: typed(json.schema) } } } : {};

/** The schema with a `type` on every enum and const node — Kimi refuses one without ("type is not defined": every
 * Castle Black adaptation pass failed three times, 2026-10-10); OpenAI and LM Studio accept either. */
export function typed(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(typed);
  if (!schema || typeof schema !== 'object') return schema;
  const node = Object.fromEntries(Object.entries(schema).map(([k, v]) => [k, k === 'enum' || k === 'const' ? v : typed(v)])) as Record<string, unknown>;
  if (node.type === undefined) {
    const values = 'const' in node ? [node.const] : Array.isArray(node.enum) ? node.enum : [];
    const kinds = [...new Set(values.map(v => v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v))];
    if (kinds.length === 1) node.type = kinds[0];
  }
  return node;
}
