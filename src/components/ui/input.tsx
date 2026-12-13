"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { useFieldControl } from "./field-context";

export function Input(raw: React.ComponentProps<"input">) {
  const { className, type, ...props } = useFieldControl(raw);
  return (
    <input
      type={type}
      className={cn(
        "flex h-9 w-full rounded-lg border border-input bg-white/[0.03] px-3 py-1 text-sm shadow-[inset_0_1px_2px_0_oklch(0_0_0/0.25)] transition-[border-color,box-shadow] hover:border-white/20 placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export function Textarea(raw: React.ComponentProps<"textarea">) {
  const { className, ...props } = useFieldControl(raw);
  return (
    <textarea
      className={cn(
        "flex min-h-20 w-full rounded-lg border border-input bg-white/[0.03] px-3 py-2 text-sm shadow-[inset_0_1px_2px_0_oklch(0_0_0/0.25)] hover:border-white/20 placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export function NativeSelect(raw: React.ComponentProps<"select">) {
  const { className, ...props } = useFieldControl(raw);
  return (
    <select
      className={cn(
        "flex h-9 w-full rounded-lg border border-input bg-card px-3 py-1 text-sm shadow-[inset_0_1px_2px_0_oklch(0_0_0/0.25)] hover:border-white/20 focus-visible:outline-none focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
