import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function fetchUrl(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: data }));
    }).on('error', reject);
  });
}

test('Real App: HTTP server responds with proper headers and assets', async () => {
  const indexRes = await fetchUrl('http://127.0.0.1:4173/');
  assert.equal(indexRes.statusCode, 200, 'index.html should return 200');
  assert.ok(indexRes.headers['content-type'].includes('text/html'));
  assert.equal(indexRes.headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(indexRes.headers['cross-origin-embedder-policy'], 'require-corp');
  assert.ok(indexRes.body.includes('id="schematic-canvas"'));
  assert.ok(indexRes.body.includes('id="waveform-container"'));

  const jsRes = await fetchUrl('http://127.0.0.1:4173/bundle.js');
  assert.equal(jsRes.statusCode, 200, 'bundle.js should return 200');
  assert.ok(jsRes.headers['content-type'].includes('application/javascript'));
  assert.ok(jsRes.body.length > 50000, 'bundle.js should be populated');

  const cssRes = await fetchUrl('http://127.0.0.1:4173/styles.css');
  assert.equal(cssRes.statusCode, 200, 'styles.css should return 200');
  assert.ok(cssRes.body.includes('.canvas-viewport'));
});

test('Real App: DOM Initialization and Lifecycle in Browser Environment', async () => {
  const htmlPath = path.resolve(__dirname, '../apps/web/public/index.html');
  const bundlePath = path.resolve(__dirname, '../apps/web/public/bundle.js');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const bundleJs = fs.readFileSync(bundlePath, 'utf8');

  // Create virtual browser window without external resource fetching
  const dom = new JSDOM(html, {
    url: 'http://localhost:4173/',
    runScripts: 'dangerously'
  });

  const { window } = dom;

  window.structuredClone = globalThis.structuredClone;
  window.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };

  // Mock canvas 2D context for headless DOM testing
  const dummyCtx = {
    save: () => {},
    restore: () => {},
    clearRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    fill: () => {},
    arc: () => {},
    roundRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    fillText: () => {},
    measureText: () => ({ width: 60 }),
    setLineDash: () => {},
    scale: () => {},
    translate: () => {},
    canvas: { width: 1200, height: 800 }
  };
  window.HTMLCanvasElement.prototype.getContext = () => dummyCtx;
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
    left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800
  });

  // Mock confirm and clipboard
  window.confirm = () => true;
  window.navigator.clipboard = {
    writeText: async (text) => text
  };

  // Evaluate bundled application
  window.eval(bundleJs);
  window.dispatchEvent(new window.Event('DOMContentLoaded'));

  const shortcutsDialog = window.document.getElementById('shortcuts-modal');
  window.document.getElementById('btn-shortcuts').click();
  assert.equal(shortcutsDialog.open, true, 'Keyboard shortcuts open as a native dialog');
  window.document.getElementById('modal-confirm-btn').click();
  assert.equal(shortcutsDialog.open, false, 'Keyboard shortcuts close through the dialog API');

  // 1. Verify Header and DRC status chip
  const drcChip = window.document.getElementById('drc-status-chip');
  assert.ok(drcChip, 'DRC status chip must exist');
  assert.equal(drcChip.tagName, 'BUTTON', 'DRC status uses native button semantics');
  assert.equal(drcChip.textContent, 'DRC Passed', 'Initial design must pass DRC');
  assert.ok(drcChip.getAttribute('aria-label').includes('DRC Passed'));
  assert.ok(drcChip.classList.contains('success'), 'Status chip should have success class');

  // 2. Verify IP Catalog is populated
  const catalogCards = window.document.querySelectorAll('.catalog-card');
  assert.ok(catalogCards.length >= 7, 'Catalog must list starter IP modules');
  assert.equal(catalogCards[0].tagName, 'BUTTON', 'Catalog cards use native button semantics');
  assert.ok(window.document.querySelector('label[for="catalog-search-input"]'), 'Catalog search has a visible label for assistive technology');
  assert.ok(window.document.getElementById('schematic-canvas').getAttribute('aria-label'), 'Schematic canvas has an accessible name');

  // 3. Verify SystemVerilog live preview code output
  const svOutput = window.document.getElementById('sv-code-output');
  assert.ok(svOutput, 'sv-code-output must exist');
  assert.ok(svOutput.textContent.includes('module top ('), 'SV code must define module top');
  assert.ok(svOutput.textContent.includes('picorv32'), 'SV code must instantiate picorv32');
  assert.ok(svOutput.textContent.includes('uart_core'), 'SV code must instantiate uart_core');

  // 4. Test clicking an IP catalog card to add a new block (e.g. clock_divider)
  const clkDivCard = Array.from(catalogCards).find(c => c.getAttribute('data-module-id') === 'clock_divider');
  assert.ok(clkDivCard, 'Clock divider card should be in catalog');
  clkDivCard.click();

  // Code output should now include clock_divider instance
  assert.ok(svOutput.textContent.includes('clock_divider'), 'SV preview should include newly added clock_divider');

  // 4b. Verify Stage 2 RTL quality badge, testbench tab preview, and testbench download
  const rtlBadge = window.document.getElementById('rtl-quality-badge');
  assert.ok(rtlBadge && rtlBadge.textContent.includes('Clean'), 'RTL quality badge shows Clean');
  const tbTab = window.document.querySelector('.rtl-file-tab[data-rtl-file="top_tb.sv"]');
  tbTab.click();
  assert.equal(tbTab.getAttribute('aria-selected'), 'true');
  assert.ok(svOutput.textContent.includes('module top_tb;'), 'Switching to top_tb.sv previews testbench');
  tbTab.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(window.document.getElementById('rtl-tab-top').getAttribute('aria-selected'), 'true');
  assert.ok(svOutput.textContent.includes('module top ('), 'Arrow keys switch source tabs');
  window.document.querySelector('.rtl-file-tab[data-rtl-file="top.sv"]').click();
  assert.ok(svOutput.textContent.includes('module top ('), 'Switching back restores top.sv');

  // 5. Test switching tabs to Waveform viewer
  const waveTab = window.document.querySelector('.drawer-tab[data-target="waveform"]');
  assert.ok(waveTab, 'Waveform drawer tab must exist');
  waveTab.click();

  const wavePane = window.document.getElementById('pane-waveform');
  assert.ok(wavePane.classList.contains('active'), 'Waveform pane must be active after click');
  assert.equal(waveTab.getAttribute('aria-selected'), 'true');
  waveTab.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.equal(window.document.getElementById('tab-tapeout').getAttribute('aria-selected'), 'true');
  waveTab.click();

  // 6. Test Simulation execution button
  const runSimBtn = window.document.getElementById('btn-run-sim');
  const simStatus = window.document.getElementById('sim-status-msg');
  assert.ok(runSimBtn, 'Run simulation button must exist');
  runSimBtn.click();
  await new Promise(r => setTimeout(r, 120));

  // Status message should indicate simulation completed
  assert.ok(simStatus.textContent.includes('Completed'), 'Simulation status should confirm execution');
  assert.ok(simStatus.textContent.includes('cycles'), 'Simulation status should display cycle count');

  // Waveform container should now contain timeline and signal rows
  const wfContainer = window.document.getElementById('waveform-container');
  assert.ok(wfContainer.innerHTML.includes('wf-sig-name'), 'Waveform viewer should render signal names');
  assert.ok(wfContainer.innerHTML.includes('clk'), 'Waveform viewer should include clk signal');
  const waveformCanvas = wfContainer.querySelector('#wf-canvas');
  const cursorInfo = wfContainer.querySelector('#wf-cursor-val');
  const initialCursor = cursorInfo.textContent;
  waveformCanvas.focus();
  waveformCanvas.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  assert.notEqual(cursorInfo.textContent, initialCursor, 'Waveform cursor can be moved with the keyboard');

  // 7. Test Template switching
  const templateSelect = window.document.getElementById('template-select');
  assert.ok(templateSelect, 'Template select dropdown must exist');
  templateSelect.value = 'uart_loopback';
  templateSelect.dispatchEvent(new window.Event('change'));

  // Code output should now reflect UART Loopback
  assert.ok(svOutput.textContent.includes('sync_fifo'), 'SV preview should reflect UART loopback template');
  assert.equal(drcChip.textContent, 'DRC Passed', 'UART Loopback template must pass DRC');

  // 8. Test Inspector & Canvas elements
  const inspectorContent = window.document.getElementById('inspector-content');
  assert.ok(inspectorContent, 'Inspector container must exist');
  assert.ok(inspectorContent.textContent.includes('inspect its ports') || inspectorContent.textContent.includes('Parameters'), 'Inspector should show state');

  // 9. Test Export button clicks
  let downloadedName = '';
  window.document.createElement = ((orig) => function (tag) {
    const el = orig.call(window.document, tag);
    if (tag.toLowerCase() === 'a') {
      el.click = () => { downloadedName = el.download; };
    }
    return el;
  })(window.document.createElement);

  const exportSvBtn = window.document.getElementById('btn-export-sv');
  exportSvBtn.click();
  assert.ok(downloadedName.endsWith('.sv'), 'Export top.sv should trigger download with .sv extension');

  const exportJsonBtn = window.document.getElementById('btn-export-json');
  exportJsonBtn.click();
  assert.ok(downloadedName.endsWith('.kona.json'), 'Export .kona.json should trigger download with .kona.json extension');

  window.document.getElementById('btn-export-tb').click();
  assert.ok(downloadedName.endsWith('_tb.sv'), 'Export top_tb.sv downloads testbench file');

  // 10. Test Stage 1 Architecture Spec editor & export in Inspector
  const targetAppInput = window.document.getElementById('spec-target-app');
  assert.ok(targetAppInput, 'Stage 1 target application input must exist in Inspector');
  targetAppInput.value = 'Smart Energy Meter SoC';
  targetAppInput.dispatchEvent(new window.Event('change'));
  assert.ok(window.document.getElementById('inspector-content').textContent.includes('System Memory Map'));

  window.document.getElementById('btn-export-arch-spec').click();
  assert.ok(downloadedName.endsWith('_ARCHITECTURE_SPEC.md'), 'Export Stage 1 Spec downloads markdown file');

  // 11. Test Tape-Out & PDK workbench tab, PDK switching, pin-edge cycling, and .tar export
  const tapeoutTab = window.document.querySelector('.drawer-tab[data-target="tapeout"]');
  assert.ok(tapeoutTab, 'Tape-Out & PDK tab must exist');
  tapeoutTab.click();
  assert.ok(window.document.getElementById('pane-tapeout').classList.contains('active'));

  const pdkSelect = window.document.getElementById('tapeout-pdk-select');
  assert.ok(pdkSelect, 'PDK selector must exist');
  pdkSelect.value = 'gf180mcuD';
  pdkSelect.dispatchEvent(new window.Event('change'));

  const previewText = window.document.getElementById('tapeout-file-preview').textContent;
  assert.ok(previewText.includes('"PDK": "gf180mcuD"'), 'LibreLane config preview must update to gf180mcuD');

  const clkPinChip = window.document.querySelector('.pin-chip[data-pin-name="clk_in"]');
  assert.ok(clkPinChip);
  const initialEdge = clkPinChip.getAttribute('data-pin-edge');
  clkPinChip.click();
  const nextEdge = window.document.querySelector('.pin-chip[data-pin-name="clk_in"]').getAttribute('data-pin-edge');
  assert.notEqual(nextEdge, initialEdge, 'Clicking pin chip cycles die edge assignment');

  const downloadTarBtn = window.document.getElementById('btn-download-tapeout-tar');
  downloadTarBtn.click();
  assert.ok(downloadedName.endsWith('_gf180mcuD_tapeout_kit.tar'), 'Tape-Out download must emit .tar archive');

  // 12. UX checks: contextual drawer tab attribute, keyboard catalog add, canvas delete, blank template
  const bottomDrawer = window.document.getElementById('app-bottom-drawer');
  assert.equal(bottomDrawer.getAttribute('data-active-drawer-tab'), 'tapeout');

  const inspectBtn = window.document.getElementById('btn-canvas-inspect');
  const deleteBtn = window.document.getElementById('btn-canvas-delete');
  assert.equal(inspectBtn.disabled, true, 'Inspect button disabled without selection');
  assert.equal(deleteBtn.disabled, true, 'Delete button disabled without selection');

  // Native catalog button activation adds & selects a block, enabling canvas actions
  const firstCard = window.document.querySelector('.catalog-card');
  firstCard.focus();
  firstCard.click();
  assert.equal(inspectBtn.disabled, false, 'Inspect button enables when module added/selected');
  assert.equal(deleteBtn.disabled, false, 'Delete button enables when module added/selected');
  const instanceNameInput = window.document.getElementById('inspector-inst-name');
  instanceNameInput.focus();
  instanceNameInput.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Enter',
    keyCode: 229,
    isComposing: true,
    bubbles: true
  }));
  assert.equal(window.document.activeElement, instanceNameInput, 'IME confirmation Enter does not blur the editor');
  instanceNameInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.notEqual(window.document.activeElement, instanceNameInput, 'A regular Enter still commits the editor');
  deleteBtn.click();
  assert.equal(deleteBtn.disabled, true, 'Delete button disables after removing selected block');

  // Blank Custom Chip starter creates 0-block design
  templateSelect.value = '__blank__';
  templateSelect.dispatchEvent(new window.Event('change'));
  assert.ok(window.document.getElementById('canvas-stats-text').textContent.startsWith('0 blocks'));

  // 13. Beginner Democratization: Simple Mode, Chip Wizard, and 1-Click Auto-Wire
  const simpleBtn = window.document.getElementById('btn-simple-mode');
  simpleBtn.click();
  assert.ok(window.document.body.classList.contains('simple-mode'), 'Simple Mode toggles body class');
  assert.ok(
    window.document.getElementById('catalog-items-list').textContent.includes('Chip Brain'),
    'Simple Mode shows plain-English catalog titles'
  );
  simpleBtn.click();

  window.document.getElementById('btn-chip-wizard').click();
  const wizardDialog = window.document.getElementById('chip-wizard-modal');
  assert.equal(wizardDialog.open, true);
  const wizName = window.document.getElementById('wizard-chip-name');
  wizName.value = 'My Weather Chip';
  wizName.dispatchEvent(new window.Event('input'));
  const i2cBox = window.document.getElementById('wizard-addon-i2c');
  i2cBox.checked = true;
  i2cBox.dispatchEvent(new window.Event('change'));
  window.document.getElementById('btn-wizard-build').click();

  assert.equal(wizardDialog.open, false);
  assert.equal(drcChip.textContent, 'DRC Passed', 'Wizard-built chip with add-ons is auto-wired and DRC clean');
  assert.ok(svOutput.textContent.includes('module my_weather_chip ('), 'Wizard sets clean top module name');

  window.document.getElementById('btn-chip-wizard').click();
  wizardDialog.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 10, clientY: 10, bubbles: true }));
  wizardDialog.dispatchEvent(new window.MouseEvent('pointerup', { clientX: 10, clientY: 10, bubbles: true }));
  assert.equal(wizardDialog.open, false, 'Pointer light-dismiss closes the modal');
});

