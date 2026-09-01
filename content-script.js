// Compatibilidad: en Firefox `browser` devuelve Promesas de forma nativa,
// en Chrome se usa `chrome` (con soporte de Promesas desde Chrome 99).
const api = typeof browser !== 'undefined' ? browser : chrome;

// Escuchar mensajes del popup
api.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || !request.action) return true;
  if (request.action === 'ping') {
    sendResponse({ ok: true });
    return;
  }
  if (request.action === 'getImages') {
    let images = [];
    try {
      images = extractProductImages(request.highRes, request.mainOnly);
    } catch (e) {
      images = [];
    }
    if (!Array.isArray(images)) images = [];
    sendResponse(images);
    return;
  }
  if (request.action === 'getTitle') {
    let title = 'Producto_eBay';
    try {
      title = getProductTitle() || 'Producto_eBay';
    } catch (e) {}
    sendResponse(title);
    return;
  }
  if (request.action === 'getProductData') {
    try {
      sendResponse(getProductData());
    } catch (e) {
      sendResponse(null);
    }
    return;
  }
  return true;
});

function getProductTitle() {
  const titleSelectors = [
    'h1[itemprop="name"]',
    '.it-ttl',
    '#itemTitle',
    'h1.x-item-title',
    '[data-testid="x-item-title"]',
    'h1'
  ];
  for (const selector of titleSelectors) {
    const el = document.querySelector(selector);
    if (el && el.textContent.trim()) return el.textContent.trim();
  }
  return document.title.replace(/[|] eBay.*/, '').trim() || 'Producto_eBay';
}

function extractProductImages(highRes, mainOnly) {
  const imageUrls = new Set();

  // Cada estrategia se ejecuta de forma aislada para que un fallo
  // en una de ellas nunca impida obtener imágenes por las demás.
  const runSafe = (strategy) => {
    try {
      strategy();
    } catch (e) {
      // Ignorar errores de una estrategia concreta
    }
  };

  // 1) Fuentes de la GALERÍA del producto (carrusel + miniaturas + JSON-LD).
  //    Solo contienen imágenes del anuncio, nunca de la descripción.
  runSafe(() => extractFromGallery(imageUrls, highRes));
  runSafe(() => extractFromJsonLD(imageUrls, highRes, mainOnly));

  // 2) Solo si la galería no dio nada, intentar fuentes alternativas.
  if (imageUrls.size === 0) {
    runSafe(() => extractFromProductContainer(imageUrls, highRes, mainOnly));
  }
  if (imageUrls.size === 0) {
    runSafe(() => extractFromSpecificSelectors(imageUrls, highRes, mainOnly));
  }
  if (imageUrls.size === 0) {
    runSafe(() => extractFromGlobalData(imageUrls, highRes, mainOnly));
  }
  if (imageUrls.size === 0) {
    runSafe(() => extractFromAnyImage(imageUrls, highRes, mainOnly));
  }

  // Limpiar URLs duplicadas y no deseadas
  let result = Array.from(imageUrls).filter(url => isValidProductImage(url));

  if (mainOnly && result.length > 0) {
    // Conservar solo la primera imagen (la principal)
    result = [result[0]];
  }
  return result;
}

// Extraer todas las URLs de imagen de un elemento (img o fondo)
function collectImageUrlsFromElement(el, imageUrls, highRes) {
  if (!el) return;
  const attrs = [
    'data-zoom-src',
    'data-zoom-image',
    'data-imageurl',
    'data-hires',
    'data-full-image',
    'data-src',
    'data-original',
    'data-lazy-src'
  ];
  const urls = [];
  attrs.forEach(a => {
    const v = el.getAttribute && el.getAttribute(a);
    if (v) urls.push(v);
  });
  if (el.tagName === 'IMG') {
    if (el.src) urls.push(el.src);
    if (el.currentSrc) urls.push(el.currentSrc);
  }
  if (el.style && el.style.backgroundImage) {
    const m = el.style.backgroundImage.match(/url\(['"]?([^'"]+)['"]?\)/);
    if (m) urls.push(m[1]);
  }
  urls.forEach(u => {
    if (u && isValidProductImage(u)) {
      imageUrls.add(highRes ? getHighResUrl(u) : u);
    }
  });
}

