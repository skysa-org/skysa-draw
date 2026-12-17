import { answerPsd, type PsdRequest } from './psdRead.js';

self.addEventListener('message', (event: MessageEvent<PsdRequest>) => {
	self.postMessage(answerPsd(event.data));
});
