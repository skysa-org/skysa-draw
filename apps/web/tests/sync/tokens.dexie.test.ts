import { describeTokenSource } from '@skysa/client/testing';

import { dexieDevice } from '../support/dexieDevice.js';

describeTokenSource('over the app’s database', dexieDevice);