// Galería del producto: carrusel principal + tira de miniaturas.
// Es la fuente que contiene EXACTAMENTE las imágenes del anuncio.
function extractFromGallery(imageUrls, highRes) {
  const gallerySelectors = [
    '[data-testid="ux-image-carousel-container"]',
    '.ux-image-carousel-container',
    '.ux-image-carousel',
    '[data-testid="ux-image"]',
    '.ux-image',
    '#mainImgHld',
    '#viImage',
    '#PicturePanel',
    '.vi-image-gallery'
  ];

  const containers = [];
  for (const sel of gallerySelectors) {
    const found = document.querySelector(sel);
    if (found) containers.push(found);
  }

  containers.forEach(container => {
    container.querySelectorAll('img').forEach(img => collectImageUrlsFromElement(img, imageUrls, highRes));
    container.querySelectorAll('[style*="background-image"]').forEach(el => collectImageUrlsFromElement(el, imageUrls, highRes));
  });

  // La tira de miniaturas suele contener TODAS las imágenes (a veces separada
  // del carrusel principal), por eso se recorre aparte.
  document.querySelectorAll(
    '.ux-image-carousel-thumbnail img, ' +
    '.ux-image-carousel-thumbnails img, ' +
    '.ux-image-carousel-thumbnail-wrapper img, ' +
    '.ux-image-strip img, ' +
    '[data-testid="ux-image-carousel-thumb"] img'
  ).forEach(img => collectImageUrlsFromElement(img, imageUrls, highRes));
}

// Extraer del script JSON-LD que contiene datos del producto
function extractFromJsonLD(imageUrls, highRes, mainOnly) {
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  scripts.forEach(script => {
    try {
      const data = JSON.parse(script.textContent);
      findProductImagesInJSONLD(data, imageUrls, highRes, mainOnly);
    } catch (e) {}
  });
}

function isProductType(typeData) {
  const types = Array.isArray(typeData) ? typeData : [typeData];
  return types.some(t =>
    t === 'Product' ||
    t === 'IndividualProduct' ||
    t === 'Offer'
  );
}

function findProductImagesInJSONLD(obj, imageUrls, highRes, mainOnly, depth = 0, seen = new WeakSet()) {
  if (!obj || typeof obj !== 'object' || depth > 5) return;
  if (seen.has(obj)) return;
  seen.add(obj);
  if (Array.isArray(obj)) {
    obj.forEach(item => findProductImagesInJSONLD(item, imageUrls, highRes, mainOnly, depth + 1, seen));
    return;
  }
  // Si es un objeto Product, buscar la propiedad image
  if (isProductType(obj['@type'])) {
    const images = obj.image || obj.images || [];
    const list = Array.isArray(images) ? images : [images];
    list.forEach(url => {
      if (typeof url === 'string' && isValidProductImage(url)) {
        const finalUrl = highRes ? getHighResUrl(url) : url;
        imageUrls.add(finalUrl);
      } else if (url && typeof url === 'object' && url.url) {
        const finalUrl = highRes ? getHighResUrl(url.url) : url.url;
        if (isValidProductImage(finalUrl)) {
          imageUrls.add(finalUrl);
        }
      }
    });
  }
  // Recorrer el resto del objeto por si hay imágenes anidadas
  for (const [key, value] of Object.entries(obj)) {
    if (key !== 'image' && key !== 'images') {
      findProductImagesInJSONLD(value, imageUrls, highRes, mainOnly, depth + 1, seen);
    }
  }
}

