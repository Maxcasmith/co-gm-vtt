/** A reply forced into a JSON schema, on providers whose chat endpoint enforces one (OpenAI-compatible
 * `response_format: json_schema` — OpenAI, Kimi, LM Studio and other custom servers). Others ignore it; the
 * caller still validates what comes back. */
export interface JsonFormat { name: string; schema: object }

export const responseFormat = (json?: JsonFormat) =>
  json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {};
