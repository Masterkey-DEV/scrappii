// Compatibilidad: en Firefox `browser` devuelve Promesas, en Chrome se usa `chrome`.
const api = typeof browser !== 'undefined' ? browser : chrome;

document.addEventListener('DOMContentLoaded', async () => {
  const downloadBtn = document.getElementById('downloadBtn');
  const status = document.getElementById('status');
  const productTitleEl = document.getElementById('productTitle');
  const highResCheckbox = document.getElementById('highRes');
  const mainOnlyCheckbox = document.getElementById('mainOnly');
  const maxImagesInput = document.getElementById('maxImages');
  const useGlobalMaxCheckbox = document.getElementById('useGlobalMax');
  const useSaveAsCheckbox = document.getElementById('useSaveAs');
  const folderNameInput = document.getElementById('folderName');
  const openOptionsLink = document.getElementById('openOptions');
  const openScrapperBtn = document.getElementById('openScrapperBtn');

  // Abrir el scrapper completo de reventa en una pestaña
  openScrapperBtn.addEventListener('click', async () => {
    try {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      const ebayTab = Array.isArray(tabs) ? tabs[0] : null;
      const ebayTabId = ebayTab ? ebayTab.id : null;
      const baseUrl = api.runtime.getURL('product.html');
      const url = ebayTabId ? `${baseUrl}?tabId=${ebayTabId}` : baseUrl;
      const existing = await api.tabs.query({ url: baseUrl + '*' });
      if (existing && existing.length > 0) {
        await api.tabs.update(existing[0].id, { url: url, active: true });
      } else {
        await api.tabs.create({ url: url });
      }
      window.close();
    } catch (e) {}
  });

  // Cargar configuración global
  let globalSettings = {
    maxImages: 10,
    highRes: true,
    mainOnly: false,
    saveAs: false,
    downloadFolder: ''
  };
  try {
    const stored = await api.storage.local.get('globalSettings');
    if (stored.globalSettings) {
      globalSettings = { ...globalSettings, ...stored.globalSettings };
    }
  } catch (e) {}

  // Aplicar configuración inicial
  highResCheckbox.checked = globalSettings.highRes;
  mainOnlyCheckbox.checked = globalSettings.mainOnly;
  useSaveAsCheckbox.checked = globalSettings.saveAs;
  folderNameInput.value = globalSettings.downloadFolder || '';
  if (!useGlobalMaxCheckbox.checked) {
    valueOr(maxImagesInput, globalSettings.maxImages);
  }

  // Obtener título del producto
  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = Array.isArray(tabs) ? tabs[0] : null;
    if (tab && tab.url && tab.url.match(/ebay\./i)) {
      const title = await api.tabs.sendMessage(tab.id, { action: 'getTitle' });
      productTitleEl.textContent = (title && title.trim()) ? title : 'Producto eBay';
    } else {
      productTitleEl.textContent = 'No estás en eBay';
      downloadBtn.disabled = true;
    }
  } catch (e) {
    productTitleEl.textContent = 'Error al obtener título';
  }

  // Manejador de descarga
  downloadBtn.addEventListener('click', async () => {
    const highRes = highResCheckbox.checked;
    const mainOnly = mainOnlyCheckbox.checked;
    const useGlobal = useGlobalMaxCheckbox.checked;
    const useSaveAs = useSaveAsCheckbox.checked;
    let maxImages = parseInt(maxImagesInput.value, 10) || 10;
    if (useGlobal) {
      maxImages = globalSettings.maxImages || 10;
    }
    // Limitar entre 1 y 20
    maxImages = Math.min(Math.max(maxImages, 1), 20);

    status.textContent = '';
    status.className = 'status';
    downloadBtn.disabled = true;
    document.getElementById('btnText').textContent = 'Procesando...';
    document.getElementById('btnSpinner').style.display = 'inline-block';

    try {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      const tab = Array.isArray(tabs) ? tabs[0] : null;
      if (!tab || !tab.url || !tab.url.match(/ebay\./i)) {
        throw new Error('No estás en una página de eBay');
      }

      status.textContent = 'Extrayendo imágenes...';

      const images = await api.tabs.sendMessage(tab.id, {
        action: 'getImages',
        highRes: highRes,
        mainOnly: mainOnly
      });

      if (!images || images.length === 0) {
        throw new Error('No se encontraron imágenes del producto');
      }

      // Aplicar límite de imágenes
      const limitedImages = images.slice(0, maxImages);
      status.textContent = `Descargando ${limitedImages.length} de ${images.length} imágenes...`;

      // Carpeta de destino (a partir del título o de una personalizada)
      const productTitle = productTitleEl.textContent || 'Producto_eBay';
      const customFolder = folderNameInput.value.trim();
      const folderName = sanitizeFilename(customFolder || productTitle);

      let downloaded = 0;
      for (let i = 0; i < limitedImages.length; i++) {
        const url = limitedImages[i];
        const extension = getImageExtension(url);
        const baseName = `imagen_${String(i + 1).padStart(2, '0')}.${extension}`;
        // Con "Save As" usamos solo el nombre (el usuario elige la carpeta en el diálogo);
        // sin "Save As" se usa la subcarpeta dentro de Descargas.
        const filename = useSaveAs ? baseName : `${folderName}/${baseName}`;
        try {
          await api.downloads.download({
            url: url,
            filename: filename,
            saveAs: useSaveAs,
            conflictAction: 'uniquify'
          });
          downloaded++;
          status.textContent = `Descargando ${i + 1}/${limitedImages.length}...`;
        } catch (downloadError) {
          console.error('Error descargando:', url, downloadError);
        }
      }

      if (downloaded > 0) {
        if (useSaveAs) {
          status.textContent = `✓ ${downloaded} imágenes descargadas (elige la carpeta en cada diálogo)`;
        } else {
          status.textContent = `✓ ${downloaded} imágenes descargadas en carpeta "${folderName}"`;
        }
        status.className = 'status success';
      } else {
        status.textContent = 'No se pudo descargar ninguna imagen';
        status.className = 'status error';
      }
    } catch (error) {
      status.textContent = 'Error: ' + error.message;
      status.className = 'status error';
    } finally {
      downloadBtn.disabled = false;
      document.getElementById('btnText').textContent = 'Descargar Imágenes';
      document.getElementById('btnSpinner').style.display = 'none';
    }
  });

  // Open options
  openOptionsLink.addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      await api.runtime.openOptionsPage();
    } catch (err) {}
  });
});

function valueOr(input, value) {
  input.value = value;
}

function sanitizeFilename(name) {
  if (!name) return 'Producto_eBay';
  const cleaned = name.replace(/[^\w\s-]/g, '').trim();
  return (cleaned ? cleaned.substring(0, 100) : 'Producto_eBay');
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
