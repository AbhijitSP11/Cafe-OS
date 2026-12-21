"use client";

import * as React from "react";
import { RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Fallback for a page that failed to load: says so plainly and offers a retry, keeping the sidebar usable. */
export function ErrorState({ error, retry }: { error: unknown; retry: () => void }) {
  React.useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = typeof error === "object" && error && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center px-4 py-20 text-center">
      <span className="grid size-11 place-items-center rounded-2xl border border-border bg-tint/[0.04] text-muted-foreground">
        <TriangleAlert className="size-5" aria-hidden />
      </span>
      <h1 className="mt-4 text-lg font-semibold tracking-tight">This page didn&apos;t load</h1>
      <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
        Something went wrong on our side. Your data is safe. Try again, and if it keeps happening, share the reference below with support.
      </p>
      <Button className="mt-6" variant="outline" onClick={() => retry()}>
        <RotateCw /> Try again
      </Button>
      {digest ? <p className="mt-4 font-mono text-xs text-muted-foreground">Reference {digest}</p> : null}
    </div>
  );
}
