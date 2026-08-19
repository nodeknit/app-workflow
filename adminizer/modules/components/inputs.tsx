import React from "react";
import { Input, Label, Select, Switch, Textarea } from "../lib/ui";

/**
 * The field vocabulary the property editor draws from, built on the panel's own shadcn controls
 * so a node's settings look like every other form in Adminizer.
 *
 * Spacing follows adminizer/docs/UI-guideline.md: 4–8px from label to control and from control to
 * helper text, 12–16px between fields (the parent stack owns that gap — see PropertyEditor).
 */

interface FieldProps {
  id: string;
  label: string;
  description?: string;
  required?: boolean;
  disabled?: boolean;
}

const Field: React.FC<FieldProps & { children: React.ReactNode }> = ({
  id, label, description, required, children,
}) => (
  <div className="space-y-1.5">
    <Label htmlFor={id} className="text-sm font-medium">
      {label}
      {required && <span className="text-destructive"> *</span>}
    </Label>
    {children}
    {description && <p className="text-muted-foreground text-xs">{description}</p>}
  </div>
);

export const StringInput: React.FC<FieldProps & {
  value: string;
  placeholder?: string;
  multiline?: boolean;
  onChange(value: string): void;
}> = ({ value, placeholder, multiline, onChange, ...field }) => (
  <Field {...field}>
    {multiline ? (
      <Textarea
        id={field.id}
        rows={5}
        disabled={field.disabled}
        value={value}
        placeholder={placeholder}
        className="font-mono text-xs"
        onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => onChange(event.target.value)}
      />
    ) : (
      <Input
        id={field.id}
        type="text"
        disabled={field.disabled}
        value={value}
        placeholder={placeholder}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value)}
      />
    )}
  </Field>
);

export const NumberInput: React.FC<FieldProps & {
  value: number | "";
  min?: number;
  max?: number;
  onChange(value: number | undefined): void;
}> = ({ value, min, max, onChange, ...field }) => (
  <Field {...field}>
    <Input
      id={field.id}
      type="number"
      disabled={field.disabled}
      value={value}
      min={min}
      max={max}
      onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
        onChange(event.target.value === "" ? undefined : Number(event.target.value))}
    />
  </Field>
);

/** A switch reads as a setting rather than a form field, so it keeps its label on the same line. */
export const BooleanInput: React.FC<FieldProps & {
  value: boolean;
  onChange(value: boolean): void;
}> = ({ value, onChange, ...field }) => (
  <div className="flex items-start justify-between gap-3">
    <div className="space-y-1">
      <Label htmlFor={field.id} className="text-sm font-medium">{field.label}</Label>
      {field.description && <p className="text-muted-foreground text-xs">{field.description}</p>}
    </div>
    <Switch id={field.id} disabled={field.disabled} checked={value} onCheckedChange={onChange} />
  </div>
);

export const SelectInput: React.FC<FieldProps & {
  value: string;
  options: Array<{ value: string; label?: string }>;
  onChange(value: string): void;
}> = ({ value, options, onChange, ...field }) => (
  <Field {...field}>
    <Select id={field.id} value={value} options={options} disabled={field.disabled} onChange={onChange} />
  </Field>
);

/**
 * The escape hatch for a config shape the field vocabulary cannot express. It parses on blur and
 * keeps the text when it does not parse: the server validates on save and reports the real error,
 * and discarding what someone typed would be worse than showing it as-is.
 */
export const JsonInput: React.FC<FieldProps & {
  value: unknown;
  onChange(value: unknown): void;
}> = ({ value, onChange, ...field }) => {
  const [invalid, setInvalid] = React.useState(false);
  return (
    <Field {...field} description={invalid ? "Не разбирается как JSON — сохранение отклонит" : field.description}>
      <Textarea
        id={field.id}
        rows={10}
        disabled={field.disabled}
        className={`font-mono text-xs${invalid ? " border-destructive" : ""}`}
        defaultValue={JSON.stringify(value ?? {}, null, 2)}
        onBlur={(event: React.FocusEvent<HTMLTextAreaElement>) => {
          try {
            onChange(JSON.parse(event.target.value || "{}"));
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
      />
    </Field>
  );
};