// Extraer del contenedor principal del producto
function extractFromProductContainer(imageUrls, highRes, mainOnly) {
  // Selectores típicos del contenedor principal de eBay
  const containerSelectors = [
    '#mainContent',
    '.main-content',
    '[data-testid="x-item-title"]',
    '.item-main-content',
    '.vi-content',
    '#CenterPanel',
    '#LeftSummaryPanel',
    '.main-container',
    '.ux-layout-section'
  ];

  let container = null;
  for (const sel of containerSelectors) {
    container = document.querySelector(sel);
    if (container) break;
  }

  if (!container) {
    // Fallback: buscar el ancestro común de la imagen principal y el título
    const title = document.querySelector('h1[itemprop="name"], h1.x-item-title, #itemTitle');
    if (title) {
      container = title.closest('div[class*="main"], div[id*="main"], section');
      if (!container && title.parentElement) {
        container = title.parentElement.parentElement;
      }
    }
  }

  if (container) {
    // Dentro del contenedor, buscar imágenes con selectores específicos de producto
    const imgSelectors = [
      '.ux-image-carousel-item img',
      '.ux-image-carousel-container img',
      '.ux-image-carousel-wrapper img',
      '.ux-image-wrapper img',
      '[data-testid="ux-image"] img',
      '.image-treatment img',
      '.img-wrapper img',
      '#PicturePanel img',
      '.item-image img',
      '.main-image img',
      '#mainImgHld img',
      '#icImg',
      'img[data-zoom-src]',
      'img[data-zoom-image]',
      'img[data-src]',
      'img[data-original]',
      'img[data-lazy-src]',
      'img[data-imageurl]',
      'img[src*="ebayimg.com"]'
    ];

    const processedImgs = new Set();
    imgSelectors.forEach(selector => {
      container.querySelectorAll(selector).forEach(img => {
        if (processedImgs.has(img)) return;
        processedImgs.add(img);
        const urls = [
          img.getAttribute('data-zoom-src'),
          img.getAttribute('data-zoom-image'),
          img.getAttribute('data-src'),
          img.getAttribute('data-original'),
          img.getAttribute('data-lazy-src'),
          img.getAttribute('data-full-image'),
          img.getAttribute('data-hires'),
          img.getAttribute('data-imageurl'),
          img.src,
          img.currentSrc
        ];
        urls.forEach(url => {
          if (url && isValidProductImage(url)) {
            const finalUrl = highRes ? getHighResUrl(url) : url;
            if (!mainOnly || isMainImage(img)) {
              imageUrls.add(finalUrl);
            }
          }
        });
      });
    });

    // También extraer de atributos background-image dentro del contenedor
    container.querySelectorAll('[style*="background-image"]').forEach(el => {
      const bg = el.style.backgroundImage;
      const match = bg.match(/url\(['"]?([^'"]+)['"]?\)/);
      if (match && isValidProductImage(match[1])) {
        const finalUrl = highRes ? getHighResUrl(match[1]) : match[1];
        if (!mainOnly || isMainImage(el)) imageUrls.add(finalUrl);
      }
    });
  }
}

// Extraer de selectores muy específicos (si no se encontró contenedor)
function extractFromSpecificSelectors(imageUrls, highRes, mainOnly) {
  const selectors = [
    '.ux-image-carousel-item img',
    '.ux-image-carousel-container img',
    '.ux-image-carousel-wrapper img',
    '[data-testid="ux-image"] img',
    '.image-treatment img',
    '.img-wrapper img',
    '#PicturePanel img',
    '#icImg',
    'img[data-zoom-src]',
    'img[data-zoom-image]',
    'img[data-src]',
    'img[data-original]'
  ];
  selectors.forEach(selector => {
    document.querySelectorAll(selector).forEach(img => {
      const urls = [
        img.getAttribute('data-zoom-src'),
        img.getAttribute('data-zoom-image'),
        img.getAttribute('data-src'),
        img.getAttribute('data-original'),
        img.src,
        img.currentSrc
      ];
      urls.forEach(url => {
        if (url && isValidProductImage(url)) {
          const finalUrl = highRes ? getHighResUrl(url) : url;
          if (!mainOnly || isMainImage(img)) imageUrls.add(finalUrl);
        }
      });
    });
  });
}

// Extraer de datos globales (como último recurso)
function extractFromGlobalData(imageUrls, highRes, mainOnly) {
  // Buscar en window.__INITIAL_STATE__ o similar
  const possibleGlobals = [
    '__INITIAL_STATE__',
    '__PRELOADED_STATE__',
    '__APOLLO_STATE__',
    '__NEXT_DATA__',
    '__DATA__'
  ];
  for (const globalName of possibleGlobals) {
    try {
      const data = window[globalName];
      if (data) {
        findImagesInObject(data, imageUrls, highRes, mainOnly);
      }
    } catch (e) {}
  }
}

// Último recurso: recorrer todas las imágenes del documento
function extractFromAnyImage(imageUrls, highRes, mainOnly) {
  document.querySelectorAll('img[src], img[data-src], img[data-zoom-src]').forEach(img => {
    const urls = [
      img.getAttribute('data-zoom-src'),
      img.getAttribute('data-zoom-image'),
      img.getAttribute('data-src'),
      img.getAttribute('data-original'),
      img.src,
      img.currentSrc
    ];
    urls.forEach(url => {
      if (url && isValidProductImage(url)) {
        const finalUrl = highRes ? getHighResUrl(url) : url;
        if (!mainOnly || isMainImage(img)) imageUrls.add(finalUrl);
      }
    });
  });
}

