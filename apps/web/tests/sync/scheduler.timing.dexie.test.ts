import { describePushTiming } from '@skysa/client/testing';

import { dexieDevice } from '../support/dexieDevice.js';

describePushTiming('over the app’s database', dexieDevice);
