// ==UserScript==
// @name         KCEX - nettoyer le prix collé
// @namespace    kcex-copie-price
// @version      1.0
// @description  Corrige le collage de prix au format 74,488.5 dans les champs de KCEX (la virgule des milliers était lue comme une virgule décimale).
// @downloadURL  https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Kcex-copie_price.user.js
// @updateURL    https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Kcex-copie_price.user.js
// @match        https://www.kcex.com/*
// @match        https://kcex.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(function () {
  function clean(raw) {
    const s = raw.trim().replace(/[\s\u00a0\u202f]/g, '');
    if (!/^[\d.,]+$/.test(s)) return null;
    const d = s.lastIndexOf('.'), c = s.lastIndexOf(',');
    if (d > -1 && c > -1) {
      return d > c ? s.replace(/,/g, '')                       // 74,488.5
                   : s.replace(/\./g, '').replace(',', '.');   // 74.488,5
    }
    if (c > -1) {
      return /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '')  // 74,488
                                          : s.replace(',', '.');  // 0,7608
    }
    return s;
  }
  document.addEventListener('paste', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement)) return;
    const txt = (e.clipboardData || window.clipboardData).getData('text');
    const out = clean(txt);
    if (out === null || out === txt.trim()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const a = el.selectionStart ?? el.value.length;
    const b = el.selectionEnd ?? el.value.length;
    setter.call(el, el.value.slice(0, a) + out + el.value.slice(b));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, true);
})();
