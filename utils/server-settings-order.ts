/**
 * The settings of a section, in the order the section config lists them (a toggle before the
 * fields that depend on it), keeping only the visible keys. The server's order is arbitrary.
 */
export function orderByConfig<T extends { configType: string }>(
  settings: readonly T[],
  visibleKeysInConfigOrder: readonly string[]
): T[] {
  const byType = new Map(settings.map((s) => [s.configType, s]));
  return visibleKeysInConfigOrder.flatMap((key) => {
    const setting = byType.get(key);
    return setting ? [setting] : [];
  });
}
