function attachWebSocketErrorHandler(socket, context, logger = console) {
  socket.on('error', error => {
    logger.error(`[WebSocket] ${context} error:`, error);
  });
}

module.exports = attachWebSocketErrorHandler;
