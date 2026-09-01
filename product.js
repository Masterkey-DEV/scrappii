// Compatibilidad cross-browser (Firefox: browser con Promesas; Chrome: chrome)
const api = typeof browser !== 'undefined' ? browser : chrome;

let productData = null;
let selectedImages = new Set();
let features = [];
let settings = null;

const DEFAULTS = {
  maxImages: 10,
  highRes: true,
  mainOnly: false,
  saveAs: false,
  downloadFolder: '',
  feeCambio: 3.5,
  feeEbay: 10,
  ai: { baseUrl: 'https://api.deepseek.com', apiKey: '', model: 'deepseek-chat' }
};

document.addEventListener('DOMContentLoaded', async () => {
  bindUI();
  await loadSettings();
  await loadProduct();

  const exportPath = document.getElementById('exportPath');
  exportPath.textContent = exportFolderPath('nombre-del-producto');
});

// ---------------------------------------------------------------- UI bindings
function bindUI() {
  document.getElementById('btnReload').addEventListener('click', loadProduct);
  document.getElementById('openOptions').addEventListener('click', async (e) => {
    e.preventDefault();
    try { await api.runtime.openOptionsPage(); } catch (err) {}
  });
  document.getElementById('btnExport').addEventListener('click', exportProduct);
  document.getElementById('btnAI').addEventListener('click', improveWithAI);
  document.getElementById('btnFromOriginal').addEventListener('click', () => {
    if (productData && productData.description) {
      document.getElementById('inputDescription').value = productData.description;
    } else {
      setStatus('aiStatus', 'No hay descripción original en la página', 'err');
    }
  });
  document.getElementById('btnSelectAll').addEventListener('click', () => {
    document.querySelectorAll('.image-card input[type=checkbox]').forEach(cb => { cb.checked = true; cb.dispatchEvent(new Event('change')); });
  });
  document.getElementById('btnSelectNone').addEventListener('click', () => {
    document.querySelectorAll('.image-card input[type=checkbox]').forEach(cb => { cb.checked = false; cb.dispatchEvent(new Event('change')); });
  });
  document.getElementById('btnFeatAll').addEventListener('click', () => toggleAllFeatures(true));
  document.getElementById('btnFeatNone').addEventListener('click', () => toggleAllFeatures(false));
  document.getElementById('btnAddFeature').addEventListener('click', addCustomFeature);

  const newFeatureInput = document.getElementById('inputNewFeature');
  newFeatureInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addCustomFeature(); });

  ['inputPrice', 'inputShipping', 'inputProfit', 'inputTrm', 'inputFeeCambio', 'inputFeeEbay'].forEach(id => {
    document.getElementById(id).addEventListener('input', recalc);
  });
  document.getElementById('inputCurrency').addEventListener('change', () => {
    recalc();
    autoTrmIfNeeded();
  });
  document.getElementById('btnTrm').addEventListener('click', fetchTrm);
}

// ---------------------------------------------------------------- settings
async function loadSettings() {
  try {
    const stored = await api.storage.local.get('globalSettings');
    settings = { ...DEFAULTS, ...(stored.globalSettings || {}) };
    settings.ai = { ...DEFAULTS.ai, ...(settings.ai || {}) };
  } catch (e) {
    settings = { ...DEFAULTS };
  }
}

async function getSettings() {
  if (!settings) await loadSettings();
  return settings;
}

