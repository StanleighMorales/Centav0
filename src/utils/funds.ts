import type { Account, Fund } from '../domain/types';

const round = (n: number) => Math.round(n * 100) / 100; // roundCentavos, inlined so the self-check runs standalone

export const fundTotal = (fund: Fund) => round(fund.holdings.reduce((s, h) => s + h.amount, 0));

/** How much of an account is set aside across all funds. */
export const allocatedIn = (funds: Fund[], accountId: string) =>
  round(funds.reduce((s, f) => s + (f.holdings.find((h) => h.accountId === accountId)?.amount ?? 0), 0));

/** What an account can still spend: its balance minus what's set aside. Negative if spending ate into a fund. */
export const freeIn = (account: Account, funds: Fund[]) => round(account.currentBalance - allocatedIn(funds, account.id));

// A Select value meaning "pay out of this fund's money in this account".
const FUND_SOURCE = 'fund:';
export const fundSource = (fundId: string, accountId: string) => `${FUND_SOURCE}${fundId}:${accountId}`;
export function parseFundSource(value: string): { fundId: string; accountId: string } | null {
  if (!value.startsWith(FUND_SOURCE)) return null;
  const [fundId, accountId] = value.slice(FUND_SOURCE.length).split(':');
  return fundId && accountId ? { fundId, accountId } : null;
}

/** One option per fund holding in a listed account, e.g. "Coffee fund · GCash (₱100.00)". */
export const fundSourceOptions = (funds: Fund[], accounts: Account[], money: (n: number) => string) =>
  funds.flatMap((f) => f.holdings.flatMap((h) => {
    const account = accounts.find((a) => a.id === h.accountId);
    return account ? [{ label: `${f.name} fund · ${account.name} (${money(h.amount)})`, value: fundSource(f.id, h.accountId) }] : [];
  }));
