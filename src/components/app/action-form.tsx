"use client";

import * as React from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { initialActionState, type ActionState } from "@/lib/action-state";
import { FieldContext } from "@/components/ui/field-context";

const FormStateContext = React.createContext<ActionState>(initialActionState);
const FormPendingContext = React.createContext(false);

export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess = false,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  children: React.ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, initialActionState);
  const ref = React.useRef<HTMLFormElement>(null);
  React.useEffect(() => {
    if (resetOnSuccess && state.ok) ref.current?.reset();
  }, [state, resetOnSuccess]);
  // Submitted through onSubmit, not the form's `action` prop: React resets a
  // form after an action prop runs, which wiped what people typed whenever the
  // server sent back a validation error. Reset now happens only on success,
  // and only where resetOnSuccess asks for it.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    React.startTransition(() => formAction(data));
  };
  return (
    <FormStateContext.Provider value={state}>
      <FormPendingContext.Provider value={pending}>
        <form ref={ref} onSubmit={onSubmit} className={cn("flex flex-col gap-4", className)} noValidate>
          {children}
          <FormMessage />
        </form>
      </FormPendingContext.Provider>
    </FormStateContext.Provider>
  );
}

export function FormMessage() {
  const state = React.useContext(FormStateContext);
  if (!state.message) return null;
  return (
    <p
      role={state.ok ? "status" : "alert"}
      className={cn("text-sm", state.ok ? "text-success" : "text-destructive")}
    >
      {state.message}
    </p>
  );
}

export function Field({
  name,
  label,
  hint,
  children,
  className,
  id: idProp,
}: {
  name: string;
  /** Defaults to name; set it when the same field name appears twice on a page. */
  id?: string;
  label: string;
  hint?: string;
  /** An Input, Textarea or NativeSelect: it picks up id, name and ARIA from this field. */
  children: React.ReactNode;
  className?: string;
}) {
  const state = React.useContext(FormStateContext);
  const errors = state.fieldErrors?.[name];
  const id = idProp ?? name;
  const describedBy = errors?.length ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {/* Context, not cloneElement: children may arrive from the server as
          lazy references, which can't be cloned (React error #130). */}
      <FieldContext.Provider
        value={{ id, name, "aria-invalid": errors?.length ? true : undefined, "aria-describedby": describedBy }}
      >
        {children}
      </FieldContext.Provider>
      {errors?.length ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {errors[0]}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function SubmitButton({ children, pendingText, ...props }: ButtonProps & { pendingText?: string }) {
  const status = useFormStatus();
  const pending = React.useContext(FormPendingContext) || status.pending;
  return (
    <Button type="submit" disabled={pending || props.disabled} {...props}>
      {pending ? (pendingText ?? "Saving…") : children}
    </Button>
  );
}
