export interface AuditFields {
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface LocalSyncFields {
  isDirty: boolean;
  syncedAt: string | null;
}

export interface AccountType extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  name: string;
  allowsOverdraft: boolean;
  /** Held separately from Total Balance, like overdraft types. Never both. */
  isSavings: boolean;
}
export interface CreateAccountTypeInput { name: string; allowsOverdraft?: boolean; isSavings?: boolean; }
export interface UpdateAccountTypeInput { name?: string; allowsOverdraft?: boolean; isSavings?: boolean; }

export interface Account extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  name: string;
  accountTypeId: string;
  /** Denormalized from the account's type at write time. */
  allowsOverdraft: boolean;
  /** Joined from account_types for display. */
  typeName: string;
  /** Joined from account_types. Excluded from Total Balance. */
  isSavings: boolean;
  initialBalance: number;
  currentBalance: number;
  /** Day of month (1–31) the statement is generated. Overdraft-capable types only. */
  billDay: number | null;
  /** Day of month (1–31) the payment is due. Overdraft-capable types only. */
  dueDay: number | null;
  /** Max amount that can be owed on this account. Overdraft-capable types only. */
  creditLimit: number | null;
  /** Purchases on the bill day go on the next statement instead of that day's. Credit lines only. */
  billDayNextStatement: boolean;
  /** Months left on what's owed beyond recorded purchases. Null = all on one bill. Credit lines only. */
  earlierBalanceMonths: number | null;
  /** Bill date the earlier balance starts on. Null = the next bill. Credit lines only. */
  earlierBalanceFirstBill: string | null;
}

export interface CreateAccountInput {
  name: string; accountTypeId: string; initialBalance: number;
  billDay?: number; dueDay?: number; creditLimit?: number; billDayNextStatement?: boolean;
}
export interface UpdateAccountInput {
  name?: string; accountTypeId?: string; billDay?: number; dueDay?: number; creditLimit?: number;
  billDayNextStatement?: boolean; earlierBalanceMonths?: number | null; earlierBalanceFirstBill?: string | null;
}

export type CategoryType = 'Expense' | 'Income';

export interface Category extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  name: string;
  type: CategoryType;
  icon: string | null;
  color: string | null;
}

export interface CreateCategoryInput { name: string; type: CategoryType; icon?: string; color?: string; }
export interface UpdateCategoryInput { name?: string; icon?: string; color?: string; }

export type TransactionType = 'Expense' | 'Income' | 'Transfer';

export interface Transaction extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  date: string;
  amount: number;
  type: TransactionType;
  categoryId: string | null;
  accountId: string;
  /** Destination account. Set only when type === 'Transfer'. */
  toAccountId: string | null;
  note: string | null;
  receiptUri: string | null;
  /** When this Credit Card charge was paid off. Null = still owed. Non-credit charges stay null. */
  settledAt: string | null;
  /** Credit purchase split over this many monthly statements. Null = paid in one. */
  installmentMonths: number | null;
  /** The fund this expense was paid out of. Null = paid from the account's free money. */
  fundId: string | null;
}

export interface CreateTransactionInput {
  date: string; amount: number; type: TransactionType;
  categoryId?: string; accountId: string; note?: string; receiptUri?: string; installmentMonths?: number | null;
  /** Pay out of this fund's money in the account, in the same write as the expense. */
  fundId?: string;
}
export interface UpdateTransactionInput {
  date?: string; amount?: number; type?: TransactionType;
  categoryId?: string; accountId?: string; note?: string; receiptUri?: string; installmentMonths?: number | null;
}
export interface TransactionItem extends AuditFields, LocalSyncFields {
  id: string; userId: string; transactionId: string;
  name: string; qty: number; price: number;
}
export interface TransactionItemInput { name: string; qty: number; price: number; }

export interface TransactionFilter {
  from?: string; to?: string; type?: TransactionType;
  categoryId?: string; accountId?: string;
}

export interface CreateTransferInput {
  date: string; amount: number;
  accountId: string; toAccountId: string; note?: string;
}

export type DebtStatus = 'Open' | 'Paid' | 'Overdue';
export type DebtType = 'Credit' | 'Loan' | 'Custom';

export interface Debt extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  creditor: string;
  originalAmount: number;
  outstandingBalance: number;
  dueDate: string | null;
  status: DebtStatus;
  debtType: DebtType;
  /** Account credited with originalAmount at creation. Loan debts only. */
  disbursementAccountId: string | null;
  /** Account this debt auto-syncs with. Set only for Credit Card-linked debts. */
  linkedAccountId: string | null;
  /** Transaction that disbursed this loan, reversed on delete. Loan debts only. */
  disbursementTransactionId: string | null;
  interestRate: number | null;
  note: string | null;
  isInstallment: boolean;
  monthlyPayment: number | null;
  installmentFee: number | null;
  /** Total number of scheduled months for the installment plan. Installment loans only. */
  termMonths: number | null;
  /** Flat interest amount added on top of monthlyPayment each scheduled month. Installment loans only. */
  monthlyInterest: number | null;
  /** Everything to repay (principal, interest, fees) when the loan was added with its terms; the balance starts here. */
  totalRepayable: number | null;
}

