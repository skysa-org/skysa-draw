import { describeScheduling } from '@skysa/client/testing';

import { dexieDevice } from '../support/dexieDevice.js';

describeScheduling('over the app’s database', dexieDevice);