function findImagesInObject(obj, imageUrls, highRes, mainOnly, depth = 0, seen = new WeakSet()) {
  if (!obj || typeof obj !== 'object' || depth > 10) return;
  if (seen.has(obj)) return;
  seen.add(obj);
  if (Array.isArray(obj)) {
    obj.forEach(item => findImagesInObject(item, imageUrls, highRes, mainOnly, depth + 1, seen));
    return;
  }
  for (const [key, value] of Object.entries(obj)) {
    const keyLower = String(key).toLowerCase();
    if (typeof value === 'string') {
      if (keyLower.includes('image') || keyLower.includes('img') || keyLower.includes('photo') || keyLower.includes('picture')) {
        if (value.startsWith('http') && isValidProductImage(value)) {
          const finalUrl = highRes ? getHighResUrl(value) : value;
          imageUrls.add(finalUrl);
        }
      }
    } else if (Array.isArray(value)) {
      value.forEach(item => {
        if (typeof item === 'string' && item.startsWith('http') && isValidProductImage(item)) {
          const finalUrl = highRes ? getHighResUrl(item) : item;
          imageUrls.add(finalUrl);
        } else if (item && typeof item === 'object') {
          const refUrl = item.url || item.src || item.image;
          if (typeof refUrl === 'string' && refUrl.startsWith('http') && isValidProductImage(refUrl)) {
            const finalUrl = highRes ? getHighResUrl(refUrl) : refUrl;
            imageUrls.add(finalUrl);
          }
        }
      });
    } else if (typeof value === 'object') {
      findImagesInObject(value, imageUrls, highRes, mainOnly, depth + 1, seen);
    }
  }
}

// Funciones auxiliares
function getHighResUrl(url) {
  if (!url) return url;
  if (url.includes('ebayimg.com')) {
    url = url.replace(/s-l\d+/, 's-l1600');
    url = url.replace(/s-l64/, 's-l1600');
    url = url.replace(/s-l100/, 's-l1600');
    url = url.replace(/s-l200/, 's-l1600');
    url = url.replace(/s-l300/, 's-l1600');
    url = url.replace(/s-l400/, 's-l1600');
    url = url.replace(/s-l500/, 's-l1600');
    url = url.replace(/s-l600/, 's-l1600');
    url = url.replace(/s-l800/, 's-l1600');
    url = url.replace(/s-l1000/, 's-l1600');
  }
  url = url.replace(/&width=\d+/, '');
  url = url.replace(/&height=\d+/, '');
  url = url.replace(/\?w=\d+/, '');
  url = url.replace(/\?h=\d+/, '');
  return url;
}

function isMainImage(element) {
  if (!element) return true;
  const item = element.closest('[class*="ux-image-carousel-item"], [data-testid="ux-image"], .ux-image-carousel-wrapper');
  if (item) {
    const index = item.getAttribute('data-index');
    if (index !== null && index !== '') {
      return index === '0' || index === '1';
    }
    const ariaLabel = (item.getAttribute('aria-label') || '').trim().toLowerCase();
    if (ariaLabel) {
      return (
        /image 1 of|image 1\b|1 de|1 of|1\/|imagen 1|foto 1|^1\./.test(ariaLabel) ||
        /^(1)([^0-9]|$)/.test(ariaLabel)
      );
    }
  }
  // Si no se puede determinar, considerar principal
  return true;
}

function isValidProductImage(url) {
  if (!url || typeof url !== 'string') return false;
  url = url.trim();
  if (url.startsWith('//')) url = 'https:' + url;
  if (!url.startsWith('http://') && !url.startsWith('https://')) return false;

  // Debe contener ebayimg.com o ser del dominio de eBay y no ser iconos/logos
  const urlLower = url.toLowerCase();
  if (!urlLower.includes('ebayimg.com') && !urlLower.includes('ebay.com')) return false;

  // Excluir patrones claramente no relacionados con el producto
  const excludedPatterns = [
    'icon', 'logo', 'avatar', 'sprite', 'pixel', 'tracking',
    'analytics', 'pixel.gif', 'spacer', 'blank', 'placeholder',
    '.svg', '.gif', '.ico', '.css', '.js', 'button', 'badge',
    'signature', 'feedback', 'warranty'
  ];
  if (excludedPatterns.some(pattern => urlLower.includes(pattern))) return false;

  // Aceptar solo formatos de imagen
  if (!/\.(jpg|jpeg|png|webp|avif)/i.test(urlLower)) return false;

  return true;
}

// =====================================================
// SCRAPPING COMPLETO DEL PRODUCTO (para la web de reventa)
// =====================================================

