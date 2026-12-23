import { answer, type InpaintRequest } from './engine.js';

self.addEventListener('message', (event: MessageEvent<InpaintRequest>) => {
	void answer(event.data).then((reply) => {
		self.postMessage(reply, { transfer: 'data' in reply ? [reply.data] : [] });
	});
});
