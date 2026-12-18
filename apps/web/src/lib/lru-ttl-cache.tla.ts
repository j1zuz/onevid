import { LruTtlCache } from "./lru-ttl-cache";

type Key = "a" | "b" | "c";

let cache = new LruTtlCache<Key, 1 | 2>(2);

export const put = (key: Key, value: 1 | 2, ttl: 1000 | 0) => {
  cache.set(key, value, ttl);
};

export const remove = (key: Key) => {
  cache.delete(key);
};

export const read = (key: Key) => {
  cache.get(key);
};

export const clear = () => {
  cache.clear();
};

export const sizeStaysWithinLimit = () => cache.size <= 2;

export const zeroTtlNeverStores = () => {
  const probe = new LruTtlCache<Key, 1 | 2>(2);
  probe.set("a", 1, 0);
  return probe.size === 0;
};
