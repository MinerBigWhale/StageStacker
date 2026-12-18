const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const WebSocket = require('ws');
const http = require('http');
const StackManager = require('./StackManager');
const PlaybackEngine = require('./PlaybackEngine');
const si = require('systeminformation');
const { resolveInsideDirectory } = require('./safe-path');
const attachWebSocketErrorHandler = require('./attach-websocket-error-handler');

let ipaddresses = [];
if (require.main === module) {
  setInterval(getNetworkInformation, 60000);
  getNetworkInformation();
}

async function getNetworkInformation() {
  const interfaces = await si.networkInterfaces();
  ipaddresses = [];
  interfaces.forEach((net,i) => {
    if (net.internal) return;
    if (net.operstate == 'down') return;
    if (net.ip4 == '') return;
    let name
    if (net.virtual) name = "v"+i;
    else if (net.type == 'wireless') name = "w"+i;
    else if (net.type == 'wired') name = "e"+i;
    
      ipaddresses.push({name: name, ip: net.ip4});
  });
}

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Store loaded stack in memory
let loadedStack = null;
let extractDir = null;
const stacksDir = path.resolve(__dirname, '../stacks');

function normalizeStackName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\.stack$/i, '');
  if (
    !name ||
    name.length > 200 ||
    name === '.' ||
    name === '..' ||
    /[<>:"/\\|?*\u0000-\u001f]/.test(name) ||
    /[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[ .]|$)/i.test(name)
  ) return null;
  return name;
}

function getStackPath(value) {
  const name = normalizeStackName(value);
  if (!name) return null;
  return resolveInsideDirectory(stacksDir, `${name}.stack`);
}

function getConfigField(cue, key) {
  if (['__proto__', 'prototype', 'constructor'].includes(key)) return undefined;
  return cue.getUiConfig().tabs
    .flatMap(tab => tab.fields)
    .find(field => field.key === key);
}

function validateConfigValue(field, value) {
  if (field.readonly) return 'This configuration field is read-only.';

  switch (field.type) {
    case 'toggle':
      return typeof value === 'boolean' ? null : 'Expected a boolean value.';
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'Expected a finite number.';
      if (field.min !== undefined && value < field.min) return `Value must be at least ${field.min}.`;
      if (field.max !== undefined && value > field.max) return `Value must be at most ${field.max}.`;
      return null;
    case 'select':
      return Array.isArray(field.options) && field.options.some(option => option.value === value)
        ? null
        : 'Invalid selection.';
    case 'file':
    case 'filePicker':
      if (typeof value !== 'string' || value.length > 255) return 'Invalid media filename.';
      if (
        value &&
        (
          value === '.' ||
          value === '..' ||
          /[<>:"/\\|?*\u0000-\u001f]/.test(value) ||
          /[. ]$/.test(value) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[ .]|$)/i.test(value)
        )
      ) return 'Media filename must not contain a path or invalid characters.';
      return null;
    default:
      const maxLength = field.key === 'name' ? 120 : 4096;
      if (typeof value !== 'string' || value.length > maxLength) {
        return `Expected a text value of at most ${maxLength} characters.`;
      }
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return 'Text contains invalid control characters.';
      if (field.key === 'name' && !value.trim()) return 'Cue name cannot be empty.';
      return null;
  }
}

// Register cue classes
StackManager.registerCueClasses({
  AudioPlugin: require('./plugins/AudioPlugin'),
  VideoPlugin: require('./plugins/VideoPlugin'),
  ImagePlugin: require('./plugins/ImagePlugin'),
  StreamPlugin: require('./plugins/StreamPlugin'),
  StopPlugin: require('./plugins/StopPlugin'),
  // BlankPlugin: require('./plugins/BlankPlugin'),
});


// Server & WebSocket
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });
const engine = new PlaybackEngine(wss);

attachWebSocketErrorHandler(wss, 'server');

wss.on('connection', (ws, req) => {
  attachWebSocketErrorHandler(ws, 'client connection');
  console.log(`[WebSocket] OnConnection from=${req.socket.remoteAddress}`);
  ws.send(JSON.stringify({ type: 'websocket:connected' }));
  ws.send(JSON.stringify({
    type: 'engine:fullscreen',
    active: engine.isFullscreen,
    screenNum: engine.fullscreenNum,
  }));
  ws.send(JSON.stringify({
    type: 'engine:active_cues',
    cues: engine.getActiveCueSummary(),
  }));
});

// Helper for broadcasting
WebSocket.Server.prototype.broadcast = function(message) {
  console.log(`[WebSocket] broadcast msg=${message.type}`);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify(message));
    }
  });
}

