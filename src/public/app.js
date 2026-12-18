

const statusEl = document.getElementById('status');
const stackListEl = document.getElementById('stack-list');
const cuesContainer = document.getElementById('cues-container');
const activeCueStrip = document.getElementById('active-cues-strip');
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
    if (data.type === 'engine:active_cues') {
        renderActiveCues(data.cues);
    }
    if (data.type === 'cue:started'){
        const cueRow = document.getElementById(`row-${data.id}`);
        cueRow?.classList.add('cue-playing');
    }
    if (data.type === 'cue:complete' || data.type === 'cue:stop'){
        const cueRow = document.getElementById(`row-${data.id}`);
        cueRow?.classList.remove('cue-playing');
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
}

function renderActiveCues(cues) {
    activeCueStrip.replaceChildren();
    if (!Array.isArray(cues)) return;

    cues.forEach(cue => {
        const icon = document.createElement('span');
        icon.className = 'active-cue-icon';
        icon.setAttribute('role', 'listitem');
        icon.dataset.type = typeof cue.type === 'string' ? cue.type : '';
        icon.textContent = typeof cue.icon === 'string' ? cue.icon : '';
        icon.title = typeof cue.displayName === 'string' ? cue.displayName : '';
        icon.setAttribute('aria-label', icon.title || icon.dataset.type || 'Active cue');
        activeCueStrip.appendChild(icon);
    });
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
    stackListEl.replaceChildren();
    data.stacks.forEach(name => {
        const item = document.createElement('div');
        item.className = 'stack-item';
        item.addEventListener('click', () => loadStack(name));

        const stackName = document.createElement('span');
        stackName.className = 'stack-name';
        stackName.textContent = name;

        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'stack-item-delete';
        deleteButton.textContent = '✕';
        deleteButton.setAttribute('aria-label', `Delete ${name}`);
        deleteButton.addEventListener('click', event => deleteStack(event, name));

        item.append(stackName, deleteButton);
        stackListEl.appendChild(item);
    });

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
        fetch(`/api/stack/delete/${encodeURIComponent(name)}`, { method: 'DELETE' })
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
    const res = await fetch(`/api/stack/load/${encodeURIComponent(name)}`);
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
    cuesContainer.replaceChildren();
    const showInfo   = document.getElementById('show-info');
    const showName = data.showConfig.name || '';
    const filename = data.showConfig.filename || '';
    showInfo.dataset.showName = showName;
    showInfo.dataset.filename = filename;
    const heading = document.createElement('h2');
    heading.textContent = showName;
    const fileLabel = document.createElement('span');
    fileLabel.textContent = filename;
    showInfo.replaceChildren(heading, fileLabel);

    data.cues.forEach((cue, index) => renderCue(cue, index));
}

function createCueButton(className, label, title, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.title = title;
    button.addEventListener('click', onClick);
    return button;
}

