import type { SaveStorage, StorageResult } from '../application/ports/saveStorage';
export const SAVE_KEY = 'laryok.save';
type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>;
function failed(error: unknown): StorageResult<never> {
  const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : '';
  return { ok: false, error: { code: name === 'QuotaExceededError' ? 'quota-exceeded' : name === 'SecurityError' ? 'unavailable' : 'io-error' } };
}
export function createLocalStorageSaveStorage(getStorage: () => StorageAccess): SaveStorage {
  return {
    async read() { try { return { ok: true, value: getStorage().getItem(SAVE_KEY) }; } catch (error) { return failed(error); } },
    async write(snapshot) { try { getStorage().setItem(SAVE_KEY, snapshot); return { ok: true, value: undefined }; } catch (error) { return failed(error); } },
  };
}
