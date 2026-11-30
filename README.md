# Userscripts de trading (KCEX / TradingView)

Petits scripts Tampermonkey pour le groupe. Aucun n'envoie d'ordre : ils lisent la page et affichent des infos, ou corrigent un collage.

## Installation (2 minutes)

1. Installe l'extension **Tampermonkey** dans ton navigateur (Chrome, Brave, Edge, Firefox).
2. Clique sur le lien « raw » du script voulu (ci-dessous) : Tampermonkey ouvre une page, clique sur **Installer**.
3. Recharge KCEX (Ctrl+F5).

Mises à jour : automatiques (environ 1 fois par jour). Pour forcer : Tampermonkey > Utilitaires > *Rechercher des mises à jour des scripts*.

> Brave : active le « mode développeur » dans `brave://extensions` si Tampermonkey le demande.

---

## 1. `Kcex-copie_price.user.js` : nettoyer le prix collé

**Problème corrigé** : copier un prix TradingView comme `74,488.5` et le coller dans KCEX donnait `74.5` (la virgule des milliers était lue comme une virgule décimale).

Le script nettoie le texte au moment du collage. Formats gérés :

| Collé | Résultat |
|---|---|
| `74,488.5` | `74488.5` |
| `74.488,5` | `74488.5` |
| `74,488` | `74488` |
| `0,7608` | `0.7608` |

Rien à régler, il agit tout seul sur tous les champs de KCEX.

![Copie Price](images/CopiePrice1.png)
![Copie Price](images/CopiePrice2.png)

---

## 2. `Kcex-estimation_pnl.user.js` : estimation de perte / gain au SL et au TP

Affiche, sous la case TP/SL de KCEX Futures, un cadre **« Estimation PnL »** (équivalent du « Est. PnL » de Weex).

### Prérequis
- Entrée, TP et SL renseignés, en mode **« By trigger price »** (pas en %).
- Le sens (long / short) est **déduit** des prix : TP au-dessus de l'entrée et SL en dessous = long, l'inverse = short.
![Estimation PnL](images/PnlPertes1.png)
![Estimation PnL](images/PnlPertes2.png)

### Ce que tu vois
- **Au SL** (rouge) : la perte estimée en USDT, avec les frais et le ROI.
- **Au TP** (vert) : le gain estimé, avec les frais et le ROI.
- **Sens déduit, entrée, levier** : pour vérifier d'un coup d'œil que le script lit les bonnes valeurs.

Les montants **suivent le curseur de Qty en direct** : bouge le curseur, la perte au SL change.

### Les options du cadre

| Option | Rôle |
|---|---|
| **Perte cible au SL (USDT)** | Tu tapes la perte que tu veux accepter (ex. `10`). Le script calcule la taille de position qui donne cette perte au SL. Valeur mémorisée. |
| **Appliquer** | Règle la Qty (ou le curseur) sur cette taille. Entrée, TP et SL ne bougent pas. |
| **Auto** | Réapplique la Qty tout seul quand l'entrée, le SL, le levier, la cible ou les frais changent. Décoché par défaut, pour ne pas se battre avec le curseur. Mémorisé. |
| **Frais** | Coché : les frais sont inclus. Décoché : perte et gain bruts. Mémorisé. |

Si la Qty est en **%**, le script la convertit en % de *Max Long* / *Max Short*, plafonné à 100 %. Si elle est en USDT, il met directement le montant.
![Estimation PnL mode auto](images/PnlPertesAuto1.png)
![Estimation PnL mode auto](images/PnlPertesAuto2.png)

### Comment c'est calculé

```
perte au SL  = taille × |entrée − SL| / entrée  (+ frais)
taille       = perte cible / (distance relative + frais)
marge        = taille / levier
```

### Frais
Ce sont des **pourcentages de la taille de position**, pas des prix fixes :
- ouverture : **0 %** (maker, ordre limite) ;
- clôture au TP/SL : **0,01 %** (taker).

Exemple : sur 1000 USDT, la clôture coûte environ 0,10 USDT.

Si tu ouvres en **market**, l'ouverture coûte aussi 0,01 % : dans le script, change `FEE_OPEN = 0` en `FEE_OPEN = 0.0001` (en haut du fichier). Si les frais de ton compte sont différents, modifie `FEE_OPEN` et `FEE_CLOSE` de la même façon.

### Limites
- Estimation **indicative** : le funding et le slippage ne sont pas comptés.
- Compare avec le bouton « Calc. » de KCEX en cas de doute.
- Si KCEX change sa page, le script peut cesser de lire certains champs : préviens-moi.

---

*Fantomask_de_SSABC*
