import type {
  FieldPath,
  FieldValues,
  PathValue,
  UseFormReturn,
} from "react-hook-form";

/** Wire a Combobox to react-hook-form without native select register(). */
export function comboboxField<
  TFieldValues extends FieldValues,
  TName extends FieldPath<TFieldValues>,
>(form: UseFormReturn<TFieldValues>, name: TName) {
  return {
    name,
    value: String(form.watch(name) ?? ""),
    onChange: (value: string) => {
      form.setValue(name, value as PathValue<TFieldValues, TName>, {
        shouldDirty: true,
        shouldValidate: true,
      });
    },
    onBlur: () => {
      void form.trigger(name);
    },
  };
}
