import type { ComponentType } from 'react';
import { CloudIcon, DownloadIcon } from '../components/icons/Icons';

export interface ProductPlan {
  id: 'cloud' | 'desktop';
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
    id: 'cloud',
    icon: CloudIcon,
    title: 'Web & Cloud',
    tagline: 'Subscription · play anywhere',
    features: [
      'Play instantly in any browser, nothing to install',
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
      'Play fully offline, no account required',
      'Local-first save files, nothing leaves your machine',
      'Free updates for the life of this major version',
    ],
    cta: 'Buy License',
    ctaVariant: 'outline',
  },
];

// The payments site (payments.domain.com in production). Purchases happen there, not here.
export const PAYMENTS_URL: string = import.meta.env.VITE_PAYMENTS_URL ?? `http://${window.location.hostname}:5175`;

export function purchaseUrl(productId: ProductPlan['id']): string {
  return `${PAYMENTS_URL}/purchase?product=${productId}`;
}
