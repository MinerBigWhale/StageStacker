const assert = require('assert').strict;
const http = require('http');
const app = require('../src/index');
const { test } = require('./support');

async function request(server, route) {
  return new Promise((resolve, reject) => {
    const request = http.get({
      host: '127.0.0.1',
      port: server.address().port,
      path: route,
    }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk;
      });
      response.on('end', () => {
        resolve({ status: response.statusCode, body });
      });
    });
    request.on('error', reject);
  });
}

async function withServer(run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));

  try {
    await run(server);
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
}

test('API plugin catalog lists the registered cue types', async () => {
  await withServer(async server => {
    const response = await request(server, '/api/plugins');
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body).plugins.map(plugin => plugin.type), [
      'AudioPlugin',
      'VideoPlugin',
      'ImagePlugin',
      'StreamPlugin',
      'StopPlugin',
    ]);
  });
});

test('API returns useful empty-state responses when there is no loaded stack', async () => {
  await withServer(async server => {
    const refresh = await request(server, '/api/stack/refresh');
    assert.equal(refresh.status, 400);
    assert.equal(refresh.body, 'No stack loaded');

    const config = await request(server, '/api/stack/cues/missing/uiconfig');
    assert.equal(config.status, 404);
    assert.equal(config.body, 'Cue not found');
  });
});

test('API index documents routes and serves the control page', async () => {
  await withServer(async server => {
    const api = await request(server, '/api');
    const apiBody = JSON.parse(api.body);
    assert.equal(api.status, 200);
    assert.ok(apiBody.api.includes('/api/plugins -- GET'));

    const page = await request(server, '/');
    assert.equal(page.status, 200);
    assert.match(page.body, /Stage Stacker Control/);
  });
});
