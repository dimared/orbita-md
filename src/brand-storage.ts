// Copy settings and drafts once, without changing note contents or removing old data.
// Storage belongs to an origin: keep using the same host and port after upgrading.
export function migrateBrandStorage() {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      const storage = window[name];
      const marker = 'orbita-md:migrated-folio-v1';
      if (storage.getItem(marker)) continue;
      const keys = Array.from({length: storage.length}, (_, i) => storage.key(i))
        .filter((key): key is string => !!key?.startsWith('folio:'));
      for (const key of keys) {
        const destination = `orbita-md:${key.slice('folio:'.length)}`;
        if (storage.getItem(destination) === null) storage.setItem(destination, storage.getItem(key)!);
      }
      storage.setItem(marker, '1');
    } catch {
      // Private mode or storage quota may prevent migration; the original data stays intact.
    }
  }
}
