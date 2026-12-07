export type StorageError = { code: 'unavailable' | 'quota-exceeded' | 'io-error' };
export type StorageResult<T> = { ok: true; value: T } | { ok: false; error: StorageError };
export interface SaveStorage {
  read(): Promise<StorageResult<string | null>>;
  write(snapshot: string): Promise<StorageResult<void>>;
}
