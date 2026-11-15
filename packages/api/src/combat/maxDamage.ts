import { AsyncLocalStorage } from 'node:async_hooks';

/** While a cast runs inside this, its damage dice roll their maximum (rollApplicableDamage reads it). Scoped to that cast's
 * own async chain, so another fight's damage in the meantime is untouched. */
export const maxDamageDice = new AsyncLocalStorage<boolean>();

/** A dice expression's highest roll ("8d6" → 48, "2d8+3" → 19). */
export function maxRoll(expr: string): number {
  return expr.replace(/\s/g, '').split(/(?=[+-])/).reduce((sum, term) => {
    const m = /^([+-]?)(\d*)d(\d+)$/.exec(term);
    const sign = term.startsWith('-') ? -1 : 1;
    return sum + (m ? sign * Number(m[2] || 1) * Number(m[3]) : Number(term) || 0);
  }, 0);
}
