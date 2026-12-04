import type { CustomerSource } from "../../contracts";
import { StoreError } from "../../errors";

/**
 * Customer account in mock mode (stage 17): unavailable. The mock has no account database,
 * and the project decision is “a login icon and dialog without login or an account dashboard”.
 * The same contract as in Medusa — every method explicitly reports `not_configured`,
 * instead of faking an account.
 */
export function createMockCustomerSource(): CustomerSource {
  const unavailable = (): never => {
    throw new StoreError("not_configured", "Customer accounts require the Medusa backend");
  };
  return {
    available: false,
    login: async () => unavailable(),
    register: async () => unavailable(),
    getCustomer: async () => unavailable(),
    updateProfile: async () => unavailable(),
    listAddresses: async () => unavailable(),
    createAddress: async () => unavailable(),
    updateAddress: async () => unavailable(),
    deleteAddress: async () => unavailable(),
    listCountries: async () => unavailable(),
    listOrders: async () => unavailable(),
    listOrdersWithItems: async () => unavailable(),
    getOrder: async () => unavailable(),
    attachCart: async () => unavailable(),
  };
}
