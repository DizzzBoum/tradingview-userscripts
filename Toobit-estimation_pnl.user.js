// ==UserScript==
// @name         Toobit - estimation PnL au TP/SL
// @namespace    toobit-estimation-pnl
// @version      1.3
// @description  Toobit Futures : estimation PnL en direct, perte cible au SL (USDT ou % du capital, boutons 0,5 % / 1 %) et synchro automatique de l'outil Position du graphique vers les champs Entrée / TP / SL. Ne valide jamais l'ordre.
// @downloadURL  https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Toobit-estimation_pnl.user.js
// @updateURL    https://raw.githubusercontent.com/DizzzBoum/tradingview-userscripts/main/Toobit-estimation_pnl.user.js
// @match        https://www.toobit.com/*
// @match        https://toobit.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==
(function () {
  'use strict';

  // --- Réglages ---------------------------------------------------------
  const FEE_OPEN = 0;   // laissé à 0 : les frais dépendent du niveau VIP (ex. 0.0002 = 0,02 %)
  const FEE_CLOSE = 0; // laissé à 0 (ex. 0.0006 = 0,06 %). Ces valeurs ne sont utilisées que si tu les remplis
  const PRESETS = [0.5, 1];    // boutons « % du capital »
  const CAPITAL_MANUEL = null; // ex : 500 pour forcer le capital des boutons % (sinon lu sur la page)
  const TICK_MANUEL = null;    // ex : 0.1 pour forcer la taille d'un tick si la lecture automatique se trompe
  const SYNC_MS = 250;         // fréquence de lecture de l'outil Position
  const NEON = '0,255,65';     // liseré « Matrix » (RGB)
  // ----------------------------------------------------------------------

  let feesOn = false; // frais non intégrés (dépendent du niveau VIP)
  const fo = () => (feesOn ? FEE_OPEN : 0);
  const fc = () => (feesOn ? FEE_CLOSE : 0);
  const BOX_ID = 'kp-pnl-box';
  const LS_KEY = 'toobitPnl';

  if (document.getElementById(BOX_ID + '-guard')) return;
  const guard = document.createElement('meta');
  guard.id = BOX_ID + '-guard';
  document.head.appendChild(guard);

  const ls = {
    get(k, d) { try { const v = localStorage.getItem(LS_KEY + k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(LS_KEY + k, v); } catch (e) { /* rien */ } },
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
  const vis = (e) => !!(e.offsetParent || (e.getClientRects && e.getClientRects().length));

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
  const fmtAmt = (n) => fmt(n, Math.abs(n) >= 1 ? 2 : 4); // 2 décimales au-dessus de 1 USDT, 4 en dessous

  function setInputValue(el, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // --- Outils de lecture de la page (utilisés par l'adaptateur du site) ---
  // Texte du bloc qui précède un champ (libellé), en remontant jusqu'à 4 niveaux
  function labelOf(e) {
    let n = e, t = '';
    for (let i = 0; i < 4 && n && !t; i++, n = n.parentElement) {
      const prev = n.previousElementSibling;
      t = clip((prev && prev.textContent) || '', 40);
    }
    return t;
  }
  // Libellés (éléments sans enfant) dont le texte correspond, avec la valeur du bloc voisin
  function leaves(reLabel, reVal) {
    const out = [];
    for (const e of document.querySelectorAll('span,div,p,label,dt,td,li')) {
      if (e.children.length) continue;
      const t = clip(e.textContent, 40);
      if (!t || t.length > 28 || !reLabel.test(t) || !vis(e)) continue;
      let n = e;
      for (let h = 0; h < 3 && n; h++, n = n.parentElement) {
        const s = n.nextElementSibling;
        const st = s ? clip(s.textContent, 60) : '';
        if (s && st && (!reVal || reVal.test(st))) { out.push({ el: e, label: t, valueText: st, value: num(st) }); break; }
      }
    }
    return out;
  }
  function lcaOf(a, b) {
    const s = new Set();
    for (let n = a; n; n = n.parentElement) s.add(n);
    for (let n = b; n; n = n.parentElement) if (s.has(n)) return n;
    return null;
  }
  // Bloc après lequel poser le cadre : la ligne du SL (ou la rangée qui contient TP et SL côte à côte)
  function blockAnchor(tp, sl) {
    if (!tp || !sl) return null;
    const root = lcaOf(tp, sl);
    if (!root || root === tp || root === sl) return null;
    let n = sl;
    while (n.parentElement && n.parentElement !== root) n = n.parentElement;
    for (let d = 0; d < 3 && n.parentElement && n.parentElement !== document.body; d++) {
      const p = n.parentElement, cs = getComputedStyle(p);
      const row = (cs.display === 'flex' && !/column/.test(cs.flexDirection)) || cs.display === 'grid';
      const w = (e) => (e.getBoundingClientRect ? e.getBoundingClientRect().width : 0);
      if (row && p.children.length > 1 && w(n) < 0.8 * w(p)) n = p; else break;
    }
    return n;
  }

    // --- Adaptateur Toobit (formulaire Futures, champs en « tb-input-inner ») -----
  const EX = (function () {
    const inputs = () => [...document.querySelectorAll('input.tb-input-inner')].filter(vis);
    function fields() {
      const all = inputs();
      const f = { price: null, qty: null, tp: null, sl: null };
      for (const e of all) {
        const l = labelOf(e);
        if (!f.tp && /^TP\s*\(/i.test(l)) f.tp = e;
        else if (!f.sl && /^SL\s*\(/i.test(l)) f.sl = e;
        else if (!f.price && /^Price/i.test(l)) f.price = e;
      }
      f.qty = all.find((e) => e !== f.price && e !== f.tp && e !== f.sl) || null;
      return f;
    }
    const tpslCheckbox = () => [...document.querySelectorAll('.el-checkbox')].filter(vis)
      .find((c) => /TP\s*\/\s*SL/i.test(c.textContent) && !/bonus/i.test(c.textContent)) || null;
    const modeBtn = () => [...document.querySelectorAll('[role="radio"]')].find((b) => /order-size-field__mode-button--active/.test(b.className)) || null;
    // coût (marge) affiché sous le curseur de quantité, en USDT
    function costNow() {
      const r = document.querySelector('input.order-percentage-slider__input');
      if (!r) return NaN;
      const t = labelOf(r);
      return /USDT/i.test(t) ? num(t) : NaN;
    }
    return {
      name: 'Toobit',
      noTpslMsg: 'TP/SL désactivé : coche la case (ou bouge l\'outil Position).',
      fields,
      anchor() {
        const f = fields();
        if (f.tp && f.sl) return blockAnchor(f.tp, f.sl);
        const c = tpslCheckbox();
        return c ? (c.parentElement || c) : null;
      },
      wrap: (el) => el.closest('.tb-input-wrapper') || el.parentElement || el,
      enableTpsl() {
        const c = tpslCheckbox();
        if (!c || /is-checked/.test(c.className)) return false;
        (c.querySelector('input') || c).click();
        return true;
      },
      modeError: (f) => (/%/.test(labelOf(f.tp)) || /%/.test(labelOf(f.sl)) ? 'Passe TP et SL en prix (pas en %)' : null),
      leverage() {
        const t = [...document.querySelectorAll('.futures-order-form-header__setting')].map((x) => clip(x.textContent, 12)).find((s) => /^\d+\s*x$/i.test(s));
        return t ? parseFloat(t) : NaN;
      },
      lastPrice() { const e = document.querySelector('.last-price'); return e ? num(e.textContent) : NaN; },
      scan() {
        const a = leaves(/^available margin$/i, /USDT/i)[0] || leaves(/^available balance$/i, /USDT/i)[0];
        const open = leaves(/^available to open$/i, /USDT/i)[0];
        let maxL = NaN, maxS = NaN;
        if (open) { const m = open.valueText.match(/([\d.,]+|-)\s*\/\s*([\d.,]+|-)/); if (m) { maxL = num(m[1]); maxS = num(m[2]); } }
        return { capital: a ? a.value : NaN, capSrc: a ? a.label : '', maxL, maxS };
      },
      // taille de position = coût (marge) × levier
      notional(side, entry, lev) {
        const cost = costNow();
        return cost > 0 && lev > 0 ? { v: cost * lev, approx: true } : { v: NaN };
      },
      // « Available to open » dépend de la Qty déjà saisie (ex. coût 2 USDT × 80x = 160) : ce n'est pas un vrai max. Max réel ≈ marge dispo × levier
      maxNotional: (side, entry, lev, f, L) => (L.capital > 0 && lev > 0 ? L.capital * lev * 0.98 : NaN),
      // Règle la Qty en boucle fermée : on écrit, on relit le coût affiché, on corrige (2 tours maximum)
      async setQty(need, c) {
        const f = c.f;
        if (!f.qty) return { ok: false, msg: 'Champ Qty introuvable' };
        if (!(c.lev > 0)) return { ok: false, msg: 'Levier introuvable' };
        let target = need / c.lev, capped = false;
        if (c.maxN > 0 && need > c.maxN) { target = c.maxN / c.lev; capped = true; }
        const mode = clip((modeBtn() || {}).textContent, 6);
        let v = mode === '%' ? (c.capital > 0 ? target / c.capital * 100 : NaN) : target;
        if (!(v > 0)) return { ok: false, msg: 'Base de calcul introuvable (capital)' };
        let cost = NaN;
        for (let i = 0; i < 3; i++) {
          setInputValue(f.qty, (Math.floor(v * 100) / 100).toFixed(2));
          await sleep(400);
          cost = costNow();
          if (!(cost > 0)) break;
          const ratio = target / cost;
          if (Math.abs(ratio - 1) < 0.01) break;
          v = v * ratio;
        }
        if (!(cost > 0)) return { ok: false, msg: 'Coût non lu : vérifie la Qty à la main' };
        const dev = Math.abs(cost / target - 1);
        const info = 'coût ' + fmt(cost, 2) + ' USDT (position ≈ ' + fmt(cost * c.lev, 2) + ')';
        if (capped) return { ok: false, msg: 'Qty plafonnée au max · ' + info };
        return dev > 0.03 ? { ok: false, msg: 'Qty approchée · ' + info } : { ok: true, msg: 'Qty réglée · ' + info };
      },
    };
  })();


  // --- Interface (compacte) ----------------------------------------------
  const UP = '#0bba74', DOWN = '#ff4761', WARN = '#ffb74d';
  const N = (a) => 'rgba(' + NEON + ',' + a + ')';

  function injectCss() {
    if (document.getElementById(BOX_ID + '-css')) return;
    const st = document.createElement('style');
    st.id = BOX_ID + '-css';
    st.textContent =
      '#' + BOX_ID + '{position:relative;margin-top:8px;padding:5px 8px 6px;border:1px solid rgba(128,138,155,.35);' +
        'border-radius:6px;font-size:11px;line-height:1.45;color:#9aa3b2;box-sizing:border-box;width:100%}' +
      '#' + BOX_ID + ' .kp-row{display:flex;align-items:center;gap:6px;min-width:0}' +
      '#' + BOX_ID + ' .kp-one{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}' +
      '#' + BOX_ID + ' .kp-head{cursor:pointer;user-select:none;color:#eef0f4}' +
      '#' + BOX_ID + ' .kp-brand{font-size:9px;opacity:.55;letter-spacing:.5px;margin-left:auto}' +
      '#' + BOX_ID + ' .kp-res{min-height:20px}' +
      '#' + BOX_ID + '[data-collapsed="1"] .kp-extra{display:none}' +
      '#' + BOX_ID + ' .kp-chk{display:flex;gap:3px;align-items:center;cursor:pointer;white-space:nowrap}' +
      '#' + BOX_ID + ' .kp-chk input{display:none!important}' +
      '#' + BOX_ID + ' .kp-pill{padding:2px 8px;border:1px solid rgba(128,138,155,.4);border-radius:10px;color:#9aa3b2;font-size:11px}' +
      '#' + BOX_ID + ' .kp-pill:before{content:"○ "}' +
      '#' + BOX_ID + ' .kp-chk input:checked + .kp-pill{border-color:' + N(.7) + ';color:#d2ffe0;background:' + N(.12) + '}' +
      '#' + BOX_ID + ' .kp-chk input:checked + .kp-pill:before{content:"● "}' +
      '#' + BOX_ID + ' .kp-field{padding:1px 5px;border:1px solid rgba(128,138,155,.4);border-radius:4px;' +
        'background:#1b1d21;color:#eef0f4;font-size:11px;height:22px;box-sizing:border-box}' +
      '#' + BOX_ID + ' .kp-btn{padding:2px 8px;border:1px solid rgba(128,138,155,.4);border-radius:4px;' +
        'background:transparent;color:#eef0f4;cursor:pointer;font-size:11px}' +
      '#' + BOX_ID + ' .kp-pre{flex:1;padding:4px 4px;border:1px solid ' + N(.45) + ';border-radius:6px;background:' + N(.06) + ';' +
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
        '<span data-k="side" class="kp-one" style="opacity:.9"></span><span class="kp-brand">SSABC</span></div>' +
      '<div class="kp-row kp-extra"><label class="kp-chk"><input data-k="sync" type="checkbox" checked><span class="kp-pill">Synchro outil Position</span></label>' +
        '<span data-k="sy" class="kp-one" style="flex:1;text-align:right"></span></div>' +
      '<div class="kp-res"><div data-k="msg"></div><div data-k="sl" class="kp-one"></div><div data-k="tp" class="kp-one"></div></div>' +
      '<div class="kp-row kp-extra" style="margin-top:3px"><span>Perte au SL</span>' +
        '<input data-k="risk" class="kp-field" type="text" inputmode="decimal" placeholder="ex : 1" style="width:52px">' +
        '<select data-k="mode" class="kp-field"><option value="usdt">USDT</option><option value="pct">% capital</option></select></div>' +
      '<div class="kp-row" style="margin-top:3px">' +
        PRESETS.map((p) => '<button data-k="preset" data-p="' + p + '" type="button" class="kp-pre">' + pctLabel(p) + '<small></small></button>').join('') +
      '</div>' +
      '<div class="kp-row kp-extra" style="margin-top:4px">' +
                '<label class="kp-chk"><input data-k="auto" type="checkbox"><span class="kp-pill">Auto</span></label>' +
        '<button data-k="apply" type="button" class="kp-btn" style="margin-left:auto">Appliquer</button></div>' +
      '<div data-k="size" class="kp-one kp-extra" style="margin-top:2px"></div>';

    const $ = (k) => box.querySelector('[data-k="' + k + '"]');
    const DEF_COLLAPSED = false;
    const setCollapsed = (c) => { box.dataset.collapsed = c ? '1' : '0'; $('arrow').textContent = c ? '▸' : '▾'; ls.set('Collapsed', c ? '1' : '0'); };
    setCollapsed(ls.get('Collapsed', DEF_COLLAPSED ? '1' : '0') === '1');
    $('head').addEventListener('click', () => setCollapsed(box.dataset.collapsed !== '1'));

    $('risk').value = ls.get('', '');
    $('risk').addEventListener('input', () => ls.set('', $('risk').value));
    $('mode').value = ls.get('Mode', 'usdt') === 'pct' ? 'pct' : 'usdt';
    $('mode').addEventListener('change', () => ls.set('Mode', $('mode').value));
    $('auto').checked = ls.get('Auto', '0') === '1';
    $('auto').addEventListener('change', () => { ls.set('Auto', $('auto').checked ? '1' : '0'); box.dataset.sig = ''; });
    $('sync').checked = ls.get('Sync', '1') !== '0';
    $('sync').addEventListener('change', () => { ls.set('Sync', $('sync').checked ? '1' : '0'); sync.last = ''; });

    $('apply').addEventListener('click', async () => { update(); report(await applyQty(box)); });
    box.querySelectorAll('[data-k="preset"]').forEach((b) => b.addEventListener('click', async () => {
      $('mode').value = 'pct'; ls.set('Mode', 'pct');
      $('risk').value = b.dataset.p; ls.set('', b.dataset.p);
      update();
      report(await applyQty(box));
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
      t.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483000;padding:4px 12px;' +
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
    const t = EX.wrap(el);
    t.classList.add('kp-glow');
    clearTimeout(t._kpG);
    t._kpG = setTimeout(() => t.classList.remove('kp-glow'), 700);
  }

  // --- Taille de position pour une perte cible ---------------------------
  // Règle la Qty pour que la perte au SL = perte cible. Les prix ne sont jamais modifiés.
  async function applyQty(box) {
    if (box._busy) return { ok: false, msg: 'Calcul en cours…' };
    const need = parseFloat(box.dataset.needQty);
    if (!(need > 0)) return { ok: false, msg: box.dataset.why || 'Renseigne le SL et la perte voulue' };
    if (!box._ctx) return { ok: false, msg: 'Données du formulaire indisponibles' };
    box._busy = true;
    try { return await EX.setQty(need, box._ctx); } catch (e) { return { ok: false, msg: 'Erreur : ' + e.message }; } finally { box._busy = false; }
  }

  function update() {
    const anchor = EX.anchor();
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
    box._ctx = null;

    ['msg', 'sl', 'tp', 'side', 'size'].forEach((k) => put(box, k, ''));
    const $ = (k) => box.querySelector('[data-k="' + k + '"]');

    const L = EX.scan();
    const capital = CAPITAL_MANUEL || L.capital;
    const capSrc = CAPITAL_MANUEL ? 'manuel' : L.capSrc;
    box.querySelectorAll('[data-k="preset"]').forEach((b) => {
      const p = parseFloat(b.dataset.p);
      b.querySelector('small').textContent = capital > 0 ? '≈ ' + fmt(capital * p / 100, 2) + ' USDT' : '';
      b.title = capital > 0 ? pctLabel(p) + ' de ' + fmt(capital, 2) + ' USDT (' + capSrc + ')' : 'Capital introuvable';
    });

    const f = EX.fields();
    if (!f.tp || !f.sl) { put(box, 'msg', EX.noTpslMsg); return; }
    const modeErr = EX.modeError(f);
    if (modeErr) { box.dataset.why = modeErr; put(box, 'msg', modeErr + ' pour avoir l\'estimation.'); return; }

    const tp = num(f.tp.value);
    const sl = num(f.sl.value);
    let entry = f.price ? num(f.price.value) : NaN;
    if (!(entry > 0)) entry = EX.lastPrice();
    if (!(entry > 0)) entry = sync.hint || NaN;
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

    const lev = EX.leverage(side);
    const nres = EX.notional(side, entry, lev, f, L);
    const notional = nres.v, approx = !!nres.approx;
    const maxN = EX.maxNotional(side, entry, lev, f, L);
    const dist = (px) => Math.abs(px - entry) / entry;
    const closeFee = (px) => fc() * (px / entry);
    const mode = $('mode').value;
    put(box, 'side', '· ' + side.toUpperCase() + (lev > 0 ? ' ' + lev + 'x' : ''), side === 'long' ? UP : DOWN);

    box._ctx = { side, entry, lev, maxN, f, L, capital };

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
        clearTimeout(box._at);
        box._at = setTimeout(() => { applyQty(box); }, 350); // attend la fin du glisser
      }
      const over = maxN > 0 && need > maxN;
      put(box, 'size', 'Taille ≈ ' + fmt(need, 2) + ' USDT' + (lev > 0 ? ' · marge ' + fmt(need / lev, 2) : '') +
        (over ? ' · ⚠ trop grand : max ' + fmt(maxN, 2) + ' USDT (Qty plafonnée)' : ''), over ? WARN : '',
        'Pour perdre ' + fmt(risk, 2) + ' USDT au SL');
    } else if (!(sl > 0)) {
      box.dataset.why = 'Renseigne un SL';
      put(box, 'size', 'Renseigne un SL pour calculer la taille.');
    } else if (box.dataset.why) {
      put(box, 'size', box.dataset.why + '.');
    }

    if (!(notional > 0)) {
      put(box, 'msg', 'Bouge le curseur de Qty ou clique sur un bouton %.');
      return;
    }

    const margin = lev > 0 ? notional / lev : NaN;
    const line = (key, label, px, win, color) => {
      const gross = notional * dist(px) * (win ? 1 : -1);
      const fees = notional * fo() + notional * (px / entry) * fc();
      const net = gross - fees;
      const roi = margin > 0 ? ' · ROI ' + fmt((net / margin) * 100, 1) + ' %' : '';
      put(box, key, label + ' ' + (approx ? '≈ ' : '') + (net >= 0 ? '+' : '') + fmtAmt(net) + ' USDT' + roi, color,
        'Taille ' + fmt(notional, 2) + ' USDT' + (approx ? ' (estimée)' : '') + ' · hors frais');
    };
    if (sl > 0) line('sl', 'Perte SL', sl, false, DOWN);
    if (tp > 0) line('tp', 'Gain TP', tp, true, UP);
  }

  // --- Synchro outil Position (graphique) -> champs Entrée / TP / SL ------
  const sync = { last: '', warned: '', tt: null, hint: NaN, sideTries: 0 };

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
    const f = EX.fields();
    const txt = (f.price && f.price.value) || '';
    const m = String(txt).match(/[.,](\d+)$/);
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
    const retries = [txt, txt.replace('.', ',')]; // 2e essai : on vide puis on réécrit ; 3e : séparateur décimal en virgule
    let i = 0;
    const check = () => {
      if (!live() || same()) return;
      if (i < retries.length) {
        const val = retries[i++];
        setInputValue(el, '');
        setTimeout(() => { if (live()) setInputValue(el, val); }, 60);
        setTimeout(check, 350);
      } else {
        setSy('⚠ ' + name + ' non rempli', DOWN, name + ' non rempli : saisis ' + txt + ' à la main');
      }
    };
    setTimeout(check, 250);
  }
  EX.write = write;

  function pasteToForm(pos) {
    if (EX.selectSide && EX.selectSide(pos.isLong)) {
      if (++sync.sideTries > 8) return { err: 'Impossible de choisir ' + (pos.isLong ? 'Long' : 'Short') + ' TP/SL' };
      return { wait: true };
    }
    sync.sideTries = 0;
    const f = EX.fields();
    if (!f.tp || !f.sl) {
      if (EX.enableTpsl && EX.enableTpsl()) return { wait: true }; // les champs apparaissent au prochain tour
      return { err: EX.noTpslMsg };
    }
    const modeErr = EX.modeError(f);
    if (modeErr) return { err: modeErr };
    const act = document.activeElement;
    if (act && (act === f.price || act === f.tp || act === f.sl)) return { wait: true }; // tu es en train de saisir
    const canPrice = !!(f.price && !f.price.disabled && !f.price.readOnly);
    if (canPrice) write(f.price, pos.entry, 'Entrée', pos.dec);
    if (pos.tp) write(f.tp, pos.tp, 'TP', pos.dec);
    write(f.sl, pos.sl, 'SL', pos.dec);
    return { ok: true, entryDone: canPrice };
  }

  function tickSync() {
    const box = boxEl();
    if (!box || box.style.display === 'none') return;
    if (!box.querySelector('[data-k="sync"]').checked) { setSy('', ''); return; }
    let pos;
    try { pos = lirePosition(); } catch (e) {
      if (sync.warned !== e.message) { sync.warned = e.message; console.warn('[' + EX.name + ' sync]', e); }
      setSy('⚠ ' + e.message, WARN, e.message);
      return;
    }
    sync.warned = '';
    if (!pos) { setSy('trace une position', ''); return; }
    sync.hint = pos.entry;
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

  const safe = (fn) => () => { try { fn(); } catch (e) { console.error('[' + EX.name + ' pnl]', e); } };
  setInterval(safe(update), 400);
  setInterval(safe(tickSync), SYNC_MS);
  update();
})();
