

const statusEl = document.getElementById('status');
const stackListEl = document.getElementById('stack-list');
const cuesContainer = document.getElementById('cues-container');
const audioMonitor = document.getElementById('audio-monitor');

let _isFullscreen = false;
let _screenNum = 0;

const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
const wsUrl = `${protocol}//${window.location.hostname}:${window.location.port}`;

const socket = new WebSocket(wsUrl);

socket.onopen = () => {
    console.log("Connected to the WebSocket server");
    statusEl.innerText = "Connected";
};

socket.onclose = () => {
    console.warn("WebSocket disconnected. Reconnecting...");
    statusEl.innerText = "Disconnected";
    setTimeout(() => window.location.reload(), 5000);
};

socket.onmessage = (event) => {
    const data = JSON.parse(event.data);
    console.dir(data);
    if (data.type === 'engine:fullscreen') {
        _isFullscreen = data.active;
        _screenNum = data.screenNum;
        const btn = document.getElementById('btn-fullscreen-toggle');
        btn.innerText = _isFullscreen ? 'ON AIR' : 'OFF AIR';
        btn.className = _isFullscreen ? 'btn-on' : 'btn-off';
        const slct = document.getElementById('screen-selector').value = _screenNum;
        updateOnAirConfigurationLock();
    }
    if (data.type === 'cue:started'){
        const cueRow = document.getElementById(`row-${data.id}`);
        cueRow.classList.add('cue-playing');
    }
    if (data.type === 'cue:complete' || data.type === 'cue:stop'){
        const cueRow = document.getElementById(`row-${data.id}`);
        cueRow.classList.remove('cue-playing');
    }
    if (data.type === 'stack:loaded'){
        renderShow(data.data);
    }
    if (data.type === 'stack:deleted' || data.type === 'stack:saved'){
        fetchStacks(data.data);
    }
    if (data.type === 'cue:moved' || data.type === 'cue:delete'){
        refreshUI();
    }
    if (data.type === 'cue:add'){
        renderCue(data.cue);
    }
    if (data.type === 'cue:changed'){
        if (data.key === 'name' || data.key === 'stopVideo') {
            refreshUI();
        } else if (data.cue?.id) {
            loadConfig(data.cue.id);
        }
    }
    /*if (data.event === 'audio_peak') {
        const activeIds = payload.map(p => p.cue);

        payload.forEach(item => {
            let container = document.getElementById(`vu-cont-${item.cue}`);
            
            // Create the VU meter if it does not exist.
            if (!container) {
                container = document.createElement('div');
                container.id = `vu-cont-${item.cue}`;
                container.className = 'vu-meter-container';
                container.innerHTML = `
                    <div class="vu-label">Cue ${item.cue}</div>
                    <div class="vu-track"><div class="vu-fill"></div></div>
                `;
                audioMonitor.appendChild(container);
            }

            // Update the meter bar.
            const fill = container.querySelector('.vu-fill');
            const level = (item.peaks || 0) * 100;
            fill.style.width = `${level}%`;
            
            // Use red when the signal is clipping (> 0.9).
            fill.style.backgroundColor = item.peaks > 0.9 ? '#ff4d4d' : '#28a745';
        });

        // Remove meters for cues that have finished playing.
        Array.from(audioMonitor.children).forEach(child => {
            const id = child.id.replace('vu-cont-', '');
            if (!activeIds.includes(id)) child.remove();
        });
    }*/
}

async function addCue(type) {
    if (_isFullscreen) return;
    await fetch('/api/stack/cues/add', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ type })
    });
}

async function loadPluginButtons() {
    const response = await fetch('/api/plugins');
    if (!response.ok) throw new Error(`Failed to load plugins: ${response.status}`);

    const data = await response.json();
    if (!data.success) throw new Error('The server could not load plugins.');

    const controls = document.getElementById('plugin-controls');
    controls.replaceChildren();
    data.plugins.forEach(({ type, icon }) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'plugin-add-button';
        button.textContent = icon;
        button.title = `Add ${type} cue`;
        button.setAttribute('aria-label', `Add ${type} cue`);
        button.addEventListener('click', () => addCue(type));
        controls.appendChild(button);
    });
    updateOnAirConfigurationLock();
}

async function moveCue(index, direction) {
    if (_isFullscreen) return;
    const from = index;
    const to = index + direction;
    await fetch('/api/stack/cues/move', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ from, to })
    });
}

