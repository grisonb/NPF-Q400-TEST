/*
 * v18.20 — ANIMATION DU VENT (particules façon Windy), pour l'usage AU SOL. Demande de Bastien (06/12/2026) :
 *  - bouton ▶ / ❚❚ dans le bloc Vent de la barre météo (src/420) ; animation ÉTEINTE au lancement ;
 *  - particules fines qui avancent dans le sens du vent, MÊMES couleurs que les barbules (palette NPF_VENT_CLASSES), sur LE
 *    canvas du vent (src/410 : un seul canvas) ; pendant l'animation elles REMPLACENT les barbules ; ❚❚ : barbules de retour ;
 *  - marche avec le curseur d'heure (heure en cours ou prévision) : le champ suit l'heure affichée ;
 *  - pause pendant les gestes (aucun calcul ni dessin), reprise à la fin du geste ; ARRÊT quand l'app passe en arrière-plan,
 *    quand le calque est éteint, et par la garde GPS (> 50 kt maintenu : src/410) : jamais de reprise automatique ;
 *  - nombre de particules adapté à l'écran (une pour 450 px², 2500 au plus : iPad 9), RÉDUIT tout seul si les images par
 *    seconde baissent (< 40 i/s : -25 %, 300 au moins), remonté si elles sont bonnes ; canvas à 1 pixel par point (pas de
 *    Retina pour l'animation : 4 fois moins de pixels à estomper à chaque image) et de la taille de l'écran seulement (pas de
 *    marge : l'animation est en pause pendant les gestes) ; vitesse des particules réglée sur le temps écoulé (même vitesse
 *    à l'écran quel que soit le nombre d'images par seconde).
 * Champ du vent préparé UNE fois par heure affichée et par position de la carte (après chaque geste) : grille de l'écran au
 * pas de 6 px, interpolation bilinéaire des composantes du vent AROME (pas de 0,1°).
 *
 * v18.21 (retour d'essai iPad du 07/12/2026 : vents faibles presque invisibles) : même vitesse réelle ; tracé plus épais
 * (2,6 px pour 0-10 kt, 2,0 px au moins), contour sombre fin pour 0-10 kt, longueur minimale du trait 9 / 7 / 4 px pour les
 * classes 0-5, 5-10, 10-15 kt ; couleurs 0-5 et 5-10 kt foncées dans la palette commune (src/410 : légende et barbules).
 * -> ABANDONNÉ en v18.22 (traits épais pas aimés par Bastien).
 *
 * v18.22 (demande de Bastien du 07/12/2026, modèle : copie d'écran Windy) : couleur GLOBALE + traits fins.
 *  - VOILE COLORÉ sous les particules, pendant l'animation SEULEMENT : couleur continue selon la force du vent (bleu-violet
 *    pour le vent faible, bleu-vert, vert, puis jaune, orange, rouge, violet pour le vent fort), interpolation bilinéaire (pas
 *    de carrés), un peu plus transparent que Windy (carte OACI lisible) ; UNE image par niveau et par heure (comme NUAGES :
 *    petite image Mercator, L.imageOverlay, niveau 417), JAMAIS à chaque image de l'animation ; elle suit la carte comme les
 *    autres calques ; retirée quand l'animation s'arrête (bouton, calque éteint, arrière-plan, garde GPS > 50 kt) ;
 *  - PARTICULES FINES : petits traits blancs semi-transparents (1 px), courts, bien espacés, sans contour, au-dessus du
 *    voile ; vraie vitesse du vent (inchangée) ;
 *  - la légende de la barre météo montre ce dégradé (kt) pendant l'animation (src/410, src/420) ; sans animation, barbules
 *    et légende comme en v18.20.
 */
