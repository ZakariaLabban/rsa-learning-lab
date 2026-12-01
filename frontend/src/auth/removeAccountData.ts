import { STORAGE_KEY } from '../keyring';
import { progressKey } from '../features/lessons/practiceProgress';
import { savedPracticeKey } from '../features/lecture/practiceSaved';
import { clearSyncCheckpoint } from './cloudSync';
import { localClearKey, localDataKey, purgeObsoleteLocalData } from './localDataKey';

/** Removes everything this browser saved for one account, for shared computers. */
export function removeAccountData(accountId: string, storage: Storage = localStorage) {
  // a new revision stops open tabs from writing the old data back
  storage.setItem(localClearKey(accountId), crypto.randomUUID());
  purgeObsoleteLocalData(storage, accountId, [STORAGE_KEY, progressKey, savedPracticeKey]);
  clearSyncCheckpoint(accountId, storage);
  storage.removeItem(`${localDataKey(STORAGE_KEY, accountId)}:remember-private`);
  storage.removeItem(`rsa-lab.guest-import.v1.${encodeURIComponent(accountId)}`);
}
