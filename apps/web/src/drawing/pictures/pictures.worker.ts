import { answerPicture, type PictureAnswer } from './answer.js';
import { isPictureRequest, type PictureHello, type PictureReply } from './protocol.js';

const post = ({ reply, transfer }: PictureAnswer): void => {
	try {
		self.postMessage(reply, { transfer: [...transfer] });
	} catch (error) {
		const told: PictureReply = {
			id: reply.id,
			error: error instanceof Error ? error.message : 'the reply could not be posted',
		};
		self.postMessage(told);
	}
};

self.addEventListener('message', (event: MessageEvent<unknown>) => {
	if (isPictureRequest(event.data)) void answerPicture(event.data).then(post);
});

const hello: PictureHello = { ready: true };
self.postMessage(hello);
