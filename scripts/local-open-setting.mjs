// The panel has no Node imports. Write ONE fixed preference; accept no filesystem path.
import { localOpenAllowed, setLocalOpenAllowed } from '../src/helpers/local-open-setting.mjs';
const [choice, ...extra] = process.argv.slice(2);
if (extra.length || !['on', 'off', 'status'].includes(choice)) throw new Error('Expected on, off or status');
if (choice !== 'status') setLocalOpenAllowed(choice === 'on');
console.log(localOpenAllowed() ? 'on' : 'off');
