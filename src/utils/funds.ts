import type { Account, Fund } from '../domain/types';

const round = (n: number) => Math.round(n * 100) / 100; // roundCentavos, inlined so the self-check runs standalone

export const fundTotal = (fund: Fund) => round(fund.holdings.reduce((s, h) => s + h.amount, 0));

/** How much of an account is set aside across all funds. */
export const allocatedIn = (funds: Fund[], accountId: string) =>
  round(funds.reduce((s, f) => s + (f.holdings.find((h) => h.accountId === accountId)?.amount ?? 0), 0));

/** What an account can still spend: its balance minus what's set aside. Negative if spending ate into a fund. */
export const freeIn = (account: Account, funds: Fund[]) => round(account.currentBalance - allocatedIn(funds, account.id));
