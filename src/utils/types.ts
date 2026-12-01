/** The keys of `T` whose values are numbers, e.g. the settings that fit a slider. */
export type NumericKeys<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T];

/** True when `value` is in the list, narrowing it to the list's type. */
export function isOneOf<const T extends string>(choices: readonly T[], value: unknown): value is T {
  return choices.some(choice => choice === value);
}
