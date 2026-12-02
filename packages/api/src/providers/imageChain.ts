// Image workflows' fallback chain (AI Workflows → Image): each image is drawn by the first card that can, the way
// buildChainAdapter runs a text chain. Cards are OpenAI's own models or a Custom Providers image server; both speak
// OpenAI's images API (openai.ts requestImage). No retry per card — the pipelines retry whole batches themselves,
// so one here would double what a failing card costs.
import type { AppConfig, CustomImageProvider, ImageFeature, ImageTier } from 'shared';
import { logError } from '@/logger.ts';
import { OPENAI_IMAGE_BASE, requestImage, type ImageCall } from './openai.ts';
import { OutOfCreditsError } from '../usage.ts';
import { paramsBody } from './custom.ts';

export interface ImageRequest {
  prompt: string;
  size: string;
  background?: 'transparent' | undefined;
  reference?: Buffer | undefined;
}

/** Draws one image, or throws once every card has failed or can't do it. */
export type ImageGenerator = (req: ImageRequest) => Promise<Buffer>;

/** A card made ready to call: what it can do, and the call minus the request. */
export interface ImageNode {
  label: string;
  transparent: boolean;
  reference: boolean;
  call: Omit<ImageCall, 'prompt' | 'size' | 'background' | 'reference'>;
}

/** A card resolved against the keys and Custom Providers; null when it can't run (no OpenAI key, provider deleted). */
export function resolveImageTier(tier: ImageTier, config: Pick<AppConfig, 'apiKeys' | 'customProviders'>): ImageNode | null {
  const timeout = { timeoutSeconds: tier.timeoutSeconds };
  if (tier.provider === 'openai') {
    if (!config.apiKeys.openai) return null;
    return { label: `openai/${tier.model}`, transparent: true, reference: true, call: { baseUrl: OPENAI_IMAGE_BASE, apiKey: config.apiKeys.openai, model: tier.model, meter: 'openai', ...timeout } };
  }
  const p = config.customProviders.find((c): c is CustomImageProvider => c.type === 'image' && c.id === tier.providerId);
  if (!p) return null;
  return {
    label: `${p.name}/${tier.model}`, transparent: p.transparent, reference: p.reference,
    call: { baseUrl: p.baseUrl, apiKey: p.apiKey, model: tier.model, extra: paramsBody(p.params), meter: 'custom', ...timeout },
  };
}

/** Tries each node in order: skips one that can't draw a transparent image the call needs, sends a node that can't
 * take a reference image the prompt alone, and moves on when one throws. `request` is swapped out by the selfcheck. */
export function imageChain(nodes: ImageNode[], request: (c: ImageCall) => Promise<Buffer> = requestImage): ImageGenerator {
  return async req => {
    let lastErr: unknown = new Error('No image model can draw this');
    for (const node of nodes) {
      if (req.background === 'transparent' && !node.transparent) continue;
      try {
        return await request({ ...node.call, prompt: req.prompt, size: req.size, background: req.background, reference: node.reference ? req.reference : undefined });
      } catch (err) {
        if (err instanceof OutOfCreditsError) throw err; // every node would be refused
        lastErr = err;
        logError(`providers/imageChain:${node.label}`, err);
      }
    }
    throw lastErr;
  };
}

/** The chain drawing `feature`'s images: the enabled image workflow that ticks it, else OpenAI's default model when
 * there's a key (the admin buttons' old behaviour), else null — nothing can draw. Gating (imageFeatureOn) is the
 * caller's: automatic pipelines check it first, admin buttons don't. */
export function imageGenerator(config: AppConfig, feature: ImageFeature): ImageGenerator | null {
  const w = config.workflows.find(w => w.type === 'image' && w.enabled && w.features.includes(feature));
  const tiers: ImageTier[] = w?.type === 'image' ? w.models : [{ provider: 'openai', model: 'gpt-image-2' }];
  const nodes = tiers.map(t => resolveImageTier(t, config)).filter((n): n is ImageNode => !!n);
  return nodes.length ? imageChain(nodes) : null;
}
