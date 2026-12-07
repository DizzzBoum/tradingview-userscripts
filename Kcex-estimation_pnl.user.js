// ==UserScript==
// @name         KCEX - estimation PnL au TP/SL
// @namespace    kcex-estimation-pnl
// @version      3.1
// @description  KCEX Futures : estimation PnL en direct, perte cible au SL (USDT ou % du capital, boutons 0,5 % / 1 %) et synchro automatique de l'outil Position du graphique vers les champs Entrée / TP / SL. Ne valide jamais l'ordre.
// @downloadURL  https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Kcex-estimation_pnl.user.js
// @updateURL    https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Kcex-estimation_pnl.user.js
// @match        https://www.kcex.com/*
// @match        https://kcex.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==
(function () {
  'use strict';

  // --- Réglages ---------------------------------------------------------
  const FEE_OPEN = 0;          // frais d'ouverture (maker 0 %). Mettre 0.0001 si tu ouvres en market (taker 0,01 %)
  const FEE_CLOSE = 0.0001;    // frais de clôture au TP/SL (taker 0,01 %)
  const PRESETS = [0.5, 1];    // boutons « % du capital »
  const CAPITAL_MANUEL = null; // ex : 500 pour forcer le capital des boutons % (sinon lu sur la page)
  const TICK_MANUEL = null;    // ex : 0.01 pour forcer la taille d'un tick si la lecture automatique se trompe
  const AUTO_ACTIVER_TPSL = true; // coche la case TP/SL toute seule quand la synchro en a besoin
  const SYNC_MS = 250;         // fréquence de lecture de l'outil Position
  const NEON = '0,255,65';     // liseré « Matrix » (RGB)
  // ----------------------------------------------------------------------

  let feesOn = true;
  const fo = () => (feesOn ? FEE_OPEN : 0);
  const fc = () => (feesOn ? FEE_CLOSE : 0);
  const TID = 'futures-exchange-order-form-';
  const BOX_ID = 'kcex-pnl-estimate-box';
  const LS_KEY = 'kcexPnlRiskUsdt'; // même clé qu'avant : la perte cible déjà saisie est conservée

  if (document.getElementById(BOX_ID + '-guard')) return;
  const guard = document.createElement('meta');
  guard.id = BOX_ID + '-guard';
  document.head.appendChild(guard);

  const q = (id) => document.querySelector('[data-testid="' + TID + id + '"]');
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(LS_KEY + k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(LS_KEY + k, v); } catch (e) { /* rien */ } },
  };

  // Lit un nombre au format US (74,488.5), FR (74 488,5) ou brut (74488.5)
  function num(raw) {
    if (raw == null) return NaN;
    let s = String(raw).trim().replace(/[\s  ]/g, '');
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
    const mx = max == null ? 4 : max;
    return n.toLocaleString('fr-FR', { minimumFractionDigits: Math.min(2, mx), maximumFractionDigits: mx });
  }
  // montant : 2 décimales au-dessus de 1 USDT, 4 en dessous
  const fmtAmt = (n) => fmt(n, Math.abs(n) >= 1 ? 2 : 4);

  function setInputValue(el, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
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

  // Lit en une passe les libellés « Buy / Sell / Max Long / Max Short / Wallet Balance / Available » et leur valeur en USDT
  const LABELS = ['buy', 'sell', 'max long', 'max short', 'wallet balance', 'available'];
  function scanLabels() {
    const out = {};
    for (const e of document.querySelectorAll('span,div')) {
      if (e.children.length) continue;
      const t = e.textContent.trim().toLowerCase();
      if (t.length > 16 || LABELS.indexOf(t) < 0) continue;
      let n = e;
      for (let hop = 0; hop < 3 && n; hop++, n = n.parentElement) {
        const sib = n.nextElementSibling;
        if (sib && /USDT/i.test(sib.textContent) && sib.textContent.length < 40) {
          const v = num(sib.textContent);
          if (isFinite(v) && (out[t] == null || (t === 'available' && !(out[t] > 0)))) out[t] = v;
          break;
        }
      }
    }
    return out;
  }

  function sliderPct() {
    const h = document.querySelector('.ant-slider-handle[role="slider"]');
    return h ? parseFloat(h.getAttribute('aria-valuenow')) : NaN;
  }

  // --- Interface (compacte) ----------------------------------------------
  const UP = 'var(--up-color,#0bba74)', DOWN = 'var(--down-color,#ff4761)', WARN = '#ffb74d';
  const N = (a) => 'rgba(' + NEON + ',' + a + ')';

  function injectCss() {
    if (document.getElementById(BOX_ID + '-css')) return;
    const st = document.createElement('style');
    st.id = BOX_ID + '-css';
    st.textContent =
      '#' + BOX_ID + '{position:relative;margin-top:8px;padding:5px 8px 6px;border:1px solid var(--border-primary,#2b2e33);' +
        'border-radius:6px;font-size:11px;line-height:1.45;color:var(--text-secondary,#87909f)}' +
      '#' + BOX_ID + ' .kp-row{display:flex;align-items:center;gap:6px;min-width:0}' +
      '#' + BOX_ID + ' .kp-one{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}' +
      '#' + BOX_ID + ' .kp-head{cursor:pointer;user-select:none;color:var(--text-primary,#f2f4f6)}' +
      '#' + BOX_ID + ' .kp-brand{font-size:9px;opacity:.55;letter-spacing:.5px;margin-left:auto}' +
      '#' + BOX_ID + ' .kp-res{min-height:32px}' +
      '#' + BOX_ID + '[data-collapsed="1"] .kp-extra{display:none}' +
      '#' + BOX_ID + ' .kp-chk{display:flex;gap:3px;align-items:center;cursor:pointer;white-space:nowrap}' +
      '#' + BOX_ID + ' .kp-field{padding:1px 5px;border:1px solid var(--border-primary,#2b2e33);border-radius:4px;' +
        'background:transparent;color:var(--text-primary,#f2f4f6);font-size:11px}' +
      '#' + BOX_ID + ' .kp-btn{padding:2px 8px;border:1px solid var(--border-primary,#2b2e33);border-radius:4px;' +
        'background:transparent;color:var(--text-primary,#f2f4f6);cursor:pointer;font-size:11px}' +
      '#' + BOX_ID + ' .kp-pre{flex:1;padding:6px 4px;border:1px solid ' + N(.45) + ';border-radius:6px;background:' + N(.06) + ';' +
        'color:#d2ffe0;font-size:13px;font-weight:600;cursor:pointer;line-height:1.15;transition:background .15s,border-color .15s}' +
      '#' + BOX_ID + ' .kp-pre:hover{background:' + N(.14) + ';border-color:' + N(.8) + '}' +
      '#' + BOX_ID + ' .kp-pre small{display:block;font-size:10px;font-weight:400;opacity:.7}' +
      '.kp-glow{box-shadow:0 0 0 1px ' + N(.6) + ',0 0 6px ' + N(.25) + '!important;transition:box-shadow .35s}';
    document.head.appendChild(st);
  }

  function pctLabel(p) { return String(p).replace('.', ',') + ' %'; }

  function buildBox() {
    injectCss();
    const box = document.createElement('div');
    box.id = BOX_ID;
    box.innerHTML =
      '<div class="kp-row kp-head" data-k="head"><span data-k="arrow">▾</span><b>Estimation PnL</b>' +
        '<span data-k="side" class="kp-one" style="opacity:.8"></span><span class="kp-brand">SSABC</span></div>' +
      '<div class="kp-row kp-extra"><label class="kp-chk"><input data-k="sync" type="checkbox" checked>Synchro outil Position</label>' +
        '<span data-k="sy" class="kp-one" style="flex:1;text-align:right"></span></div>' +
      '<div class="kp-res"><div data-k="msg"></div><div data-k="sl" class="kp-one"></div><div data-k="tp" class="kp-one"></div></div>' +
      '<div class="kp-row kp-extra" style="margin-top:3px"><span>Perte au SL</span>' +
        '<input data-k="risk" class="kp-field" type="text" inputmode="decimal" placeholder="ex : 1" style="width:52px">' +
        '<select data-k="mode" class="kp-field" style="background:var(--bg-primary,#1b1d21)"><option value="usdt">USDT</option><option value="pct">% capital</option></select></div>' +
      '<div class="kp-row kp-extra" style="margin-top:4px">' +
        PRESETS.map((p) => '<button data-k="preset" data-p="' + p + '" type="button" class="kp-pre">' + pctLabel(p) + '<small></small></button>').join('') +
      '</div>' +
      '<div class="kp-row kp-extra" style="margin-top:4px">' +
        '<label class="kp-chk"><input data-k="fees" type="checkbox" checked>Frais</label>' +
        '<label class="kp-chk"><input data-k="auto" type="checkbox">Auto</label>' +
        '<button data-k="apply" type="button" class="kp-btn" style="margin-left:auto">Appliquer</button></div>' +
      '<div data-k="size" class="kp-one kp-extra" style="margin-top:2px"></div>';

    const $ = (k) => box.querySelector('[data-k="' + k + '"]');
    const setCollapsed = (c) => { box.dataset.collapsed = c ? '1' : '0'; $('arrow').textContent = c ? '▸' : '▾'; ls.set('Collapsed', c ? '1' : '0'); };
    setCollapsed(ls.get('Collapsed', '0') === '1');
    $('head').addEventListener('click', () => setCollapsed(box.dataset.collapsed !== '1'));

    $('risk').value = ls.get('', '');
    $('risk').addEventListener('input', () => ls.set('', $('risk').value));
    $('mode').value = ls.get('Mode', 'usdt') === 'pct' ? 'pct' : 'usdt';
    $('mode').addEventListener('change', () => ls.set('Mode', $('mode').value));
    $('fees').checked = ls.get('Fees', '1') !== '0';
    feesOn = $('fees').checked;
    $('fees').addEventListener('change', () => { feesOn = $('fees').checked; ls.set('Fees', feesOn ? '1' : '0'); });
    $('auto').checked = ls.get('Auto', '0') === '1';
    $('auto').addEventListener('change', () => { ls.set('Auto', $('auto').checked ? '1' : '0'); box.dataset.sig = ''; });
    $('sync').checked = ls.get('Sync', '1') !== '0';
    $('sync').addEventListener('change', () => { ls.set('Sync', $('sync').checked ? '1' : '0'); sync.last = ''; });

    $('apply').addEventListener('click', () => { update(); report(applyQty(box)); });
    box.querySelectorAll('[data-k="preset"]').forEach((b) => b.addEventListener('click', () => {
      $('mode').value = 'pct'; ls.set('Mode', 'pct');
      $('risk').value = b.dataset.p; ls.set('', b.dataset.p);
      update();
      report(applyQty(box));
    }));
    return box;
  }

  const boxEl = () => document.getElementById(BOX_ID);
  function put(box, key, text, color, title) {
    const el = box.querySelector('[data-k="' + key + '"]');
    if (!el) return;
    el.textContent = text;
    el.style.color = color || '';
    el.title = title || '';
  }

  // Petite notification discrète en haut de la page
  function toast(text, bad) {
    let t = document.getElementById(BOX_ID + '-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = BOX_ID + '-toast';
      t.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;padding:4px 12px;' +
        'border-radius:6px;font:600 12px sans-serif;background:rgba(8,12,10,.92);pointer-events:none;opacity:0;transition:opacity .25s';
      document.body.appendChild(t);
    }
    t.textContent = text;
    t.style.color = bad ? '#ff8a99' : '#7dffa0';
    t.style.border = '1px solid ' + (bad ? 'rgba(255,71,97,.6)' : N(.5));
    t.style.opacity = '1';
    clearTimeout(t._h);
    t._h = setTimeout(() => { t.style.opacity = '0'; }, 2000);
  }
  function report(r) { if (r) toast(r.msg, !r.ok); }

  // Liseré fin « Matrix » autour du champ ; reste allumé pendant le glisser, s'éteint 0,7 s après le dernier changement
  function glow(el) {
    const t = (el.closest && el.closest('.input-wrapper, .ant-input-affix-wrapper')) || el;
    t.classList.add('kp-glow');
    clearTimeout(t._kpG);
    t._kpG = setTimeout(() => t.classList.remove('kp-glow'), 700);
  }

  // --- Taille de position pour une perte cible ---------------------------
  // Règle la Qty pour que la perte au SL = perte cible. Les prix ne sont jamais modifiés.
  function applyQty(box) {
    const need = parseFloat(box.dataset.needQty);
    const qty = q('quantity-input');
    if (!qty) return { ok: false, msg: 'Champ Qty introuvable' };
    if (!(need > 0)) return { ok: false, msg: box.dataset.why || 'Renseigne le SL et la perte voulue' };
    const mx = parseFloat(box.dataset[box.dataset.side === 'short' ? 'maxS' : 'maxL']);
    let val = Math.floor(need * 100) / 100, capped = false;
    if (mx > 0 && val > mx) { val = Math.floor(mx * 100) / 100; capped = true; }
    if (/%/.test(box.dataset.unit || '') && mx > 0) {
      setInputValue(qty, Math.min(100, Math.floor((val / mx) * 10000) / 100));
    } else {
      setInputValue(qty, val);
    }
    return capped
      ? { ok: false, msg: 'Qty plafonnée au max : ' + fmt(val, 2) + ' USDT (perte voulue non atteinte)' }
      : { ok: true, msg: 'Qty réglée : ' + fmt(val, 2) + ' USDT' };
  }

  function update() {
    const anchor = q('tpsl-checkbox');
    let box = boxEl();
    if (!anchor) { if (box) box.style.display = 'none'; return; }
    if (!box) {
      box = buildBox();
      anchor.insertAdjacentElement('afterend', box);
    } else if (box.previousElementSibling !== anchor) {
      anchor.insertAdjacentElement('afterend', box);
    }
    box.style.display = '';
    box.dataset.needQty = '';
    box.dataset.why = '';

    ['msg', 'sl', 'tp', 'side', 'size'].forEach((k) => put(box, k, ''));
    const $ = (k) => box.querySelector('[data-k="' + k + '"]');

    const labels = scanLabels();
    const capital = CAPITAL_MANUEL || labels['wallet balance'] || (labels.available > 0 ? labels.available : NaN);
    const capSrc = CAPITAL_MANUEL ? 'manuel' : (labels['wallet balance'] ? 'Wallet Balance' : 'Available');
    box.querySelectorAll('[data-k="preset"]').forEach((b) => {
      const p = parseFloat(b.dataset.p);
      b.querySelector('small').textContent = capital > 0 ? '≈ ' + fmt(capital * p / 100, 2) + ' USDT' : '';
      b.title = capital > 0 ? pctLabel(p) + ' de ' + fmt(capital, 2) + ' USDT (' + capSrc + ')' : 'Capital introuvable';
    });

    const tpEl = q('tpsl-take-profit-price-input');
    const slEl = q('tpsl-stop-loss-price-input');
    if (!tpEl || !slEl) {
      put(box, 'msg', 'TP/SL désactivé : coche la case' + (AUTO_ACTIVER_TPSL ? ' (ou bouge l\'outil Position)' : '') + '.');
      return;
    }

    // Les champs TP/SL doivent être en "By trigger price"
    const tpType = (q('tpsl-take-profit-calc-type-select') || {}).textContent || '';
    const slType = (q('tpsl-stop-loss-calc-type-select') || {}).textContent || '';
    if ((tpType && !/price/i.test(tpType)) || (slType && !/price/i.test(slType))) {
      box.dataset.why = 'Passe TP et SL en « By trigger price »';
      put(box, 'msg', 'Passe TP et SL en « By trigger price » pour avoir l\'estimation.');
      return;
    }

    const entry = getEntry();
    const tp = num(tpEl.value);
    const sl = num(slEl.value);
    const lev = getLeverage();

    // Taille de position (notional, en USDT) : suit le curseur / la Qty
    const unit = ((q('unit-select-button') || {}).textContent || '');
    const qtyRaw = num((q('quantity-input') || {}).value);
    let notional = NaN;
    if (qtyRaw > 0 && /USDT/i.test(unit)) notional = qtyRaw;
    else if (qtyRaw > 0 && /BTC|ETH|SOL/i.test(unit) && entry > 0) notional = qtyRaw * entry;
    const maxL = labels['max long'], maxS = labels['max short'];
    box.dataset.maxL = isFinite(maxL) ? maxL : '';
    box.dataset.maxS = isFinite(maxS) ? maxS : '';
    box.dataset.unit = unit;

    if (!(entry > 0)) { put(box, 'msg', 'Prix d\'entrée introuvable.'); return; }
    if (!(sl > 0) && !(tp > 0)) { put(box, 'msg', 'Renseigne un TP et/ou un SL (ou trace une position).'); return; }

    // Sens du trade déduit du SL/TP
    let side = null;
    if (sl > 0 && tp > 0) {
      if (tp > entry && sl < entry) side = 'long';
      else if (tp < entry && sl > entry) side = 'short';
    } else if (sl > 0) side = sl < entry ? 'long' : 'short';
    else if (tp > 0) side = tp > entry ? 'long' : 'short';
    if (!side) { put(box, 'msg', 'TP/SL incohérents avec le prix d\'entrée.', DOWN); return; }

    if (!(notional > 0)) {
      const v = side === 'long' ? labels.buy : labels.sell;
      if (v > 0) notional = v;
      else {
        const mx = side === 'long' ? maxL : maxS, p = sliderPct();
        if (mx > 0 && p > 0) notional = mx * p / 100;
      }
    }
    box.dataset.side = side;
    const dist = (px) => Math.abs(px - entry) / entry;
    const closeFee = (px) => fc() * (px / entry);
    const mode = $('mode').value;
    put(box, 'side', '· ' + side.toUpperCase() + (lev > 0 ? ' ' + lev + 'x' : ''), side === 'long' ? UP : DOWN);

    // Perte voulue (USDT, ou % du capital) -> taille nécessaire
    const v = num($('risk').value);
    let risk = NaN;
    if (v > 0) {
      if (mode === 'pct') {
        if (capital > 0) risk = capital * v / 100;
        else box.dataset.why = 'Capital introuvable : passe en USDT ou renseigne CAPITAL_MANUEL';
      } else risk = v;
    } else box.dataset.why = 'Renseigne la perte voulue ou clique sur ' + PRESETS.map(pctLabel).join(' / ');
    if (sl > 0 && risk > 0) {
      const need = risk / (dist(sl) + fo() + closeFee(sl));
      box.dataset.needQty = String(need);
      const sig = [entry, sl, risk, lev, feesOn].join('|');
      if ($('auto').checked && box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        applyQty(box);
      }
      const mxs = side === 'short' ? maxS : maxL;
      const over = mxs > 0 && need > mxs;
      put(box, 'size', 'Qty ≈ ' + fmt(need, 2) + ' USDT' + (lev > 0 ? ' · marge ' + fmt(need / lev, 2) : '') +
        (over ? ' · dépasse le max (' + fmt(mxs, 2) + ')' : ''), over ? WARN : '',
        'Pour perdre ' + fmt(risk, 2) + ' USDT au SL');
    } else if (!(sl > 0)) {
      box.dataset.why = 'Renseigne un SL';
      put(box, 'size', 'Renseigne un SL pour calculer la taille.');
    } else if (box.dataset.why) {
      put(box, 'size', box.dataset.why + '.');
    }

    if (!(notional > 0)) {
      put(box, 'msg', unit && !/USDT/i.test(unit) && qtyRaw > 0
        ? 'Unité « ' + unit.trim() + ' » non gérée : passe la Qty en USDT.'
        : 'Bouge le curseur de Qty ou clique sur un bouton %.');
      return;
    }

    const margin = lev > 0 ? notional / lev : NaN;
    const line = (key, label, px, win, color) => {
      const gross = notional * dist(px) * (win ? 1 : -1);
      const fees = notional * fo() + notional * (px / entry) * fc();
      const net = gross - fees;
      const roi = margin > 0 ? ' · ROI ' + fmt((net / margin) * 100, 1) + ' %' : '';
      put(box, key, label + ' ' + (net >= 0 ? '+' : '') + fmtAmt(net) + ' USDT' + roi, color,
        'Frais ≈ ' + fmtAmt(fees) + ' USDT (' + (feesOn ? 'inclus' : 'non comptés') + ')');
    };
    if (sl > 0) line('sl', 'Perte SL', sl, false, DOWN);
    if (tp > 0) line('tp', 'Gain TP', tp, true, UP);
  }

  // --- Synchro outil Position (graphique) -> champs Entrée / TP / SL ------
  const sync = { last: '', warned: '', tt: null };

  function setSy(text, color, title) {
    const box = boxEl();
    if (box) put(box, 'sy', text, color, title);
  }

  function getChart() {
    const f = document.querySelector('iframe[id^="tradingview"]') ||
      [...document.querySelectorAll('iframe')].find((x) => /tradingview/i.test((x.id || '') + (x.name || '')));
    if (!f) throw new Error('Graphique introuvable');
    let api = null;
    try { api = f.contentWindow.tradingViewApi; } catch (e) { throw new Error('Graphique inaccessible'); }
    if (!api && window.tvWidget) api = window.tvWidget;
    if (!api) throw new Error('API du graphique indisponible');
    return api.activeChart();
  }

  // Taille d'un tick : lue sur le graphique, sinon déduite des décimales du dernier prix
  function lireTick(chart) {
    if (TICK_MANUEL > 0) return { tick: TICK_MANUEL, src: 'manuel' };
    const tryInfo = (fn) => { try { const s = fn(); const t = s && s.minmov / s.pricescale; return t > 0 && t < 1000 ? t : 0; } catch (e) { return 0; } };
    let t = tryInfo(() => chart.symbolExt());
    if (!t) t = tryInfo(() => chart._chartWidget.model().mainSeries().symbolInfo());
    if (t) return { tick: t, src: 'graphique' };
    const last = document.querySelector('[data-testid="futures-exchange-order-book-last-price"]');
    const m = last && last.textContent.match(/[.,](\d+)/);
    return { tick: Math.pow(10, -(m ? m[1].length : 0)), src: 'estimé' };
  }

  function lirePosition() {
    const chart = getChart();
    const shapes = chart.getAllShapes().filter((x) => /long_position|short_position/.test(x.name));
    if (!shapes.length) return null;
    let s = null; // position sélectionnée si possible, sinon la dernière tracée
    try {
      const ids = chart.selection().allSources();
      s = shapes.find((x) => ids.indexOf(x.id) >= 0) || null;
    } catch (e) { /* pas de sélection exploitable */ }
    if (!s) s = shapes[shapes.length - 1];

    const t = lireTick(chart);
    const dec = Math.min(10, Math.max(0, Math.round(-Math.log10(t.tick))));
    const arr = (v) => Number(v.toFixed(dec));
    const sh = chart.getShapeById(s.id);
    const p = sh.getProperties();
    const isLong = s.name === 'long_position';
    const entry = arr(sh.getPoints()[0].price);
    const dSl = arr((p.stopLevel || 0) * t.tick);
    const dTp = arr((p.profitLevel || 0) * t.tick);
    if (!(entry > 0) || !(dSl > 0)) return null;
    return {
      isLong, entry, dec, tick: t.tick, tickSrc: t.src, nb: shapes.length,
      sl: arr(isLong ? entry - dSl : entry + dSl),
      tp: dTp > 0 ? arr(isLong ? entry + dTp : entry - dTp) : null,
    };
  }

  // Écrit une valeur dans un champ. Chaque écriture a un « jeton » : une vérification tardive
  // ne s'applique que si aucune écriture plus récente n'a eu lieu (évite les fausses alertes pendant le glisser).
  function write(el, value, name, dec) {
    const txt = value.toFixed(dec);
    const same = () => Math.abs(num(el.value) - value) < 1e-9 * Math.max(1, Math.abs(value)) + 1e-9;
    if (el.value !== '' && same()) return; // déjà la bonne valeur : on ne touche à rien
    const tok = (el._kpTok = (el._kpTok || 0) + 1);
    const live = () => el._kpTok === tok && el.isConnected;
    setInputValue(el, txt);
    glow(el);
    setTimeout(() => {
      if (!live() || same()) return;
      setInputValue(el, '');
      setTimeout(() => {
        if (!live()) return;
        setInputValue(el, txt);
        setTimeout(() => {
          if (live() && !same()) setSy('⚠ ' + name + ' non rempli', DOWN, name + ' non rempli : saisis ' + txt + ' à la main');
        }, 300);
      }, 60);
    }, 250);
  }

  function pasteToForm(pos) {
    const tpEl = q('tpsl-take-profit-price-input'), slEl = q('tpsl-stop-loss-price-input');
    if (!tpEl || !slEl) {
      const cb = q('tpsl-enable-checkbox');
      if (AUTO_ACTIVER_TPSL && cb && !cb.checked) { cb.click(); return { wait: true }; } // les champs apparaissent au prochain tour
      return { err: 'Coche la case TP/SL' };
    }
    const tpType = (q('tpsl-take-profit-calc-type-select') || {}).textContent || '';
    const slType = (q('tpsl-stop-loss-calc-type-select') || {}).textContent || '';
    if ((tpType && !/price/i.test(tpType)) || (slType && !/price/i.test(slType))) {
      return { err: 'TP/SL : passe en « By trigger price »' };
    }
    const priceEl = q('price-input');
    const act = document.activeElement;
    if (act && (act === priceEl || act === tpEl || act === slEl)) return { wait: true }; // tu es en train de saisir
    if (priceEl) write(priceEl, pos.entry, 'Entrée', pos.dec);
    if (pos.tp) write(tpEl, pos.tp, 'TP', pos.dec);
    write(slEl, pos.sl, 'SL', pos.dec);
    return { ok: true, entryDone: !!priceEl };
  }

  function tickSync() {
    const box = boxEl();
    if (!box || box.style.display === 'none') return;
    if (!box.querySelector('[data-k="sync"]').checked) { setSy('', ''); return; }
    let pos;
    try { pos = lirePosition(); } catch (e) {
      if (sync.warned !== e.message) { sync.warned = e.message; console.warn('[KCEX sync]', e); }
      setSy('⚠ ' + e.message, WARN, e.message);
      return;
    }
    sync.warned = '';
    if (!pos) { setSy('trace une position', ''); return; }
    const sig = [pos.isLong, pos.entry, pos.sl, pos.tp].join('|');
    if (sig === sync.last) return;
    const r = pasteToForm(pos);
    if (r.err) { setSy('⚠ ' + r.err, WARN, r.err); return; }
    if (r.wait) return;
    sync.last = sig;
    setSy('✔ collé ' + new Date().toLocaleTimeString('fr-FR'), UP,
      (pos.isLong ? 'LONG' : 'SHORT') + ' · ' + (r.entryDone ? 'entrée ' + pos.entry + ' · ' : 'ordre Market : entrée non copiée · ') +
      'SL ' + pos.sl + (pos.tp ? ' · TP ' + pos.tp : '') + ' · tick ' + pos.tick + ' (' + pos.tickSrc + ')' +
      (pos.nb > 1 ? ' · ' + pos.nb + ' positions sur le graphique : la sélectionnée est utilisée' : ''));
    // une seule notification, quand le glisser est terminé
    clearTimeout(sync.tt);
    sync.tt = setTimeout(() => toast('✔ Prix collés'), 700);
  }

  const safe = (fn) => () => { try { fn(); } catch (e) { console.error('[KCEX pnl]', e); } };
  setInterval(safe(update), 400);
  setInterval(safe(tickSync), SYNC_MS);
  update();
})();
