import { runMessageJob, type MessageJob } from './model';

// runs away from the page so a big file never freezes it
self.onmessage = async (event: MessageEvent<MessageJob>) => {
  try {
    self.postMessage({ result: await runMessageJob(event.data) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'The operation failed.' });
  }
};
