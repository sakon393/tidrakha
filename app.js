(function () {
  const OUTPUT = 1080;        // square output, the size of the shop's sample images
  const FONT = '"SF Thonburi", "Thonburi", -apple-system, system-ui, sans-serif';
  const COLORS = { red: '#e01b12', black: '#000000', yellow: '#ffd400', white: '#ffffff' };
  const PREFS_KEY = 'tag-prefs-v3';
  const TABLE_ONE_COLUMN_MAX = 5;   // more sizes than this split into two columns
  const PHOTO_EDGE = 1440;          // short edge of a stored added picture; keeps the phone's storage from filling up
  const SAVE_DELAY = 300;
  const SESSION_KEY = 'tag-session-v1';
  const RUNNING_KEY = 'tag-running-v1';
  const CUSTOM_SIZE_CHARS = 1000;   // keeps typing and drawing quick on the phone
  const LIST_PX = 35;               // size list text and row height, from the sample images
  const LIST_ROW = 55;
  const LIST_PAD = 40;
  const WRAP_PX = 50;               // size words are measured at, then scaled
  const SWIPE_PX = 60;              // finger travel that counts as a swipe
  const SLIDE_MS = 340;             // matches .gliding in style.css
  const SLIDE_GAP = 16;             // space between two photos while sliding
  const SCREENS = ['screenBrand', 'screenCategory', 'screenPhoto', 'screenForm'];
  const TEXT_PX = 46;               // starting size of added text
  const OLD_TEXT_PX = { s: 34, m: 46, l: 64 };   // saved before the size became a slider
  const OLD_SCALES = { s: 80, m: 100, l: 125 };
  const COLOR_NAMES = { white: 'ขาว', black: 'ดำ', yellow: 'เหลือง', red: 'แดง' };
  const SHAPES = [['circle', 'วงกลม'], ['star', 'ดาว'], ['square', 'สี่เหลี่ยม'], ['heart', 'หัวใจ']];

  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const peek = $('peek');           // the neighbouring item, shown while sliding
  const peekCtx = peek.getContext('2d');
  const offCanvas = document.createElement('canvas');
  offCanvas.width = OUTPUT;
  offCanvas.height = OUTPUT;
  const offCtx = offCanvas.getContext('2d');
  const priceInput = $('price');
  const codeInput = $('code');
  const fullInput = $('fullPrice');
  const statusEl = $('status');
  const sendBtn = $('sendBtn');

  const emptyMoved = () => ({ price: null, price2: null, code: null, sizes: null });
  // One piece of clothing on a CCOO / CPS / JASPAL photo. off: sizes tapped out of a top's chart.
  const newPiece = () => ({ kind: 'top', size: '', value: '', custom: '', off: [] });

  const allChartSizes = (category) => (category && category.sizeChart ? category.sizeChart.names : []);

  const newItem = (id, brandId, category) => ({
    id,
    brandId,
    img: null,              // HTMLImageElement, loaded only while needed
    url: null,
    photo: null,            // photo not yet written to the phone's storage
    loading: null,
    category,
    sizes: new Set(allChartSizes(category)),   // size labels, or size names on a chart
    chart: { kind: 'top', size: '', value: '', custom: '' },   // what was typed for a size chart
    sizeScale: 100,         // percent, for the size box of this item only
    moved: emptyMoved(),    // top-left of a dragged block, as a fraction of the image
    price: '',
    full: '',
    code: '',
    promo: null,            // CCOO / CPS / JASPAL: percent off the full price typed in "price"
    count: 1,               // CCOO / CPS / JASPAL clothes: pieces in the photo
    price2: '',             // full price of the second piece
    pieces: [newPiece(), newPiece()],
    extras: [],             // added text and pictures
    file: null,             // finished JPEG, built in the background
    rev: 0,                 // bumped on every change so a slow build can tell it is out of date
  });

  const state = {
    screen: 'screenBrand',
    brand: null,
    lastCategory: null,     // used for the next item
    items: [],              // everything kept on this phone, oldest first
    index: -1,
    adding: true,           // the next photo starts a new item instead of replacing this one
    prefs: { scale: 100, box: 'red', text: 'white', subText: 'white', promo: 50 },
    blocks: {},             // where each block is drawn, in canvas pixels
    drag: null,
    pinch: null,            // two fingers resizing a text, picture or box
    selected: null,         // id of the added text or picture with the × on it
    framing: null,          // id of the added picture being adjusted inside its shape
  };

  const item = () => state.items[state.index] || null;

  // Preferences are a convenience only; the app works the same without storage.
  function loadPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY));
      if (saved) Object.assign(state.prefs, saved);
      if (state.prefs.size) state.prefs.scale = OLD_SCALES[state.prefs.size] || 100;
      delete state.prefs.size;
    } catch (e) { /* use defaults */ }
  }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs)); } catch (e) { /* ignore */ }
  }

  function setStatus(text, warn) {
    statusEl.textContent = text || '';
    statusEl.hidden = !text;
    statusEl.classList.toggle('warn', !!warn);
  }

  // --- PUMA stock files: which sizes each product code has in stock ---
  // Kept in localStorage, so they stay when the app is swiped away (unlike unsent work).

  const STOCK_KEY = 'tag-stock-v1';
  const STOCK_SLOTS = { ftw: 'FTW', app: 'APP' };
  let stockFiles = {};      // { ftw: { name, count, stock: { sku: [sizes] } }, app: ... }

  function loadStockFiles() {
    try { stockFiles = JSON.parse(localStorage.getItem(STOCK_KEY)) || {}; } catch (e) { stockFiles = {}; }
  }
  function saveStockFiles() {
    try { localStorage.setItem(STOCK_KEY, JSON.stringify(stockFiles)); return true; } catch (e) { return false; }
  }

  function stockSlot(it) {
    if (!it || it.brandId !== 'puma' || !it.category) return null;
    if (it.category.id === 'clothes') return 'app';
    if (it.category.id === 'sneakers' || it.category.id === 'sandals') return 'ftw';
    return null;
  }

  function paintStockFiles() {
    $('stockPanel').hidden = !state.brand || state.brand.id !== 'puma';
    Object.keys(STOCK_SLOTS).forEach((slot) => {
      const file = stockFiles[slot];
      $(`${slot}Info`).textContent = file ? `${file.name} · ${file.count} รหัส` : 'ยังไม่ได้ใส่ไฟล์';
      $(`${slot}Btn`).textContent = file ? 'เปลี่ยนไฟล์' : 'เพิ่มไฟล์';
    });
  }

  async function onStockFile(slot, file) {
    if (!file) return;
    const name = STOCK_SLOTS[slot];
    setStatus(`กำลังอ่านไฟล์ ${name}…`);
    let result;
    try {
      result = await Stock.readStockPdf(file);
    } catch (e) {
      setStatus(`อ่านไฟล์ ${name} ไม่ได้ ต้องเป็นไฟล์ PDF รายงานสต็อกของ PUMA`, true);
      return;
    }
    const count = Object.keys(result.stock).length;
    if (result.division && result.division !== name && STOCK_SLOTS[result.division.toLowerCase()]) {
      setStatus(`ไฟล์นี้เป็นไฟล์ ${result.division} ไม่ใช่ ${name} ให้ใส่ในช่อง ${result.division}`, true);
      return;
    }
    if (!count) {
      setStatus(`ไม่พบรหัสสินค้าในไฟล์นี้ ต้องเป็นไฟล์ PDF รายงานสต็อกของ PUMA`, true);
      return;
    }
    stockFiles[slot] = { name: file.name, count, stock: result.stock };
    const kept = saveStockFiles();
    paintStockFiles();
    if (kept) setStatus(`ใส่ไฟล์ ${name} แล้ว พบ ${count} รหัส`);
    else setStatus(`ใส่ไฟล์ ${name} แล้ว (${count} รหัส) แต่เก็บลงเครื่องไม่ได้ ปิดแอปแล้วต้องใส่ใหม่`, true);
  }

  const ukOf = (label) => {
    const m = label.match(/^UK\s*([\d.]+)/i);
    return m ? Number(m[1]) : NaN;
  };
  const bySize = (a, b) => (Number(a) - Number(b)) || a.localeCompare(b);

  // What the stock file says about the typed code, or null when there is nothing to say.
  function stockMatch(it) {
    const slot = stockSlot(it);
    const key = Stock.skuKey(it.code);
    if (!slot || key.length < 8) return null;
    const name = STOCK_SLOTS[slot];
    const file = stockFiles[slot];
    if (!file) return { text: `ยังไม่ได้ใส่ไฟล์ ${name} ใส่ได้ที่หน้าถ่ายรูป` };
    const found = file.stock[key];
    if (!found) return { text: `ไม่พบรหัส ${key} ในไฟล์ ${name}` };
    const keys = [];
    const missing = [];
    found.forEach((size) => {
      const match = slot === 'ftw'
        ? it.category.sizes.find((label) => ukOf(label) === Number(size))
        : it.category.sizeChart.names.find((n) => n === chartName(size));
      if (!match) missing.push(size);
      else if (!keys.includes(match)) keys.push(match);
    });
    return { key, keys, missing: missing.sort(bySize), all: [...found].sort(bySize), name, slot };
  }

  function stockText(it, m) {
    if (m.text) return m.text;
    if (isCustom(it)) return `ไฟล์ ${m.name} มีไซส์ ${m.all.join(', ')} (ไซส์พิเศษต้องพิมพ์เอง)`;
    let text = `พบรหัสในไฟล์ ${m.name} เลือกไซส์ที่มี ${m.keys.length} ไซส์ให้แล้ว`;
    if (m.missing.length) text += ` · ไซส์ที่ไม่มีในตาราง: ${m.missing.join(', ')}`;
    if (m.slot === 'app' && m.keys.length && !sizeRows(it).length) text += ' · กรอกไซส์และอก/เอวด้านล่างเพื่อให้ไซส์ขึ้นบนรูป';
    return text;
  }

  function paintCodeHint(it, m) {
    const hint = $('codeHint');
    hint.hidden = !m;
    if (!m) return;
    hint.textContent = stockText(it, m);
    hint.classList.toggle('found', !!m.keys);
  }

  // Picks the sizes from the file once per code, so later taps on sizes are not undone while typing.
  function applyStock(it) {
    const m = stockMatch(it);
    if (m && m.keys && !isCustom(it) && it.stockKey !== m.key) {
      it.sizes = new Set(m.keys);
      it.stockKey = m.key;
      if (it.category.sizeChart) buildSizeButtons();
      else paintSizes();
    }
    if (!m || !m.keys) it.stockKey = null;
    paintCodeHint(it, m);
  }

  // --- Keeping items on the phone ---

  const withoutImage = ({ img, url, photo, loading, ...kept }) => kept;

  const toRecord = (it) => ({
    id: it.id,
    brandId: it.brandId,
    categoryId: it.category ? it.category.id : null,
    sizes: [...it.sizes],
    chart: it.chart,
    sizeScale: it.sizeScale,
    moved: it.moved,
    price: it.price,
    full: it.full,
    code: it.code,
    promo: it.promo,
    count: it.count,
    price2: it.price2,
    pieces: it.pieces,
    extras: it.extras.map(withoutImage),
  });

  const upgradeExtra = (extra) => {
    if (extra.kind !== 'text' || !extra.size) return extra;
    const { size, ...kept } = extra;
    return { ...kept, px: OLD_TEXT_PX[size] };
  };

  function fromRecord(record) {
    const brand = Catalog.BRANDS.find((b) => b.id === record.brandId);
    const category = brand && brand.categories
      ? brand.categories.find((c) => c.id === record.categoryId) || null
      : null;
    const it = newItem(record.id, record.brandId, category);
    const { sizes, chart, sizeScale = 100, moved, price, full, code, extras = [] } = record;
    Object.assign(it, { sizes: new Set(sizes), sizeScale, moved, price, full, code, extras: extras.map(upgradeExtra) });
    if (record.pieces) Object.assign(it, { promo: record.promo, count: record.count, price2: record.price2, pieces: record.pieces });
    if (chart) Object.assign(it.chart, chart);
    if (Array.isArray(it.chart.custom)) it.chart.custom = it.chart.custom.filter(Boolean).join('\n');   // was one row each
    // Clothes saved when the only choice was the fixed list S เอว 28 to 2XL เอว 36.
    else if (category && category.sizeChart) {
      Object.assign(it.chart, { kind: 'bottom', size: 'S', value: '28' });
      it.sizes = new Set(sizes.map((label) => label.split(' ')[0]));
    }
    return it;
  }

  function saveFailed() {
    setStatus('บันทึกลงเครื่องไม่สำเร็จ พื้นที่อาจเต็ม ส่งงานที่ค้างเข้า LINE เพื่อคืนพื้นที่', true);
  }

  const unsaved = new Set();
  let saveTimer = null;

  function queueSave(it) {
    unsaved.add(it);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSaves, SAVE_DELAY);
  }

  function flushSaves() {
    clearTimeout(saveTimer);
    if (!unsaved.size) return;
    const records = [...unsaved].map(toRecord);
    unsaved.clear();
    Store.saveItems(records).catch(saveFailed);
  }

  async function keepPhoto(it, blob) {
    it.photo = blob;
    try {
      await Store.savePhoto(it.id, blob);
      if (it.photo === blob) it.photo = null;
    } catch (e) {
      saveFailed();
    }
  }

  function saveSession() {
    try { localStorage.setItem(SESSION_KEY, String(item().id)); } catch (e) { /* ignore */ }
  }

  function savedSession() {
    try { return Number(localStorage.getItem(SESSION_KEY)); } catch (e) { return 0; }
  }

  function dropItem(it) {
    unsaved.delete(it);
    if (it.url) URL.revokeObjectURL(it.url);
    it.extras.forEach(forgetExtra);
    Store.removeItem(it.id).catch(saveFailed);
  }

  function forgetExtra(extra) {
    if (extra.kind !== 'image') return;
    releaseImage(extra);
    Store.removePhoto(extra.id).catch(saveFailed);
  }

  let lastId = 0;
  function nextId() {
    lastId = Math.max(Date.now(), lastId + 1);
    return lastId;
  }

  const addedPictures = (it) => it.extras.filter((extra) => extra.kind === 'image');

  // Photos are read from storage only when needed, so a long list stays light.
  // An item and each of its added pictures hold their photo the same way.
  function ensureImage(it) {
    if (it.img) return Promise.resolve();
    if (!it.loading) {
      it.loading = (async () => {
        const blob = it.photo || await Store.loadPhoto(it.id);
        const { img, url } = await loadImage(blob);
        Object.assign(it, { img, url });
      })().finally(() => { it.loading = null; });
    }
    return it.loading;
  }

  function releaseImage(it) {
    if (!it.url) return;
    URL.revokeObjectURL(it.url);
    Object.assign(it, { img: null, url: null });
  }

  const ensureAllImages = (it) => Promise.all([ensureImage(it), ...addedPictures(it).map(ensureImage)]);

  function releaseAllImages(it) {
    releaseImage(it);
    addedPictures(it).forEach(releaseImage);
  }

  function releaseOthers() {
    state.items.forEach((it) => { if (it !== item() && it !== building) releaseAllImages(it); });
  }

  // --- Screens ---

  // Loads a new version of the app once nothing is being typed or photographed.
  function reloadIfIdle() {
    const idle = (state.screen === 'screenBrand' || state.screen === 'screenCategory') && $('camera').hidden;
    if (state.updateReady && idle) location.reload();
  }

  function show(screen) {
    state.screen = screen;
    document.body.dataset.screen = screen;   // the brand screen fits the phone without scrolling
    SCREENS.forEach((id) => { $(id).hidden = id !== screen; });
    const onForm = screen === 'screenForm';
    $('backBtn').hidden = screen === 'screenBrand';
    $('nextBtn').hidden = !onForm;
    $('sendBar').hidden = !onForm;
    $('title').textContent = state.brand && screen !== 'screenBrand' ? state.brand.name : 'ติดราคา';
    $('title').classList.toggle('long', $('title').textContent.length > 12);
    [...$('steps').children].forEach((bar, i) => bar.classList.toggle('on', i <= SCREENS.indexOf(screen)));
    setStatus('');
    reloadIfIdle();
    if (screen === 'screenPhoto') {
      paintStockFiles();
      const category = state.adding || !item() ? state.lastCategory : item().category;
      $('photoTitle').textContent = category ? `ถ่ายรูป${category.name}` : 'ถ่ายรูปสินค้า';
    }
    scrollTo(0, 0);
  }

  function goBack() {
    // Backing out of a new item returns to the last one made.
    if (state.screen === 'screenCategory' && state.adding && item()) {
      state.adding = false;
      openForm();
      return;
    }
    const i = SCREENS.indexOf(state.screen);
    if (i > 0) show(SCREENS[i - 1]);
  }

  function buildBrands() {
    Catalog.BRANDS.forEach((brand) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `brand brand-${brand.id}`;
      btn.disabled = !brand.categories;
      btn.innerHTML = '<b></b><small></small>';
      if (brand.logo) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('class', 'brand-logo');
        svg.setAttribute('aria-hidden', 'true');
        const path = svg.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
        path.setAttribute('d', brand.logo);
        btn.prepend(svg);
      }
      btn.querySelector('b').textContent = brand.name;
      btn.querySelector('small').textContent = brand.categories ? 'เริ่มทำรูป ›' : 'เร็ว ๆ นี้';
      btn.addEventListener('click', () => chooseBrand(brand));
      $('brandGrid').appendChild(btn);
    });
  }

  function chooseBrand(brand) {
    state.brand = brand;
    state.lastCategory = null;
    state.adding = true;
    // A photo that never got a category has nothing worth keeping.
    state.items.filter((it) => !it.category).forEach(dropItem);
    state.items = state.items.filter((it) => it.category);
    state.index = state.items.length - 1;
    buildCategories(brand);
    show('screenCategory');
  }

  function buildCategories(brand) {
    $('categoryGrid').textContent = '';
    $('promoRow').textContent = '';
    $('promoRow').hidden = !brand.promos;
    if (brand.promos) {
      if (!brand.promos.includes(state.prefs.promo)) state.prefs.promo = brand.promos[0];
      $('promoRow').appendChild(optionRow('โปร', brand.promos.map((p) => [p, `${p}%`]), state.prefs.promo, (p) => {
        state.prefs.promo = p;
        savePrefs();
      }));
    }
    brand.categories.forEach((category) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.appendChild(make('span', 'cat-icon', category.icon)).setAttribute('aria-hidden', 'true');
      btn.appendChild(make('span', '', category.name));
      btn.addEventListener('click', () => chooseCategory(category));
      $('categoryGrid').appendChild(btn);
    });
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
      img.src = url;
    });
  }

  async function encodePhoto(surface, quality) {
    const blob = await new Promise((resolve) => { surface.toBlob(resolve, 'image/jpeg', quality); });
    if (!blob) throw new Error('encode failed');
    return { ...await loadImage(blob), blob };
  }

  // The product photo is fixed here: the middle square at 1080 × 1080, changed only by a new photo.
  async function squarePhoto(file) {
    const { img, url } = await loadImage(file);
    const { naturalWidth: w, naturalHeight: h } = img;
    const side = Math.min(w, h);
    const square = document.createElement('canvas');
    square.width = OUTPUT;
    square.height = OUTPUT;
    const c = square.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, OUTPUT, OUTPUT);
    URL.revokeObjectURL(url);
    return encodePhoto(square, 0.95);
  }

  // Added pictures keep some spare pixels for their zoom and framing.
  async function shrinkPhoto(file) {
    const loaded = await loadImage(file);
    const { img, url } = loaded;
    const scale = PHOTO_EDGE / Math.min(img.naturalWidth, img.naturalHeight);
    if (scale >= 1) return { ...loaded, blob: file };
    const small = document.createElement('canvas');
    small.width = Math.round(img.naturalWidth * scale);
    small.height = Math.round(img.naturalHeight * scale);
    small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);
    URL.revokeObjectURL(url);
    return encodePhoto(small, 0.9);
  }

  function addItem({ img, url, blob }) {
    const it = newItem(nextId(), state.brand.id, state.lastCategory);
    if (item()) {
      it.chart.kind = item().chart.kind;
      it.chart.step = item().chart.step;
      it.chart.set = item().chart.set;
      it.sizeScale = item().sizeScale;
      it.count = item().count;
    }
    if (state.brand.promos) it.promo = state.prefs.promo;
    Object.assign(it, { img, url });
    state.items.push(it);
    state.index = state.items.length - 1;
    keepPhoto(it, blob);
    queueSave(it);
  }

  function replacePhoto({ img, url, blob }) {
    const it = item();
    releaseImage(it);
    Object.assign(it, { img, url });
    keepPhoto(it, blob);
    changed();
  }

  async function onProduct(file) {
    if (!file) return;
    setStatus('กำลังจัดรูปเป็น 1080 × 1080…');
    try {
      const photo = await squarePhoto(file);
      if (state.adding || !item()) addItem(photo);
      else replacePhoto(photo);
      state.adding = false;
      if (item().category) openForm();
      else show('screenCategory');
    } catch (e) {
      setStatus('เปิดรูปสินค้าไม่ได้ ลองถ่ายใหม่อีกครั้ง', true);
    }
  }

  // A new photo for this item. Its price, code and sizes stay as they are.
  async function onRetake(file) {
    if (!file) return;
    setStatus('กำลังจัดรูปเป็น 1080 × 1080…');
    try {
      replacePhoto(await squarePhoto(file));
      openForm();
    } catch (e) {
      setStatus('เปิดรูปสินค้าไม่ได้ ลองถ่ายใหม่อีกครั้ง', true);
    }
  }

  // The category comes before the photo: a new item takes it when its photo is taken.
  function chooseCategory(category) {
    state.lastCategory = category;
    if (state.adding || !item()) {
      show('screenPhoto');
      return;
    }
    const it = item();
    if (state.brand.promos && it.promo !== state.prefs.promo) {
      it.promo = state.prefs.promo;
      changed();
    }
    if (category !== it.category) {
      it.category = category;
      it.sizes = new Set(allChartSizes(category));
      it.moved.sizes = null;
      it.brandId = state.brand.id;
      changed();
    }
    state.lastCategory = category;
    openForm();
  }

  function openForm() {
    const it = item();
    paintSaleForm(it);
    priceInput.value = it.price;
    fullInput.value = it.full;
    codeInput.value = it.code;
    state.drag = null;
    state.framing = null;
    state.selected = null;
    buildSizes();
    buildExtras();
    paintCodeHint(it, stockMatch(it));
    show('screenForm');
    renderNav();
    saveSession();
    updateSendBar();
    scheduleBuild();
    paintWhenReady(it);
  }

  async function paintWhenReady(it) {
    if (!it.img) ctx.clearRect(0, 0, OUTPUT, OUTPUT);
    render();
    try {
      await ensureAllImages(it);
    } catch (e) {
      if (it !== item()) return;
      setStatus('เปิดรูปบางรูปของชิ้นนี้ไม่ได้ แตะ “ถ่ายรูปใหม่” หรือลบภาพเพิ่มเติมแล้วใส่ใหม่', true);
      render();
      return;
    }
    if (it !== item()) return;
    render();
    releaseOthers();
  }

  function deleteAll() {
    state.items.forEach(dropItem);
    state.items = [];
    state.index = -1;
    state.adding = true;
    show(state.lastCategory ? 'screenPhoto' : 'screenCategory');
  }

  function goToItem(step) {
    const target = state.index + step;
    if (target < 0 || target >= state.items.length) return;
    state.index = target;
    openForm();
  }

  function renderNav() {
    const count = state.items.length;
    $('itemNav').hidden = count < 2;
    $('earlierBtn').disabled = state.index === 0;
    $('laterBtn').disabled = state.index === count - 1;
    $('itemLabel').textContent = `ชิ้นที่ ${state.index + 1}/${count}`;
  }

  function invalidate(it) {
    it.file = null;
    it.rev += 1;
  }

  function changed() {
    const it = item();
    invalidate(it);
    queueSave(it);
    renderNav();
    updateSendBar();
    scheduleBuild();
  }

  // S, xl or XXL become the names used on the chart.
  function chartName(raw) {
    const text = raw.trim().toUpperCase();
    const repeated = text.match(/^(X{2,4})(S|L)$/);
    return repeated ? `${repeated[1].length}X${repeated[2]}` : text;
  }

  // PUMA tops can go up 4 per size instead of 2.
  const canPickStep = (it) => it.brandId === 'puma' && it.chart.kind === 'top';
  const chartStep = (it) => (canPickStep(it) && it.chart.step === 4 ? 4 : it.category.sizeChart.step);

  function chartRows(it) {
    const { names, kinds } = it.category.sizeChart;
    const step = chartStep(it);
    const base = Number(it.chart.value);
    const start = names.indexOf(chartName(it.chart.size));
    if (start < 0 || !it.chart.value.trim() || !Number.isFinite(base)) return [];
    const { word } = kinds[it.chart.kind];
    return names
      .map((name, i) => ({ key: name, measure: base + (i - start) * step }))
      .filter((row) => row.measure > 0)
      .map(({ key, measure }) => ({ key, label: `${key} ${word} ${measure}` }));
  }

  // key is what a selection remembers, so a chart keeps it when its numbers change.
  function sizeRows(it) {
    if (isCustom(it)) return [];
    if (it.category.sizeChart) return chartRows(it);
    return sizeList(it).map((label) => ({ key: label, label }));
  }

  // A category with sizeSets (NIKE sneakers: men / women) uses the set picked in it.chart.set.
  const sizeSet = (it) => {
    const sets = it.category.sizeSets;
    return sets ? sets.find((s) => s.id === it.chart.set) || sets[0] : null;
  };
  const sizeList = (it) => (sizeSet(it) ? sizeSet(it).sizes : it.category.sizes);

  const isCustom = (it) => !!it.category.sizeChart && it.chart.kind === 'custom';

  const chosenSizes = (it) => sizeRows(it).filter(({ key }) => it.sizes.has(key)).map(({ label }) => label);

  function chartHint(it) {
    const { names, kinds } = it.category.sizeChart;
    const { size, value, kind } = it.chart;
    if (size.trim() && !names.includes(chartName(size))) return `ไซส์ต้องอยู่ระหว่าง ${names[0]} ถึง ${names[names.length - 1]}`;
    if (value.trim() && !Number.isFinite(Number(value))) return `${kinds[kind].word}ต้องเป็นตัวเลข`;
    if (!sizeRows(it).length) return `กรอกไซส์และ${kinds[kind].word} แล้วไซส์ที่เหลือจะขึ้นมาเอง`;
    return 'แตะไซส์ที่ไม่มีเพื่อเอาออก';
  }

  function buildCustomSizes(box, it) {
    const wrap = box.appendChild(make('label', 'custom-size'));
    const area = wrap.appendChild(make('textarea'));
    Object.assign(area, { value: it.chart.custom, placeholder: 'พิมพ์ไซส์ได้หลายบรรทัด', maxLength: CUSTOM_SIZE_CHARS, rows: 4 });
    area.setAttribute('aria-label', 'ไซส์พิเศษ');
    const grow = () => {
      area.style.height = 'auto';
      area.style.height = `${area.scrollHeight + 2}px`;
    };
    area.addEventListener('input', () => {
      it.chart.custom = area.value;
      grow();
      sizesChanged();
    });
    box.appendChild(make('p', 'chart-hint', 'แตะขึ้นบรรทัดใหม่เพื่อแยกแถว ถ้าข้อความยาวเกินรูป แอปจะตัดบรรทัดและย่อตัวอักษรให้เอง'));
    requestAnimationFrame(grow);    // needs the panel on screen to measure
  }

  function buildChart() {
    const box = $('chartForm');
    box.textContent = '';
    const it = item();
    const chart = it.category.sizeChart;
    if (it.category.sale === 'clothes') {
      buildSaleClothes(box, it);
      return;
    }
    if (it.category.sizeSets) {
      box.appendChild(optionRow('ไซส์', it.category.sizeSets.map((s) => [s.id, s.name]), sizeSet(it).id, (id) => {
        if (id === sizeSet(it).id) return;
        it.chart.set = id;
        it.sizes.clear();   // the other list has different labels
        sizesChanged();
        buildSizeButtons();
      }));
    }
    if (!chart) return;
    box.appendChild(optionRow('ประเภท', Object.entries(chart.kinds).map(([id, kind]) => [id, kind.name]), it.chart.kind, (kind) => {
      it.chart.kind = kind;
      sizesChanged();
      buildSizes();
    }));
    if (isCustom(it)) {
      buildCustomSizes(box, it);
      return;
    }
    const fields = box.appendChild(make('div', 'chart-fields'));
    const hint = make('p', 'chart-hint', chartHint(it));
    // Shown once a size and measurement are typed.
    const stepRow = canPickStep(it)
      ? optionRow('เพิ่มทีละ', [[2, '+2'], [4, '+4']], chartStep(it), (step) => {
        it.chart.step = step;
        sizesChanged();
        buildSizeButtons();
      })
      : null;
    const showStep = () => { if (stepRow) stepRow.hidden = !chartRows(it).length; };
    const field = (label, key, attrs) => {
      const wrap = fields.appendChild(make('label', 'field'));
      wrap.appendChild(make('span', '', label));
      const input = wrap.appendChild(make('input'));
      Object.assign(input, { value: it.chart[key], autocomplete: 'off', ...attrs });
      input.addEventListener('input', () => {
        it.chart[key] = input.value;
        hint.textContent = chartHint(it);
        showStep();
        sizesChanged();
        buildSizeButtons();
      });
    };
    field('ไซส์', 'size', { placeholder: 'เช่น S', autocapitalize: 'characters', spellcheck: false });
    field(chart.kinds[it.chart.kind].word, 'value', { placeholder: 'เช่น 30', inputMode: 'decimal' });
    if (stepRow) box.appendChild(stepRow);
    showStep();
    box.appendChild(hint);
  }

  function buildSizeButtons() {
    $('sizeGrid').textContent = '';
    sizeRows(item()).forEach(({ key, label }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.dataset.key = key;
      btn.addEventListener('click', () => {
        const chosen = item().sizes;
        if (chosen.has(key)) chosen.delete(key);
        else chosen.add(key);
        sizesChanged();
      });
      $('sizeGrid').appendChild(btn);
    });
    paintSizes();
  }

  function buildSizes() {
    const { category } = item();
    $('sizePanel').hidden = !category.sizeChart && !category.sizes.length && category.sale !== 'clothes';
    $('sizeBulk').hidden = isCustom(item()) || category.sale === 'clothes';
    buildChart();
    buildSizeButtons();
    $('sizeScaleRow').textContent = '';
    $('sizeScaleRow').appendChild(sliderRow('ขนาดกล่องไซส์', 40, 150, item().sizeScale, (percent) => {
      item().sizeScale = percent;
      sizesChanged();
    }));
  }

  function paintSizes() {
    $('sizeGrid').querySelectorAll('button').forEach((btn) => {
      const on = item().sizes.has(btn.dataset.key);
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on);
    });
  }

  function sizesChanged() {
    changed();
    paintSizes();
    render();
  }

  // --- Added text and pictures ---

  const startPoint = (i) => ({ x: 0.5, y: 0.35 + (i % 4) * 0.1 });

  function extrasChanged() {
    changed();
    render();
  }

  function removeExtra(extra) {
    const it = item();
    it.extras = it.extras.filter((one) => one !== extra);
    forgetExtra(extra);
    if (state.framing === extra.id) state.framing = null;
    if (state.selected === extra.id) state.selected = null;
    extrasChanged();
    buildExtras();
  }

  // sale: CCOO / CPS / JASPAL product text, typed as a full price and drawn like "290-50%=145".
  function newText(sale) {
    const it = item();
    const extra = sale === true
      ? { kind: 'text', sale: true, id: nextId(), at: startPoint(it.extras.length), text: '', color: 'white', fill: 'red', px: 58 }
      : { kind: 'text', id: nextId(), at: startPoint(it.extras.length), text: '', color: 'white', fill: 'black', px: TEXT_PX };
    it.extras.push(extra);
    return extra;
  }

  function addText(sale) {
    const it = item();
    it.extras.push(sale === true
      ? { kind: 'text', sale: true, id: nextId(), at: startPoint(it.extras.length), text: '', color: 'white', fill: 'red', px: 58 }
      : { kind: 'text', id: nextId(), at: startPoint(it.extras.length), text: '', color: 'white', fill: 'black', px: TEXT_PX });
    extrasChanged();
    buildExtras();
    const inputs = $('textList').querySelectorAll('input');
    inputs[inputs.length - 1].focus();
  }

  async function onExtraPhoto(file) {
    if (!file) return;
    try {
      const { img, url, blob } = await shrinkPhoto(file);
      const it = item();
      const extra = {
        kind: 'image', id: nextId(), at: startPoint(it.extras.length),
        shape: 'circle', size: 0.3, zoom: 1, crop: { x: 0.5, y: 0.5 },
        img, url, photo: null, loading: null,
      };
      it.extras.push(extra);
      keepPhoto(extra, blob);
      state.selected = extra.id;
      extrasChanged();
      buildExtras();
    } catch (e) {
      setStatus('เปิดภาพนี้ไม่ได้ ลองเลือกภาพอื่น', true);
    }
  }

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function optionRow(label, options, current, pick) {
    const row = make('div', 'opt');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    row.appendChild(make('span', '', label));
    const seg = row.appendChild(make('div', 'seg'));
    const buttons = options.map(([value, name]) => {
      const btn = seg.appendChild(make('button', '', name));
      btn.type = 'button';
      btn.addEventListener('click', () => {
        pick(value);
        paint(value);
      });
      return [value, btn];
    });
    function paint(chosen) {
      buttons.forEach(([value, btn]) => {
        btn.classList.toggle('on', value === chosen);
        btn.setAttribute('aria-pressed', value === chosen);
      });
    }
    paint(current);
    return row;
  }

  function sliderRow(label, min, max, value, onInput) {
    const row = make('label', 'opt');
    row.appendChild(make('span', '', label));
    const input = row.appendChild(make('input'));
    Object.assign(input, { type: 'range', min, max, value });
    const shown = row.appendChild(make('output', '', String(Math.round(value))));
    input.addEventListener('input', () => {
      shown.textContent = input.value;
      onInput(Number(input.value));
    });
    return row;
  }

  function removeButton(text, extra) {
    const btn = make('button', 'link danger', text);
    btn.type = 'button';
    btn.addEventListener('click', () => removeExtra(extra));
    return btn;
  }

  function textCard(extra) {
    const card = make('div', 'extra-card');
    const field = card.appendChild(make('label', 'field'));
    field.appendChild(make('span', '', extra.sale ? 'ราคาเต็มของสินค้าชิ้นนี้' : 'ข้อความ'));
    const input = field.appendChild(make('input'));
    Object.assign(input, extra.sale
      ? { value: extra.text, placeholder: 'เช่น 290', maxLength: 12, autocomplete: 'off', inputMode: 'decimal' }
      : { value: extra.text, placeholder: 'พิมพ์ข้อความ', maxLength: 80, autocomplete: 'off' });
    input.addEventListener('input', () => {
      extra.text = input.value;
      extrasChanged();
    });
    const set = (key) => (value) => {
      extra[key] = value;
      extrasChanged();
    };
    if (extra.sale) {
      card.appendChild(make('p', 'chart-hint', 'ขนาด ฟอนต์ และสี เหมือนกล่องราคาหลัก ปรับได้ที่ ปรับสีและขนาด'));
      card.appendChild(make('div', 'extra-actions')).appendChild(removeButton('ลบข้อความนี้', extra));
      return card;
    }
    const colors = Object.entries(COLOR_NAMES);
    card.appendChild(optionRow('สีตัวหนังสือ', colors, extra.color, set('color')));
    card.appendChild(optionRow('พื้นหลัง', [['none', 'ไม่มี'], ...colors], extra.fill, set('fill')));
    card.appendChild(sliderRow('ขนาด', 16, 200, extra.px, set('px')));
    const actions = card.appendChild(make('div', 'extra-actions'));
    actions.appendChild(removeButton('ลบข้อความนี้', extra));
    return card;
  }

  function imageCard(extra) {
    const card = make('div', 'extra-card');
    card.appendChild(optionRow('รูปทรง', SHAPES, extra.shape, (shape) => {
      extra.shape = shape;
      extrasChanged();
    }));
    card.appendChild(sliderRow('ขนาดกรอบ', 15, 80, extra.size * 100, (percent) => {
      extra.size = percent / 100;
      extrasChanged();
    }));
    card.appendChild(sliderRow('ซูมภาพ', 100, 400, extra.zoom * 100, (percent) => {
      extra.zoom = percent / 100;
      extrasChanged();
    }));
    const framing = state.framing === extra.id;
    const actions = card.appendChild(make('div', 'extra-actions'));
    const frameBtn = actions.appendChild(make('button', 'link', framing ? 'จัดภาพเสร็จแล้ว' : 'จัดภาพในกรอบ'));
    frameBtn.type = 'button';
    frameBtn.addEventListener('click', () => {
      state.framing = framing ? null : extra.id;
      buildExtras();
      render();
    });
    actions.appendChild(removeButton('ลบภาพนี้', extra));
    if (framing) card.appendChild(make('p', 'extra-tip', 'ลากบนรูปเพื่อเลือกส่วนที่จะโชว์ ถ้าภาพไม่ขยับ ให้ซูมภาพเพิ่มก่อน'));
    return card;
  }

  function buildExtras() {
    $('textList').textContent = '';
    $('imageList').textContent = '';
    item().extras.forEach((extra) => {
      if (extra.kind === 'text') $('textList').appendChild(textCard(extra));
      else $('imageList').appendChild(imageCard(extra));
    });
  }

  // --- CCOO / CPS / JASPAL: full price minus the promotion ---

  const isSale = (it) => !!(it && it.category && it.category.sale);
  const plainNumber = (raw) => String(raw).trim().replace(/,/g, '');

  // 695 at 50% is 348: halves round up, as on the shop's signs.
  function salePrice(raw, promo) {
    const full = plainNumber(raw);
    if (!full) return null;
    if (!/^\d+(\.\d+)?$/.test(full)) return { text: full, sale: full, full };
    const sale = Math.round((Number(full) * (100 - promo)) / 100);
    return { text: `${full}-${promo}%=${sale}`, sale: String(sale), full };
  }

  function pieceRows(category, piece) {
    if (piece.kind !== 'top') return [];
    const { names, step } = category;
    const base = Number(piece.value);
    const start = names.indexOf(chartName(piece.size));
    if (start < 0 || !piece.value.trim() || !Number.isFinite(base)) return [];
    return names
      .map((name, i) => ({ key: name, measure: base + (i - start) * step }))
      .filter((row) => row.measure > 0);
  }

  // long: "XS อก 50" for one piece; short: "xs50" for the strip under each of two prices.
  function pieceLabels(category, piece, long) {
    if (piece.kind !== 'top') return piece.custom.split('\n').map((line) => line.trim()).filter(Boolean);
    return pieceRows(category, piece)
      .filter(({ key }) => !piece.off.includes(key))
      .map(({ key, measure }) => (long ? `${key} อก ${measure}` : `${key.toLowerCase()}${measure}`));
  }

  function paintSaleForm(it) {
    const sale = isSale(it);
    const two = sale && it.category.sale === 'clothes' && it.count === 2;
    $('priceLabel').textContent = sale ? (two ? 'ราคาเต็ม ตัวที่ 1' : 'ราคาเต็ม') : 'ราคาขาย';
    priceInput.placeholder = sale ? 'เช่น 695' : 'เช่น 1790';
    $('fullField').hidden = sale;
    $('codeField').hidden = sale;   // CCOO / CPS / JASPAL photos carry no product code
    $('addSaleTextBtn').hidden = !sale;
    $('toolPrice').hidden = !sale;
    $('price2Field').hidden = !two;
    $('price2').value = it.price2;
    const box = $('saleOpts');
    box.textContent = '';
    if (!sale) return;
    if (it.category.sale === 'clothes') {
      box.appendChild(optionRow('จำนวน', [[1, 'ถ่าย 1 ตัว'], [2, 'ถ่าย 2 ตัว']], it.count, (count) => {
        it.count = count;
        paintSaleForm(it);
        buildSizes();
        changed();
        render();
      }));
    }
  }

  function buildSaleClothes(box, it) {
    for (let i = 0; i < it.count; i++) buildPiece(box, it, it.pieces[i], it.count > 1 ? `ตัวที่ ${i + 1}` : '');
  }

  function buildPiece(box, it, piece, title) {
    const { category } = it;
    if (title) box.appendChild(make('h3', 'piece-head', title));
    box.appendChild(optionRow('ประเภท', [['top', 'เสื้อ'], ['bottom', 'กางเกง']], piece.kind, (kind) => {
      piece.kind = kind;
      sizesChanged();
      buildSizes();
    }));
    if (piece.kind !== 'top') {
      const wrap = box.appendChild(make('label', 'custom-size'));
      const area = wrap.appendChild(make('textarea'));
      Object.assign(area, { value: piece.custom, placeholder: 'พิมพ์ไซส์กางเกงเอง ทีละบรรทัด เช่น S เอว 28', maxLength: CUSTOM_SIZE_CHARS, rows: 3 });
      area.setAttribute('aria-label', `ไซส์กางเกง ${title}`.trim());
      area.addEventListener('input', () => {
        piece.custom = area.value;
        sizesChanged();
      });
      return;
    }
    const fields = box.appendChild(make('div', 'chart-fields'));
    const grid = make('div', 'size-grid piece-grid');
    const hint = make('p', 'chart-hint');
    const paintGrid = () => {
      grid.textContent = '';
      const rows = pieceRows(category, piece);
      const wrong = piece.size.trim() && !category.names.includes(chartName(piece.size));
      if (wrong) hint.textContent = `ไซส์ต้องอยู่ระหว่าง ${category.names[0]} ถึง ${category.names[category.names.length - 1]}`;
      else hint.textContent = rows.length ? 'แตะไซส์ที่ไม่มีเพื่อเอาออก' : 'กรอกไซส์และอก แล้วไซส์ที่เหลือจะขึ้นมาเอง';
      rows.forEach(({ key, measure }) => {
        const btn = grid.appendChild(make('button', '', `${key} อก ${measure}`));
        btn.type = 'button';
        const paint = () => {
          const on = !piece.off.includes(key);
          btn.classList.toggle('on', on);
          btn.setAttribute('aria-pressed', on);
        };
        btn.addEventListener('click', () => {
          piece.off = piece.off.includes(key) ? piece.off.filter((k) => k !== key) : [...piece.off, key];
          paint();
          sizesChanged();
        });
        paint();
      });
    };
    const field = (label, key, attrs) => {
      const wrap = fields.appendChild(make('label', 'field'));
      wrap.appendChild(make('span', '', label));
      const input = wrap.appendChild(make('input'));
      Object.assign(input, { value: piece[key], autocomplete: 'off', ...attrs });
      input.addEventListener('input', () => {
        piece[key] = input.value;
        paintGrid();
        sizesChanged();
      });
    };
    field('ไซส์', 'size', { placeholder: 'เช่น XS', autocapitalize: 'characters', spellcheck: false });
    field('อก', 'value', { placeholder: 'เช่น 38', inputMode: 'decimal' });
    box.appendChild(grid);
    box.appendChild(hint);
    paintGrid();
  }

  // --- Drawing ---

  function formatPrice(raw) {
    const text = String(raw).trim().replace(/,/g, '');
    if (!text) return '';
    if (/^\d+$/.test(text)) return `${text.replace(/^0+(?=\d)/, '')}.-`;
    return text;
  }

  let pen = ctx;           // surface being drawn on
  let subject = null;      // item being drawn
  let blocksOut = {};      // where its blocks landed

  function textWidth(text, weight, px) {
    pen.font = `${weight} ${px}px ${FONT}`;
    return pen.measureText(text).width;
  }

  // Where the letters really land when drawn left-aligned at x = 0. Safari misplaces
  // centred Thai on a canvas, so the boxes go by drawn pixels instead of its metrics.
  const inkCanvas = document.createElement('canvas');
  const inkCache = new Map();

  function inkOf(text, weight, px) {
    const key = `${weight}|${px}|${text}`;
    if (inkCache.has(key)) return inkCache.get(key);
    const width = OUTPUT * 2;
    const height = px * 2;
    inkCanvas.width = width;     // also clears it
    inkCanvas.height = height;
    const c = inkCanvas.getContext('2d', { willReadFrequently: true });
    c.font = `${weight} ${px}px ${FONT}`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(text, px, px);
    const { data } = c.getImageData(0, 0, width, height);
    let first = width;
    let last = -1;
    for (let i = 3, n = 0; i < data.length; i += 4, n++) {
      if (data[i] < 32) continue;
      const col = n % width;
      if (col < first) first = col;
      if (col > last) last = col;
    }
    const ink = last < 0
      ? { width: 0, center: 0 }
      : { width: last - first + 1, center: (first + last + 1) / 2 - px };
    if (inkCache.size > 3000) inkCache.clear();
    inkCache.set(key, ink);
    return ink;
  }

  function placeBlock(name, w, h, defaultX, defaultY) {
    const at = subject.moved[name];
    const x = Math.max(0, Math.min(OUTPUT - w, at ? at.x * OUTPUT : defaultX));
    const y = Math.max(0, Math.min(OUTPUT - h, at ? at.y * OUTPUT : defaultY));
    blocksOut[name] = { x, y, w, h };
    return { x, y };
  }

  function boxedText(text, weight, px, x, y, w, h, fill, ink) {
    if (fill) {
      pen.fillStyle = fill;
      pen.fillRect(x, y, w, h);
    }
    pen.fillStyle = ink;
    const room = w * 0.92;
    const natural = inkOf(text, weight, px);
    const size = natural.width > room ? Math.floor((px * room) / natural.width) : px;
    const drawn = size === px ? natural : inkOf(text, weight, size);
    pen.font = `${weight} ${size}px ${FONT}`;
    pen.textAlign = 'left';
    pen.textBaseline = 'middle';
    pen.fillText(text, x + w / 2 - drawn.center, y + h / 2);
  }

  // All measurements come from the shop's 1080px sample images; u is the size option.
  function drawPriceBlock(u, priceText, fullText) {
    const mainH = 102 * u;
    const subH = 58 * u;
    const mainPx = Math.round(62 * u);
    const subPx = Math.round(30 * u);
    const widest = Math.max(
      280 * u,
      priceText ? inkOf(priceText, 800, mainPx).width + 48 * u : 0,
      fullText ? inkOf(fullText, 700, subPx).width + 48 * u : 0
    );
    const w = Math.min(widest, OUTPUT * 0.9);
    const h = (priceText ? mainH : 0) + (fullText ? subH : 0);
    const { x, y } = placeBlock('price', w, h, 60 * u, 108 * u);
    if (priceText) boxedText(priceText, 800, mainPx, x, y, w, mainH, COLORS[state.prefs.box], COLORS[state.prefs.text]);
    if (fullText) boxedText(fullText, 700, subPx, x, y + (priceText ? mainH : 0), w, subH, '#000000', COLORS[state.prefs.subText]);
  }

  // The red sale box: product texts use the same font, height and width as the main price.
  const SALE_H = 100;
  const salePx = (u) => Math.round(58 * u);
  const saleWidth = (u, text) => Math.min(OUTPUT * 0.9, Math.max(618 * u, text ? inkOf(text, 800, salePx(u)).width + 64 * u : 0));

  // A red price box with an optional black strip of sizes under it (CCOO / CPS / JASPAL).
  function drawSaleBox(name, u, text, strip, w, defaultX) {
    if (!text && !strip) return;
    const mainH = SALE_H * u;
    const subH = 62 * u;
    const h = (text ? mainH : 0) + (strip ? subH : 0);
    const { x, y } = placeBlock(name, w, h, defaultX, 108 * u);
    if (text) boxedText(text, 800, salePx(u), x, y, w, mainH, COLORS[state.prefs.box], COLORS[state.prefs.text]);
    if (strip) boxedText(strip, 700, Math.round(34 * u), x, y + (text ? mainH : 0), w, subH, '#000000', COLORS[state.prefs.subText]);
  }

  function composeSale(it, u, sizeU) {
    const { category } = it;
    const first = salePrice(it.price, it.promo);
    if (category.sale === 'clothes' && it.count === 1) {
      // Sample 1: the price after the promotion, the full price under it, sizes bottom left.
      if (first) drawPriceBlock(u, `${first.sale}.-`, `ราคาปกติ ${first.full}`);
      const piece = it.pieces[0];
      const sizes = piece.kind === 'top'
        ? { labels: pieceLabels(category, piece, true), scale: sizeU }
        : fitCustomSizes(piece.custom, sizeU);
      if (sizes.labels.length) drawSizeList(sizes.scale, sizes.labels, category.bottom);
      return;
    }
    if (category.sale === 'clothes') {
      // Sample 2: two boxes side by side, each with its own sizes.
      const w = 480 * u;
      const second = salePrice(it.price2, it.promo);
      drawSaleBox('price', u, first ? first.text : '', pieceLabels(category, it.pieces[0], false).join(' '), w, 45 * u);
      drawSaleBox('price2', u, second ? second.text : '', pieceLabels(category, it.pieces[1], false).join(' '), w, OUTPUT - 55 * u - w);
      return;
    }
    // Sample 3: one box in the middle; shoes add their sizes under it.
    const text = first ? first.text : '';
    const strip = chosenSizes(it).join(' ');
    const w = saleWidth(u, text);
    drawSaleBox('price', u, text, strip, w, (OUTPUT - w) / 2);
  }

  function drawCodeBlock(u, code) {
    const px = Math.round(24 * u);
    const h = 50 * u;
    const w = Math.min(Math.max(147 * u, inkOf(code, 700, px).width + 32 * u), OUTPUT * 0.9);
    const { x, y } = placeBlock('code', w, h, OUTPUT - w - 53 * u, OUTPUT - h - 48 * u);
    boxedText(code, 700, px, x, y, w, h, '#000000', COLORS[state.prefs.subText]);
  }

  // Thai has no spaces between words. Older iPhones lack Segmenter and break between letters.
  const splitterFor = (granularity) => (Intl.Segmenter ? new Intl.Segmenter('th', { granularity }) : null);
  const wordSplitter = splitterFor('word');
  const letterSplitter = splitterFor('grapheme');
  const split = (splitter, text) => (splitter ? [...splitter.segment(text)].map((part) => part.segment) : [...text]);

  const wordWidth = (word) => (word.trim() ? inkOf(word, 700, WRAP_PX).width : WRAP_PX * 0.3);

  function wrapLine(line, px, room) {
    const toRoom = px / WRAP_PX;
    const parts = split(wordSplitter, line)
      .flatMap((word) => (wordWidth(word) * toRoom > room ? split(letterSplitter, word) : [word]));
    const lines = [];
    let current = '';
    let used = 0;
    parts.forEach((part) => {
      const width = wordWidth(part) * toRoom;
      if (current && used + width > room) {
        lines.push(current);
        current = '';
        used = 0;
      }
      current += part;
      used += width;
    });
    lines.push(current);
    return lines.map((text) => text.trim());
  }

  // Long lines wrap, and the whole list shrinks when it is taller than the photo.
  function fitCustomSizes(text, u) {
    const typed = text.trimEnd();
    if (!typed) return { labels: [], scale: u };
    for (let scale = u; ; scale *= 0.9) {
      const room = OUTPUT * 0.9 - LIST_PAD * scale;
      const px = Math.round(LIST_PX * scale);
      const labels = typed.split('\n').flatMap((line) => wrapLine(line, px, room));
      if (labels.length * LIST_ROW * scale <= OUTPUT * 0.9 || scale < 0.3) return { labels, scale };
    }
  }

  // Large centred rows: clothes and socks.
  function drawSizeList(u, labels, bottom) {
    const px = Math.round(LIST_PX * u);
    const row = LIST_ROW * u;
    const inks = labels.map((t) => inkOf(t, 700, px));
    const w = Math.max(...inks.map((ink) => ink.width)) + LIST_PAD * u;
    const h = labels.length * row + u;
    const { x, y } = placeBlock('sizes', w, h, 60 * u, OUTPUT - (OUTPUT - bottom) * u - h);
    pen.fillStyle = '#000000';
    pen.fillRect(x, y, w, h);
    pen.fillStyle = COLORS[state.prefs.subText];
    pen.font = `700 ${px}px ${FONT}`;
    pen.textAlign = 'left';
    pen.textBaseline = 'middle';
    labels.forEach((t, i) => pen.fillText(t, x + w / 2 - inks[i].center, y + u / 2 + row * (i + 0.5)));
  }

  // Small left-aligned rows: shoes. The first column takes the extra row.
  function drawSizeTable(u, labels, bottom) {
    const px = Math.round(24 * u);
    const row = 33 * u;
    const padY = 6.5 * u;
    const padX = 4 * u;
    const split = labels.length > TABLE_ONE_COLUMN_MAX ? Math.ceil(labels.length / 2) : labels.length;
    const columns = [labels.slice(0, split), labels.slice(split)].filter((c) => c.length);
    const widest = (c) => Math.max(...c.map((t) => textWidth(t, 700, px)));
    const widths = columns.map((c, i) => widest(c) + padX + (i === 0 && columns.length > 1 ? 32 * u : 20 * u));
    const w = widths.reduce((a, b) => a + b, 0);
    const h = columns[0].length * row + padY * 2;
    const { x, y } = placeBlock('sizes', w, h, 75 * u, OUTPUT - (OUTPUT - bottom) * u - h);
    pen.fillStyle = '#000000';
    pen.fillRect(x, y, w, h);
    if (columns.length > 1) {
      pen.fillStyle = '#333333';
      pen.fillRect(x + widths[0], y, Math.max(1, u), h);
    }
    pen.fillStyle = COLORS[state.prefs.subText];
    pen.font = `700 ${px}px ${FONT}`;
    pen.textAlign = 'left';
    pen.textBaseline = 'middle';
    columns.forEach((column, c) => {
      const left = x + (c ? widths[0] : 0) + padX;
      const top = y + padY + ((columns[0].length - column.length) * row) / 2;
      column.forEach((t, i) => pen.fillText(t, left, top + row * (i + 0.5)));
    });
  }

  function placeExtra(extra, w, h) {
    const x = Math.max(0, Math.min(OUTPUT - w, extra.at.x * OUTPUT - w / 2));
    const y = Math.max(0, Math.min(OUTPUT - h, extra.at.y * OUTPUT - h / 2));
    blocksOut.extras.push({ extra, x, y, w, h });
    return { x, y };
  }

  function drawTextExtra(extra) {
    if (extra.sale) {
      const priced = salePrice(extra.text, subject.promo);
      if (!priced) return;
      const u = state.prefs.scale / 100;
      const w = saleWidth(u, priced.text);
      const h = SALE_H * u;
      const { x, y } = placeExtra(extra, w, h);
      boxedText(priced.text, 800, salePx(u), x, y, w, h, COLORS[state.prefs.box], COLORS[state.prefs.text]);
      return;
    }
    const text = extra.text.trim();
    if (!text) return;
    const { px } = extra;
    const w = Math.min(inkOf(text, 700, px).width + px, OUTPUT * 0.9);
    const h = Math.round(px * 1.6);
    const { x, y } = placeExtra(extra, w, h);
    boxedText(text, 700, px, x, y, w, h, COLORS[extra.fill], COLORS[extra.color]);
  }

  function starPath(cx, cy, outer) {
    const inner = outer * 0.45;
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? inner : outer;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      pen.lineTo(cx + r * Math.cos(angle), cy + r * Math.sin(angle));
    }
    pen.closePath();
  }

  function heartPath(x, y, s) {
    pen.moveTo(x + s / 2, y + s);
    pen.bezierCurveTo(x - s * 0.15, y + s * 0.55, x + s * 0.02, y - s * 0.05, x + s / 2, y + s * 0.25);
    pen.bezierCurveTo(x + s * 0.98, y - s * 0.05, x + s * 1.15, y + s * 0.55, x + s / 2, y + s);
    pen.closePath();
  }

  function shapePath(shape, x, y, side) {
    const r = side / 2;
    pen.beginPath();
    if (shape === 'circle') pen.arc(x + r, y + r, r, 0, Math.PI * 2);
    else if (shape === 'star') starPath(x + r, y + r * 1.1, r);
    else if (shape === 'heart') heartPath(x, y, side);
    else pen.rect(x, y, side, side);
  }

  // Side of the square taken from an added picture, in photo pixels.
  const shownSide = (extra) => Math.min(extra.img.naturalWidth, extra.img.naturalHeight) / extra.zoom;

  function drawImageExtra(extra) {
    if (!extra.img) return;
    const side = extra.size * OUTPUT;
    const { x, y } = placeExtra(extra, side, side);
    const shown = shownSide(extra);
    pen.save();
    shapePath(extra.shape, x, y, side);
    pen.clip();
    pen.drawImage(
      extra.img,
      (extra.img.naturalWidth - shown) * extra.crop.x, (extra.img.naturalHeight - shown) * extra.crop.y, shown, shown,
      x, y, side, side
    );
    pen.restore();
    if (pen === ctx && state.framing === extra.id) {   // guide on screen only, never in the sent image
      pen.save();
      pen.strokeStyle = '#ffd400';
      pen.lineWidth = 4;
      pen.setLineDash([16, 10]);
      pen.strokeRect(x, y, side, side);
      pen.restore();
    }
  }

  function drawExtras(it) {
    blocksOut.extras = [];
    addedPictures(it).forEach(drawImageExtra);
    it.extras.filter((extra) => extra.kind === 'text').forEach(drawTextExtra);   // words stay readable
  }

  // New photos are already square; one kept from an older version is cut from its middle.
  function drawPhoto(it) {
    const { naturalWidth: w, naturalHeight: h } = it.img;
    const side = Math.min(w, h);
    pen.drawImage(it.img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, OUTPUT, OUTPUT);
  }

  function compose(it, surface, blocks) {
    pen = surface;
    subject = it;
    blocksOut = blocks;
    drawPhoto(it);
    const priceText = formatPrice(it.price);
    const full = it.full.trim().replace(/,/g, '');
    const fullText = full ? `ราคาปกติ ${full}` : '';
    const code = it.code.trim().toUpperCase();
    const u = state.prefs.scale / 100;
    const sizeU = u * (it.sizeScale / 100);
    if (isSale(it)) {
      composeSale(it, u, sizeU);
      drawExtras(it);
      return;
    }
    const sizes = isCustom(it) ? fitCustomSizes(it.chart.custom, sizeU) : { labels: chosenSizes(it), scale: sizeU };

    if (priceText || fullText) drawPriceBlock(u, priceText, fullText);
    if (sizes.labels.length) {
      const draw = it.category.layout === 'list' ? drawSizeList : drawSizeTable;
      draw(sizes.scale, sizes.labels, it.category.bottom);
    }
    if (code) drawCodeBlock(u, code);
    drawExtras(it);
  }

  function render() {
    const it = item();
    state.blocks = {};
    if (!it || !it.category || !it.img) {
      placeDelete(null);
      return;
    }
    compose(it, ctx, state.blocks);
    const chosen = (state.blocks.extras || []).find((b) => b.extra.id === state.selected);
    if (chosen) {   // on screen only, never in the sent image
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.setLineDash([14, 10]);
      ctx.strokeRect(chosen.x - 6, chosen.y - 6, chosen.w + 12, chosen.h + 12);
      ctx.restore();
    }
    placeDelete(chosen || null);
  }

  // The × sits on the top-right corner of the chosen text or picture.
  function placeDelete(b) {
    const btn = $('extraDelete');
    btn.hidden = !b;
    if (!b) return;
    const k = canvas.clientWidth / OUTPUT;
    const half = 15;
    btn.style.left = `${Math.max(0, Math.min(canvas.clientWidth - half * 2, (b.x + b.w + 6) * k - half))}px`;
    btn.style.top = `${Math.max(0, Math.min(canvas.clientHeight - half * 2, (b.y - 6) * k - half))}px`;
  }

  function select(extra) {
    state.selected = extra ? extra.id : null;
    render();
  }

  // JPEGs are built ahead of the tap: Safari only allows the share sheet straight
  // from a tap, with no slow work in between.
  const sendable = (it) => !!(it.category && formatPrice(it.price));
  let buildTimer = null;
  let building = null;     // item being built

  function scheduleBuild() {
    clearTimeout(buildTimer);
    buildTimer = setTimeout(buildNext, 120);
  }

  async function buildNext() {
    if (building) return;
    const it = state.items.find((one) => !one.file && sendable(one));
    if (!it) return;
    building = it;
    try {
      await ensureAllImages(it);
    } catch (e) {
      building = null;
      if (state.items.includes(it)) setStatus('เปิดรูปบางชิ้นไม่ได้ เลื่อนไปชิ้นนั้นแล้วถ่ายรูปใหม่ หรือลบภาพเพิ่มเติมแล้วใส่ใหม่', true);
      else buildNext();
      return;
    }
    const { rev } = it;
    compose(it, offCtx, {});
    offCanvas.toBlob((blob) => {
      building = null;
      if (!blob) {
        setStatus('เตรียมรูปไม่สำเร็จ ลองแก้ไขรูปนั้นอีกครั้ง', true);
        return;
      }
      if (it.rev === rev) it.file = blob;
      if (it !== item()) releaseAllImages(it);
      updateSendBar();
      buildNext();
    }, 'image/jpeg', 0.92);
  }

  // --- Sending ---

  const itemsToSend = () => state.items.filter(sendable);

  function updateSendBar() {
    const batch = itemsToSend();
    const ready = batch.length > 0 && batch.every((it) => it.file);
    sendBtn.disabled = !ready;
    if (!batch.length) sendBtn.textContent = 'ใส่ราคาก่อนส่ง';
    else if (!ready) sendBtn.textContent = 'กำลังเตรียมรูป…';
    else sendBtn.textContent = batch.length > 1 ? `ส่งเข้า LINE ${batch.length} รูป` : 'ส่งเข้า LINE';

    const noPrice = state.items
      .map((it, i) => (sendable(it) ? 0 : i + 1))
      .filter(Boolean);
    const note = $('sendNote');
    note.hidden = !noPrice.length || !batch.length;
    note.textContent = `ชิ้นที่ ${noPrice.join(', ')} ยังไม่มีราคา จะไม่ถูกส่งและจะถูกลบ`;
  }

  function fileFor(it) {
    const code = it.code.trim().toUpperCase().replace(/[^\w-]+/g, '_') || 'product';
    return new File([it.file], `${state.items.indexOf(it) + 1}-${code}.jpg`, { type: 'image/jpeg' });
  }

  // Sending ends the run: everything is wiped, including items without a price.
  function finishSent(message) {
    deleteAll();
    setStatus(message);
  }

  function saveFallback(files) {
    files.forEach((file, i) => setTimeout(() => {
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }, i * 400));
    finishSent(`บันทึก ${files.length} รูปแล้ว เปิด LINE แล้วส่งรูปได้เลย`);
  }

  async function send() {
    const batch = itemsToSend();
    if (!batch.length || batch.some((it) => !it.file)) return;
    const files = batch.map(fileFor);
    if (!navigator.canShare || !navigator.canShare({ files })) {
      saveFallback(files);
      return;
    }
    try {
      await navigator.share({ files });
    } catch (err) {
      if (err.name !== 'AbortError') setStatus('เปิดหน้าส่งรูปไม่ได้ ลองแตะอีกครั้ง', true);
      return;
    }
    finishSent(`ส่งแล้ว ${files.length} รูป และลบข้อมูลทั้งหมดออกจากเครื่องแล้ว`);
  }

  function nextItem() {
    state.adding = true;
    show('screenPhoto');
  }

  // --- Sliding between items ---

  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const neighbour = (step) => state.items[state.index + step];
  let sliding = false;
  let peeking = null;      // item drawn on the peek card
  let peekReady = null;

  function drawPeek(it) {
    if (peeking === it) return peekReady;
    peeking = it;
    peek.hidden = true;
    peekReady = (async () => {
      await ensureAllImages(it);
      if (peeking !== it) return;
      compose(it, peekCtx, {});
      peek.hidden = false;
    })().catch(() => { /* openForm reports a photo that cannot be opened */ });
    return peekReady;
  }

  function placeCards(x, step) {
    const slot = canvas.clientWidth + SLIDE_GAP;
    const across = Math.min(1, Math.abs(x) / slot);
    canvas.style.transform = `translateX(${x}px) scale(${1 - 0.06 * across})`;
    peek.style.transform = `translateX(${x + step * slot}px) scale(${0.94 + 0.06 * across})`;
  }

  function clearCards() {
    canvas.style.transform = '';
    peek.style.transform = '';
    peek.hidden = true;
    peeking = null;
  }

  async function glide(x, step) {
    $('stage').classList.add('gliding');
    placeCards(x, step);
    await wait(SLIDE_MS);
    $('stage').classList.remove('gliding');
  }

  async function slideTo(step, from = 0) {
    const next = neighbour(step);
    if (!next || sliding) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      clearCards();
      goToItem(step);
      return;
    }
    sliding = true;
    scrollTo({ top: 0, behavior: 'smooth' });
    await drawPeek(next);
    placeCards(from, step);
    peek.getBoundingClientRect();   // the browser has to see the start before the move
    await glide(-step * (canvas.clientWidth + SLIDE_GAP), step);
    await ensureAllImages(next).catch(() => {});
    goToItem(step);
    clearCards();
    sliding = false;
  }

  function followFinger({ travel }) {
    const step = travel < 0 ? 1 : -1;
    const next = neighbour(step);
    if (next) {
      drawPeek(next);
      placeCards(travel, step);
    } else {       // nothing further this way, so the photo only gives a little
      clearCards();
      canvas.style.transform = `translateX(${travel * 0.2}px)`;
    }
  }

  async function settleBack({ travel }) {
    sliding = true;
    await glide(0, travel < 0 ? 1 : -1);
    clearCards();
    sliding = false;
  }

  function finishSwipe(drag, commit) {
    if (!drag.travel) return;
    const step = drag.travel < 0 ? 1 : -1;
    if (commit && neighbour(step)) slideTo(step, drag.travel);
    else settleBack(drag);
  }

  // --- Wiring ---

  [['productCam', onProduct], ['productLib', onProduct], ['retakeCam', onRetake], ['retakeLib', onRetake],
    ['extraCam', onExtraPhoto], ['extraLib', onExtraPhoto]].forEach(([id, handler]) => {
    const input = $(id);
    input.addEventListener('change', () => {
      const file = input.files[0];
      input.value = '';     // lets the same photo be picked twice
      handler(file);
    });
  });

  // The camera buttons open the in-app square camera when the phone allows it.
  [['productCam', onProduct], ['retakeCam', onRetake]].forEach(([id, handler]) => {
    $(id).addEventListener('click', (e) => {
      if (!Camera.supported()) return;
      e.preventDefault();
      Camera.open(handler);
    });
  });
  Camera.init();

  [[priceInput, 'price'], [fullInput, 'full'], [codeInput, 'code'], [$('price2'), 'price2']].forEach(([input, key]) => {
    input.addEventListener('input', () => {
      item()[key] = input.value;
      if (key === 'code') applyStock(item());
      changed();
      render();
    });
  });

  [['ftwFile', 'ftw'], ['appFile', 'app']].forEach(([id, slot]) => {
    $(id).addEventListener('change', () => {
      const file = $(id).files[0];
      $(id).value = '';     // lets the same file be picked again after it changes
      onStockFile(slot, file);
    });
  });

  // --- Text editor, like LINE: the text is typed over a dark screen with colour dots under it ---

  let editing = null;   // { extra, isNew, before }

  function paintEditor() {
    const { extra } = editing;
    const input = $('teInput');
    if (extra.sale) {
      input.style.color = COLORS[state.prefs.text];
      input.style.background = COLORS[state.prefs.box];
    } else {
      input.style.color = COLORS[extra.color];
      input.style.background = extra.fill === 'none' ? 'transparent' : COLORS[extra.fill];
    }
    document.querySelectorAll('#teColors button').forEach((b) => b.classList.toggle('on', b.dataset.v === extra.color));
    document.querySelectorAll('#teFills button').forEach((b) => b.classList.toggle('on', b.dataset.v === extra.fill));
  }

  function swatches(box, key, values) {
    box.textContent = '';
    values.forEach((v) => {
      const b = box.appendChild(make('button', v === 'none' ? 'none' : ''));
      b.type = 'button';
      b.dataset.v = v;
      b.setAttribute('aria-label', v === 'none' ? 'ไม่มีพื้นหลัง' : COLOR_NAMES[v]);
      if (v !== 'none') b.style.background = COLORS[v];
      b.addEventListener('click', () => {
        editing.extra[key] = v;
        paintEditor();
        extrasChanged();
      });
    });
  }

  function openEditor(extra, isNew) {
    editing = { extra, isNew, before: { text: extra.text, color: extra.color, fill: extra.fill } };
    const input = $('teInput');
    $('textEditor').hidden = false;
    document.body.classList.add('editing');
    $('teHint').textContent = extra.sale ? 'ใส่ราคาเต็ม แอปจะหักโปรให้เอง' : 'พิมพ์ข้อความ';
    $('teStyle').hidden = !!extra.sale;
    Object.assign(input, extra.sale
      ? { value: extra.text, placeholder: 'เช่น 290', inputMode: 'decimal', maxLength: 12 }
      : { value: extra.text, placeholder: 'พิมพ์ข้อความ', inputMode: 'text', maxLength: 80 });
    if (!extra.sale) {
      swatches($('teColors'), 'color', Object.keys(COLOR_NAMES));
      swatches($('teFills'), 'fill', ['none', ...Object.keys(COLOR_NAMES)]);
    }
    paintEditor();
    input.focus();   // straight from the tap, so the iPhone keyboard opens
  }

  function closeEditor(keep) {
    if (!editing) return;
    const { extra, isNew, before } = editing;
    editing = null;
    $('textEditor').hidden = true;
    document.body.classList.remove('editing');
    $('teInput').blur();
    if (!keep) Object.assign(extra, before);
    if (!extra.text.trim() || (!keep && isNew)) {
      removeExtra(extra);
      return;
    }
    state.selected = extra.id;
    extrasChanged();
    buildExtras();
  }

  $('toolText').addEventListener('click', () => {
    if (!item() || !item().img) return;
    openEditor(newText(false), true);
  });
  $('toolPrice').addEventListener('click', () => {
    if (!item() || !item().img) return;
    openEditor(newText(true), true);
  });
  $('toolImageInput').addEventListener('change', () => {
    const file = $('toolImageInput').files[0];
    $('toolImageInput').value = '';
    onExtraPhoto(file);
  });
  $('teInput').addEventListener('input', () => {
    editing.extra.text = $('teInput').value;
    extrasChanged();
  });
  $('teInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') closeEditor(true); });
  $('teDone').addEventListener('click', () => closeEditor(true));
  $('teCancel').addEventListener('click', () => closeEditor(false));
  $('extraDelete').addEventListener('click', () => {
    const extra = item().extras.find((one) => one.id === state.selected);
    if (extra) removeExtra(extra);
  });
  window.addEventListener('resize', () => render());

  $('addTextBtn').addEventListener('click', () => addText(false));
  $('addSaleTextBtn').addEventListener('click', () => addText(true));

  $('allSizesBtn').addEventListener('click', () => {
    sizeRows(item()).forEach(({ key }) => item().sizes.add(key));
    sizesChanged();
  });
  $('noSizesBtn').addEventListener('click', () => {
    item().sizes.clear();
    sizesChanged();
  });

  document.querySelectorAll('.seg').forEach((seg) => {
    const key = seg.dataset.opt;
    const paint = () => seg.querySelectorAll('button').forEach((b) => {
      const on = b.dataset.v === state.prefs[key];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      state.prefs[key] = btn.dataset.v;
      savePrefs();
      paint();
      state.items.forEach(invalidate);   // colours and size apply to every item
      changed();
      render();
    });
    seg.paint = paint;
  });

  function paintScale() {
    $('scaleRange').value = state.prefs.scale;
    $('scaleValue').textContent = state.prefs.scale;
  }

  $('scaleRange').addEventListener('input', () => {
    state.prefs.scale = Number($('scaleRange').value);
    savePrefs();
    paintScale();
    state.items.forEach(invalidate);
    changed();
    render();
  });

  function canvasPoint(e) {
    const box = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) / box.width) * OUTPUT,
      y: ((e.clientY - box.top) / box.height) * OUTPUT,
    };
  }

  // Topmost first, matching the drawing order.
  function blockAt(p) {
    return ['code', 'sizes', 'price2', 'price'].find((name) => {
      const b = state.blocks[name];
      return b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    });
  }

  function extraAt(p) {
    return (state.blocks.extras || []).slice().reverse()
      .find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);
  }

  const framedExtra = () => item().extras.find((extra) => extra.id === state.framing && extra.img);

  // --- Fingers on the photo: drag to move, tap to choose or edit, two fingers to resize ---

  const pointers = new Map();   // pointerId -> point on the photo
  const TAP_PX = 24;            // photo pixels a finger may wander and still be a tap

  const gap = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  };

  // What two fingers resize: the chosen text or picture, else whatever is under them.
  function pinchTarget(mid) {
    const it = item();
    const chosen = it.extras.find((extra) => extra.id === state.selected);
    if (chosen) return { extra: chosen };
    const added = extraAt(mid);
    if (added) return { extra: added.extra };
    const name = blockAt(mid);
    return name ? { block: name } : null;
  }

  function startPinch() {
    const [a, b] = [...pointers.values()];
    const target = pinchTarget({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const { drag } = state;
    state.drag = null;
    if (drag && drag.swipe) finishSwipe(drag, false);
    if (!target) return;
    const it = item();
    let from;
    if (target.extra && target.extra.kind === 'image') from = target.extra.size;
    else if (target.extra && !target.extra.sale) from = target.extra.px;
    else if (target.block === 'sizes') from = it.sizeScale;
    else from = state.prefs.scale;   // price boxes and product prices grow together
    if (target.extra) state.selected = target.extra.id;
    state.pinch = { ...target, from, gap: gap() };
  }

  function applyPinch() {
    const { pinch } = state;
    const ratio = gap() / pinch.gap;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const it = item();
    if (pinch.extra && pinch.extra.kind === 'image') pinch.extra.size = clamp(pinch.from * ratio, 0.08, 1);
    else if (pinch.extra && !pinch.extra.sale) pinch.extra.px = Math.round(clamp(pinch.from * ratio, 16, 200));
    else if (pinch.block === 'sizes') it.sizeScale = Math.round(clamp(pinch.from * ratio, 40, 150));
    else {
      state.prefs.scale = Math.round(clamp(pinch.from * ratio, 50, 200));
      savePrefs();
      paintScale();
      state.items.forEach(invalidate);
    }
    changed();
    render();
  }

  function onTap(drag) {
    if (drag.added) {
      const { added } = drag;
      if (state.selected === added.id && added.kind === 'text') openEditor(added, false);
      else select(added);
    } else if (state.selected) {
      select(null);
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!item() || !item().img || sliding) return;
    const p = canvasPoint(e);
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      startPinch();
      return;
    }
    if (pointers.size > 2) return;
    const framed = framedExtra();
    const added = extraAt(p);
    const name = blockAt(p);
    if (framed) {
      state.drag = { framed, start: p, crop: { ...framed.crop } };
    } else if (added) {
      state.drag = { added: added.extra, start: p, tap: true, dx: p.x - (added.x + added.w / 2), dy: p.y - (added.y + added.h / 2) };
    } else if (name) {
      const b = state.blocks[name];
      state.drag = { name, start: p, tap: true, dx: p.x - b.x, dy: p.y - b.y };
    } else if (state.items.length > 1) {
      state.drag = { swipe: true, start: p, tap: true, fromX: e.clientX, travel: 0 };   // the photo itself never moves
    } else {
      state.drag = { start: p, tap: true };
    }
  });

  // Dragging right brings in more of the picture's left side.
  function dragCrop(p) {
    const { framed, start, crop } = state.drag;
    const shown = shownSide(framed);
    const toPhoto = shown / (framed.size * OUTPUT);
    const slide = (from, moved, slack) => (slack > 0
      ? Math.max(0, Math.min(1, from - (moved * toPhoto) / slack))
      : 0.5);
    framed.crop = {
      x: slide(crop.x, p.x - start.x, framed.img.naturalWidth - shown),
      y: slide(crop.y, p.y - start.y, framed.img.naturalHeight - shown),
    };
  }

  canvas.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, canvasPoint(e));
    if (state.pinch) {
      if (pointers.size >= 2) applyPinch();
      return;
    }
    const { drag } = state;
    if (!drag) return;
    const it = item();
    const p = canvasPoint(e);
    if (drag.tap) {
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < TAP_PX) return;
      drag.tap = false;
      if (drag.added) state.selected = drag.added.id;   // moving a text or picture also chooses it
    }
    if (drag.framed) {
      dragCrop(p);
    } else if (drag.added) {
      drag.added.at = { x: (p.x - drag.dx) / OUTPUT, y: (p.y - drag.dy) / OUTPUT };
    } else if (drag.name) {
      it.moved[drag.name] = { x: (p.x - drag.dx) / OUTPUT, y: (p.y - drag.dy) / OUTPUT };
    } else if (drag.swipe) {
      drag.travel = e.clientX - drag.fromX;
      followFinger(drag);
      return;
    } else {
      return;
    }
    changed();
    render();
  });

  function endDrag(e) {
    pointers.delete(e.pointerId);
    if (state.pinch) {
      if (pointers.size < 2) state.pinch = null;   // lifting one finger ends the resize, not starts a drag
      return;
    }
    const { drag } = state;
    state.drag = null;
    if (!drag) return;
    if (drag.tap) onTap(drag);
    else if (drag.swipe) finishSwipe(drag, Math.abs(drag.travel) >= SWIPE_PX);
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', (e) => {
    pointers.delete(e.pointerId);
    state.pinch = null;
    const { drag } = state;
    state.drag = null;
    if (drag && drag.swipe) finishSwipe(drag, false);
  });
  // Stops the page scrolling while a finger drags a block. Elsewhere on the photo it scrolls as usual.
  canvas.addEventListener('touchstart', (e) => {
    if (!item() || !item().img) return;
    const p = canvasPoint(e.touches[0]);
    // Two fingers on the photo always resize, never zoom the page.
    if (e.touches.length > 1 || state.framing || extraAt(p) || blockAt(p)) e.preventDefault();
  }, { passive: false });

  // Swiping anywhere else on the form also changes item. Inputs keep their own
  // touch handling so text can still be selected.
  let swipeStart = null;
  $('screenForm').addEventListener('touchstart', (e) => {
    const onOwnGesture = e.target === canvas || ['INPUT', 'TEXTAREA'].includes(e.target.tagName);
    swipeStart = onOwnGesture || e.touches.length > 1 ? null : e.touches[0];
  }, { passive: true });
  $('screenForm').addEventListener('touchend', (e) => {
    if (!swipeStart) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - swipeStart.clientX;
    const dy = end.clientY - swipeStart.clientY;
    swipeStart = null;
    if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 2) slideTo(dx < 0 ? 1 : -1);
  }, { passive: true });

  // iOS can stop the app at any moment once it leaves the screen.
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSaves(); });
  window.addEventListener('pagehide', flushSaves);

  $('earlierBtn').addEventListener('click', () => slideTo(-1));
  $('laterBtn').addEventListener('click', () => slideTo(1));

  $('resetPosBtn').addEventListener('click', () => {
    item().moved = emptyMoved();
    item().extras.forEach((extra, i) => { extra.at = startPoint(i); });
    changed();
    render();
  });

  $('backBtn').addEventListener('click', goBack);
  $('nextBtn').addEventListener('click', nextItem);
  sendBtn.addEventListener('click', send);

  // Install prompt: only for iPhone/iPad users still in the browser.
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let hintClosed = false;
  try { hintClosed = localStorage.getItem('tag-hint-closed') === '1'; } catch (e) { /* ignore */ }
  if (isIos && !navigator.standalone && !hintClosed) $('installHint').hidden = false;
  $('installClose').addEventListener('click', () => {
    $('installHint').hidden = true;
    try { localStorage.setItem('tag-hint-closed', '1'); } catch (e) { /* ignore */ }
  });

  loadPrefs();
  loadStockFiles();
  document.querySelectorAll('.seg').forEach((seg) => seg.paint());
  paintScale();
  buildBrands();

  // sessionStorage ends with the app, so an empty one means it was swiped away.
  // A reload or a brief stop by iOS keeps it. If it cannot be read, keep the work.
  function isFreshLaunch() {
    try {
      const running = sessionStorage.getItem(RUNNING_KEY);
      sessionStorage.setItem(RUNNING_KEY, '1');
      return !running;
    } catch (e) {
      return false;
    }
  }

  // A fresh launch starts empty on the brand screen. Otherwise carry on from the item left on screen.
  async function restore() {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (isFreshLaunch()) {
      Store.clearAll().catch(saveFailed);
      return;
    }
    let records;
    try {
      records = await Store.loadItems();
    } catch (e) {
      setStatus('อ่านข้อมูลในเครื่องไม่ได้ งานใหม่อาจไม่ถูกบันทึก', true);
      return;
    }
    // Work sent by a version that kept it after sending.
    records.filter((r) => r.shared).forEach((r) => Store.removeItem(r.id).catch(saveFailed));
    const all = records.filter((r) => !r.shared).sort((x, y) => x.id - y.id).map(fromRecord);
    all.filter((it) => !it.category).forEach(dropItem);
    state.items = all.filter((it) => it.category);
    const kept = new Set(state.items.flatMap((it) => [it.id, ...addedPictures(it).map((extra) => extra.id)]));
    Store.prunePhotos(kept).catch(() => { /* retried on the next launch */ });
    if (!state.items.length) return;
    lastId = state.items[state.items.length - 1].id;
    const left = state.items.findIndex((it) => it.id === savedSession());
    state.index = left >= 0 ? left : state.items.length - 1;
    state.brand = Catalog.BRANDS.find((b) => b.id === item().brandId);
    state.lastCategory = item().category;
    state.adding = false;
    buildCategories(state.brand);
    openForm();
  }
  restore();

  if ('serviceWorker' in navigator) {
    const hadVersion = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then((reg) => {
      // Home-screen apps on iPhone often resume instead of starting again, so look for a new version on return.
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) reg.update().catch(() => { /* offline */ });
      });
    }).catch(() => { /* app still works online */ });
    // A new version took over: reload into it. Work is kept on the phone, but wait while a form or the camera is open.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadVersion || state.updateReady) return;
      state.updateReady = true;
      reloadIfIdle();
    });
  }
})();