test('Real App: Mobile viewport (390px) auto-collapses drawers and manages overlay scrim', async () => {
  const htmlPath = path.resolve(__dirname, '../apps/web/public/index.html');
  const bundlePath = path.resolve(__dirname, '../apps/web/public/bundle.js');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const bundleJs = fs.readFileSync(bundlePath, 'utf8');

  const dom = new JSDOM(html, {
    url: 'http://localhost:4173/',
    runScripts: 'dangerously'
  });

  const { window } = dom;
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });

  const dummyCtx = {
    save: () => {}, restore: () => {}, clearRect: () => {}, beginPath: () => {},
    closePath: () => {}, moveTo: () => {}, lineTo: () => {}, stroke: () => {},
    fill: () => {}, arc: () => {}, roundRect: () => {}, fillRect: () => {},
    strokeRect: () => {}, fillText: () => {}, measureText: () => ({ width: 60 }),
    setLineDash: () => {}, scale: () => {}, translate: () => {},
    canvas: { width: 390, height: 600 }
  };
  window.HTMLCanvasElement.prototype.getContext = () => dummyCtx;
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
    left: 0, top: 0, width: 390, height: 600, right: 390, bottom: 600
  });
  window.confirm = () => true;

  window.eval(bundleJs);
  window.dispatchEvent(new window.Event('DOMContentLoaded'));

  const leftSidebar = window.document.querySelector('.sidebar-left');
  const rightSidebar = window.document.querySelector('.sidebar-right');
  const bottomDrawer = window.document.getElementById('app-bottom-drawer');
  const backdrop = window.document.getElementById('mobile-drawer-backdrop');

  assert.ok(leftSidebar.classList.contains('collapsed'), 'Left sidebar must start collapsed on mobile');
  assert.ok(rightSidebar.classList.contains('collapsed'), 'Right sidebar must start collapsed on mobile');
  assert.ok(bottomDrawer.classList.contains('minimized'), 'Bottom drawer must start minimized on phone viewport');

  // Opening left drawer should show scrim; opening right drawer should close left drawer
  window.document.getElementById('btn-toggle-left-sidebar').click();
  assert.ok(!leftSidebar.classList.contains('collapsed'), 'Left drawer opens on toggle');
  assert.ok(backdrop.classList.contains('visible'), 'Mobile backdrop becomes visible');

  window.document.getElementById('btn-toggle-right-sidebar').click();
  assert.ok(leftSidebar.classList.contains('collapsed'), 'Left drawer closes when right drawer opens');
  assert.ok(!rightSidebar.classList.contains('collapsed'), 'Right drawer opens on toggle');

  // Clicking backdrop closes open drawers
  backdrop.click();
  assert.ok(rightSidebar.classList.contains('collapsed'), 'Backdrop click closes right drawer');
  assert.ok(!backdrop.classList.contains('visible'), 'Backdrop hides when all drawers closed');
});