const NPF_VENT_ANIM_CELLULE_PX = 6;
const NPF_VENT_ANIM_PX_PAR_KT = 0.05;       // déplacement par image et par nœud (20 kt ≈ 1 px par image, ~60 px/s)
const NPF_VENT_ANIM_PAS_MAX_PX = 3.5;
const NPF_VENT_ANIM_DENSITE_PX2 = 800;      // v18.22 : une particule pour 800 px² d'écran (v18.20 / v18.21 : 450), traits bien espacés
const NPF_VENT_ANIM_MAX = 2500;
const NPF_VENT_ANIM_MIN = 300;
const NPF_VENT_ANIM_FPS_BAS = 40;
const NPF_VENT_ANIM_FPS_HAUT = 56;
const NPF_VENT_ANIM_MESURE_MS = 2000;
const NPF_VENT_ANIM_ESTOMPE = 0.9;          // traînée : chaque image garde 90 % de la précédente
const NPF_VENT_ANIM_VIE_MIN = 40;
const NPF_VENT_ANIM_VIE_MAX = 110;
/* v18.22 : particules fines blanches (les traits épais, contours et longueurs minimales de la v18.21 sont retirés). */
const NPF_VENT_ANIM_TRAIT = 'rgba(255, 255, 255, 0.85)';
const NPF_VENT_ANIM_TRAIT_PX = 1;
const NPF_VENT_ANIM_TRAIT_MIN_PX = 1.5;     // un trait très court reste un petit tiret (jamais un point invisible)
/* v18.22 : voile coloré. Dégradé continu par paliers (kt -> couleur), interpolé linéairement entre deux paliers. */
const NPF_VENT_VOILE_PALIERS = [
    [0, [98, 113, 183]],     // bleu-violet (calme)
    [5, [61, 110, 178]],
    [8, [62, 150, 172]],     // bleu-vert
    [12, [70, 165, 125]],
    [16, [80, 175, 80]],     // vert
    [21, [170, 190, 60]],
    [25, [225, 205, 60]],    // jaune
    [30, [235, 150, 55]],    // orange
    [36, [220, 85, 60]],     // rouge
    [44, [185, 55, 105]],
    [52, [140, 60, 165]],    // violet
    [65, [105, 55, 150]]
];
const NPF_VENT_VOILE_OPACITE = 0.5;
const NPF_VENT_VOILE_ECHELLE_MAX_KT = 60;      // légende : 0 à 60 kt
const NPF_VENT_VOILE_SUR_ECHANTILLON = 2;      // image 2 fois plus fine que la grille AROME (0,05°), lissée par le navigateur

const npfVentAnim = {
    actif: false,
    raf: 0,
    canvas: null,
    ctx: null,
    zone: null,             // partie visible du canvas { x0, y0, x1, y1 }
    champ: null,            // { cols, rows, vx, vy, cls }
    champMs: 0,
    n: 0,                   // particules animées
    cible: 0,               // nombre voulu pour cet écran
    x: null, y: null, px: null, py: null, age: null, vie: null, k: null,
    tPrec: 0,
    fps: 0,
    fpsMin: 0,
    fpsT0: 0,
    frames: 0,
    images: 0,
    imageMs: 0,
    reductions: 0,
    augmentations: 0,
    demarrages: 0,
    preparations: 0,
    arretRaison: '',
    voile: null,            // v18.22 : L.imageOverlay du voile coloré
    voileCle: '',
    voileUrl: '',
    voileTravail: '',       // clé de l'image en cours de fabrication
    voileMs: 0,
    voiles: 0,
    installed: false
};

function npfVentAnimActive() {
    return npfVentAnim.actif;
}

function npfVentAnimAllouer() {
    const A = npfVentAnim;
    if (A.x) return;
    A.x = new Float32Array(NPF_VENT_ANIM_MAX); A.y = new Float32Array(NPF_VENT_ANIM_MAX);
    A.px = new Float32Array(NPF_VENT_ANIM_MAX); A.py = new Float32Array(NPF_VENT_ANIM_MAX);
    A.age = new Uint16Array(NPF_VENT_ANIM_MAX); A.vie = new Uint16Array(NPF_VENT_ANIM_MAX);
    A.k = new Uint8Array(NPF_VENT_ANIM_MAX);
}

function npfVentAnimNaitre(i, jeune) {
    const A = npfVentAnim, z = A.zone;
    A.x[i] = z.x0 + Math.random() * (z.x1 - z.x0);
    A.y[i] = z.y0 + Math.random() * (z.y1 - z.y0);
    A.vie[i] = NPF_VENT_ANIM_VIE_MIN + Math.floor(Math.random() * (NPF_VENT_ANIM_VIE_MAX - NPF_VENT_ANIM_VIE_MIN));
    A.age[i] = jeune ? 0 : Math.floor(Math.random() * A.vie[i]);   // au départ : âges mélangés (pas de vague)
    A.k[i] = 255;
}

