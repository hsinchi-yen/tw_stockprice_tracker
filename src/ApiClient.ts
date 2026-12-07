import type { QuoteData } from '../server/ProxyService';

export type { QuoteData };

const BASE = '';

export interface StockConfig {
  ticker: string;
  buyTarget: number | null;
  sellTarget: number | null;
  note?: string | null;
}

export async function getStocks(): Promise<StockConfig[]> {
  const res = await fetch(`${BASE}/api/stocks`);
  return res.json();
}

export async function addStocks(tickers: string[]): Promise<void> {
  await fetch(`${BASE}/api/stocks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tickers }),
  });
}

export async function updateStock(ticker: string, updates: Partial<StockConfig>): Promise<void> {
  const res = await fetch(`${BASE}/api/stocks/${encodeURIComponent(ticker)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error(`update ${ticker} failed`);
}

export async function removeStock(ticker: string): Promise<void> {
  await fetch(`${BASE}/api/stocks/${encodeURIComponent(ticker)}`, {
    method: 'DELETE',
  });
}

export async function fetchQuotes(symbols: string[]): Promise<QuoteData[]> {
  if (symbols.length === 0) return [];
  const res = await fetch(`${BASE}/api/quotes?symbols=${symbols.join(',')}`);
  return res.json();
}