test('Real App: Sidebars, DRC panel, and bottom section are resizable and persist sizes', async () => {
  const htmlPath = path.resolve(__dirname, '../apps/web/public/index.html');
  const bundlePath = path.resolve(__dirname, '../apps/web/public/bundle.js');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const bundleJs = fs.readFileSync(bundlePath, 'utf8');

  function createDom(storageData = {}) {
    const dom = new JSDOM(html, {
      url: 'http://localhost:4173/',
      runScripts: 'dangerously'
    });
    const { window } = dom;
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });

    const storeMap = new Map(Object.entries(storageData));
    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
        setItem: (k, v) => { storeMap.set(k, String(v)); },
        removeItem: (k) => { storeMap.delete(k); }
      },
      configurable: true
    });

    const dummyCtx = {
      save: () => {}, restore: () => {}, clearRect: () => {}, beginPath: () => {},
      closePath: () => {}, moveTo: () => {}, lineTo: () => {}, stroke: () => {},
      fill: () => {}, arc: () => {}, roundRect: () => {}, fillRect: () => {},
      strokeRect: () => {}, fillText: () => {}, measureText: () => ({ width: 60 }),
      setLineDash: () => {}, scale: () => {}, translate: () => {},
      canvas: { width: 1200, height: 800 }
    };
    window.HTMLCanvasElement.prototype.getContext = () => dummyCtx;
    window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
      left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800
    });
    window.confirm = () => true;

    window.eval(bundleJs);
    window.dispatchEvent(new window.Event('DOMContentLoaded'));
    return { window, storeMap };
  }

  function dragHandle(win, handle, startCoord, endCoord, axis) {
    const downProp = axis === 'x' ? { clientX: startCoord, clientY: 100 } : { clientX: 100, clientY: startCoord };
    const moveProp = axis === 'x' ? { clientX: endCoord, clientY: 100 } : { clientX: 100, clientY: endCoord };
    handle.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, button: 0, ...downProp }));
    win.dispatchEvent(new win.MouseEvent('mousemove', { bubbles: true, button: 0, ...moveProp }));
    win.dispatchEvent(new win.MouseEvent('mouseup', { bubbles: true, button: 0, ...moveProp }));
  }

  const { window, storeMap } = createDom();
  const leftSidebar = window.document.querySelector('.sidebar-left');
  const rightSidebar = window.document.querySelector('.sidebar-right');
  const bottomDrawer = window.document.getElementById('app-bottom-drawer');
  const drcPanel = window.document.querySelector('.drc-panel-container');

  const leftHandle = window.document.getElementById('resizer-left-sidebar');
  const rightHandle = window.document.getElementById('resizer-right-sidebar');
  const bottomHandle = window.document.getElementById('resizer-bottom-drawer');
  const drcHandle = window.document.getElementById('resizer-drc-panel');

  // 1. Resize left sidebar wider (+62px from 278 -> 340) and verify clamping
  dragHandle(window, leftHandle, 278, 340, 'x');
  assert.equal(leftSidebar.style.getPropertyValue('--sidebar-left-width'), '340px');
  dragHandle(window, leftHandle, 340, 20, 'x');
  assert.equal(leftSidebar.style.getPropertyValue('--sidebar-left-width'), '200px', 'Left sidebar clamps to minWidth');

  // 2. Resize right sidebar wider (dragging left -72px from 308 -> 380)
  dragHandle(window, rightHandle, 1132, 1060, 'x');
  assert.equal(rightSidebar.style.getPropertyValue('--sidebar-right-width'), '380px');

  // 3. Resize bottom section taller (dragging up -96px from 244 -> 340)
  dragHandle(window, bottomHandle, 656, 560, 'y');
  assert.equal(bottomDrawer.style.getPropertyValue('--bottom-drawer-height'), '340px');

  // 4. Dragging minimized bottom drawer restores it to normal resized height
  window.document.getElementById('btn-toggle-drawer').click();
  assert.ok(bottomDrawer.classList.contains('minimized'), 'Bottom drawer minimizes on toggle');
  dragHandle(window, bottomHandle, 856, 700, 'y');
  assert.ok(!bottomDrawer.classList.contains('minimized'), 'Dragging minimized bottom drawer restores it');
  assert.equal(bottomDrawer.style.getPropertyValue('--bottom-drawer-height'), '200px');

  // 5. Resize DRC panel via keyboard arrows
  drcHandle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  assert.equal(drcPanel.style.getPropertyValue('--drc-panel-height'), '168px');

  // 6. Collapsing sidebars hides their resizers; expanding reveals them
  window.document.getElementById('btn-toggle-left-sidebar').click();
  assert.ok(leftHandle.classList.contains('is-hidden'), 'Left resizer hides when sidebar collapses');
  window.document.getElementById('btn-toggle-left-sidebar').click();
  assert.ok(!leftHandle.classList.contains('is-hidden'), 'Left resizer shows when sidebar expands');

  // 7. Persisted sizes restore on fresh app boot
  const persistedRaw = storeMap.get('kona.layout.sizes.v1');
  assert.ok(persistedRaw, 'Resized sizes should be persisted to localStorage');
  const { window: window2 } = createDom({ 'kona.layout.sizes.v1': persistedRaw });
  assert.equal(
    window2.document.querySelector('.sidebar-left').style.getPropertyValue('--sidebar-left-width'),
    '200px'
  );
  assert.equal(
    window2.document.querySelector('.sidebar-right').style.getPropertyValue('--sidebar-right-width'),
    '380px'
  );
  assert.equal(
    window2.document.getElementById('app-bottom-drawer').style.getPropertyValue('--bottom-drawer-height'),
    '200px'
  );

  // 8. Double-click resets section size to default CSS fallback
  leftHandle.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }));
  assert.equal(leftSidebar.style.getPropertyValue('--sidebar-left-width'), '');
});