async function handleFullscreenToggle() {
    const screenNum = document.getElementById('screen-selector').value;
    const btn = document.getElementById('btn-fullscreen-toggle');
    
    // Invert the current state before sending it.
    const targetState = !_isFullscreen;
    
    try {
        const res = await fetch(`/api/display/fullscreen/${targetState}/${screenNum}`);
        const data = await res.json();
        
        if (data.error) {
            throw new Error(data.error);
        }
        
        _isFullscreen = data.fullscreen; 
        _screenNum = data.screen;
        updateOnAirConfigurationLock();
        
        screenNum.value = data.screen; 
        
        // Update the button's appearance.
        if (data.fullscreen) {
            btn.innerText = `ON AIR`;
            btn.className = 'btn-on';
            statusEl.innerText = data.message;
        } else {
            btn.innerText = 'OFF AIR';
            btn.className = 'btn-off';
            statusEl.innerText = data.message;
        }



    } catch (err) {
        console.error("Display API error:", err);
        statusEl.innerText = "Server communication error";
    }
}


async function fetchStacks() {
    const res = await fetch('/api/stack/load');
    const data = await res.json();
    stackListEl.innerHTML = data.stacks.map(name => 
        `<div class="stack-item" onclick="loadStack('${name}')">
            <span class="stack-name">${name}</span>
            <div class="stack-item-delete" onclick="deleteStack(event, '${name}')">✕</div>
        </div>`
    ).join(' ');

    refreshUI();

}

async function refreshUI  () {
    const res = await fetch('/api/stack/refresh');
    const data = await res.json();
    if (data.success) {
        renderShow(data);
        statusEl.innerText = "Show loaded";
    }
}

function deleteStack(event, name) {
    event.stopPropagation(); 
    if(confirm(`Delete ${name}?`)) {
        fetch(`/api/stack/delete/${name}`, { method: 'DELETE' })
        .then(res => res.json())
        .then(data => {
            if (data.success) {
                fetchStacks();
                statusEl.innerText = "Stack deleted";
            }
        });
    }
}

async function deleteCue(cueId) {
    if (_isFullscreen) return;
    if (!confirm('Delete this cue?')) return;

    try {
        const response = await fetch(`/api/stack/cues/delete/${encodeURIComponent(cueId)}`, {
            method: 'DELETE',
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || `Failed to delete cue (${response.status})`);
        }
        statusEl.innerText = 'Cue deleted';
    } catch (error) {
        console.error('Failed to delete cue:', error);
        statusEl.innerText = 'Failed to delete cue';
    }
}

async function createStack() {
    const name = prompt("Name of the new show?");
    if (!name) return;
        const res = await fetch('/api/stack/new', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ name })
    });
}

async function saveStack() {
    const showInfo = document.getElementById('show-info');
    const currentFilename = showInfo.dataset.filename || showInfo.dataset.showName || '';
    const file = prompt("Name of the saved stack file?", currentFilename);
    if (!file || !file.trim()) return;
    if (!confirm("Save the current show?")) return;
    const res = await fetch(`/api/stack/save/${encodeURIComponent(file.trim())}`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
        statusEl.innerText = "Show saved";
        fetchStacks();
    }
}

async function loadStack(name) {
    statusEl.innerText = "Loading...";
    const res = await fetch(`/api/stack/load/${name}`);
    const data = await res.json();
    if (data.success) {
        renderShow(data);
        statusEl.innerText = "Show loaded";
    }
}

function formatMs(ms) {
    if (!ms || isNaN(ms)) return "00:00.0";
    
    const totalSeconds = ms / 1000;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = Math.floor(totalSeconds % 60);
    const tenths = Math.floor((ms % 1000) / 100); // Get the first digit of the milliseconds.

    const m = minutes.toString().padStart(2, '0');
    const s = seconds.toString().padStart(2, '0');
    
    return `${m}:${s}.${tenths}`;
}

function renderShow(data) {
    cuesContainer.innerHTML = '';
    const showInfo   = document.getElementById('show-info');
    const showName = data.showConfig.name || '';
    const filename = data.showConfig.filename || '';
    showInfo.dataset.showName = showName;
    showInfo.dataset.filename = filename;
    showInfo.innerHTML = `<h2>${showName}</h2> <span>${filename}</span>`;

    data.cues.forEach((cue, index) => renderCue(cue, index));
}

