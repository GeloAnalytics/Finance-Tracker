/** Someone the user lent money to, and what they still owe. */
export interface Loan {
  id: number;
  name: string;
  due_date: string | null;
  /** Lent before the user kept records, so no entry says so. */
  untracked: number;
  /** The rest is not expected back. */
  forgiven: boolean;
  lent: number;
  repaid: number;
  owed: number;
}

export interface LoansResponse {
  data: Loan[];
  total_owed: number;
}

export interface UntrackedLoanDTO {
  name: string;
  amount: number;
  due_date?: string | null;
}

export type UpdateLoanDTO = Partial<Pick<Loan, 'name' | 'due_date' | 'untracked' | 'forgiven'>>;
