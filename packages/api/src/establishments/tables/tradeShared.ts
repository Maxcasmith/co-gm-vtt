import { table as t } from '@/establishments/roll.ts';

// ── Shared within trade ──────────────────────────────────────────────────────

/** quiet → busiest: shared by the shops that open to the street. */
export const SHOP_VIBE = t('Vibe', '3d6', [
  [3, 3, 'Shuttered in all but name — the owner dozing behind the counter'],
  [4, 4, 'Empty, a fly buzzing against the window'],
  [5, 5, 'One customer browsing, the owner pretending not to watch'],
  [6, 6, 'Quiet, the owner busy with books or a repair'],
  [7, 7, 'A couple of customers, low talk at the counter'],
  [8, 8, 'A steady trickle through the door'],
  [9, 9, 'Comfortably busy, the bell over the door never still'],
  [10, 10, 'A queue of two or three at the counter'],
  [11, 11, 'Busy — the owner and helper both serving at once'],
  [12, 12, 'A haggling match is drawing a small audience'],
  [13, 13, 'Crowded, customers waiting in the street'],
  [14, 14, 'Packed, goods being pulled off shelves faster than they\'re put back'],
  [15, 15, 'A rush on — word got round that stock is running out'],
  [16, 16, 'Chaos: a delivery has just arrived and nobody knows where to put it'],
  [17, 17, 'A quarrel at the counter over a bad bargain, the crowd taking sides'],
  [18, 18, 'Mobbed — a sale, a fire sale or a rumour, and the door cannot hold them'],
]);

/** quiet → busiest: shared by the workshops (noise and work rather than customers). */
export const WORKSHOP_VIBE = t('Vibe', '3d6', [
  [3, 3, 'Cold and silent, tools hung up, the owner away'],
  [4, 4, 'A banked fire and a single apprentice sweeping up'],
  [5, 5, 'The owner at the bench alone, humming'],
  [6, 6, 'Quiet, careful work, one customer waiting patiently'],
  [7, 7, 'A slow day, tools clinking, a little talk'],
  [8, 8, 'Steady work, an order or two in hand'],
  [9, 9, 'Comfortably busy, work on every bench'],
  [10, 10, 'Busy, customers collecting and dropping off'],
  [11, 11, 'Hammering and shouted orders, everyone moving'],
  [12, 12, 'A rush order has everyone working flat out'],
  [13, 13, 'Crowded with customers and half-finished jobs'],
  [14, 14, 'Loud and hot, no one has time to talk'],
  [15, 15, 'Overwhelmed — a militia call-up or a fair has doubled the orders'],
  [16, 16, 'Near chaos: a rush job, a spoiled batch, a customer shouting'],
  [17, 17, 'A quarrel over payment, tools downed, the whole street listening'],
  [18, 18, 'Every hand in town seems to be here at once, and the owner is out of patience'],
]);

export const TRADE_TALK = t('Trade talk', '2d8', [
  [2, 2, 'Someone is selling fakes in the next town, and cheap'],
  [3, 3, 'The guild is sending an inspector to measure every shop'],
  [4, 4, 'A supplier has gone missing on the road, with the owner\'s deposit'],
  [5, 5, 'A stranger paid in coins nobody recognises'],
  [6, 6, 'Prices are up — the road tolls doubled'],
  [7, 8, 'Custom has been slow since the new shop opened'],
  [9, 10, 'Business is steady, no complaints'],
  [11, 11, 'A noble house is putting in a big order and paying slowly'],
  [12, 12, 'The watch has been buying up a lot of one thing, lately'],
  [13, 13, 'A rival has been spreading rumours about the quality here'],
  [14, 14, 'Raw materials are scarce; the usual source has dried up'],
  [15, 15, 'A recruiting drive has emptied the street of young men'],
  [16, 16, 'A famous master was seen in town, looking for work or revenge'],
]);

export const TODAY = t('In progress today', '2d8', [
  [2, 2, 'A rush job for someone important, due by dusk'],
  [3, 3, 'Stock-taking, the shelves half-emptied onto the floor'],
  [4, 4, 'A delivery being unloaded from a cart in the street'],
  [5, 5, 'The books are out and the owner is in a bad temper'],
  [6, 7, 'A repair that has been sitting on the bench for weeks'],
  [8, 9, 'Ordinary work, nothing out of the usual'],
  [10, 11, 'Teaching the apprentice something, with patience running out'],
  [12, 12, 'A big order being packed up for a caravan'],
  [13, 13, 'Spring cleaning, everything out of place'],
  [14, 14, 'A stranger waiting for an order that was promised yesterday'],
  [15, 15, 'A quarrel with a supplier at the back door'],
  [16, 16, 'Closing early for a family occasion, but the door is still open'],
]);

export const CURRENT_PROBLEM = t('Current problem', '2d8', [
  [2, 2, 'A debt to a lender who has begun sending reminders'],
  [3, 3, 'A fire last month; the insurance, such as it is, hasn\'t paid'],
  [4, 4, 'A thief has been at the stock, and the owner suspects someone inside'],
  [5, 5, 'A shipment is weeks late'],
  [6, 7, 'A leaking roof ruining the stock'],
  [8, 9, 'Nothing pressing'],
  [10, 10, 'A dispute with the neighbour over where the boundary runs'],
  [11, 11, 'The apprentice has left and taken a customer\'s order with them'],
  [12, 12, 'A guild fee overdue'],
  [13, 13, 'A rival is undercutting every price'],
  [14, 14, 'A key supplier wants payment in advance'],
  [15, 15, 'A customer claims they were cheated and is telling everyone'],
  [16, 16, 'Something dangerous was left here to be repaired and never collected'],
]);

// ── Types ────────────────────────────────────────────────────────────────────
