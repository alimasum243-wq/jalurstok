export function shouldValidateCurrentPrice(isOfflineSync: boolean, offlineSyncId: string | null | undefined): boolean;
export function mapCheckoutRpcError(message: string | null | undefined): {
  status: 400 | 403 | 409 | 500;
  code: "SUBSCRIPTION_INACTIVE" | "TRANSACTION_CONFLICT" | "TRANSACTION_INVALID" | "TRANSACTION_FAILED";
  message: string;
};

export function mapVoidRpcError(message: string | null | undefined): {
  status: 400 | 409;
  code?: "CREDIT_RECEIVABLE_HAS_PAYMENT";
  message: string;
};
export function mapCustomerReturnRpcError(message: string | null | undefined): {
  status: 400;
  code?: "CREDIT_RETURN_REFUND_NOT_ALLOWED";
  message: string;
};
