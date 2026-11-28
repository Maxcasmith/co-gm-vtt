// One director pass: a system prompt, the material as JSON, a reply forced into a schema, then the engine's own checks.
// A reply that won't parse or fails a check is asked again once, told what was wrong. Checks that still fail after that
// are returned with the value, so the pipeline can carry on with its best draft and the admin page can show them.
import { z } from 'zod';
import type { StoryProviderAdapter } from '@/providers/index.ts';
import type { ChatMessage } from '@/providers/claude.ts';
import { parseLlmJson } from '@/utils/llmJson.ts';

export type PassProvider = Pick<StoryProviderAdapter, 'chat'>;

export interface PassResult<T> {
  value: T;
  /** Checks the last attempt still failed. */
  problems: string[];
  attempts: number;
}

export interface PassSpec<T> {
  name: string;
  system: string;
  material: unknown;
  schema: z.ZodType<T>;
  /** Plain-English problems with a parsed reply; empty when it passes. */
  check?: (value: T) => string[];
  /** Mends a parsed reply before it's checked (a slip the engine can fix itself, not worth asking again). */
  repair?: (value: T) => T;
  /** Notes from an earlier review, sent with the material. */
  notes?: string[];
  retries?: number;
}

function jsonFormat(name: string, schema: z.ZodType) {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { target: 'draft-7' }) as Record<string, unknown>;
  return { name, schema: json };
}

export async function runPass<T>(provider: PassProvider, spec: PassSpec<T>): Promise<PassResult<T>> {
  const { name, system, material, schema, check = () => [], repair = (v: T) => v, notes = [], retries = 1 } = spec;
  const messages: ChatMessage[] = [{
    role: 'user',
    content: JSON.stringify(material) + (notes.length ? `\n\nA reviewer read your last draft. Fix these:\n${notes.map(n => `- ${n}`).join('\n')}` : ''),
  }];
  let best: PassResult<T> | undefined;
  let lastError: unknown;
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    const raw = await provider.chat(system, messages, jsonFormat(name, schema));
    let problems: string[];
    try {
      const value = repair(schema.parse(parseLlmJson<unknown>(raw)));
      problems = check(value);
      if (!best || problems.length < best.problems.length) best = { value, problems, attempts: attempt };
      if (!problems.length) return best;
    } catch (err) {
      lastError = err;
      problems = [err instanceof z.ZodError ? `The reply did not match the shape: ${z.prettifyError(err)}` : 'The reply was not valid JSON.'];
    }
    messages.push({ role: 'assistant', content: raw }, { role: 'user', content: `Problems with that reply:\n${problems.map(p => `- ${p}`).join('\n')}\n\nReturn the whole corrected JSON.` });
  }
  if (best) return { ...best, attempts: retries + 1 };
  throw new Error(`Storyboard ${name} pass returned no usable reply: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

/** Lowercase words only, for checking a quote against its source whatever the punctuation. */
export const comparable = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
export const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
