import { z } from "zod";

const field = z.string().max(2000).optional();

/** Bounds public form JSON before domain validation. Extra keys are ignored. */
export const publicRegisterBodySchema = z
  .object({
    invoiceName: field,
    studentName: field,
    className: field,
    branch: field,
    invoiceContent: field,
    fullName: field,
    idNumber: field,
    taxCode: field,
    company: field,
    address: field,
    phone: field,
    email: field,
    website: z.string().max(200).optional(),
  })
  .passthrough();

export const publicTaxLookupQuerySchema = z.object({
  taxCode: z.string().max(32).optional(),
});
