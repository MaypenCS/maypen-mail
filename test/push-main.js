const { AccountConnection } = require('../src/lib/mail');
const orig = AccountConnection.prototype.emit;
AccountConnection.prototype.emit = function (ev, ...a) { console.log('[conn event]', ev, JSON.stringify(a).slice(0, 200)); return orig.call(this, ev, ...a); };
require('./ui-main.js');