// ---------------------------------------------------------------- scraping
function getEbayTabIdFromUrl() {
  const m = location.search.match(/tabId=(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

async function findEbayTab() {
  // 1) TabId pasado desde el popup
  const tabId = getEbayTabIdFromUrl();
  if (tabId) {
    try {
      const tab = await api.tabs.get(tabId);
      if (tab && tab.url && tab.url.match(/ebay\./i)) return tab;
    } catch (e) {}
  }
  // 2) Pestaña activa actual
  const active = await api.tabs.query({ active: true, currentWindow: true });
  const act = Array.isArray(active) ? active[0] : null;
  if (act && act.url && act.url.match(/ebay\./i)) return act;
  // 3) Cualquier pestaña de eBay abierta
  const ebayTabs = await api.tabs.query({ url: '*://*.ebay.*/*' });
  if (Array.isArray(ebayTabs) && ebayTabs.length > 0) return ebayTabs[0];
  return null;
}

async function loadProduct() {
  setStatus('exportStatus', '');
  setStatus('aiStatus', '');
  try {
    const tab = await findEbayTab();
    if (!tab) {
      throw new Error('Abre la página de un producto en eBay e intenta de nuevo');
    }
    document.getElementById('btnReload').disabled = true;
    const data = await api.tabs.sendMessage(tab.id, { action: 'getProductData' });
    if (!data) throw new Error('No se pudo leer el producto (recarga la pestaña de eBay)');
    productData = data;
    populateProduct(data);
  } catch (e) {
    setStatus('exportStatus', 'Error: ' + e.message, 'err');
  } finally {
    document.getElementById('btnReload').disabled = false;
  }
}

function populateProduct(data) {
  // Título
  document.getElementById('inputTitle').value = data.title || '';

  // Precio y moneda
  document.getElementById('inputPrice').value = data.price || '';
  const currency = (data.currency || 'USD').toUpperCase();
  const currencySelect = document.getElementById('inputCurrency');
  if (['USD', 'COP', 'EUR'].includes(currency)) currencySelect.value = currency;
  updateCurrencyBadge();

  // Comisiones por defecto (persistidas en configuración)
  document.getElementById('inputFeeCambio').value =
    (settings && settings.feeCambio != null) ? settings.feeCambio : DEFAULTS.feeCambio;
  document.getElementById('inputFeeEbay').value =
    (settings && settings.feeEbay != null) ? settings.feeEbay : DEFAULTS.feeEbay;

  const note = document.getElementById('currencyNote');
  if (currency === 'USD' || currency === 'EUR') {
    note.textContent = `El precio scrapeado está en ${currency}: se convierte automáticamente a COP con la TRM + comisión de cambio. Verifica la TRM.`;
    note.style.color = '#b45309';
    autoTrmIfNeeded();
  } else if (currency === 'COP') {
    note.textContent = 'El precio ya está en COP: no se aplica conversión ni comisión de cambio.';
    note.style.color = '';
  } else {
    note.textContent = 'Escribe el precio manualmente y selecciona la moneda.';
    note.style.color = '#b45309';
  }

  // Imágenes
  selectedImages = new Set(data.images || []);
  renderImages(data.images || []);

  // Características desde especificaciones
  features = buildFeaturesFromSpecs(data.specs || {});
  renderFeatures();

  // Descripción
  const descArea = document.getElementById('inputDescription');
  descArea.value = '';
  descArea.placeholder = data.description
    ? 'Pulsa "✨ Traducir y mejorar con IA" para generar la descripción, o "Usar texto original".'
    : 'No se encontró descripción original (suele estar en un iframe protegido). La IA generará una a partir del título y las especificaciones.';

  setStatus('exportStatus', `✓ Producto cargado: ${data.images.length} imágenes, ${Object.keys(data.specs).length} especificaciones`, 'ok');
  recalc();
}

function renderImages(images) {
  const grid = document.getElementById('imageGrid');
  grid.innerHTML = '';
  if (!images || images.length === 0) {
    grid.innerHTML = '<p class="empty">No se encontraron imágenes del producto.</p>';
    updateImgCount();
    return;
  }
  images.forEach(url => {
    const card = document.createElement('div');
    card.className = 'image-card' + (selectedImages.has(url) ? ' selected' : '');
    const img = document.createElement('img');
    img.src = url;
    img.loading = 'lazy';
    img.addEventListener('click', () => {
      const cb = card.querySelector('input');
      cb.checked = !cb.checked;
      cb.dispatchEvent(new Event('change'));
    });
    const footer = document.createElement('div');
    footer.className = 'img-footer';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = selectedImages.has(url);
    cb.addEventListener('change', () => {
      if (cb.checked) selectedImages.add(url);
      else selectedImages.delete(url);
      card.classList.toggle('selected', cb.checked);
      updateImgCount();
    });
    const span = document.createElement('span');
    span.textContent = 'Incluir';
    footer.appendChild(cb);
    footer.appendChild(span);
    card.appendChild(img);
    card.appendChild(footer);
    grid.appendChild(card);
  });
  updateImgCount();
}

function updateImgCount() {
  document.getElementById('imgCount').textContent = `${selectedImages.size}/${document.querySelectorAll('.image-card').length}`;
}

// ---------------------------------------------------------------- features
function buildFeaturesFromSpecs(specs) {
  const list = [];
  for (const [k, v] of Object.entries(specs)) {
    list.push({ text: `${k}: ${v}`, checked: true, fromSpec: true });
  }
  // Detectar "táctil" y otras destacadas para sugerencias extra
  const highlightMap = {
    'touch': 'Pantalla táctil ✓',
    'táctil': 'Pantalla táctil ✓',
    'touchscreen': 'Pantalla táctil ✓',
    'ssd': 'Almacenamiento SSD ✓',
    'nvme': 'Disco NVMe ✓',
    '16gb': '16 GB de RAM ✓',
    '32gb': '32 GB de RAM ✓',
    'backlit': 'Teclado retroiluminado ✓',
    'retroiluminado': 'Teclado retroiluminado ✓'
  };
  const text = (list.map(f => f.text).join(' ') + ' ' + Object.keys(specs).join(' ')).toLowerCase();
  for (const [key, label] of Object.entries(highlightMap)) {
    if (text.includes(key) && !list.some(f => f.text === label)) {
      list.push({ text: label, checked: true, fromSpec: false });
    }
  }
  return list;
}

function renderFeatures() {
  const grid = document.getElementById('featuresGrid');
  grid.innerHTML = '';
  features.forEach((f, idx) => {
    const chip = document.createElement('label');
    chip.className = 'feature-chip' + (f.checked ? ' checked' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = f.checked;
    cb.addEventListener('change', () => {
      f.checked = cb.checked;
      chip.classList.toggle('checked', cb.checked);
      updateFeatCount();
    });
    const span = document.createElement('span');
    span.textContent = f.text;
    chip.appendChild(cb);
    chip.appendChild(span);
    grid.appendChild(chip);
  });
  updateFeatCount();
}

function toggleAllFeatures(on) {
  features.forEach(f => { f.checked = on; });
  renderFeatures();
}

function addCustomFeature() {
  const input = document.getElementById('inputNewFeature');
  const text = input.value.trim();
  if (!text) return;
  if (!features.some(f => f.text.toLowerCase() === text.toLowerCase())) {
    features.push({ text, checked: true, fromSpec: false });
    renderFeatures();
  }
  input.value = '';
}

function updateFeatCount() {
  const sel = features.filter(f => f.checked).length;
  document.getElementById('featCount').textContent = `${sel}/${features.length}`;
}

// ---------------------------------------------------------------- pricing
function parseAmount(txt) {
  if (!txt) return 0;
  let s = String(txt).replace(/[^\d.,]/g, '');
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    const dec = s.length - s.indexOf(',') - 1;
    s = dec === 3 ? s.replace(',', '') : s.replace(',', '.');
  } else if (s.includes('.')) {
    const dec = s.length - s.indexOf('.') - 1;
    s = dec === 3 ? s.replace('.', '') : s;
  }
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function recalc() {
  const price = parseAmount(document.getElementById('inputPrice').value);
  const currency = document.getElementById('inputCurrency').value;
  const trm = parseAmount(document.getElementById('inputTrm').value);
  const feeCambio = parseAmount(document.getElementById('inputFeeCambio').value);
  const feeEbay = parseAmount(document.getElementById('inputFeeEbay').value);
  const shipping = parseAmount(document.getElementById('inputShipping').value) || 100000;
  const profitPct = parseAmount(document.getElementById('inputProfit').value) || 40;

  // Convertir a COP
  let baseCOP = 0;
  let cambioFeeCOP = 0;
  if (currency === 'COP') {
    baseCOP = price;
  } else if (currency === 'USD') {
    const rate = trm > 0 ? trm : 3900; // TRM de respaldo si no se ha cargado
    baseCOP = price * rate;
    cambioFeeCOP = baseCOP * (feeCambio / 100);
  } else if (currency === 'EUR') {
    const rate = trm > 0 ? trm : 4200; // aproximación EUR→COP de respaldo
    baseCOP = price * rate;
    cambioFeeCOP = baseCOP * (feeCambio / 100);
  }

  const ebayFeeCOP = baseCOP * (feeEbay / 100);
  const subtotal = baseCOP + cambioFeeCOP + ebayFeeCOP + shipping;
  const gananciaCOP = subtotal * (profitPct / 100);
  const total = subtotal + gananciaCOP;

  document.getElementById('inputFinal').value = formatCOP(total);

  const parts = [];
  parts.push(`Base ${currency === 'COP' ? '' : `(${formatCOP(baseCOP)})`}: <b>${currency} ${formatMoney(price, currency)}</b>`);
  if (currency !== 'COP') parts.push(`Comisión cambio: <b>${formatCOP(cambioFeeCOP)}</b>`);
  parts.push(`Comisiones eBay/import.: <b>${formatCOP(ebayFeeCOP)}</b>`);
  parts.push(`Envío: <b>${formatCOP(shipping)}</b>`);
  parts.push(`Subtotal: <b>${formatCOP(subtotal)}</b>`);
  parts.push(`Ganancia +${profitPct}%: <b>${formatCOP(gananciaCOP)}</b>`);
  document.getElementById('calcBreakdown').innerHTML = parts.join(' · ');
}

function formatMoney(n, currency) {
  if (currency === 'USD') return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (currency === 'EUR') return '€' + n.toLocaleString('de-DE', { maximumFractionDigits: 2 });
  return formatCOP(n);
}

function formatCOP(n) {
  return Math.round(n).toLocaleString('es-CO');
}

function updateCurrencyBadge() {
  const badge = document.getElementById('currencyBadge');
  const currency = document.getElementById('inputCurrency').value;
  badge.textContent = currency === 'COP' ? 'COP (sin conversión)' : `TRM → COP`;
}

// ---------------------------------------------------------------- TRM (tasa de cambio)
async function fetchTrm() {
  const btn = document.getElementById('btnTrm');
  btn.disabled = true;
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const rate = data && data.rates && data.rates.COP;
    if (!rate) throw new Error('No se encontró la tasa COP');
    document.getElementById('inputTrm').value = rate;
    recalc();
    const note = document.getElementById('currencyNote');
    note.textContent = `✓ TRM actualizada: 1 USD = ${rate} COP (fuente: open.er-api.com).`;
    note.style.color = '#059669';
  } catch (e) {
    const note = document.getElementById('currencyNote');
    note.textContent = 'No se pudo obtener la TRM automáticamente: escríbela manualmente.';
    note.style.color = '#b45309';
  } finally {
    btn.disabled = false;
  }
}

async function autoTrmIfNeeded() {
  const currency = document.getElementById('inputCurrency').value;
  const trmInput = document.getElementById('inputTrm');
  if (currency === 'USD' && !trmInput.value.trim()) {
    await fetchTrm();
  }
}

// ---------------------------------------------------------------- slug / paths
function slugify(text) {
  return String(text || 'producto')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .substring(0, 80) || 'producto';
}

function exportFolderPath(slug) {
  const folder = (settings && settings.downloadFolder) ? settings.downloadFolder : '';
  return folder ? `${folder}/${slug}` : slug;
}

// ---------------------------------------------------------------- AI
async function improveWithAI() {
  const btn = document.getElementById('btnAI');
  const s = await getSettings();
  btn.disabled = true;
  const hasKey = !!(s.ai && s.ai.apiKey);

  if (!hasKey) {
    // Modo gratuito automático: traducción + plantilla desde las specs (sin clave)
    setStatus('aiStatus', 'Generando descripción en modo gratuito (traducción + plantilla)…', 'busy');
    try {
      await buildDescriptionFree();
      setStatus('aiStatus', '✓ Descripción y etiquetas generadas en modo gratuito. Para mejor calidad, añade tu clave de DeepSeek en Configuración.', 'ok');
    } catch (e) {
      setStatus('aiStatus', 'Error: ' + e.message, 'err');
    } finally {
      btn.disabled = false;
    }
    return;
  }

  setStatus('aiStatus', 'Generando descripción con IA (puede tardar unos segundos)…', 'busy');
  try {
    const title = document.getElementById('inputTitle').value || (productData && productData.title) || '';
    const specsList = features.filter(f => f.fromSpec).map(f => f.text).join('\n');
    const originalDesc = (productData && productData.description) || '';

    const prompt = `Actúa como redactor de una tienda de segunda mano en Colombia.

PRODUCTO:
TÍTULO: ${title}
ESPECIFICACIONES (pueden estar en inglés):
${specsList || '(no disponibles)'}
DESCRIPCIÓN ORIGINAL (puede estar en inglés):
${originalDesc || '(no disponible)'}

Tareas:
1. Traduce todo al español natural de Colombia.
2. SIMPLIFICA: redacta una descripción breve, clara y atractiva para el público.
   - Máximo 1 frase de apertura + 5 viñetas con "- ".
3. Destaca lo más atractivo con lenguaje sencillo (pantalla táctil, SSD, RAM, batería, etc.).
4. NO inventes especificaciones que no estén en los datos.

Devuelve SOLO JSON válido (sin texto extra ni código) con esta forma exacta:
{"descripcion": "...", "caracteristicas": ["etiqueta corta 1", "etiqueta corta 2"]}

"caracteristicas" son máximo 8 etiquetas cortas en español para mostrar como chips
(ej: "Pantalla táctil", "SSD 512 GB", "16 GB de RAM"). Traduce al español los nombres de
las características y especificaciones.`;

    const content = await callAI(prompt);
    const parsed = parseAiJson(content);
    if (parsed && parsed.descripcion) {
      document.getElementById('inputDescription').value = parsed.descripcion.trim();
    }
    if (parsed && Array.isArray(parsed.caracteristicas) && parsed.caracteristicas.length > 0) {
      features = parsed.caracteristicas
        .map(t => String(t).trim())
        .filter(t => t)
        .map(t => ({ text: t, checked: true, fromSpec: false }));
      renderFeatures();
    }
    if (!parsed || !parsed.descripcion) {
      document.getElementById('inputDescription').value = content.trim();
    }
    setStatus('aiStatus', '✓ Descripción simplificada y etiquetas traducidas al español. Revísalas y edítalas si lo necesitas.', 'ok');
  } catch (e) {
    setStatus('aiStatus', 'Error IA: ' + e.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

// Parsea la respuesta JSON de la IA (tolera ```json ... ``` y texto alrededor)
function parseAiJson(text) {
  let s = String(text || '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch (e) {
    return null;
  }
}

// Modo gratuito sin clave: traduce la descripción original (en→es) con un
// servicio gratuito, traduce las etiquetas de especificaciones y arma una
// plantilla sencilla para el público.
async function buildDescriptionFree() {
  const title = document.getElementById('inputTitle').value || (productData && productData.title) || 'este producto';
  const originalDesc = (productData && productData.description) || '';
  const selected = features.filter(f => f.checked);
  const highlights = selected.filter(f => !f.fromSpec).map(f => f.text.replace(/\s*✓$/, ''));
  const specs = selected.filter(f => f.fromSpec).map(f => f.text);

  // Traducir etiquetas de especificaciones al español (máx 8, en paralelo)
  const translatedSpecs = await translateSpecsInParallel(specs);
  const translatedHighlights = highlights;

  const parts = [];
  parts.push(`Descripción del producto: ${shortTitle(title)}`);
  parts.push('');

  if (translatedHighlights.length > 0) {
    parts.push('Características destacadas:');
    translatedHighlights.forEach(h => parts.push(`- ${h}`));
    parts.push('');
  }
  if (translatedSpecs.length > 0) {
    parts.push('Especificaciones:');
    translatedSpecs.forEach(s => parts.push(`- ${s}`));
    parts.push('');
  }

  if (originalDesc) {
    const translated = await translateText(originalDesc);
    if (translated) {
      parts.push('Detalles adicionales:');
      parts.push(translated.slice(0, 600));
    }
  }

  // Aplicar las etiquetas ya traducidas a los chips
  features = [
    ...translatedHighlights.map(h => ({ text: h, checked: true, fromSpec: false })),
    ...translatedSpecs.map(s => ({ text: s, checked: true, fromSpec: true }))
  ];
  renderFeatures();

  document.getElementById('inputDescription').value = parts.join('\n').trim();
  return parts.join('\n').trim();
}

// Traduce varias etiquetas "Clave: Valor" al español en paralelo (máx 8)
async function translateSpecsInParallel(specs, max = 8) {
  const primeros = specs.slice(0, max);
  const resto = specs.slice(max);
  const translated = await Promise.all(
    primeros.map(async (s) => {
      const t = await translateText(s);
      // MyMemory devuelve el texto original si no pudo traducirlo
      return (t && t !== s) ? t : s;
    })
  );
  return [...translated, ...resto];
}

function shortTitle(title) {
  const words = String(title).trim().split(/\s+/);
  return words.slice(0, 8).join(' ');
}

async function translateText(text) {
  const sentences = String(text).split(/(?<=[.!?])\s+/);
  const chunks = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && (current + ' ' + sentence).length > 450) {
      chunks.push(current);
      current = '';
    }
    current = current ? current + ' ' + sentence : sentence;
  }
  if (current) chunks.push(current);

  const out = [];
  for (const chunk of chunks.slice(0, 4)) {
    const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(chunk) + '&langpair=en|es';
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      const t = data && data.responseData && data.responseData.translatedText;
      if (t) out.push(t);
    } catch (e) {}
  }
  return out.join(' ');
}

async function callAI(prompt) {
  const s = await getSettings();
  const baseUrl = (s.ai.baseUrl || DEFAULTS.ai.baseUrl).replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  // La clave es opcional: Pollinations.ai (por defecto) no la requiere
  if (s.ai.apiKey) headers['Authorization'] = `Bearer ${s.ai.apiKey}`;
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: s.ai.model || DEFAULTS.ai.model,
      messages: [
        { role: 'system', content: 'Eres un redactor experto en descripciones de productos para una tienda online de reventa en Colombia.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.7
    })
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`${res.status} ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) throw new Error('Respuesta vacía de la IA');
  return content;
}

// ---------------------------------------------------------------- export
async function exportProduct() {
  const statusEl = document.getElementById('exportStatus');
  const btn = document.getElementById('btnExport');
  const title = document.getElementById('inputTitle').value.trim() || 'Producto_eBay';
  const slug = slugify(title);
  const folderPath = exportFolderPath(slug);
  const images = Array.from(selectedImages);

  const price = parseAmount(document.getElementById('inputPrice').value);
  const currency = document.getElementById('inputCurrency').value;
  const trm = parseAmount(document.getElementById('inputTrm').value);
  const feeCambio = parseAmount(document.getElementById('inputFeeCambio').value);
  const feeEbay = parseAmount(document.getElementById('inputFeeEbay').value);
  const shipping = parseAmount(document.getElementById('inputShipping').value) || 100000;
  const profitPct = parseAmount(document.getElementById('inputProfit').value) || 40;

  // Cálculo de componentes (mismo que en recalc)
  let baseCOP = 0;
  let cambioFeeCOP = 0;
  if (currency === 'COP') {
    baseCOP = price;
  } else if (currency === 'USD') {
    const rate = trm > 0 ? trm : 3900;
    baseCOP = price * rate;
    cambioFeeCOP = baseCOP * (feeCambio / 100);
  } else if (currency === 'EUR') {
    const rate = trm > 0 ? trm : 4200;
    baseCOP = price * rate;
    cambioFeeCOP = baseCOP * (feeCambio / 100);
  }
  const ebayFeeCOP = baseCOP * (feeEbay / 100);
  const subtotal = baseCOP + cambioFeeCOP + ebayFeeCOP + shipping;
  const finalPrice = Math.round(subtotal * (1 + profitPct / 100));
  const description = document.getElementById('inputDescription').value.trim();

  const payload = {
    slug,
    titulo: title,
    precio: {
      original: price,
      moneda: currency,
      trm: currency === 'COP' ? null : trm,
      baseCOP: Math.round(baseCOP),
      comisionCambioPct: currency === 'COP' ? 0 : feeCambio,
      comisionCambioCOP: Math.round(cambioFeeCOP),
      comisionesEbayPct: feeEbay,
      comisionesEbayCOP: Math.round(ebayFeeCOP),
      envio: shipping,
      subtotal: Math.round(subtotal),
      gananciaPct: profitPct,
      final: finalPrice
    },
    imagenes: images.map((_, i) => `imagen_${String(i + 1).padStart(2, '0')}.jpg`),
    descripcion: description,
    caracteristicas: features.filter(f => f.checked).map(f => f.text),
    especificaciones: (productData && productData.specs) || {},
    urlOriginal: (productData && productData.url) || '',
    itemId: (productData && productData.itemId) || '',
    exportado: new Date().toISOString()
  };

  if (images.length === 0) {
    setStatus('exportStatus', 'Selecciona al menos una imagen.', 'err');
    return;
  }

  btn.disabled = true;
  setStatus('exportStatus', 'Descargando imágenes y JSON…', 'busy');
  try {
    let ok = 0;
    for (let i = 0; i < images.length; i++) {
      const ext = getImageExtension(images[i]);
      const filename = `${folderPath}/imagen_${String(i + 1).padStart(2, '0')}.${ext}`;
      try {
        await api.downloads.download({ url: images[i], filename, saveAs: false, conflictAction: 'uniquify' });
        ok++;
      } catch (e) {
        console.error('Error descargando', images[i], e);
      }
    }

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const jsonUrl = URL.createObjectURL(blob);
    await api.downloads.download({
      url: jsonUrl,
      filename: `${folderPath}/producto.json`,
      saveAs: false,
      conflictAction: 'uniquify'
    });
    setTimeout(() => URL.revokeObjectURL(jsonUrl), 15000);

    setStatus('exportStatus',
      `✓ Exportado: ${ok} imágenes + producto.json en "Descargas/${folderPath}" — listo para importar en Astro.`,
      'ok');
  } catch (e) {
    setStatus('exportStatus', 'Error al exportar: ' + e.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

function getImageExtension(url) {
  try {
    const clean = url.split('?')[0];
    const match = clean.match(/\.(jpg|jpeg|png|webp|gif|avif)/i);
    return match ? match[1].toLowerCase() : 'jpg';
  } catch (e) {
    return 'jpg';
  }
}

function setStatus(id, text, kind) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'status' + (kind ? ' ' + kind : '');
}