function renderCue(cue, index= 0) {
    let row = document.getElementById(`row-${cue.id}`);

    if (!row) {
        row = document.createElement('div');
        row.className = 'cue-grid-row';
        row.id = `row-${cue.id}`;

        const config = document.createElement('div');
        config.className = 'config-wrapper';
        config.id = `config-${cue.id}`;

        const indexField = document.createElement('div');
        indexField.className = 'index-field';
        indexField.style.display = 'flex';
        indexField.style.flexDirection = 'row';
        indexField.style.gap = '10px';

        const moveButtons = document.createElement('div');
        moveButtons.style.display = 'flex';
        moveButtons.style.flexDirection = 'column';
        moveButtons.append(
            createCueButton('btn-secondary cue-move-button', '↑', 'Move cue up', () => {
                moveCue(Number(indexField.dataset.index), -1);
            }),
            createCueButton('btn-secondary cue-move-button', '↓', 'Move cue down', () => {
                moveCue(Number(indexField.dataset.index), 1);
            })
        );
        moveButtons.querySelectorAll('button').forEach(button => {
            button.style.height = '20px';
            button.style.padding = '0 10px';
        });

        const orderLabel = document.createElement('span');
        orderLabel.className = 'cue-order';
        orderLabel.style.alignSelf = 'center';
        indexField.append(moveButtons, orderLabel);

        const nameField = document.createElement('div');
        nameField.className = 'name-field';
        const cueIcon = document.createElement('span');
        cueIcon.className = 'cue-icon';
        const cueName = document.createElement('strong');
        cueName.className = 'value';
        nameField.append(cueIcon, document.createTextNode(' '), cueName);

        const triggerField = document.createElement('div');
        triggerField.className = 'triggertype-field';
        const durationField = document.createElement('div');
        durationField.className = 'duration-field';
        durationField.textContent = '00:00.0';
        const delayField = document.createElement('div');
        delayField.className = 'delay-field';

        const actions = document.createElement('div');
        actions.append(
            createCueButton('btn-inline-play', '▶', 'Start cue', () => triggerCue(cue.id)),
            createCueButton('btn-inline-edit', '⚙', 'Edit cue', () => toggleConfig(cue.id)),
            createCueButton('btn-inline-delete', '✕', 'Delete cue', () => deleteCue(cue.id))
        );

        const waterfallCell = document.createElement('div');
        waterfallCell.className = 'waterfall-cell';
        const waterfallBar = document.createElement('div');
        waterfallBar.className = 'waterfall-bar';
        waterfallCell.appendChild(waterfallBar);

        row.append(
            indexField,
            nameField,
            triggerField,
            durationField,
            delayField,
            actions,
            waterfallCell
        );
        cuesContainer.append(row, config);
    }

    const indexField = row.querySelector('.index-field');
    indexField.dataset.id = cue.id;
    indexField.dataset.index = String(index);
    row.querySelector('.cue-order').textContent = String(index + 1);

    const nameField = row.querySelector('.name-field');
    nameField.dataset.id = cue.id;
    nameField.dataset.value = cue.name || '';
    nameField.querySelector('.cue-icon').textContent = cue.icon || '';
    nameField.querySelector('.value').textContent = cue.name || '';

    const triggerField = row.querySelector('.triggertype-field');
    triggerField.dataset.id = cue.id;
    triggerField.dataset.value = cue.triggerType || '';
    triggerField.textContent = cue.triggerType || '';

    const durationField = row.querySelector('.duration-field');
    durationField.dataset.id = cue.id;
    durationField.dataset.value = String(cue.duration ?? 0);

    const delayField = row.querySelector('.delay-field');
    delayField.dataset.id = cue.id;
    delayField.dataset.value = String(Math.ceil((Number(cue.delay) || 0) / 1000));
    delayField.textContent = formatMs(cue.delay);

    const waterfallBar = row.querySelector('.waterfall-bar');
    waterfallBar.dataset.index = String(index);
    waterfallBar.dataset.begin = '0';
    waterfallBar.dataset.end = '0';
    waterfallBar.dataset.id = cue.id;
    waterfallBar.style.left = '0';
    waterfallBar.style.width = '0';
    waterfallBar.style.backgroundColor = cue.color || '';

    row.dataset.type = cue.type || '';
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
    if (!panel) return;
    panel.textContent = 'Loading...';

    const res = await fetch(`/api/stack/cues/${encodeURIComponent(cueId)}/uiconfig`);
    if (!res.ok) throw new Error(`Failed to load cue configuration (${res.status})`);
    const { config } = await res.json();

    panel.replaceChildren();
    const tabsNav = document.createElement('div');
    tabsNav.className = 'tabs-nav';
    const tabsContent = document.createElement('div');
    tabsContent.className = 'tabs-content';
    const panes = [];

    config.tabs.forEach((tab, index) => {
        const tabButton = document.createElement('button');
        tabButton.type = 'button';
        tabButton.className = `tab-btn${index === 0 ? ' active' : ''}`;
        tabButton.textContent = tab.label;
        tabButton.addEventListener('click', () => switchTab(cueId, index));
        tabsNav.appendChild(tabButton);

        const pane = document.createElement('div');
        pane.id = `pane-${cueId}-${index}`;
        pane.className = `tab-pane${index === 0 ? ' active' : ''}`;
        panes.push(pane);
        tabsContent.appendChild(pane);
    });

    panel.append(tabsNav, tabsContent);

    const row = document.getElementById(`row-${cueId}`);
    config.tabs.forEach((tab, index) => {
        const pane = panes[index];

        tab.fields.forEach(field => {
            const value = field.value;
            const displayValue = value ?? '';
            const nameField = row?.querySelector('.name-field');
            const triggerField = row?.querySelector('.triggertype-field');
            const delayField = row?.querySelector('.delay-field');
            const durationField = row?.querySelector('.duration-field');

            switch (field.key) {
                case 'name': {
                    if (nameField) {
                        nameField.querySelector('.value').textContent = displayValue;
                        nameField.dataset.value = displayValue;
                    }
                    break;
                }
                case 'triggerType': {
                    if (triggerField) {
                        triggerField.textContent = displayValue;
                        triggerField.dataset.value = displayValue;
                    }
                    break;
                }
                case 'delay': {
                    if (delayField) {
                        delayField.textContent = formatMs(value);
                        delayField.dataset.value = Math.ceil(value / 1000);
                    }
                    break;
                }
                case 'duration': {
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
    activeCueStrip.hidden = !locked;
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
    if (!panel) return;
    const buttons = panel.querySelectorAll('.tabs-nav .tab-btn');
    const panes = panel.querySelectorAll('.tab-pane');
    if (!buttons[index] || !panes[index]) return;

    buttons.forEach(button => button.classList.remove('active'));
    panes.forEach(pane => pane.classList.remove('active'));
    buttons[index].classList.add('active');
    panes[index].classList.add('active');
}

const uploadFile = async (event, cueId, key) => {
    if (_isFullscreen) return;
    const file = event.target.files[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch('/api/stack/upload', { method: 'POST', body: formData });
    const data = await res.json();

    if (res.ok && data.success) {
        // 2. Update the cue configuration with the file name.
        await fetch(`/api/stack/cues/${encodeURIComponent(cueId)}/config/${encodeURIComponent(key)}`, {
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
            (field.options || []).forEach(optionConfig => {
                const option = document.createElement('option');
                option.value = optionConfig.value;
                option.textContent = optionConfig.label;
                option.selected = optionConfig.value === currentValue;
                input.appendChild(option);
            });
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
            
            const fileInput = document.createElement('input');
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
    await fetch(`/api/stack/cues/${encodeURIComponent(cueId)}/config/${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ value })
    });
    if(['delay', 'triggerType', 'file'].includes(key)) loadConfig(cueId);
}

async function triggerCue(id) { await fetch(`/api/engine/${encodeURIComponent(id)}/trigger`, { method: 'POST' }); }
async function stopAllCue() { await fetch(`/api/engine/stop`, { method: 'POST' }); }
async function triggerNextCue() { await fetch('/api/engine/next', { method: 'POST' }); }
async function pauseAllCues() { await fetch('/api/engine/pause', { method: 'POST' }); }
async function resumeAllCues() { await fetch('/api/engine/resume', { method: 'POST' }); }

loadPluginButtons().catch(error => console.error('Failed to load plugin buttons:', error));
fetchStacks();
