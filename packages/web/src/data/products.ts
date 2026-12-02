import type { ComponentType } from 'react';
import { CloudIcon, DownloadIcon } from '../components/icons/Icons';

export interface ProductPlan {
  /** 'payg': free Cloud play, paying for the AI with credits — nothing to buy up front. */
  id: 'payg' | 'cloud' | 'desktop';
  icon: ComponentType<{ className?: string }>;
  title: string;
  tagline: string;
  features: string[];
  cta: string;
  ctaVariant: 'fill' | 'outline';
}

// Marketing copy shared by the Products page and the signup journey's product-selection step.
// Prices are NOT here: they come from the database via useProductPrices().
export const PRODUCTS: ProductPlan[] = [
  {
    id: 'payg',
    icon: CloudIcon,
    title: 'Pay as you go',
    tagline: 'Free to play · pay only for the AI you use',
    features: [
      'Play in any browser for free',
      'Top up your AI balance when you need it, from $5',
      'Your balance never expires',
      'Campaigns and characters saved to the cloud',
    ],
    cta: 'Play Free',
    ctaVariant: 'outline',
  },
  {
    id: 'cloud',
    icon: CloudIcon,
    title: 'Web & Cloud',
    tagline: 'Subscription · play anywhere',
    features: [
      'Play instantly in any browser, nothing to install',
      'AI balance included every month',
      'Campaigns and characters saved to the cloud',
      'Invite your party with a single link',
      'New features and AI models roll out automatically',
    ],
    cta: 'Start Subscription',
    ctaVariant: 'fill',
  },
  {
    id: 'desktop',
    icon: DownloadIcon,
    title: 'Desktop',
    tagline: 'One-time license · own it forever',
    features: [
      'One-time purchase, yours to keep',
      'Local-first save files, nothing leaves your machine',
      'Free updates for the life of this major version',
    ],
    cta: 'Buy License',
    ctaVariant: 'outline',
  },
];

// The payments site (payments.domain.com in production). Purchases happen there, not here.
export const PAYMENTS_URL: string = import.meta.env.VITE_PAYMENTS_URL ?? `http://${window.location.hostname}:5175`;

/** Where to buy a product: a plan (not 'payg', which has nothing to buy) or a credit pack. */
export function purchaseUrl(productId: Exclude<ProductPlan['id'], 'payg'> | `credits_${string}`): string {
  return `${PAYMENTS_URL}/purchase?product=${productId}`;
}
