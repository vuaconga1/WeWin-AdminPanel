import type { z } from "zod";
import { firstZodMessage } from "@/lib/wework/schemas";
import { WeworkError, weworkStatus } from "@/lib/wework/error";

export { WeworkError, weworkStatus, firstZodMessage };
export type ZodLike = z.ZodError;
