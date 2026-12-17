import { describeChangeRelay } from '@skysa/client/testing';

import { dexieDevice } from '../support/dexieDevice.js';

describeChangeRelay('over the app’s database', dexieDevice);