function renderCue(cue, index= 0) {
    let row = document.getElementById(`row-${cue.id}`);

    if (row == undefined) {
        row = document.createElement('div');
        row.className = 'cue-grid-row';
        row.id = `row-${cue.id}`;

        const config = document.createElement('div');
        config.className = 'config-wrapper';
        config.id = `config-${cue.id}`;

        row.innerHTML = `
        <div data-id="${cue.id}" data-index="${index}" class="index-field" style="display:flex; flex-direction:row; gap: 10px;">
            <div style="display:flex; flex-direction:column; gap: 0;">
            <button class="btn-secondary cue-move-button" style="height: 20px; padding: 0 10px;" onclick="moveCue(${index}, -1)">↑</button>
            <button class="btn-secondary cue-move-button" style="height:20px; padding: 0 10px;" onclick="moveCue(${index}, 1)">↓</button>
            </div>
            <span style="align-self:center">${index + 1}</span>
        </div>
        <div data-id="${cue.id}" data-value="${cue.name}" class="name-field">${cue.icon} <strong class='value'>${cue.name}</strong></div>
        <div data-id="${cue.id}" data-value="${cue.triggerType}" class="triggertype-field">${cue.triggerType}</div>
        <div data-id="${cue.id}" data-value="${cue.duration}" class="duration-field">00:00.0</div>
        <div data-id="${cue.id}" data-value="${Math.ceil(cue.delay/1000)}" class="delay-field">${formatMs(cue.delay)}</div>
        <div>
            <button class="btn-inline-play" onclick="triggerCue('${cue.id}')">▶</button>
            <button class="btn-inline-edit" onclick="toggleConfig('${cue.id}')">⚙</button>
            <button class="btn-inline-delete" onclick="deleteCue('${cue.id}')">✕</button>
        </div>
        <div class="waterfall-cell"><div data-index="${index}" data-begin=0 data-end=0 data-id="${cue.id}" class="waterfall-bar" style="left:0; width:0; background-color:${cue.color}"></div></div>
        `;
        
        cuesContainer.appendChild(row);
        cuesContainer.appendChild(config);

    } else {
        index = row.querySelector(".index-field").dataset.index
        row.innerHTML = `
        <div data-id="${cue.id}" data-index="${index}" class="index-field" style="display:flex; flex-direction:row; gap: 10px;">
            <div style="display:flex; flex-direction:column; gap: 0;">
            <button class="btn-secondary cue-move-button" style="height: 20px; padding: 0 10px;" onclick="moveCue(${index}, -1)">↑</button>
            <button class="btn-secondary cue-move-button" style="height:20px; padding: 0 10px;" onclick="moveCue(${index}, 1)">↓</button>
            </div>
            <span style="align-self:center">${index + 1}</span>
        </div>
        <div data-id="${cue.id}" data-value="${cue.name}" class="name-field">${cue.icon} <strong class='value'>${cue.name}</strong></div>
        <div data-id="${cue.id}" data-value="${cue.triggerType}" class="triggertype-field">${cue.triggerType}</div>
        <div data-id="${cue.id}" data-value="${cue.duration}" class="duration-field">00:00.0</div>
        <div data-id="${cue.id}" data-value="${Math.ceil(cue.delay/1000)}" class="delay-field">${formatMs(cue.delay)}</div>
        <div>
            <button class="btn-inline-play" onclick="triggerCue('${cue.id}')">▶</button>
            <button class="btn-inline-edit" onclick="toggleConfig('${cue.id}')">⚙</button>
            <button class="btn-inline-delete" onclick="deleteCue('${cue.id}')">✕</button>
        </div>
        <div class="waterfall-cell"><div data-index="${index}" data-begin=0 data-end=0 data-id="${cue.id}" class="waterfall-bar" style="left:0; width:0; background-color:${cue.color}"></div></div>
        `;
    }

    row.dataset.type = cue.type;
    row.dataset.stopVideo = String(Boolean(cue.stopVideo));
    updateOnAirConfigurationLock();
    setTimeout(() => loadConfig(cue.id), 1000); 
}

async function toggleConfig(cueId) {
    if (_isFullscreen) return;
    const panel = document.getElementById(`config-${cueId}`);
    if (panel.classList.contains('active')) {
        panel.classList.remove('active');
        return;
    }
    panel.classList.add('active');
} 

