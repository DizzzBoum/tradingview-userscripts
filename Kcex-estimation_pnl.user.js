// ==UserScript==
// @name         KCEX - estimation PnL au TP/SL
// @namespace    kcex-estimation-pnl
// @version      1.0
// @description  Affiche sous les champs TP/SL de KCEX Futures la perte/gain estimé au SL et au TP, et calcule la taille de position pour un risque fixe. Lecture seule : n'envoie aucun ordre.
// @downloadURL  https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Kcex-estimation_pnl.user.js
// @updateURL    https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Kcex-estimation_pnl.user.js
// @match        https://www.kcex.com/*
// @match        https://kcex.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==
(function () {
  'use strict';

  // --- Réglages ---------------------------------------------------------
  const FEE_OPEN = 0;        // frais d'ouverture (maker 0 %). Mettre 0.0001 si tu ouvres en market (taker 0,01 %)
  const FEE_CLOSE = 0.0001;  // frais de clôture au TP/SL (taker 0,01 %)
  // ----------------------------------------------------------------------

  const TID = 'futures-exchange-order-form-';
  const BOX_ID = 'kcex-pnl-estimate-box';
  const LS_KEY = 'kcexPnlRiskUsdt';

  if (document.getElementById(BOX_ID + '-guard')) return;
  const guard = document.createElement('meta');
  guard.id = BOX_ID + '-guard';
  document.head.appendChild(guard);

  const q = (id) => document.querySelector('[data-testid="' + TID + id + '"]');

  // Lit un nombre au format US (74,488.5), FR (74 488,5) ou brut (74488.5)
  function num(raw) {
    if (raw == null) return NaN;
    let s = String(raw).trim().replace(/[\s\u00a0\u202f]/g, '');
    const m = s.match(/[\d.,]+/);
    if (!m) return NaN;
    s = m[0];
    const d = s.lastIndexOf('.'), c = s.lastIndexOf(',');
    if (d > -1 && c > -1) {
      s = d > c ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
    } else if (c > -1) {
      s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    }
    const v = parseFloat(s);
    return isFinite(v) ? v : NaN;
  }

  function fmt(n, max) {
    if (!isFinite(n)) return '–';
    return n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: max == null ? 4 : max });
  }

  function setInputValue(el, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function lsGet() {
    try { return localStorage.getItem(LS_KEY) || ''; } catch (e) { return ''; }
  }
  function lsSet(v) {
    try { localStorage.setItem(LS_KEY, v); } catch (e) { /* rien */ }
  }

  function getEntry() {
    const p = num((q('price-input') || {}).value);
    if (p > 0) return p;
    const last = document.querySelector('[data-testid="futures-exchange-order-book-last-price"]');
    return last ? num(last.textContent) : NaN;
  }

  function getLeverage() {
    const el = q('leverage-button');
    const m = el && el.textContent.match(/(\d+(?:\.\d+)?)\s*[xX]/);
    return m ? parseFloat(m[1]) : NaN;
  }

  function buildBox() {
    const box = document.createElement('div');
    box.id = BOX_ID;
    box.style.cssText = 'margin-top:10px;padding:8px 10px;border:1px solid var(--border-primary,#2b2e33);' +
      'border-radius:6px;font-size:12px;line-height:1.6;color:var(--text-secondary,#87909f);';
    box.innerHTML =
      '<div style="color:var(--text-primary,#f2f4f6);font-weight:600;margin-bottom:2px">Estimation PnL</div>' +
      '<div data-k="msg"></div>' +
      '<div data-k="sl"></div>' +
      '<div data-k="tp"></div>' +
      '<div data-k="info"></div>' +
      '<div style="margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
        '<span>Risque fixe</span>' +
        '<input data-k="risk" type="text" inputmode="decimal" placeholder="ex : 1" style="width:60px;padding:2px 6px;' +
          'border:1px solid var(--border-primary,#2b2e33);border-radius:4px;background:transparent;color:var(--text-primary,#f2f4f6)">' +
        '<span>USDT</span>' +
        '<button data-k="apply" type="button" style="padding:2px 8px;border:1px solid var(--border-primary,#2b2e33);' +
          'border-radius:4px;background:transparent;color:var(--text-primary,#f2f4f6);cursor:pointer">Remplir la Qty</button>' +
      '</div>' +
      '<div data-k="size" style="margin-top:2px"></div>' +
      '<div style="margin-top:4px;opacity:.7">Estimation indicative : hors funding et slippage.</div>';

    const riskInput = box.querySelector('[data-k="risk"]');
    riskInput.value = lsGet();
    riskInput.addEventListener('input', () => lsSet(riskInput.value));

    box.querySelector('[data-k="apply"]').addEventListener('click', () => {
      const need = parseFloat(box.dataset.needQty);
      const qty = q('quantity-input');
      if (qty && need > 0) setInputValue(qty, Math.floor(need * 100) / 100);
    });
    return box;
  }

  function put(box, key, text, color) {
    const el = box.querySelector('[data-k="' + key + '"]');
    if (!el) return;
    el.textContent = text;
    el.style.color = color || '';
  }

  function update() {
    const anchor = q('tpsl-checkbox');
    const tpEl = q('tpsl-take-profit-price-input');
    const slEl = q('tpsl-stop-loss-price-input');
    let box = document.getElementById(BOX_ID);

    if (!anchor || !tpEl || !slEl) {
      if (box) box.style.display = 'none';
      return;
    }
    if (!box) {
      box = buildBox();
      anchor.insertAdjacentElement('afterend', box);
    } else if (box.previousElementSibling !== anchor) {
      anchor.insertAdjacentElement('afterend', box);
    }
    box.style.display = '';
    box.dataset.needQty = '';

    const UP = 'var(--up-color,#0bba74)', DOWN = 'var(--down-color,#ff4761)';
    ['msg', 'sl', 'tp', 'info', 'size'].forEach((k) => put(box, k, ''));

    // Les champs TP/SL doivent être en "By trigger price"
    const tpType = (q('tpsl-take-profit-calc-type-select') || {}).textContent || '';
    const slType = (q('tpsl-stop-loss-calc-type-select') || {}).textContent || '';
    if ((tpType && !/price/i.test(tpType)) || (slType && !/price/i.test(slType))) {
      put(box, 'msg', 'Passe TP et SL en « By trigger price » pour avoir l\'estimation.');
      return;
    }

    const entry = getEntry();
    const tp = num(tpEl.value);
    const sl = num(slEl.value);
    const lev = getLeverage();

    // Taille de position (notional, en USDT)
    const unit = ((q('unit-select-button') || {}).textContent || '');
    const qtyRaw = num((q('quantity-input') || {}).value);
    let notional = NaN;
    if (qtyRaw > 0) {
      if (/USDT/i.test(unit)) notional = qtyRaw;
      else if (/BTC|ETH|SOL/i.test(unit) && entry > 0) notional = qtyRaw * entry;
    }

    if (!(entry > 0)) { put(box, 'msg', 'Prix d\'entrée introuvable.'); return; }
    if (!(sl > 0) && !(tp > 0)) { put(box, 'msg', 'Renseigne un TP et/ou un SL.'); return; }

    // Sens du trade déduit du SL/TP
    let side = null;
    if (sl > 0 && tp > 0) {
      if (tp > entry && sl < entry) side = 'long';
      else if (tp < entry && sl > entry) side = 'short';
    } else if (sl > 0) side = sl < entry ? 'long' : 'short';
    else if (tp > 0) side = tp > entry ? 'long' : 'short';
    if (!side) { put(box, 'msg', 'TP/SL incohérents avec le prix d\'entrée.', DOWN); return; }

    const dist = (px) => Math.abs(px - entry) / entry; // distance relative
    const closeFee = (px) => FEE_CLOSE * (px / entry);  // frais de clôture par unité de notional
    put(box, 'info', 'Sens déduit : ' + side.toUpperCase() + ' · entrée ' + fmt(entry, 2) +
      (lev > 0 ? ' · levier ' + lev + 'x' : ''));

    // Taille nécessaire pour un risque fixe
    const risk = num(box.querySelector('[data-k="risk"]').value);
    if (sl > 0 && risk > 0) {
      const perUnit = dist(sl) + FEE_OPEN + closeFee(sl);
      const need = risk / perUnit;
      box.dataset.needQty = String(need);
      put(box, 'size', 'Pour risquer ' + fmt(risk, 2) + ' USDT au SL : Qty ≈ ' + fmt(need, 2) + ' USDT' +
        (lev > 0 ? ' (marge ≈ ' + fmt(need / lev, 2) + ' USDT)' : ''));
    } else if (!(sl > 0)) {
      put(box, 'size', 'Renseigne un SL pour calculer la taille.');
    }

    if (!(notional > 0)) {
      put(box, 'msg', unit && !/USDT/i.test(unit) && qtyRaw > 0
        ? 'Unité « ' + unit.trim() + ' » non gérée : passe la Qty en USDT.'
        : 'Saisis une Qty (USDT) pour voir l\'estimation.');
      return;
    }

    const margin = lev > 0 ? notional / lev : NaN;
    const line = (label, px, win) => {
      const gross = notional * dist(px) * (win ? 1 : -1);
      const fees = notional * FEE_OPEN + notional * (px / entry) * FEE_CLOSE;
      const net = gross - fees;
      const roi = margin > 0 ? ' · ROI ' + fmt((net / margin) * 100, 2) + ' %' : '';
      return label + ' : ' + (net >= 0 ? '+' : '') + fmt(net, 4) + ' USDT' +
        ' (frais ≈ ' + fmt(fees, 4) + ')' + roi;
    };
    // SL : perte ; TP : gain (le côté est déjà validé plus haut)
    if (sl > 0) put(box, 'sl', line('Au SL', sl, false), DOWN);
    if (tp > 0) put(box, 'tp', line('Au TP', tp, true), UP);
  }

  setInterval(update, 400);
  update();
})();
