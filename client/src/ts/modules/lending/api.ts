import { request } from '../../http.js';
import type { Loan, LoansResponse, UntrackedLoanDTO, UpdateLoanDTO } from './types.js';

// Lending more and being paid back are entries: see createTransaction.
export const lendingApi = {
  getLoans: () => request<LoansResponse>('/lending'),
  addUntrackedLoan: (data: UntrackedLoanDTO) => request<Loan>('/lending', { method: 'POST', body: JSON.stringify(data) }),
  updateLoan: (id: number, data: UpdateLoanDTO) => request<Loan>(`/lending/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteLoan: (id: number) => request<{ message: string; id: number }>(`/lending/${id}`, { method: 'DELETE' }),
};
