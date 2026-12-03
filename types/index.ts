export interface Item {
  id: string;
  text: string;
  completed: boolean;
  createdAt: number;
  category: string;
  color: string;
  type: string;
  dynamics?: {
    quantity?: number;
    unit?: string;
    price?: number;
    notes?: string;
    capital?: string;
    population?: number;
    language?: string;
    order?: number; // custom drag-and-drop position (see utils/ordering.ts)
  };
}

export interface Supermarket extends Omit<Item, 'dynamics'> {
  dynamics?: {
    quantity?: number;
    unit?: string;
    price?: number;
    notes?: string;
    order?: number; // custom drag-and-drop position (see utils/ordering.ts)
  };
}

export interface Country extends Omit<Item, 'dynamics'> {
  dynamics?: {
    capital?: string;
    population?: number;
    language?: string;
    notes?: string;
  };
}

export interface Finance extends Omit<Item, 'dynamics'> {
  dynamics?: {
    recordType?: 'transaction' | 'budget' | 'category';
    // transaction fields
    kind?: 'income' | 'expense';
    amount?: number;
    category?: string;
    date?: string; // "YYYY-MM-DD"
    notes?: string;
    // budget fields
    limit?: number;
    // category fields (per-user category pool; defaults use canonical keys)
    name?: string;
    isDefault?: boolean;
    order?: number;
  };
}

export type FilterType = 'PRIORITY' | 'ON' | 'OFF' | 'DEPRIORITIZED' | 'PAY' | 'SUPERMARKET' | 'COUNTRY' | 'completed';
export type ItemCategory = 'PRIORITY' | 'ON' | 'OFF' | 'DEPRIORITIZED' | 'PAY';
/** The categories shown as columns on the Afazer page, in display order (left to right). */
export const AFAZER_CATEGORIES = ['PRIORITY', 'ON', 'OFF', 'DEPRIORITIZED'] as const;
export type AfazerCategory = typeof AFAZER_CATEGORIES[number];
export type ItemColor = 'BLUE' | 'GREEN' | 'PINK' | 'BROWN';