import type { CheckoutFormValues } from "@/lib/store/checkout/details";

/** Valid Polish data (fictitious). */
export const VALID_PL: CheckoutFormValues = {
  email: "Ada.Nowak@Example.com ",
  firstName: "Ada",
  lastName: "Nowak",
  address1: "ul. Prosta 1",
  address2: "",
  postalCode: "00-950",
  city: "Warszawa",
  countryCode: "PL",
  phone: "",
};

export const REGION_COUNTRIES = ["cz", "de", "lt", "pl", "sk"];

export const PL_AVAILABLE_OPTIONS = ["so_parcel_locker", "so_courier_standard", "so_courier_express"];
