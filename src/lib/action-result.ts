import "server-only";
import { z } from "zod";
import { AuthorizationError } from "@/lib/auth/context";
import type { ActionState } from "@/lib/action-state";

export function fromZod(error: z.ZodError): ActionState {
  return {
    ok: false,
    message: "Please fix the highlighted fields.",
    fieldErrors: z.flattenError(error).fieldErrors as Record<string, string[] | undefined>,
  };
}

export function fromError(error: unknown, fallback = "Something went wrong. Please try again."): ActionState {
  if (error instanceof AuthorizationError) return { ok: false, message: error.message };
  console.error(error);
  return { ok: false, message: fallback };
}