/* Composantes du vent (nœuds, vers où il souffle) par point de la grille AROME : une fois par heure décodée. */
function npfVentAnimComposantes(dec, n) {
    if (dec.u && dec.u.length === n) return dec;
    const u = new Float32Array(n), v = new Float32Array(n);
    for (let k = 0; k < n; k += 1) {
        const f = dec.f[k], d = dec.d[k];
        if (f === 255 || d === 255) { u[k] = NaN; v[k] = NaN; continue; }
        const a = d * 2 * Math.PI / 180;          // d'où vient le vent
        u[k] = -f * Math.sin(a);                  // vers l'est
        v[k] = -f * Math.cos(a);                  // vers le nord
    }
    dec.u = u; dec.v = v;
    return dec;
}

/* Champ de l'écran (pas de 6 px) : Mercator, x ne dépend que de la longitude et y que de la latitude. */
function npfVentAnimChamp(etat, taille, mx, my, W, H) {
    const g = etat.doc.grille;
    const dec = npfVentAnimComposantes(npfVentDecoder(etat.doc, etat.heure), g.nj * g.ni);
    const C = NPF_VENT_ANIM_CELLULE_PX;
    const cols = Math.ceil(W / C) + 1, rows = Math.ceil(H / C) + 1;
    const fi = new Float32Array(cols), fj = new Float32Array(rows);
    for (let c = 0; c < cols; c += 1) fi[c] = (map.containerPointToLatLng([c * C - mx, taille.y / 2]).lng - g.ouest) / g.pas;
    for (let r = 0; r < rows; r += 1) fj[r] = (g.nord - map.containerPointToLatLng([taille.x / 2, r * C - my]).lat) / g.pas;
    const vx = new Float32Array(cols * rows), vy = new Float32Array(cols * rows), cls = new Uint8Array(cols * rows).fill(255);
    const K = NPF_VENT_ANIM_PX_PAR_KT, M = NPF_VENT_ANIM_PAS_MAX_PX;
    for (let r = 0; r < rows; r += 1) {
        const j = fj[r], j0 = Math.floor(j);
        if (j0 < 0 || j0 >= g.nj - 1) continue;
        const ty = j - j0;
        for (let c = 0; c < cols; c += 1) {
            const i = fi[c], i0 = Math.floor(i);
            if (i0 < 0 || i0 >= g.ni - 1) continue;
            const tx = i - i0;
            const a = j0 * g.ni + i0, b = a + 1, e = a + g.ni, f = e + 1;
            const u = (dec.u[a] * (1 - tx) + dec.u[b] * tx) * (1 - ty) + (dec.u[e] * (1 - tx) + dec.u[f] * tx) * ty;
            const v = (dec.v[a] * (1 - tx) + dec.v[b] * tx) * (1 - ty) + (dec.v[e] * (1 - tx) + dec.v[f] * tx) * ty;
            if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
            const kt = Math.hypot(u, v);
            let sx = u * K, sy = -v * K;
            const l = Math.hypot(sx, sy);
            if (l > M) { sx *= M / l; sy *= M / l; }
            const q = r * cols + c;
            vx[q] = sx; vy[q] = sy; cls[q] = npfVentClasse(kt);
        }
    }
    return { cols, rows, vx, vy, cls };
}

/* ---------- v18.22 : voile coloré (une image par niveau et par heure) ---------- */
let npfVentVoileTableCache = null;
function npfVentVoileTable() {       // couleur pour 0..254 kt (octet de force AROME)
    if (npfVentVoileTableCache) return npfVentVoileTableCache;
    const t = new Uint8Array(256 * 3), P = NPF_VENT_VOILE_PALIERS;
    for (let kt = 0; kt < 256; kt += 1) {
        let k = 0;
        while (k < P.length - 2 && kt > P[k + 1][0]) k += 1;
        const [a, ca] = P[k], [b, cb] = P[k + 1];
        const w = Math.max(0, Math.min(1, (kt - a) / (b - a)));
        for (let c = 0; c < 3; c += 1) t[kt * 3 + c] = Math.round(ca[c] + (cb[c] - ca[c]) * w);
    }
    npfVentVoileTableCache = t;
    return t;
}

function npfVentVoileCouleur(kt) {
    const t = npfVentVoileTable(), k = Math.max(0, Math.min(255, Math.round(kt))) * 3;
    return '#' + [t[k], t[k + 1], t[k + 2]].map(x => x.toString(16).padStart(2, '0')).join('');
}

/* Dégradé de la légende (src/410 -> src/420) : couleurs tous les 5 kt de 0 à 60 kt. */
function npfVentVoileDegrade() {
    const pas = 5, out = [];
    for (let kt = 0; kt <= NPF_VENT_VOILE_ECHELLE_MAX_KT; kt += pas) out.push({ kt, couleur: npfVentVoileCouleur(kt) });
    return out;
}

