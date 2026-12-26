export interface PaymentAccount { id?: string; type: "BANK" | "EWALLET"; provider: string; account_number: string; account_name: string; active: boolean }
