import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { z } from "./zod";
import type { RegistrationRole } from "@/domain/account/marketplace-registration";

const phone = z.string().trim().max(40).transform((input, context) => {
  const number = parsePhoneNumberFromString(input, { extract: false });
  if (!number?.isValid() || number.getType() === "FIXED_LINE" || number.ext || !input.startsWith("+")) {
    context.addIssue({ code: "custom", message: "Enter a valid mobile number starting with + and the country code." });
    return z.NEVER;
  }
  return number.number.toString();
});

const privateName = {
  legalName: z.string().trim().min(1, "Enter your full legal name.").max(150),
  revision: z.uuid().nullable(),
};

export const registrationRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("name"), ...privateName }),
  z.strictObject({
    action: z.literal("details"),
    ...privateName,
    phone: phone.optional(),
  }).refine(details => details.revision || details.phone, { message: "Enter your mobile number." }),
  z.strictObject({ action: z.literal("send"), revision: z.uuid() }),
  z.strictObject({ action: z.literal("check"), challenge: z.uuid(), code: z.string().trim().regex(/^\d{4,10}$/, "Enter the numeric code from your text.") }),
  z.strictObject({ action: z.literal("accept-bidder"), version: z.string().max(64) }),
  z.strictObject({ action: z.literal("accept-seller"), version: z.string().max(64) }),
]);
export type RegistrationRequest = z.output<typeof registrationRequest>;

/** The role whose agreement each acceptance action accepts. */
export const acceptedRole = { "accept-bidder": "bidder", "accept-seller": "seller" } as const satisfies Record<string, RegistrationRole>;
