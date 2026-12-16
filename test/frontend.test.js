const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { test } = require('./support');

async function createBrowser(config = { tabs: [] }) {
  const html = fs.readFileSync(path.join(__dirname, '../src/public/index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: 'http://localhost:3000',
    runScripts: 'outside-only',
  });
  const requests = [];

  dom.window.WebSocket = class {
    constructor() {}
  };
  dom.window.fetch = async url => {
    requests.push(url);
    if (url === '/api/plugins') {
      return { ok: true, json: async () => ({ success: true, plugins: [] }) };
    }
    if (url === '/api/stack/load') {
      return { ok: true, json: async () => ({ stacks: [] }) };
    }
    if (url === '/api/stack/refresh') {
      return { ok: true, json: async () => ({ success: false }) };
    }
    if (url === '/api/stack/cues/cue-1/uiconfig') {
      return { ok: true, json: async () => ({ config }) };
    }
    throw new Error(`Unexpected request: ${url}`);
  };

  const appSource = fs.readFileSync(path.join(__dirname, '../src/public/app.js'), 'utf8');
  dom.window.eval(appSource);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { dom, requests };
}

test('UI formats cue durations consistently', async () => {
  const { dom } = await createBrowser();
  try {
    assert.equal(dom.window.formatMs(65432), '01:05.4');
    assert.equal(dom.window.formatMs(0), '00:00.0');
    assert.equal(dom.window.formatMs(Number.NaN), '00:00.0');
  } finally {
    dom.window.close();
  }
});

test('UI renders configuration fields in server-declared order without per-field requests', async () => {
  const config = {
    tabs: [{
      label: 'Media',
      fields: [
        { key: 'name', label: 'Name', type: 'text', value: 'Intro' },
        {
          key: 'triggerType',
          label: 'Trigger',
          type: 'select',
          value: 'manually',
          options: [{ value: 'manually', label: 'Manual' }],
        },
        { key: 'delay', label: 'Delay', type: 'number', value: 250 },
        { key: 'duration', label: 'Duration', type: 'number', value: 5 },
      ],
    }],
  };
  const { dom, requests } = await createBrowser(config);
  const document = dom.window.document;

  try {
    const panel = document.createElement('div');
    panel.id = 'config-cue-1';
    document.body.appendChild(panel);

    const row = document.createElement('div');
    row.className = 'cue-grid-row';
    row.innerHTML = `
      <div class="index-field" data-index="0"></div>
      <div class="name-field" data-id="cue-1"><strong class="value"></strong></div>
      <div class="triggertype-field" data-id="cue-1"></div>
      <div class="delay-field" data-id="cue-1"></div>
      <div class="duration-field" data-id="cue-1"></div>
      <div class="waterfall-bar" data-index="0" data-begin="0" data-end="0"></div>
    `;
    document.getElementById('cues-container').appendChild(row);

    await dom.window.loadConfig('cue-1');

    const labels = Array.from(panel.querySelectorAll('.field-group label'))
      .map(label => label.textContent);
    assert.deepEqual(labels, ['Name', 'Trigger', 'Delay', 'Duration']);
    assert.equal(row.querySelector('.name-field .value').textContent, 'Intro');
    assert.equal(row.querySelector('.delay-field').dataset.value, '1');
    assert.equal(row.querySelector('.duration-field').dataset.value, '5');
    assert.deepEqual(
      requests.filter(url => url.includes('/config/')),
      []
    );
  } finally {
    dom.window.close();
  }
});