/** 
 * STACK MANAGEMENT ROUTES
 */

if (require.main === module) {
  extractDir = path.join(__dirname, '../.temp/stack-extract');
  loadedStack = StackManager.loadShowFromTemp(extractDir);
  if (loadedStack) {
    engine.setContext(loadedStack); 
    loadedStack.cues.forEach(cue => engine.registerCue(cue));

    const payload = {
      success: true,
      showConfig: loadedStack.showConfig,
      cuesCount: loadedStack.cues.length,
      cues: loadedStack.cues.map((cue, index) => ({ ...cue.serialize(), order: index, color: cue.getUiColor(), icon: cue.getUiIcon() })),
    };
    
    wss.broadcast({ type: 'stack:loaded', data: payload});
  }
}

app.post('/api/stack/new', async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f]/.test(name)) {
    return res.status(400).json({ error: 'Show name must be between 1 and 120 valid characters.' });
  }

  try { 
    extractDir = path.join(__dirname, '../.temp/stack-extract');
    if (fs.existsSync(extractDir)) {
      await fs.promises.rm(extractDir, { recursive: true, force: true });
    }
    fs.mkdirSync(extractDir, { recursive: true });
    loadedStack = await StackManager.createNewStack(name, extractDir);
    engine.setContext(loadedStack); 
    loadedStack.cues.forEach(cue => engine.registerCue(cue));

    const response = {
      success: true,
      showConfig: loadedStack.showConfig,
      cuesCount: loadedStack.cues.length,
      cues: loadedStack.cues.map((cue, index) => ({ ...cue.serialize(), order: index, color: cue.getUiColor(), icon: cue.getUiIcon() })),
    };

    wss.broadcast({ type: 'stack:loaded', data: response });
    res.json(response);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/stack/load', (req, res) => {
  try {
    const stackFiles = fs.readdirSync(stacksDir)
      .filter(file => file.endsWith('.stack'))
      .map(file => path.parse(file).name);
    res.json({ success: true, stacks: stackFiles });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/stack/load/:stack', async (req, res) => {
  const stackPath = getStackPath(req.params.stack);
  if (!stackPath) return res.status(400).json({ error: 'Invalid stack filename.' });

  try { 
    let stackStat;
    try {
      stackStat = await fs.promises.lstat(stackPath);
    } catch (error) {
      if (error.code === 'ENOENT') return res.status(404).json({ error: 'Not found' });
      throw error;
    }
    if (!stackStat.isFile()) return res.status(404).json({ error: 'Not found' });

    extractDir = path.join(__dirname, '../.temp/stack-extract');
    if (fs.existsSync(extractDir)) {
      await fs.promises.rm(extractDir, { recursive: true, force: true });
    }
    fs.mkdirSync(extractDir, { recursive: true });

    loadedStack = await StackManager.loadShowFromStack(stackPath, extractDir);
    engine.setContext(loadedStack); 
    loadedStack.cues.forEach(cue => engine.registerCue(cue));

    const response = {
      success: true,
      showConfig: loadedStack.showConfig,
      cuesCount: loadedStack.cues.length,
      cues: loadedStack.cues.map((cue, index) => ({ ...cue.serialize(), order: index, color: cue.getUiColor(), icon: cue.getUiIcon() })),
    };

    wss.broadcast({ type: 'stack:loaded', data: response });
    res.json(response);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/stack/refresh', (req, res) => {
  if (!loadedStack) return res.status(400).send('No stack loaded');
  res.json({ 
    success: true, 
    showConfig: loadedStack.showConfig, 
    cuesCount: loadedStack.cues.length, 
      cues: loadedStack.cues.map((cue, index) => ({ ...cue.serialize(), order: index, color: cue.getUiColor(), icon: cue.getUiIcon() })),
  });
});

app.post('/api/stack/save/:stack', async (req, res) => {
  if (!loadedStack) return res.status(400).send('No stack loaded');
  const stackName = normalizeStackName(req.params.stack);
  if (!stackName) return res.status(400).json({ error: 'Invalid stack filename.' });

  try {
    const filename = `${stackName}.stack`;
    const stackPath = getStackPath(stackName);
    try {
      const existing = await fs.promises.lstat(stackPath);
      if (!existing.isFile()) return res.status(400).json({ error: 'Stack path is not a regular file.' });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    await StackManager.saveShowToStack(loadedStack, stackPath);
    loadedStack.showConfig.filename = filename;
    await StackManager.saveShowToTemp(loadedStack, extractDir);
    res.json({ success: true, message: 'Saved', filename });
    wss.broadcast({ type: 'stack:saved'});
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/stack/delete/:stack', async (req, res) => {
  const stackPath = getStackPath(req.params.stack);
  if (!stackPath) return res.status(400).json({ error: 'Invalid stack filename.' });

  try {
    const deleted = await StackManager.deleteStack(stackPath);
    if (!deleted) return res.status(404).json({ error: 'Stack not found.' });
    res.json({ success: true, message: 'Deleted' });
    wss.broadcast({ type: 'stack:deleted'});
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/stack/save/', async (req, res) => {
  if (!loadedStack) return res.status(400).send('No stack loaded');
  const stackName = normalizeStackName(loadedStack.showConfig.filename);
  if (!stackName) return res.status(400).json({ error: 'No valid stack filename is set.' });

  try {
    const stackPath = getStackPath(stackName);
    try {
      const existing = await fs.promises.lstat(stackPath);
      if (!existing.isFile()) return res.status(400).json({ error: 'Stack path is not a regular file.' });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await StackManager.saveShowToStack(loadedStack, stackPath);
    loadedStack.showConfig.filename = `${stackName}.stack`;
    await StackManager.saveShowToTemp(loadedStack, extractDir);
    res.json({ success: true, message: 'Saved' });
    wss.broadcast({ type: 'stack:saved'});
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/** 
 * CONFIGURATION ROUTES
 */
app.get('/api/stack/cues/:cueId/uiconfig', (req, res) => {
  const cue = loadedStack?.cues.find(c => c.id === req.params.cueId);
  if (!cue) return res.status(404).send('Cue not found');
  const config = cue.getUiConfig();
  for (const tab of config.tabs) {
    for (const field of tab.fields) {
      field.value = cue.getConfigFields(field.key);
    }
  }
  res.json({ success: true, config });
});

app.get('/api/plugins', (req, res) => {
  const plugins = Object.entries(StackManager.cueClasses).map(([type, PluginClass]) => {
    const plugin = new PluginClass({ type });
    return { type, icon: plugin.getUiIcon() };
  });
  res.json({ success: true, plugins });
});

app.post('/api/stack/upload', (req, res, next) => {
  if (!extractDir) return res.status(400).json({ error: 'No stack loaded' });
  
  const upload = StackManager.getUploadMiddleware(extractDir).single('file');
  
  upload(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No media file was uploaded.' });
    res.json({ success: true, filename: req.file.filename });
  });
});

app.get('/api/stack/cues/:cueId/config/:key', (req, res) => {
  const cue = loadedStack?.cues.find(c => c.id === req.params.cueId);
  if (!cue) return res.status(404).send('Cue not found');
  if (!getConfigField(cue, req.params.key)) {
    return res.status(400).json({ error: 'Unknown configuration field.' });
  }
  const value = cue.getConfigFields(req.params.key);
  res.json({ success: true, key: req.params.key, value });
});

app.post('/api/stack/cues/:cueId/config/:key', async (req, res) => {
  const cue = loadedStack?.cues.find(c => c.id === req.params.cueId);
  if (!cue) return res.status(404).send('Cue not found');

  const field = getConfigField(cue, req.params.key);
  if (!field) return res.status(400).json({ error: 'Unknown configuration field.' });
  const validationError = validateConfigValue(field, req.body?.value);
  if (validationError) return res.status(400).json({ error: validationError });

  try {
    cue.setConfigFields(req.params.key, req.body.value);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  try {
    await StackManager.saveShowToTemp(loadedStack, extractDir);
  } catch (error) {
    console.error(`[API] Failed to save configuration for cue ${cue.id}:`, error);
    return res.status(500).json({ error: 'Failed to save cue configuration.' });
  }

  res.json({ success: true, key: req.params.key, value: req.body.value });
  wss.broadcast({ type: 'cue:changed', cue: cue.serialize(), key: req.params.key });
});

app.post('/api/stack/cues/add', async (req, res) => {
  if (!loadedStack) return res.status(400).json({ error: 'No stack loaded.' });
  if (
    typeof req.body?.type !== 'string' ||
    !Object.prototype.hasOwnProperty.call(StackManager.cueClasses, req.body.type)
  ) {
    return res.status(400).json({ error: 'Unknown cue type.' });
  }

  try {
    extractDir = path.join(__dirname, '../.temp/stack-extract');
    const newCue = StackManager.addCue(loadedStack, req.body.type, extractDir);
    engine.registerCue(newCue);
    await StackManager.saveShowToTemp(loadedStack, extractDir);
    res.json({ success: true, cue: newCue.serialize() });
    wss.broadcast({ type: 'cue:add', cue: newCue.serialize()});
  } catch (error) {
    console.error('[API] Failed to add cue:', error);
    res.status(500).json({ error: 'Failed to add cue.' });
  }
});

app.post('/api/stack/cues/move', async (req, res) => {
  if (!loadedStack) return res.status(400).json({ error: 'No stack loaded.' });
  const from = req.body?.from;
  const to = req.body?.to;
  if (!Number.isInteger(from) || !Number.isInteger(to)) {
    return res.status(400).json({ error: 'Cue positions must be integers.' });
  }
  if (!StackManager.moveCue(loadedStack, from, to)) {
    return res.status(400).json({ error: 'Cue position is out of range.' });
  }
  try {
    await StackManager.saveShowToTemp(loadedStack, extractDir);
    wss.broadcast({ type: 'cue:moved'});
    res.json({ success: true });
  } catch (error) {
    console.error('[API] Failed to save stack after moving cue:', error);
    res.status(500).json({ error: 'Failed to save cue order.' });
  }
});

app.delete('/api/stack/cues/delete/:cue', async (req, res) => {
  if (!loadedStack) return res.status(400).json({ error: 'No stack loaded' });

  const cueId = req.params.cue;
  if (typeof cueId !== 'string' || cueId.length > 100) {
    return res.status(400).json({ error: 'Invalid cue ID.' });
  }
  const cueIndex = loadedStack.cues.findIndex(cue => cue.id === cueId);
  if (cueIndex === -1) return res.status(404).json({ error: 'Cue not found' });

  const cue = loadedStack.cues[cueIndex];
  try {
    await cue.triggerStop();
    StackManager.deleteCue(loadedStack, cueId);
    engine.loadedCues.delete(cueId);
    engine.removeActiveCue(cueId);
    if (engine.LastCue?.id === cueId) {
      engine.LastCue = loadedStack.cues[cueIndex - 1] || 0;
    }
    await StackManager.saveShowToTemp(loadedStack, extractDir);
    res.json({ success: true, message: 'Deleted' });
    wss.broadcast({ type: 'cue:delete', id: cueId });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/** 
 * ENGINE CONTROL ROUTES
 */
app.post('/api/engine/:cueId/trigger', async (req, res) => {
  const cue = loadedStack?.cues.find(c => c.id === req.params.cueId);
  if (!cue) return res.status(404).send('Cue not found');

  try {
    await engine.triggerCue(cue);
    res.json({ success: true, message: `Forced start for ${cue.name}` });
  } catch (error) {
    res.status(500).json({ error: `Failed to start cue ${cue.id}.` });
  }
});

app.post('/api/engine/:cueId/stop', async (req, res) => {
  const cue = loadedStack?.cues.find(c => c.id === req.params.cueId);
  if (!cue) return res.status(404).send('Cannot stop cue');

  const error = await engine.runCueAction(cue, 'Stop', () => cue.triggerStop());
  engine.loadedCues.delete(cue.id);
  engine.removeActiveCue(cue.id);
  wss.broadcast({ type: 'cue:stop', id: cue.id });
  if (error) return res.status(500).json({ success: false, error });
  res.json({ success: true });
});

app.post('/api/engine/:cueId/resume', async (req, res) => {
  const cue = loadedStack?.cues.find(c => c.id === req.params.cueId);
  if (!cue) return res.status(404).send('Cannot resume cue');
  const error = await engine.runCueAction(cue, 'Resume', () => cue.triggerResume());
  if (error) return res.status(500).json({ success: false, error });
  res.json({ success: true });
});

app.post('/api/engine/:cueId/pause', async (req, res) => {
  const cue = loadedStack?.cues.find(c => c.id === req.params.cueId);
  if (!cue) return res.status(404).send('Cannot pause cue');
  const error = await engine.runCueAction(cue, 'Pause', () => cue.triggerPause());
  if (error) return res.status(500).json({ success: false, error });
  res.json({ success: true });
});

app.get('/api/engine/activecues', (req, res) => {
  res.json({ 
    success: true, 
    cues: Array.from(engine.activeCues.values()).map(c => c.serialize()) 
  });
});

app.post('/api/engine/stop', async (req, res) => {
  try {
    const errors = await engine.stopAll();
    if (errors.length) {
      return res.status(500).json({ success: false, message: 'Some cues could not be stopped.', errors });
    }
    res.json({ success: true, message: 'All cues stopped' });
  } catch (error) {
    console.error('[API] Failed to stop all cues:', error);
    res.status(500).json({ error: 'Failed to stop all cues.' });
  }
});

app.post('/api/engine/next', async (req, res) => {
  try {
    const result = await engine.forceNext();
    if (!result.success) {
      return res.status(500).json({ success: false, message: 'Could not complete the next-cue operation.', errors: result.errors });
    }
    const message = result.errors.length
      ? 'Next cue triggered, but some cues could not be stopped.'
      : 'Next cue triggered';
    res.json({ success: true, message, cueId: result.nextCueId, errors: result.errors });
  } catch (error) {
    console.error('[API] Failed to trigger the next cue:', error);
    res.status(500).json({ error: 'Failed to trigger the next cue.' });
  }
});

app.post('/api/engine/pause', async (req, res) => {
  const errors = await engine.pauseAll();
  if (errors.length) {
    return res.status(500).json({ success: false, message: 'Some cues could not be paused.', errors });
  }
  res.json({ success: true, message: 'All cues paused' });
});


app.post('/api/engine/resume', async (req, res) => {
  const errors = await engine.resumeAll();
  if (errors.length) {
    return res.status(500).json({ success: false, message: 'Some cues could not be resumed.', errors });
  }
  res.json({ success: true, message: 'All cues resumed' });
});

/**
 * GET /api/display/fullscreen/:active/:num
 */
app.get('/api/display/fullscreen/:active/:num', (req, res) => {
  const { active, num: screenNumber } = req.params;
  if (active !== 'true' && active !== 'false') {
    return res.status(400).json({ error: 'Invalid fullscreen state.' });
  }
  if (active === 'true' && !/^[1-4]$/.test(screenNumber)) {
    return res.status(400).json({ error: 'Invalid display number', fullscreen: engine.isFullscreen, screen: engine.fullscreenNum });
  }
  try {
    if (active === 'false') {
      engine.toggleFullscreen(false);
      return res.json({ success: true, fullscreen: false, screen: engine.fullscreenNum, message: '[Engine] Fullscreen display deactivated' });
    }
    const num = Number(screenNumber);
    engine.toggleFullscreen(true, num);
    return res.json({ success: true, fullscreen: true, screen: num, message: `[Engine] Fullscreen display ${num} activated` });
  } catch (error) {
    console.error('[API] Failed to update fullscreen display:', error);
    return res.status(500).json({ error: 'Failed to update fullscreen display.' });
  }
});

/**
 * GET /api
 * Dynamically lists all API endpoints.
 */
app.get('/api', (req, res) => {
  const routes = [];
  
  app._router.stack.forEach((middleware) => {
    if (middleware.route) { 
      const path = middleware.route.path;
      const methods = Object.keys(middleware.route.methods).join(', ').toUpperCase();
      routes.push(`${path} -- ${methods}`);
    } else if (middleware.name === 'router') { 
      middleware.handle.stack.forEach((handler) => {
        if (handler.route) {
          const path = handler.route.path;
          const methods = Object.keys(handler.route.methods).join(', ').toUpperCase();
          routes.push(`${path} -- ${methods}`);
        }
      });
    }
  });


  res.json({
    name: 'Stage Stacker Backend',
    version: '0.1.0',
    description: 'Player and backend for Stage Stacker control center',
    // Sort routes alphabetically for readability.
    api: routes.sort(),
    websocket: {
      url: `ws://${req.hostname}:${PORT}`,
      events: ['stack:loaded', 'cue:started', 'cue:complete', 'cue:error'],
    },
    ipAddresses : ipaddresses,
    status: {
      stackLoaded: !!loadedStack,
      activeCues: engine.activeCues.size
    }
  });
});

// Serve static files from the public directory.
app.use(express.static(path.join(__dirname, 'public')));
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public/index.html'));
});

// Error handling middleware
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  if (err instanceof SyntaxError && err.status === 400 && Object.prototype.hasOwnProperty.call(err, 'body')) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  console.error('Error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0',  () => {
    console.log(`Stage Stacker running on http://localhost:${PORT}`);
    console.log(`WebSocket available at ws://localhost:${PORT}`);
    console.log(`API Documentation at http://localhost:${PORT}/api`);
    setTimeout(() => { console.log(JSON.stringify(ipaddresses)); },5000);
  });

  process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully...');
    server.close(() => {
      console.log('Server shut down');
      process.exit(0);
    });
  });
}

module.exports = app;