/* Image Mercator du voile : force du vent interpolée (bilinéaire) entre les points AROME, points sans donnée transparents. */
function npfVentVoileFabriquer(f, g) {
    const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
    const nord = g.nord + g.pas / 2, sud = g.nord - (g.nj - 1) * g.pas - g.pas / 2;
    const ouest = g.ouest - g.pas / 2, est = g.ouest + (g.ni - 1) * g.pas + g.pas / 2;
    const yN = merc(nord), yS = merc(sud);
    const S = NPF_VENT_VOILE_SUR_ECHANTILLON;
    const W = g.ni * S, H = Math.min(1400, Math.round(g.nj * 1.5 * S));
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data, table = npfVentVoileTable(), ni = g.ni;
    const i0s = new Int32Array(W), txs = new Float32Array(W);
    for (let x = 0; x < W; x += 1) {
        const fi = Math.max(0, Math.min(ni - 1, (ouest + (x + 0.5) / W * (est - ouest) - g.ouest) / g.pas));
        i0s[x] = Math.min(ni - 2, Math.floor(fi)); txs[x] = fi - i0s[x];
    }
    for (let r = 0; r < H; r += 1) {
        const y = yN + (r + 0.5) / H * (yS - yN);
        const lat = (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
        const fj = Math.max(0, Math.min(g.nj - 1, (g.nord - lat) / g.pas));
        const j0 = Math.min(g.nj - 2, Math.floor(fj)), ty = fj - j0;
        for (let x = 0; x < W; x += 1) {
            const i0 = i0s[x], tx = txs[x], a = j0 * ni + i0;
            const v = [f[a], f[a + 1], f[a + ni], f[a + ni + 1]];
            const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
            let s = 0, sw = 0;
            for (let q = 0; q < 4; q += 1) if (v[q] !== 255) { s += v[q] * w[q]; sw += w[q]; }
            const k = (r * W + x) * 4;
            if (sw < 0.5) { d[k + 3] = 0; continue; }            // bord de la grille / pas de donnée : transparent
            const c = Math.min(254, Math.round(s / sw)) * 3;
            d[k] = table[c]; d[k + 1] = table[c + 1]; d[k + 2] = table[c + 2]; d[k + 3] = 255;
        }
    }
    ctx.putImageData(img, 0, 0);
    const bornes = L.latLngBounds([[sud, ouest], [nord, est]]);
    return new Promise(resolve => canvas.toBlob(b => { canvas.width = 0; canvas.height = 0; resolve({ blob: b, bornes }); }, 'image/png'));
}

function npfVentVoileEnsurePane() {
    if (!map.getPane('npfVentVoilePane')) {
        const pane = map.createPane('npfVentVoilePane');
        pane.style.zIndex = '417';            // au-dessus des nuages (416), sous le radar / les particules (418) et la foudre (419)
        pane.style.pointerEvents = 'none';
    }
}

function npfVentVoileRetirer() {
    const A = npfVentAnim;
    if (A.voile) { try { map.removeLayer(A.voile); } catch (_) {} }
    A.voile = null;
    if (A.voileUrl) { try { URL.revokeObjectURL(A.voileUrl); } catch (_) {} }
    A.voileUrl = ''; A.voileCle = ''; A.voileTravail = '';
}

/* Appelé à chaque préparation (fin de geste, heure ou niveau changé) : rien à faire si l'image de cette heure est déjà là. */
function npfVentVoileMaj(etat) {
    const A = npfVentAnim;
    const g = etat.doc.grille;
    const cle = (etat.doc.niveau || npfVent.niveau) + '|' + (etat.heure.reseau || etat.doc.reseau || '') + '|' + etat.heure.valide;
    if ((A.voileCle === cle && A.voile) || A.voileTravail === cle) return;
    const dec = npfVentDecoder(etat.doc, etat.heure);
    if (!dec || !dec.f || dec.f.length !== g.ni * g.nj) return;
    A.voileTravail = cle;
    const t0 = performance.now();
    npfVentVoileFabriquer(dec.f, g).then(res => {
        if (A.voileTravail !== cle) return;
        A.voileTravail = '';
        if (!A.actif || !res.blob) return;
        const url = URL.createObjectURL(res.blob);
        npfVentVoileEnsurePane();
        const ancienne = A.voileUrl;
        if (!A.voile) {
            A.voile = L.imageOverlay(url, res.bornes, { pane: 'npfVentVoilePane', interactive: false, className: 'npf-vent-voile', opacity: NPF_VENT_VOILE_OPACITE });
            A.voile.addTo(map);
        } else {
            A.voile.setUrl(url);
            A.voile.setBounds(res.bornes);
        }
        A.voileUrl = url; A.voileCle = cle;
        A.voiles += 1;
        A.voileMs = Math.round(performance.now() - t0);
        if (ancienne) setTimeout(() => { try { URL.revokeObjectURL(ancienne); } catch (_) {} }, 2000);
    }).catch(() => { if (A.voileTravail === cle) A.voileTravail = ''; });
}

/* Appelé par npfVentDessiner (src/410) à la place des barbules : canvas remis en place, champ recalculé, boucle relancée. */
function npfVentAnimPreparer(etat, canvas) {
    const A = npfVentAnim;
    if (A.raf) { cancelAnimationFrame(A.raf); A.raf = 0; }
    const taille = map.getSize();
    const mx = 0, my = 0;                    // pas de marge : canvas de la taille de l'écran (moins de pixels à estomper)
    const W = taille.x, H = taille.y;
    if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W; canvas.height = H;
        canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([-mx, -my]));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    A.canvas = canvas; A.ctx = ctx;
    A.zone = { x0: mx, y0: my, x1: mx + taille.x, y1: my + taille.y };
    A.champ = null;
    if (!etat.heure || !etat.doc || !etat.doc.grille) { npfVentVoileRetirer(); return; }   // pas de donnée pour cette heure : rien
    npfVentVoileMaj(etat);                                          // v18.22 : image du voile (une par niveau et par heure)
    const t0 = performance.now();
    A.champ = npfVentAnimChamp(etat, taille, mx, my, W, H);
    A.champMs = Math.round(performance.now() - t0);
    A.preparations += 1;
    npfVentAnimAllouer();
    A.cible = Math.max(NPF_VENT_ANIM_MIN, Math.min(NPF_VENT_ANIM_MAX, Math.round(taille.x * taille.y / NPF_VENT_ANIM_DENSITE_PX2)));
    if (!A.n) A.n = A.cible;
    A.n = Math.min(A.n, A.cible);
    for (let i = 0; i < NPF_VENT_ANIM_MAX; i += 1) npfVentAnimNaitre(i, false);
    A.fpsT0 = 0; A.frames = 0; A.tPrec = 0;
    if (!npfVent.moving && !document.hidden) A.raf = requestAnimationFrame(npfVentAnimImage);
}