function getProductData() {
  const priceInfo = extractPrice();
  return {
    url: location.href,
    itemId: extractItemId(),
    title: getProductTitle(),
    price: priceInfo.amount || '',
    currency: priceInfo.currency || '',
    description: extractDescription(),
    specs: extractSpecs(),
    images: extractProductImages(true, false)
  };
}

function extractItemId() {
  const m = location.pathname.match(/\/itm\/(\d+)/i);
  return m ? m[1] : '';
}

function extractPrice() {
  // 1) Selectores del precio principal en el DOM
  const priceSelectors = [
    '[data-testid="x-price-primary"]',
    '.x-price-primary',
    '#prcIsum',
    '#mm-saleDscPrc',
    '[itemprop="price"]',
    '.vi-price',
    '.item-price'
  ];
  for (const sel of priceSelectors) {
    const el = document.querySelector(sel);
    if (el && el.textContent.trim()) {
      const parsed = parsePriceText(el.textContent);
      if (parsed.amount) return parsed;
    }
  }

  // 2) JSON-LD (offers.price / priceCurrency)
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    try {
      const data = JSON.parse(script.textContent);
      const offer = findOfferInJSONLD(data);
      if (offer && offer.price !== undefined && offer.price !== null && offer.price !== '') {
        return {
          amount: String(offer.price),
          currency: offer.priceCurrency || ''
        };
      }
    } catch (e) {}
  }
  return { amount: '', currency: '' };
}

function findOfferInJSONLD(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 6) return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const r = findOfferInJSONLD(item, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (obj['@type'] === 'Offer' || obj.price !== undefined) return obj;
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') {
      const r = findOfferInJSONLD(value, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

function parsePriceText(txt) {
  const text = String(txt).trim();
  // Detectar moneda por texto
  let currency = '';
  if (/COP/i.test(text)) currency = 'COP';
  else if (/US\s*\$|USD/i.test(text)) currency = 'USD';
  else if (/€|EUR/i.test(text)) currency = 'EUR';
  else if (/\$/i.test(text)) currency = 'USD';

  // Quedarse con la parte numérica (con separadores)
  const numMatch = text.match(/\d[\d.,]*/);
  if (!numMatch) return { amount: '', currency };
  return { amount: numMatch[0], currency };
}

function extractDescription() {
  // 1) Contenedores directos de la descripción
  const selectors = [
    '[data-testid="x-item-description"]',
    '.d-item-description',
    '#desc_div',
    '.item-description',
    '[itemprop="description"]',
    '.ux-collapse-item-text'
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el && el.textContent.trim()) return el.textContent.trim();
  }

  // 2) iframe de la descripción (solo si es del mismo origen)
  const iframes = document.querySelectorAll('iframe');
  for (const iframe of iframes) {
    const title = (iframe.title || '').toLowerCase();
    if (title.includes('desc') || title.includes('description') || iframe.id === 'desc_ifr') {
      try {
        const doc = iframe.contentDocument;
        if (doc && doc.body && doc.body.textContent.trim()) {
          return doc.body.textContent.trim();
        }
      } catch (e) {
        // iframe de otro origen: no accesible, continuar
      }
    }
  }
  return '';
}

function extractSpecs() {
  const specs = {};
  // Estructura moderna: .ux-labels-values con labels y values
  const rows = document.querySelectorAll('.ux-labels-values');
  rows.forEach(row => {
    const labelEl = row.querySelector('.ux-labels-values__labels');
    const valueEl = row.querySelector('.ux-labels-values__values');
    if (labelEl && valueEl) {
      const k = labelEl.textContent.trim();
      const v = valueEl.textContent.trim();
      if (k && v) specs[k] = v;
    }
  });

  // Alternativa por data-testid
  if (Object.keys(specs).length === 0) {
    const labels = document.querySelectorAll('[data-testid="ux-labels-values--labels"]');
    const values = document.querySelectorAll('[data-testid="ux-labels-values__values"]');
    labels.forEach((labelEl, i) => {
      const valueEl = values[i];
      if (labelEl && valueEl) {
        const k = labelEl.textContent.trim();
        const v = valueEl.textContent.trim();
        if (k && v) specs[k] = v;
      }
    });
  }

  // Alternativa legacy: tabla de características
  if (Object.keys(specs).length === 0) {
    document.querySelectorAll('.itemAttr tr, #viTabs_0_is .attrRow').forEach(row => {
      const cells = row.querySelectorAll('td');
      if (cells.length >= 2) {
        const k = cells[0].textContent.trim();
        const v = cells[1].textContent.trim();
        if (k && v) specs[k] = v;
      }
    });
  }
  return specs;
}
