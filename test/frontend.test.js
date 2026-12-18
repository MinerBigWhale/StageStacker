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
  let socket;

  dom.window.WebSocket = class {
    constructor() {
      socket = this;
    }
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
  return { dom, requests, socket };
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

test('UI prefills the save prompt with the current stack filename', async () => {
  const { dom } = await createBrowser();
  let promptDefault;

  try {
    dom.window.renderShow({
      showConfig: { name: 'Winter Show', filename: 'winter.stack' },
      cues: [],
    });
    dom.window.prompt = (message, defaultValue) => {
      promptDefault = defaultValue;
      return null;
    };

    await dom.window.saveStack();

    assert.equal(promptDefault, 'winter.stack');
  } finally {
    dom.window.close();
  }
});

test('UI places plugin add controls alongside the show title', async () => {
  const { dom } = await createBrowser();
  try {
    const toolbar = dom.window.document.querySelector('.show-toolbar');
    assert.equal(dom.window.document.getElementById('show-info').parentElement, toolbar);
    assert.equal(dom.window.document.getElementById('plugin-controls').parentElement, toolbar);
  } finally {
    dom.window.close();
  }
});

test('UI renders untrusted show, cue, and plugin values as text', async () => {
  const attack = '<img src=x onerror="globalThis.injected=true">';
  const config = {
    tabs: [{
      label: attack,
      fields: [{
        key: 'choice',
        label: attack,
        type: 'select',
        value: attack,
        options: [{ value: attack, label: attack }],
      }],
    }],
  };
  const { dom } = await createBrowser(config);
  const document = dom.window.document;

  try {
    dom.window.renderShow({
      showConfig: { name: attack, filename: attack },
      cues: [{
        id: 'cue-1',
        type: 'TestPlugin',
        name: attack,
        icon: attack,
        triggerType: attack,
        duration: 0,
        delay: 0,
        color: '#007bff',
      }],
    });
    await dom.window.loadConfig('cue-1');

    dom.window.fetch = async url => {
      if (url === '/api/stack/load') {
        return { ok: true, json: async () => ({ success: true, stacks: [attack] }) };
      }
      if (url === '/api/stack/refresh') {
        return { ok: true, json: async () => ({ success: false }) };
      }
      throw new Error(`Unexpected request: ${url}`);
    };
    await dom.window.fetchStacks();

    assert.equal(document.querySelectorAll('img').length, 0);
    assert.equal(document.querySelector('#show-info h2').textContent, attack);
    assert.equal(document.querySelector('#show-info span').textContent, attack);
    assert.equal(document.querySelector('.name-field .value').textContent, attack);
    assert.equal(document.querySelector('.cue-icon').textContent, attack);
    assert.equal(document.querySelector('.stack-name').textContent, attack);
    assert.equal(document.querySelector('.tab-btn').textContent, attack);
    assert.equal(document.querySelector('.field-group label').textContent, attack);
    assert.equal(document.querySelector('.field-group option').textContent, attack);
    assert.equal(document.querySelector('#row-cue-1 [onclick]'), null);
    assert.equal(dom.window.injected, undefined);
  } finally {
    dom.window.close();
  }
});

test('UI disables cue editing controls while On Air and restores them afterward', async () => {
  const { dom, socket } = await createBrowser({
    tabs: [{
      label: 'Content',
      fields: [
        { key: 'message', label: 'Message', type: 'text', value: 'Hello' },
        { key: 'duration', label: 'Duration', type: 'number', value: 1, readonly: true },
      ],
    }],
  });
  const document = dom.window.document;

  try {
    dom.window.renderCue({
      id: 'cue-1',
      type: 'MessagePlugin',
      name: 'Message',
      icon: '💬',
      triggerType: 'manually',
      duration: 0,
      delay: 0,
      color: '#6a4c93',
    });
    await dom.window.loadConfig('cue-1');

    const addButton = document.createElement('button');
    addButton.className = 'plugin-add-button';
    document.getElementById('plugin-controls').appendChild(addButton);

    const configPanel = document.getElementById('config-cue-1');
    configPanel.classList.add('active');
    let configInput = document.getElementById('cue-1-message');
    let readonlyInput = document.getElementById('cue-1-duration');

    socket.onmessage({
      data: JSON.stringify({ type: 'engine:fullscreen', active: true, screenNum: 1 }),
    });

    const row = document.getElementById('row-cue-1');
    assert.equal(addButton.disabled, true);
    assert.equal(row.querySelectorAll('.cue-move-button:disabled').length, 2);
    assert.equal(row.querySelector('.btn-inline-edit').disabled, true);
    assert.equal(row.querySelector('.btn-inline-delete').disabled, true);
    assert.equal(configInput.disabled, true);
    assert.equal(readonlyInput.disabled, true);
    assert.equal(configPanel.classList.contains('active'), true);

    await dom.window.loadConfig('cue-1');
    configInput = document.getElementById('cue-1-message');
    readonlyInput = document.getElementById('cue-1-duration');
    assert.equal(configInput.disabled, true);

    let requests = 0;
    dom.window.fetch = async () => {
      requests += 1;
      return { ok: true, json: async () => ({ success: true }) };
    };
    dom.window.confirm = () => true;
    await dom.window.addCue('MessagePlugin');
    await dom.window.moveCue(0, 1);
    await dom.window.deleteCue('cue-1');
    await dom.window.updateValue('cue-1', 'name', 'Changed');
    assert.equal(requests, 0);

    socket.onmessage({
      data: JSON.stringify({ type: 'engine:fullscreen', active: false, screenNum: 1 }),
    });

    assert.equal(addButton.disabled, false);
    assert.equal(row.querySelector('.cue-move-button').disabled, false);
    assert.equal(row.querySelector('.btn-inline-edit').disabled, false);
    assert.equal(row.querySelector('.btn-inline-delete').disabled, false);
    assert.equal(configInput.disabled, false);
    assert.equal(readonlyInput.disabled, true);
  } finally {
    dom.window.close();
  }
});

test('UI displays active cue icons with hover names only while On Air', async () => {
  const { dom, socket } = await createBrowser();
  const document = dom.window.document;

  try {
    const strip = document.getElementById('active-cues-strip');
    assert.equal(strip.hidden, true);

    socket.onmessage({
      data: JSON.stringify({
        type: 'engine:active_cues',
        cues: [
          { id: 'cue-1', type: 'AudioPlugin', displayName: '<Intro>', icon: '🔊' },
          { id: 'cue-2', type: 'VideoPlugin', displayName: 'Video', icon: '🎬' },
        ],
      }),
    });

    socket.onmessage({
      data: JSON.stringify({ type: 'engine:fullscreen', active: true, screenNum: 1 }),
    });

    const icons = Array.from(strip.querySelectorAll('.active-cue-icon'));
    assert.equal(strip.hidden, false);
    assert.deepEqual(icons.map(icon => icon.textContent), ['🔊', '🎬']);
    assert.deepEqual(icons.map(icon => icon.title), ['<Intro>', 'Video']);
    assert.equal(icons[0].dataset.type, 'AudioPlugin');
    assert.equal(strip.querySelector('img'), null);

    socket.onmessage({
      data: JSON.stringify({ type: 'engine:active_cues', cues: [] }),
    });
    assert.equal(strip.children.length, 0);

    socket.onmessage({
      data: JSON.stringify({ type: 'engine:fullscreen', active: false, screenNum: 1 }),
    });
    assert.equal(strip.hidden, true);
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
    row.id = 'row-cue-1';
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

test('UI reloads the cue table when a cue name changes', async () => {
  const { dom, socket } = await createBrowser();

  try {
    dom.window.fetch = async url => {
      if (url !== '/api/stack/refresh') throw new Error(`Unexpected request: ${url}`);
      return {
        ok: true,
        json: async () => ({
          success: true,
          showConfig: { name: 'Updated Show' },
          cues: [{
            id: 'cue-1',
            name: 'Renamed cue',
            icon: '🔊',
            triggerType: 'manually',
            duration: 0,
            delay: 0,
            color: '#007bff',
          }],
        }),
      };
    };

    socket.onmessage({
      data: JSON.stringify({
        type: 'cue:changed',
        cue: { id: 'cue-1' },
        key: 'name',
      }),
    });
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(
      dom.window.document.querySelector('.name-field .value').textContent,
      'Renamed cue'
    );
    assert.equal(dom.window.document.querySelector('#show-info h2').textContent, 'Updated Show');
  } finally {
    dom.window.close();
  }
});

test('UI reloads cue metadata when its stop-video setting changes', async () => {
  const { dom, socket } = await createBrowser();

  try {
    dom.window.fetch = async url => {
      if (url !== '/api/stack/refresh') throw new Error(`Unexpected request: ${url}`);
      return {
        ok: true,
        json: async () => ({
          success: true,
          showConfig: { name: 'Test Show' },
          cues: [{
            id: 'cue-1',
            type: 'StopPlugin',
            name: 'Stop video',
            stopVideo: true,
            icon: '🛑',
            triggerType: 'manually',
            duration: 0,
            delay: 0,
            color: '#a61c1c',
          }],
        }),
      };
    };

    socket.onmessage({
      data: JSON.stringify({
        type: 'cue:changed',
        cue: { id: 'cue-1' },
        key: 'stopVideo',
      }),
    });
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(dom.window.document.getElementById('row-cue-1').dataset.stopVideo, 'true');
  } finally {
    dom.window.close();
  }
});

test('UI scales waterfall cue positions and widths to the latest end time', async () => {
  const { dom } = await createBrowser();
  const document = dom.window.document;

  try {
    const cues = [
      { index: 0, trigger: 'manually', delay: 0, duration: 10 },
      { index: 1, trigger: 'after_previous', delay: 2, duration: 8 },
      { index: 2, trigger: 'with_previous', delay: 3, duration: 5 },
    ];

    cues.forEach(({ index, trigger, delay, duration }) => {
      const row = document.createElement('div');
      row.className = 'cue-grid-row';
      row.innerHTML = `
        <div class="index-field" data-index="${index}"></div>
        <div class="triggertype-field" data-value="${trigger}"></div>
        <div class="delay-field" data-value="${delay}"></div>
        <div class="duration-field" data-value="${duration}"></div>
        <div class="waterfall-cell">
          <div class="waterfall-bar" data-index="${index}" data-begin="0" data-end="0"></div>
        </div>
      `;
      document.getElementById('cues-container').appendChild(row);
    });

    dom.window.getTiming();

    const bars = Array.from(document.querySelectorAll('.waterfall-bar'));
    assert.deepEqual(bars.map(bar => [bar.style.left, bar.style.width]), [
      ['0%', '50%'],
      ['60%', '40%'],
      ['75%', '25%'],
    ]);
    assert.deepEqual(bars.map(bar => [bar.dataset.begin, bar.dataset.end]), [
      ['0', '10'],
      ['12', '20'],
      ['15', '20'],
    ]);
  } finally {
    dom.window.close();
  }
});

test('UI gives zero-duration waterfall cues a 10-second display width', async () => {
  const { dom } = await createBrowser();
  const document = dom.window.document;

  try {
    [
      { index: 0, duration: 20 },
      { index: 1, duration: 0 },
    ].forEach(({ index, duration }) => {
      const row = document.createElement('div');
      row.className = 'cue-grid-row';
      row.innerHTML = `
        <div class="index-field" data-index="${index}"></div>
        <div class="triggertype-field" data-value="manually"></div>
        <div class="delay-field" data-value="0"></div>
        <div class="duration-field" data-value="${duration}"></div>
        <div class="waterfall-cell">
          <div class="waterfall-bar" data-index="${index}" data-begin="0" data-end="0"></div>
        </div>
      `;
      document.getElementById('cues-container').appendChild(row);
    });

    dom.window.getTiming();

    const bars = Array.from(document.querySelectorAll('.waterfall-bar'));
    assert.deepEqual(bars.map(bar => bar.style.width), ['100%', '50%']);
    assert.deepEqual(bars.map(bar => bar.dataset.end), ['20', '0']);
  } finally {
    dom.window.close();
  }
});

test('UI extends an image waterfall bar through a linked stop-video cue', async () => {
  const { dom } = await createBrowser();
  const document = dom.window.document;

  try {
    const cues = [
      { type: 'ImagePlugin', trigger: 'manually', delay: 0, duration: 0 },
      { type: 'VideoPlugin', trigger: 'with_previous', delay: 5, duration: 10 },
      { type: 'StopPlugin', trigger: 'after_previous', delay: 2, duration: 0, stopVideo: true },
      { type: 'AudioPlugin', trigger: 'manually', delay: 0, duration: 40 },
    ];

    cues.forEach(({ type, trigger, delay, duration, stopVideo = false }, index) => {
      const row = document.createElement('div');
      row.className = 'cue-grid-row';
      row.dataset.type = type;
      row.dataset.stopVideo = String(stopVideo);
      row.innerHTML = `
        <div class="index-field" data-index="${index}"></div>
        <div class="triggertype-field" data-value="${trigger}"></div>
        <div class="delay-field" data-value="${delay}"></div>
        <div class="duration-field" data-value="${duration}"></div>
        <div class="waterfall-cell">
          <div class="waterfall-bar" data-index="${index}" data-begin="0" data-end="0"></div>
        </div>
      `;
      document.getElementById('cues-container').appendChild(row);
    });

    dom.window.getTiming();

    const bars = Array.from(document.querySelectorAll('.waterfall-bar'));
    const imageEnd = parseFloat(bars[0].style.left) + parseFloat(bars[0].style.width);
    const stopVideoEnd = parseFloat(bars[2].style.left) + parseFloat(bars[2].style.width);
    assert.equal(imageEnd, stopVideoEnd);
  } finally {
    dom.window.close();
  }
});

test('UI extends an unlinked image waterfall bar to the timeline end', async () => {
  const { dom } = await createBrowser();
  const document = dom.window.document;

  try {
    const cues = [
      { type: 'ImagePlugin', trigger: 'manually', duration: 0 },
      { type: 'StopPlugin', trigger: 'manually', duration: 0, stopVideo: true },
      { type: 'VideoPlugin', trigger: 'manually', duration: 20 },
    ];

    cues.forEach(({ type, trigger, duration, stopVideo = false }, index) => {
      const row = document.createElement('div');
      row.className = 'cue-grid-row';
      row.dataset.type = type;
      row.dataset.stopVideo = String(stopVideo);
      row.innerHTML = `
        <div class="index-field" data-index="${index}"></div>
        <div class="triggertype-field" data-value="${trigger}"></div>
        <div class="delay-field" data-value="0"></div>
        <div class="duration-field" data-value="${duration}"></div>
        <div class="waterfall-cell">
          <div class="waterfall-bar" data-index="${index}" data-begin="0" data-end="0"></div>
        </div>
      `;
      document.getElementById('cues-container').appendChild(row);
    });

    dom.window.getTiming();

    const imageBar = document.querySelector('.waterfall-bar');
    assert.equal(imageBar.style.left, '0%');
    assert.equal(imageBar.style.width, '100%');
  } finally {
    dom.window.close();
  }
});

test('UI sends cue deletion to the API after confirmation', async () => {
  const { dom } = await createBrowser();
  let deletionRequest;

  try {
    dom.window.confirm = () => true;
    dom.window.fetch = async (url, options) => {
      deletionRequest = { url, method: options.method };
      return { ok: true, json: async () => ({ success: true }) };
    };

    await dom.window.deleteCue('cue id');

    assert.deepEqual(deletionRequest, {
      url: '/api/stack/cues/delete/cue%20id',
      method: 'DELETE',
    });
    assert.equal(dom.window.document.getElementById('status').innerText, 'Cue deleted');
  } finally {
    dom.window.close();
  }
});
