const EventEmitter = require('events');
const { PassThrough } = require('stream');
const childProcess = require('child_process');

const spawned = [];
const killed = [];
let nextPid = 1000;

childProcess.spawn = (command, args, options) => {
  const process = new EventEmitter();
  process.pid = nextPid++;
  process.stdout = new PassThrough();
  process.stderr = new PassThrough();
  spawned.push({ command, args, options, process });
  return process;
};

const treeKillPath = require.resolve('tree-kill');
require(treeKillPath);
require.cache[treeKillPath].exports = (pid, signal, callback) => {
  killed.push({ pid, signal });
  if (callback) callback(null);
};

function reset() {
  spawned.length = 0;
  killed.length = 0;
}

module.exports = { spawned, killed, reset };
