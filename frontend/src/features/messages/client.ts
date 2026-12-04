import type { MessageJob, MessageResult, Opened, Sealed, Verified } from './model';

export function messageJob(job: Extract<MessageJob, { type: 'seal' | 'sign' }>): Promise<Sealed>;
export function messageJob(job: Extract<MessageJob, { type: 'open' }>): Promise<Opened>;
export function messageJob(job: Extract<MessageJob, { type: 'verify' }>): Promise<Verified>;
export function messageJob(job: MessageJob): Promise<MessageResult> {
  return new Promise((resolve, reject) => {
    // one worker per job, closed when it finishes or takes too long
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      clearTimeout(timeout);
      worker.terminate();
    };
    const timeout = setTimeout(() => {
      finish();
      reject(new Error('This took too long. Try a smaller file.'));
    }, 180000);
    worker.onmessage = (event: MessageEvent<{ result?: MessageResult; error?: string }>) => {
      finish();
      if (event.data.result) resolve(event.data.result);
      else reject(new Error(event.data.error ?? 'The operation failed.'));
    };
    worker.onerror = () => {
      finish();
      reject(new Error('Something went wrong while working. Please try again.'));
    };
    try {
      worker.postMessage(job);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}
