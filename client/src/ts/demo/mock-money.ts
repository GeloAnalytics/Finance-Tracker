// Demo-mode twin of the server's wallets and set-aside money.
import { getDemoData, saveDemoData } from './mock-store.js';
import { todayString } from '../utils/date.js';
import { goesOut } from '../utils/entry.js';
import type { Reserve, ReserveDTO, Transfer, TransferDTO, Wallet, WalletDTO, WalletsResponse } from '../types.js';

const delay = () => new Promise((resolve) => setTimeout(resolve, 100));
const nextId = (rows: { id: number }[]) => Math.max(0, ...rows.map((r) => r.id)) + 1;
const cents = (value: number) => Math.round(value * 100) / 100;

export const demoWallets = () => (getDemoData().wallets ??= []);
export const demoTransfers = () => (getDemoData().transfers ??= []);
export const demoReserves = () => (getDemoData().reserves ??= []);

export const openingTotal = () => demoWallets().reduce((sum, w) => sum + w.opening_balance, 0);

function walletBalance(id: number, opening: number): number {
  const spent = getDemoData().transactions
    .filter((t) => t.wallet_id === id)
    .reduce((sum, t) => sum + (goesOut(t.type) ? -t.amount : t.amount), 0);
  const moved = demoTransfers().reduce(
    (sum, t) => sum + (t.to_wallet_id === id ? t.amount : 0) - (t.from_wallet_id === id ? t.amount : 0), 0);
  return cents(opening + spent + moved);
}

function findWallet(id: number) {
  const wallet = demoWallets().find((w) => w.id === id);
  if (!wallet) throw new Error('Wallet not found');
  return wallet;
}

function findReserve(id: number) {
  const reserve = demoReserves().find((r) => r.id === id);
  if (!reserve) throw new Error('Not found');
  return reserve;
}

export const moneyMockApi = {
  getWallets: async (): Promise<WalletsResponse> => {
    await delay();
    const data: Wallet[] = demoWallets().map((w) => ({ ...w, balance: walletBalance(w.id, w.opening_balance) }));
    const total = cents(openingTotal()
      + getDemoData().transactions.reduce((sum, t) => sum + (goesOut(t.type) ? -t.amount : t.amount), 0));
    const transfers = [...demoTransfers()].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 20);
    return { data, total, unassigned: cents(total - data.reduce((sum, w) => sum + w.balance, 0)), transfers };
  },
  createWallet: async (data: WalletDTO): Promise<Wallet> => {
    await delay();
    const wallet = {
      id: nextId(demoWallets()), name: data.name, icon: data.icon || '👛', opening_balance: data.opening_balance ?? 0,
    };
    demoWallets().push(wallet);
    saveDemoData();
    return { ...wallet, balance: wallet.opening_balance };
  },
  updateWallet: async (id: number, data: Partial<WalletDTO>): Promise<Wallet> => {
    await delay();
    const wallet = findWallet(id);
    if (data.name) wallet.name = data.name;
    if (data.icon) wallet.icon = data.icon;
    if (data.opening_balance !== undefined) wallet.opening_balance = data.opening_balance;
    saveDemoData();
    return { ...wallet, balance: walletBalance(id, wallet.opening_balance) };
  },
  deleteWallet: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    findWallet(id);
    const store = getDemoData();
    store.wallets = demoWallets().filter((w) => w.id !== id);
    for (const t of store.transactions) if (t.wallet_id === id) t.wallet_id = null;
    for (const t of demoTransfers()) {
      if (t.from_wallet_id === id) t.from_wallet_id = null;
      if (t.to_wallet_id === id) t.to_wallet_id = null;
    }
    saveDemoData();
    return { message: 'Wallet deleted', id };
  },
  createTransfer: async (data: TransferDTO): Promise<Transfer> => {
    await delay();
    if (data.from_wallet_id === data.to_wallet_id) throw new Error('Choose two different places');
    const transfer: Transfer = {
      id: nextId(demoTransfers()), from_wallet_id: data.from_wallet_id, to_wallet_id: data.to_wallet_id,
      amount: data.amount, date: data.date || todayString(), note: data.note || null,
    };
    demoTransfers().push(transfer);
    saveDemoData();
    return { ...transfer };
  },
  deleteTransfer: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    getDemoData().transfers = demoTransfers().filter((t) => t.id !== id);
    saveDemoData();
    return { message: 'Transfer deleted', id };
  },

  getReserves: async (): Promise<{ data: Reserve[]; total: number }> => {
    await delay();
    const data = demoReserves().map((r) => ({ ...r }));
    return { data, total: cents(data.reduce((sum, r) => sum + r.amount, 0)) };
  },
  createReserve: async (data: ReserveDTO): Promise<Reserve> => {
    await delay();
    const reserve = { id: nextId(demoReserves()), name: data.name, icon: data.icon || '📌', amount: data.amount };
    demoReserves().push(reserve);
    saveDemoData();
    return { ...reserve };
  },
  updateReserve: async (id: number, data: Partial<ReserveDTO>): Promise<Reserve> => {
    await delay();
    const reserve = findReserve(id);
    if (data.name) reserve.name = data.name;
    if (data.icon) reserve.icon = data.icon;
    if (data.amount !== undefined) reserve.amount = data.amount;
    saveDemoData();
    return { ...reserve };
  },
  deleteReserve: async (id: number): Promise<{ message: string; id: number }> => {
    await delay();
    getDemoData().reserves = demoReserves().filter((r) => r.id !== id);
    saveDemoData();
    return { message: 'Removed', id };
  },
};
