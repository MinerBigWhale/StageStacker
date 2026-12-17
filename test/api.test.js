const assert = require('assert').strict;
const http = require('http');
const app = require('../src/index');
const { test } = require('./support');

async function request(server, route, { method = 'GET', body, rawBody } = {}) {
  return new Promise((resolve, reject) => {
    const requestBody = rawBody === undefined
      ? body === undefined ? null : JSON.stringify(body)
      : rawBody;
    const request = http.request({
      host: '127.0.0.1',
      port: server.address().port,
      path: route,
      method,
      headers: requestBody === null ? {} : {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(requestBody),
      },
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
    request.end(requestBody);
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

test('API rejects invalid show names and stack path traversal', async () => {
  await withServer(async server => {
    const invalidShow = await request(server, '/api/stack/new', {
      method: 'POST',
      body: { name: { value: 'bad' } },
    });
    assert.equal(invalidShow.status, 400);

    const traversalName = encodeURIComponent('../../outside');
    const load = await request(server, `/api/stack/load/${traversalName}`);
    const deletion = await request(server, `/api/stack/delete/${traversalName}`, {
      method: 'DELETE',
    });
    assert.equal(load.status, 400);
    assert.equal(deletion.status, 400);
  });
});

test('API returns a JSON validation error for malformed JSON requests', async () => {
  await withServer(async server => {
    const response = await request(server, '/api/stack/new', {
      method: 'POST',
      rawBody: '{"name":',
    });

    assert.equal(response.status, 400);
    assert.deepEqual(JSON.parse(response.body), { error: 'Invalid JSON request body.' });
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
