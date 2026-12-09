/**
 * Draft store for a form with many fields (server settings: ~70).
 *
 * Fields subscribe to their own key, so typing in one field re-renders that field only (the old
 * single `useState` map re-rendered every field and every section on each keystroke). The dirty
 * state is tracked incrementally instead of two JSON.stringify calls per render.
 */

export type Values = Record<string, any>;

export function createSettingsDraftStore() {
  let values: Values = {};
  let original: Values = {};
  const dirty = new Set<string>();
  let loaded = false;
  const keyListeners = new Map<string, Set<() => void>>();
  const allListeners = new Set<() => void>();

  const notifyKey = (key: string) => keyListeners.get(key)?.forEach((l) => l());
  const notifyAll = () => allListeners.forEach((l) => l());

  const refreshDirty = (key: string) => {
    if (Object.is(values[key], original[key])) dirty.delete(key);
    else dirty.add(key);
  };

  return {
    isLoaded: () => loaded,
    getValue: (key: string): any => values[key],
    /** Immutable snapshot, replaced on every change (safe to hand to predicates). */
    getValues: () => values,
    hasChanges: () => dirty.size > 0,
    changedKeys: () => Array.from(dirty),

    set(key: string, value: any) {
      if (Object.is(values[key], value)) return;
      values = { ...values, [key]: value };
      refreshDirty(key);
      notifyKey(key);
      notifyAll();
    },

    /** Replaces draft and baseline (first load, explicit refresh, adopting server data). */
    load(next: Values) {
      const keys = new Set([...Object.keys(values), ...Object.keys(next)]);
      const changedKeys = Array.from(keys).filter((k) => !Object.is(values[k], next[k]));
      values = { ...next };
      original = { ...next };
      dirty.clear();
      loaded = true;
      changedKeys.forEach(notifyKey);
      notifyAll();
    },

    /** After a successful save the draft becomes the baseline. */
    markSaved() {
      original = values;
      dirty.clear();
      notifyAll();
    },

    /** Discards edits. */
    reset() {
      const changedKeys = Array.from(dirty);
      values = original;
      dirty.clear();
      changedKeys.forEach(notifyKey);
      notifyAll();
    },

    subscribeKey(key: string, listener: () => void) {
      let set = keyListeners.get(key);
      if (!set) keyListeners.set(key, (set = new Set()));
      set.add(listener);
      return () => void set!.delete(listener);
    },

    subscribeAll(listener: () => void) {
      allListeners.add(listener);
      return () => void allListeners.delete(listener);
    },
  };
}

export type SettingsDraftStore = ReturnType<typeof createSettingsDraftStore>;

/**
 * Server data must not overwrite the draft whenever the query result changes (a cache update after
 * a save, a refetch). Apply it on the first load, or when there is nothing to lose.
 */
export function shouldAdoptServerValues(store: SettingsDraftStore): boolean {
  return !store.isLoaded() || !store.hasChanges();
}