export interface CreateDebtInput {
  creditor: string; originalAmount: number; debtType: DebtType;
  /** Required when debtType === 'Loan', unless alreadyReceived. Account to credit with originalAmount. */
  accountId?: string;
  /** Loan money already recorded in an account: track the debt without crediting anything. */
  alreadyReceived?: boolean;
  dueDate?: string; interestRate?: number; note?: string;
  isInstallment?: boolean; monthlyPayment?: number; installmentFee?: number;
  termMonths?: number; monthlyInterest?: number;
  /** Installment loan with flat rates: the balance starts at this instead of originalAmount. */
  totalRepayable?: number;
  /** Months already paid before adding the loan: logged as payments with no account, so no balance moves. */
  pastPayments?: { date: string; amount: number }[];
}
export interface UpdateDebtInput {
  creditor?: string; dueDate?: string; interestRate?: number; note?: string;
  isInstallment?: boolean; monthlyPayment?: number; installmentFee?: number;
  termMonths?: number; monthlyInterest?: number;
}

export interface DebtPayment extends AuditFields, LocalSyncFields {
  id: string; userId: string; debtId: string;
  date: string; amount: number;
  /** null = paid before the debt was tracked: history only, no account was touched. */
  accountId: string | null;
  /** The fund this payment was paid out of, if any. */
  fundId: string | null;
}
export interface CreateDebtPaymentInput {
  date: string; amount: number; accountId: string;
  /** Spend this account's reserved money in the same transaction as the payment. */
  fundId?: string;
}

export type AllocationPeriod = 'Weekly' | 'Monthly';

export interface Allocation extends AuditFields, LocalSyncFields {
  id: string; userId: string;
  categoryId: string | null; accountId: string | null;
  amount: number; period: AllocationPeriod; startDate: string;
}
export interface CreateAllocationInput {
  categoryId?: string; accountId?: string;
  amount: number; period: AllocationPeriod; startDate: string;
}
/** Money set aside for something (Coffee, a loan). It stays in its accounts but is not free to spend. */
export interface Fund extends AuditFields, LocalSyncFields {
  id: string; userId: string; name: string; icon: string;
  /** Per account; only amounts above zero. */
  holdings: FundHolding[];
}
export interface FundHolding { accountId: string; amount: number; }

/** One expense or debt repayment paid out of a fund. */
export interface FundActivity { id: string; kind: 'expense' | 'repayment'; date: string; amount: number; accountId: string; label: string; }
export interface AllocationProgress { allocated: number; spent: number; remaining: number; percent: number; }

export interface SpentSummary { from: string; to: string; total: number; count: number; }
export interface CategoryBreakdown { categoryId: string; categoryName: string; total: number; count: number; }

export type LendingStatus = 'Active' | 'Paid';

export interface LendingPerson extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  name: string;
}
export interface CreateLendingPersonInput { name: string; }
export interface UpdateLendingPersonInput { name?: string; }

export interface Lending extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  personId: string;
  amount: number;
  outstandingBalance: number;
  accountId: string;
  date: string;
  note: string | null;
  status: LendingStatus;
}
export interface CreateLendingInput {
  personId: string; amount: number; accountId: string; date: string; note?: string;
}
export interface UpdateLendingInput { note?: string; }

export interface LendingPayment extends AuditFields, LocalSyncFields {
  id: string; userId: string; lendingId: string;
  date: string; amount: number; accountId: string;
}
export interface CreateLendingPaymentInput { date: string; amount: number; accountId: string; }

export type InvestmentStatus = 'Active' | 'Exited';

export interface Investment extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  name: string;
  /** 0 = a stake that cost nothing. */
  amountPaid: number;
  stakePct: number | null;
  expectedReturnPct: number | null;
  startDate: string;
  status: InvestmentStatus;
  note: string | null;
}
export interface CreateInvestmentInput {
  name: string; amountPaid: number; stakePct?: number | null; expectedReturnPct?: number | null;
  startDate: string; note?: string;
}
export interface UpdateInvestmentInput {
  name?: string; stakePct?: number | null; expectedReturnPct?: number | null; note?: string | null; status?: InvestmentStatus;
}

export interface InvestmentUpdate extends AuditFields, LocalSyncFields {
  id: string; userId: string; investmentId: string;
  date: string;
  /** Cash received. 0 for a stake-only update. */
  amount: number;
  stakePct: number | null;
  note: string | null;
}
export interface CreateInvestmentUpdateInput {
  date: string; amount: number; stakePct?: number | null; note?: string;
}

export interface InvestmentDocument extends AuditFields, LocalSyncFields {
  id: string; userId: string; investmentId: string;
  name: string; uri: string; size: number | null;
}
export interface CreateInvestmentDocumentInput { name: string; uri: string; size?: number | null; }

export type RecurringFrequency = 'weekly' | 'monthly' | 'semi-monthly';

export interface RecurringTransaction extends AuditFields, LocalSyncFields {
  id: string;
  userId: string;
  amount: number;
  type: 'Expense' | 'Income';
  categoryId: string | null;
  accountId: string;
  note: string | null;
  frequency: RecurringFrequency;
  dayOfMonth: number | null;
  semiMonthDays: number[] | null;
  dayOfWeek: number | null;
  startDate: string;
  endDate: string | null;
  lastMaterializedDate: string | null;
}
export interface CreateRecurringTransactionInput {
  amount: number; type: 'Expense' | 'Income'; categoryId?: string; accountId: string; note?: string;
  frequency: RecurringFrequency;
  dayOfMonth?: number | null; semiMonthDays?: number[] | null; dayOfWeek?: number | null;
  startDate: string; endDate?: string | null;
}
export interface UpdateRecurringTransactionInput extends Partial<CreateRecurringTransactionInput> {}
