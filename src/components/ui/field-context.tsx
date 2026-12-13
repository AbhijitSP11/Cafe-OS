"use client";

import * as React from "react";

export type FieldControlProps = {
  id?: string;
  name?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

/** Set by <Field>; form controls read it to wire up id, name and error ARIA. */
export const FieldContext = React.createContext<FieldControlProps | null>(null);

type ControlLike = {
  id?: string;
  name?: string;
  "aria-invalid"?: React.AriaAttributes["aria-invalid"];
  "aria-describedby"?: string;
};

export function useFieldControl<P extends ControlLike>(props: P): P {
  const field = React.useContext(FieldContext);
  if (!field) return props;
  return {
    ...props,
    id: props.id ?? field.id,
    name: props.name ?? field.name,
    "aria-invalid": props["aria-invalid"] ?? field["aria-invalid"],
    "aria-describedby": props["aria-describedby"] ?? field["aria-describedby"],
  };
}
