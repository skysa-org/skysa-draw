import { describeClientStore } from '@skysa/client/testing';

import { dexieDevice } from '../support/dexieDevice.js';

describeClientStore('over the app’s database', dexieDevice);
