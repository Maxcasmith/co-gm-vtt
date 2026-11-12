import { formatPriceParts, type Product } from 'shared';

// "$19.95" with its "/month" or " once" in a <span>, as every plan card lays it out.
// Renders nothing until the price has loaded.
export function PlanPrice({ product, className }: { product: Product | undefined; className: string }) {
  if (!product) return <p className={className} />;
  const { price, suffix } = formatPriceParts(product);
  return <p className={className}>{price}<span>{suffix}</span></p>;
}
