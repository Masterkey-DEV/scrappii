// Compatibilidad: en Firefox `browser` devuelve Promesas, en Chrome se usa `chrome`.
const api = typeof browser !== 'undefined' ? browser : chrome;

document.addEventListener('DOMContentLoaded', async () => {
  const maxImagesInput = document.getElementById('globalMaxImages');
  const highResCheckbox = document.getElementById('globalHighRes');
  const mainOnlyCheckbox = document.getElementById('globalMainOnly');
  const saveAsCheckbox = document.getElementById('globalSaveAs');
  const downloadFolderInput = document.getElementById('globalDownloadFolder');
  const feeCambioInput = document.getElementById('globalFeeCambio');
  const feeEbayInput = document.getElementById('globalFeeEbay');
  const saveBtn = document.getElementById('saveBtn');
  const status = document.getElementById('status');

  const aiBaseUrlInput = document.getElementById('aiBaseUrl');
  const aiApiKeyInput = document.getElementById('aiApiKey');
  const aiModelInput = document.getElementById('aiModel');
  const saveAIBtn = document.getElementById('saveAIBtn');
  const aiStatus = document.getElementById('aiStatus');

  // Cargar configuración existente
  try {
    const stored = await api.storage.local.get('globalSettings');
    if (stored.globalSettings) {
      maxImagesInput.value = stored.globalSettings.maxImages || 10;
      highResCheckbox.checked = stored.globalSettings.highRes !== false;
      mainOnlyCheckbox.checked = stored.globalSettings.mainOnly || false;
      saveAsCheckbox.checked = stored.globalSettings.saveAs || false;
      downloadFolderInput.value = stored.globalSettings.downloadFolder || '';
      feeCambioInput.value = stored.globalSettings.feeCambio != null ? stored.globalSettings.feeCambio : 3.5;
      feeEbayInput.value = stored.globalSettings.feeEbay != null ? stored.globalSettings.feeEbay : 10;

      const ai = stored.globalSettings.ai || {};
      aiBaseUrlInput.value = ai.baseUrl || 'https://api.deepseek.com';
      aiApiKeyInput.value = ai.apiKey || '';
      aiModelInput.value = ai.model || 'deepseek-chat';
    }
  } catch (e) {
    console.error('Error cargando configuración:', e);
  }

  saveBtn.addEventListener('click', async () => {
    const maxImages = Math.min(Math.max(parseInt(maxImagesInput.value, 10) || 10, 1), 20);
    const highRes = highResCheckbox.checked;
    const mainOnly = mainOnlyCheckbox.checked;
    const saveAs = saveAsCheckbox.checked;
    const downloadFolder = sanitizeFolder(downloadFolderInput.value);
    const feeCambio = parseFloat(feeCambioInput.value);
    const feeEbay = parseFloat(feeEbayInput.value);

    const stored = (await api.storage.local.get('globalSettings')).globalSettings || {};
    const settings = {
      maxImages,
      highRes,
      mainOnly,
      saveAs,
      downloadFolder,
      feeCambio: isNaN(feeCambio) ? 3.5 : feeCambio,
      feeEbay: isNaN(feeEbay) ? 10 : feeEbay,
      ai: stored.ai
    };

    try {
      await api.storage.local.set({ globalSettings: settings });
      status.textContent = '✓ Configuración guardada correctamente';
      setTimeout(() => {
        status.textContent = '';
      }, 2000);
    } catch (e) {
      status.textContent = 'Error al guardar: ' + e.message;
    }
  });

  saveAIBtn.addEventListener('click', async () => {
    const baseUrl = aiBaseUrlInput.value.trim() || 'https://api.deepseek.com';
    const apiKey = aiApiKeyInput.value.trim();
    const model = aiModelInput.value.trim() || 'deepseek-chat';

    const stored = (await api.storage.local.get('globalSettings')).globalSettings || {};
    const settings = {
      ...stored,
      ai: { baseUrl, apiKey, model }
    };

    try {
      await api.storage.local.set({ globalSettings: settings });
      aiStatus.textContent = '✓ IA configurada correctamente';
      setTimeout(() => {
        aiStatus.textContent = '';
      }, 2000);
    } catch (e) {
      aiStatus.textContent = 'Error al guardar: ' + e.message;
    }
  });
});

function sanitizeFolder(name) {
  if (!name) return '';
  return name.replace(/[^\w\s-]/g, '').trim().substring(0, 100);
}