test('Real App: Mobile viewport (390px) supports touch resizing of overlay drawers and bottom sheet', async () => {
  const htmlPath = path.resolve(__dirname, '../apps/web/public/index.html');
  const bundlePath = path.resolve(__dirname, '../apps/web/public/bundle.js');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const bundleJs = fs.readFileSync(bundlePath, 'utf8');

  const dom = new JSDOM(html, {
    url: 'http://localhost:4173/',
    runScripts: 'dangerously'
  });
  const { window } = dom;
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });

  const storeMap = new Map();
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
      setItem: (k, v) => { storeMap.set(k, String(v)); },
      removeItem: (k) => { storeMap.delete(k); }
    },
    configurable: true
  });

  const dummyCtx = {
    save: () => {}, restore: () => {}, clearRect: () => {}, beginPath: () => {},
    closePath: () => {}, moveTo: () => {}, lineTo: () => {}, stroke: () => {},
    fill: () => {}, arc: () => {}, roundRect: () => {}, fillRect: () => {},
    strokeRect: () => {}, fillText: () => {}, measureText: () => ({ width: 60 }),
    setLineDash: () => {}, scale: () => {}, translate: () => {},
    canvas: { width: 390, height: 600 }
  };
  window.HTMLCanvasElement.prototype.getContext = () => dummyCtx;
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
    left: 0, top: 0, width: 390, height: 600, right: 390, bottom: 600
  });
  window.confirm = () => true;

  window.eval(bundleJs);
  window.dispatchEvent(new window.Event('DOMContentLoaded'));

  const workspace = window.document.querySelector('.app-workspace');
  const leftSidebar = window.document.querySelector('.sidebar-left');
  const leftHandle = window.document.getElementById('resizer-left-sidebar');
  const bottomDrawer = window.document.getElementById('app-bottom-drawer');
  const bottomHandle = window.document.getElementById('resizer-bottom-drawer');

  // 1. Open left overlay drawer and resize wider (328 -> 350px within 92% mobile cap = 358px)
  window.document.getElementById('btn-toggle-left-sidebar').click();
  assert.ok(!leftHandle.classList.contains('is-hidden'), 'Left handle shows when mobile drawer opens');
  leftHandle.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 328, clientY: 200 }));
  window.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, button: 0, clientX: 350, clientY: 200 }));
  window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 350, clientY: 200 }));
  assert.equal(leftSidebar.style.getPropertyValue('--sidebar-left-width'), '350px');
  assert.equal(workspace.style.getPropertyValue('--sidebar-left-width'), '350px');

  // 2. Drag minimized mobile bottom sheet upward (60 + 200 = 260px)
  assert.ok(bottomDrawer.classList.contains('minimized'));
  bottomHandle.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 195, clientY: 784 }));
  window.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, button: 0, clientX: 195, clientY: 584 }));
  window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 195, clientY: 584 }));
  assert.ok(!bottomDrawer.classList.contains('minimized'), 'Dragging up restores mobile bottom sheet');
  assert.equal(bottomDrawer.style.getPropertyValue('--bottom-drawer-height'), '260px');

  // 3. Dragging mobile bottom sheet down below threshold snaps back to minimized while keeping 260px
  bottomHandle.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 195, clientY: 584 }));
  window.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, button: 0, clientX: 195, clientY: 804 }));
  window.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 195, clientY: 804 }));
  assert.ok(bottomDrawer.classList.contains('minimized'), 'Dragging down past threshold minimizes bottom sheet');
  assert.equal(bottomDrawer.style.getPropertyValue('--bottom-drawer-height'), '260px');

  // 4. Mobile layout sizes persist under mobile-specific localStorage key
  assert.ok(storeMap.has('kona.layout.mobile.sizes.v1'), 'Mobile sizes persist separately from desktop');
});
