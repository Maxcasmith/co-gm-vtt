// The toast stack at the bottom of the right HUD rail: items, currency, quests, allies joining/leaving, and errors.
import type { CurrencyDenomination } from 'shared';
import { AllyNotices, type AllyNotice } from './allies.tsx';

interface Props {
  items: { id: string; name: string }[];
  currency: { id: string; denom: CurrencyDenomination; amount: number }[];
  quests: { id: string; name: string; label: string }[];
  allies: AllyNotice[];
  errors: { id: string; reason: string }[];
}

export default function ItemNotifications({ items, currency, quests, allies, errors }: Props) {
  return (
    <div className="item-notifications">
      {items.map(n => (
        <div key={n.id} className="item-notification">
          <span className="item-notification-label">Item received</span>
          <span className="item-notification-name">{n.name}</span>
        </div>
      ))}
      {currency.map(n => (
        <div key={n.id} className={`item-notification ${n.amount < 0 ? 'item-notification--currency-loss' : 'item-notification--currency'}`}>
          <span className="item-notification-label">{n.amount < 0 ? 'Currency spent' : 'Currency received'}</span>
          <span className="item-notification-name">{n.amount > 0 ? '+' : ''}{n.amount} {n.denom}</span>
        </div>
      ))}
      {quests.map(n => (
        <div key={n.id} className="item-notification item-notification--quest">
          <span className="item-notification-label">{n.label}</span>
          <span className="item-notification-name">{n.name}</span>
        </div>
      ))}
      <AllyNotices notices={allies} />
      {errors.map(n => (
        <div key={n.id} className="item-notification item-notification--error">
          <span className="item-notification-name">{n.reason}</span>
        </div>
      ))}
    </div>
  );
}