function npfVentAnimImage(ts) {
    const A = npfVentAnim;
    A.raf = 0;
    if (!A.actif || npfVent.moving || document.hidden || !A.champ || !A.ctx) return;
    if (!npfVent.couche || npfVent.couche._canvas !== A.canvas) return;     // calque retiré entre-temps
    const t0 = performance.now();
    const ctx = A.ctx, z = A.zone, ch = A.champ, C = NPF_VENT_ANIM_CELLULE_PX;
    /* Traînées : l'image précédente est estompée (seulement la partie visible). */
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = 'rgba(0, 0, 0, ' + ((A.images % 600 === 599) ? 0.4 : NPF_VENT_ANIM_ESTOMPE) + ')';
    ctx.fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
    ctx.globalCompositeOperation = 'source-over';
    const n = A.n;
    /* Pas réglé sur le temps écoulé (16,7 ms = 1) : même vitesse à l'écran à 60 ou à 30 images par seconde. */
    const tNow = ts || performance.now();
    const f = A.tPrec ? Math.max(0.5, Math.min(3, (tNow - A.tPrec) / 16.67)) : 1;
    A.tPrec = tNow;
    /* v18.22 : un seul tracé, traits blancs fins (1 px), sans contour. */
    ctx.beginPath();
    for (let i = 0; i < n; i += 1) {
        const x = A.x[i], y = A.y[i];
        if (A.age[i] >= A.vie[i] || x < z.x0 || x >= z.x1 || y < z.y0 || y >= z.y1) { npfVentAnimNaitre(i, true); continue; }
        const q = ((y / C + 0.5) | 0) * ch.cols + ((x / C + 0.5) | 0);
        const c = ch.cls[q];
        A.age[i] += 1;
        if (c === 255) { A.k[i] = 255; A.age[i] = A.vie[i]; continue; }   // hors de la grille AROME : renaît ailleurs
        const sx = ch.vx[q], sy = ch.vy[q];
        const nx = x + sx * f, ny = y + sy * f;
        A.x[i] = nx; A.y[i] = ny;
        A.k[i] = c;
        const l = Math.hypot(sx, sy);
        if (l === 0) continue;                                           // calme plat : rien à tracer
        const lg = Math.max(l * f, NPF_VENT_ANIM_TRAIT_MIN_PX);
        A.px[i] = nx - sx / l * lg; A.py[i] = ny - sy / l * lg;
        ctx.moveTo(A.px[i], A.py[i]); ctx.lineTo(nx, ny);
    }
    ctx.lineCap = 'butt';
    ctx.lineWidth = NPF_VENT_ANIM_TRAIT_PX;
    ctx.strokeStyle = NPF_VENT_ANIM_TRAIT;
    ctx.stroke();
    const dt = performance.now() - t0;
    A.imageMs = A.imageMs ? A.imageMs * 0.9 + dt * 0.1 : dt;
    A.images += 1;
    A.frames += 1;
    const now = ts || performance.now();
    if (!A.fpsT0) A.fpsT0 = now;
    else if (now - A.fpsT0 >= NPF_VENT_ANIM_MESURE_MS) {
        A.fps = A.frames * 1000 / (now - A.fpsT0);
        A.fpsMin = A.fpsMin ? Math.min(A.fpsMin, A.fps) : A.fps;
        A.frames = 0; A.fpsT0 = now;
        if (A.fps < NPF_VENT_ANIM_FPS_BAS && A.n > NPF_VENT_ANIM_MIN) {
            A.n = Math.max(NPF_VENT_ANIM_MIN, Math.round(A.n * 0.75)); A.reductions += 1;
        } else if (A.fps > NPF_VENT_ANIM_FPS_HAUT && A.n < A.cible) {
            A.n = Math.min(A.cible, Math.round(A.n * 1.1)); A.augmentations += 1;
        }
    }
    A.raf = requestAnimationFrame(npfVentAnimImage);
}