async function loadConfig(cueId) {

    const panel = document.getElementById(`config-${cueId}`);
    
    panel.innerHTML = 'Loading...';

    const res = await fetch(`/api/stack/cues/${cueId}/uiconfig`);
    const { config } = await res.json();

    panel.innerHTML = `
        <div class="tabs-nav">${config.tabs.map((t,i) => `<button class="tab-btn ${i===0?'active':''}" onclick="switchTab('${cueId}', ${i})">${t.label}</button>`).join('')}</div>
        <div class="tabs-content">${config.tabs.map((t,i) => `<div id="pane-${cueId}-${i}" class="tab-pane ${i===0?'active':''}"></div>`).join('')}</div>
    `;

    config.tabs.forEach((tab, i) => {
        const pane = document.getElementById(`pane-${cueId}-${i}`);

        tab.fields.forEach(field => {
            const value = field.value;

            switch (field.key) {
                case 'name': {
                    const nameField = document.querySelector(`[data-id="${cueId}"].name-field .value`);
                    if (nameField) {
                        nameField.textContent = value;
                        nameField.dataset.value = value;
                    }
                    break;
                }
                case 'triggerType': {
                    const triggerField = document.querySelector(`[data-id="${cueId}"].triggertype-field`);
                    if (triggerField) {
                        triggerField.textContent = value;
                        triggerField.dataset.value = value;
                    }
                    break;
                }
                case 'delay': {
                    const delayField = document.querySelector(`[data-id="${cueId}"].delay-field`);
                    if (delayField) {
                        delayField.textContent = formatMs(value);
                        delayField.dataset.value = Math.ceil(value / 1000);
                    }
                    break;
                }
                case 'duration': {
                    const durationField = document.querySelector(`[data-id="${cueId}"].duration-field`);
                    if (durationField) {
                        durationField.textContent = formatMs(Math.round(value * 1000));
                        durationField.dataset.value = Math.round(value);
                    }
                    break;
                }
            }

            const group = document.createElement('div');
            group.className = 'field-group';
            const label = document.createElement('label');
            label.textContent = field.label;
            group.appendChild(label);
            group.appendChild(createField(cueId, field, value));
            pane.appendChild(group);
        });
    });

    getTiming();
    updateOnAirConfigurationLock();
}

function updateOnAirConfigurationLock() {
    const locked = _isFullscreen;
    document.querySelectorAll(
        '#plugin-controls button, .cue-move-button, .btn-inline-edit, .btn-inline-delete'
    ).forEach(button => {
        button.disabled = locked;
    });

    document.querySelectorAll('.config-wrapper input, .config-wrapper select, .config-wrapper textarea')
        .forEach(input => {
            if (locked) {
                if (input.dataset.disabledBeforeOnAir === undefined) {
                    input.dataset.disabledBeforeOnAir = String(input.disabled);
                }
                input.disabled = true;
            } else if (input.dataset.disabledBeforeOnAir !== undefined) {
                input.disabled = input.dataset.disabledBeforeOnAir === 'true';
                delete input.dataset.disabledBeforeOnAir;
            }
        });
}

function getTiming() {
    const rows = document.querySelectorAll('.cue-grid-row');
    const timings = [];

    rows.forEach(row => {
        const index = parseFloat(row.querySelector('.index-field').dataset.index);
        const waterfallField = row.querySelector('.waterfall-bar');
        const waterfallFieldp = document.querySelector(`[data-index="${index-1}"].waterfall-bar`);
        const durationField = row.querySelector(`.duration-field`);
        const delayField = row.querySelector(`.delay-field`);
        const triggerTypeField = row.querySelector(`.triggertype-field`);

        const beginp = parseFloat(waterfallFieldp?.dataset.begin) || 0;
        const endp = parseFloat(waterfallFieldp?.dataset.end) || 0;
        const duration = parseFloat(durationField?.dataset.value) || 0;
        const delay = parseFloat(delayField?.dataset.value) || 0;
        const triggerType = triggerTypeField?.dataset.value || 'manually';
        
        let previous = 0;
        if (triggerType === 'with_previous') {
            previous = beginp;
        } else if (triggerType === 'after_previous') {
            previous = endp;     
        }

        const begin = previous + delay;
        const end = begin + duration;
        const displayDuration = duration === 0 ? 10 : duration;
        waterfallField.dataset.begin = begin;
        waterfallField.dataset.end = end;
        timings.push({
            waterfallField,
            begin,
            displayDuration,
            triggerType,
            type: row.dataset.type,
            stopsVideo: row.dataset.stopVideo === 'true',
        });
    });

    timings.forEach((timing, index) => {
        if (timing.type !== 'ImagePlugin') return;

        const stopIndex = timings.findIndex((candidate, candidateIndex) => (
            candidateIndex > index && candidate.stopsVideo
        ));
        const isLinkedToStop = stopIndex > index && timings
            .slice(index + 1, stopIndex + 1)
            .every(candidate => ['with_previous', 'after_previous'].includes(candidate.triggerType));

        if (isLinkedToStop) {
            const stopTiming = timings[stopIndex];
            const stopEnd = stopTiming.begin + stopTiming.displayDuration;
            timing.displayDuration = Math.max(0, stopEnd - timing.begin);
        } else {
            timing.extendToTimelineEnd = true;
        }
    });

    const maxEnd = timings.reduce((highest, timing) => Math.max(highest, timing.begin + timing.displayDuration), 0);
    timings.forEach(({ waterfallField, begin, displayDuration, extendToTimelineEnd }) => {
        const visualEnd = extendToTimelineEnd ? maxEnd : begin + displayDuration;
        const beginPercent = maxEnd > 0 ? begin / maxEnd * 100 : 0;
        const durationPercent = maxEnd > 0 ? Math.max(0, visualEnd - begin) / maxEnd * 100 : 0;

        waterfallField.style.left = `${beginPercent}%`;
        waterfallField.style.width = `${durationPercent}%`;
    });
}

