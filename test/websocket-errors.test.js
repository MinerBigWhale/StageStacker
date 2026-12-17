const assert = require('assert').strict;
const EventEmitter = require('events');
const attachWebSocketErrorHandler = require('../src/attach-websocket-error-handler');
const { test } = require('./support');

test('WebSocket errors are logged instead of becoming uncaught exceptions', () => {
  const socket = new EventEmitter();
  const logged = [];
  const logger = {
    error(...args) {
      logged.push(args);
    },
  };
  const error = new Error('Invalid WebSocket frame');

  attachWebSocketErrorHandler(socket, 'client connection', logger);

  assert.doesNotThrow(() => socket.emit('error', error));
  assert.deepEqual(logged, [['[WebSocket] client connection error:', error]]);
});