function npfVentAnimDemarrer() {
    if (!npfVent.visible || npfVent.gpsRapide) return false;
    const A = npfVentAnim;
    A.actif = true;
    A.arretRaison = '';
    A.demarrages += 1;
    A.fps = 0; A.fpsMin = 0;
    npfVentDessiner();
    return true;
}

function npfVentAnimArreter(raison) {
    const A = npfVentAnim;
    if (!A.actif) return;
    A.actif = false;
    A.arretRaison = raison || '';
    if (A.raf) { cancelAnimationFrame(A.raf); A.raf = 0; }
    A.champ = null;
    npfVentVoileRetirer();      // v18.22
    if (A.ctx && A.canvas) { try { A.ctx.clearRect(0, 0, A.canvas.width, A.canvas.height); } catch (_) {} }
    A.ctx = null; A.canvas = null;
    npfVentDessiner();          // barbules de retour (canvas Retina)
}

function npfVentAnimToggle() {
    if (npfVentAnim.actif) npfVentAnimArreter('bouton ❚❚');
    else npfVentAnimDemarrer();
    if (typeof npfVentMajLegende === 'function') npfVentMajLegende();
}

function installNpfVentAnim() {
    const A = npfVentAnim;
    if (A.installed) return;
    A.installed = true;
    document.addEventListener('visibilitychange', () => { if (document.hidden) npfVentAnimArreter('app en arrière-plan'); });
    window.addEventListener('pagehide', () => npfVentAnimArreter('app en arrière-plan'));
}
installNpfVentAnim();

function getNpfVentAnimEtat() {
    const A = npfVentAnim;
    return {
        actif: A.actif, n: A.n, cible: A.cible, fps: Math.round(A.fps * 10) / 10, fpsMin: Math.round(A.fpsMin * 10) / 10,
        imageMs: Math.round(A.imageMs * 100) / 100, champMs: A.champMs, images: A.images, reductions: A.reductions,
        augmentations: A.augmentations, demarrages: A.demarrages, preparations: A.preparations, arretRaison: A.arretRaison,
        enCours: !!A.raf, canvas: A.canvas ? { w: A.canvas.width, h: A.canvas.height } : null,
        voile: { present: !!(A.voile && map.hasLayer(A.voile)), cle: A.voileCle, opacite: A.voile ? A.voile.options.opacity : null,
            images: A.voiles, ms: A.voileMs, enFabrication: !!A.voileTravail }   // v18.22
    };
}