function switchTab(cueId, index) {
    const panel = document.getElementById(`config-${cueId}`);
    panel.querySelectorAll('.tab-btn, .tab-pane').forEach(el => el.classList.remove('active'));
    panel.querySelectorAll('.tab-btn')[index].classList.add('active');
    panel.querySelectorAll('.tab-pane')[index].classList.add('active');
}

const uploadFile = async (event, cueId, key) => {
    if (_isFullscreen) return;
    const file = event.target.files[0];
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch('/api/stack/upload', { method: 'POST', body: formData });
    const data = await res.json();

    if (data.success) {
        // 2. Update the cue configuration with the file name.
        await fetch(`/api/stack/cues/${cueId}/config/${key}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: data.filename })
        });

        // 3. Refresh the interface (waterfall, duration, and other fields).
        refreshUI();
    }
};

function createField(cueId, field, currentValue) {
    let input;

    switch (field.type) {
        case 'select':
            input = document.createElement('select');
            input.innerHTML = (field.options || []).map(opt => 
                `<option value="${opt.value}" ${opt.value === currentValue ? 'selected' : ''}>${opt.label}</option>`
            ).join('');
            break;

        case 'multiline':
            input = document.createElement('textarea');
            input.value = currentValue || '';
            input.rows = field.rows || 4;
            break;

        case 'toggle':
            input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = Boolean(currentValue);
            break;

        case 'number':
            input = document.createElement('input');
            input.type = 'number';
            input.value = currentValue ?? 0;
            if (field.min !== undefined) input.min = field.min;
            if (field.max !== undefined) input.max = field.max;
            break;

        case 'filePicker':
        case 'file':
            const wrapper = document.createElement('div');
            wrapper.className = 'file-picker-wrapper';
            
            const textInput = document.createElement('input');
            textInput.type = 'text';
            textInput.value = currentValue || '';
            textInput.placeholder = "File name...";
            
            fileInput = document.createElement('input');
            fileInput.type = 'file';
            fileInput.accept = field.accept || '';
            fileInput.onchange = (e) => uploadFile(e, cueId, field.key);

            wrapper.appendChild(textInput);
            wrapper.appendChild(fileInput);
            
            // Listen for changes to the text input.
            textInput.onchange = (e) => updateValue(cueId, field.key, e.target.value);
            return wrapper;

        default: // 'text' or another type
            input = document.createElement('input');
            input.type = 'text';
            input.value = currentValue || '';
    }

    input.name = field.key;
    input.id = `${cueId}-${field.key}`;
    input.className = 'config-input';

    if (field.readonly) { input.disabled = true; input.readonly = true; }

    // Handle changes for all input types.
    input.onchange = async (e) => {
        let value;
        if (field.type === 'toggle') value = e.target.checked;
        else if (field.type === 'number') value = parseFloat(e.target.value);
        else value = e.target.value;

        await updateValue(cueId, field.key, value);
    };

    return input;
}


async function updateValue(cueId, key, value) {
    if (_isFullscreen) return;
    await fetch(`/api/stack/cues/${cueId}/config/${key}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ value })
    });
    if(['delay', 'triggerType', 'file'].includes(key)) loadConfig(cueId);
}

async function triggerCue(id) { await fetch(`/api/engine/${id}/trigger`, { method: 'POST' }); }
async function stopAllCue() { await fetch(`/api/engine/stop`, { method: 'POST' }); }
async function triggerNextCue() { await fetch('/api/engine/next', { method: 'POST' }); }
async function pauseAllCues() { await fetch('/api/engine/pause', { method: 'POST' }); }
async function resumeAllCues() { await fetch('/api/engine/resume', { method: 'POST' }); }

loadPluginButtons().catch(error => console.error('Failed to load plugin buttons:', error));
fetchStacks();
