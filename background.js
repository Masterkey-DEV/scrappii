// Compatibilidad: en Firefox `browser` devuelve Promesas, en Chrome se usa `chrome`.
const api = typeof browser !== 'undefined' ? browser : chrome;

// Script de fondo para manejar descargas si es necesario
api.runtime.onInstalled.addListener(() => {
  console.log('Extensión de eBay instalada');
});
