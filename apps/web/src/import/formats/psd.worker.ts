import { answerPsd, type PsdRequest } from './psdRead.js';

/**
 * The worker a Photoshop file is read in (`./psd.ts` starts it): one
 * request, the file's bytes, and one reply, the drawing or why it was
 * refused. Reading, decoding and encoding a large file takes seconds, which
 * the page does not wait through. The page terminates it once it has answered.
 */
self.addEventListener('message', (event: MessageEvent<PsdRequest>) => {
	self.postMessage(answerPsd(event.data));
});
