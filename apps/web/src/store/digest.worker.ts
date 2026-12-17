import { answer, type DigestRequest } from './digestAnswer.js';

self.addEventListener('message', (event: MessageEvent<DigestRequest>) => {
	void answer(event.data).then((reply) => {
		self.postMessage(reply);
	});
});
