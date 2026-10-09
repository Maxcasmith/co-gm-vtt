/** A reply forced into a JSON schema, on providers whose chat endpoint enforces one (OpenAI-compatible
 * `response_format: json_schema` — OpenAI, Kimi, LM Studio and other custom servers). DeepSeek only gets plain
 * JSON mode (deepseek.ts); others ignore it. The prompt must spell out the shape, and the caller validates. */
export interface JsonFormat { name: string; schema: object }

export const responseFormat = (json?: JsonFormat) =>
  json ? { response_format: { type: 'json_schema', json_schema: { name: json.name, strict: true, schema: json.schema } } } : {};
