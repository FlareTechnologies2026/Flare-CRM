// Preloaded (node -r) into a child process by scripts.import.test.js. Makes any attempt to reach a database throw,
// and reports how many attempts were made, so a script that connects on import can never touch real data.
const net = require('net');
const mongoose = require('mongoose');

let attempts = 0;
const blocked = () => { attempts += 1; throw new Error('BLOCKED: a database connection was attempted on import'); };

mongoose.connect = blocked;
mongoose.Mongoose.prototype.connect = blocked;
mongoose.Connection.prototype.openUri = blocked;
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = args[0];
  const isIpc = typeof first === 'string' || (first && first.path);
  if (!isIpc) blocked();
  return realConnect.apply(this, args);
};

process.on('exit', () => { process.stdout.write(`\n__CONNECT_ATTEMPTS__=${attempts}\n`); });
