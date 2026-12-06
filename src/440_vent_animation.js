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
 */
const NPF_VENT_ANIM_CELLULE_PX = 6;
const NPF_VENT_ANIM_PX_PAR_KT = 0.05;       // déplacement par image et par nœud (20 kt ≈ 1 px par image, ~60 px/s)
const NPF_VENT_ANIM_PAS_MAX_PX = 3.5;
const NPF_VENT_ANIM_DENSITE_PX2 = 450;      // une particule pour 450 px² d'écran
const NPF_VENT_ANIM_MAX = 2500;
const NPF_VENT_ANIM_MIN = 300;
const NPF_VENT_ANIM_FPS_BAS = 40;
const NPF_VENT_ANIM_FPS_HAUT = 56;
const NPF_VENT_ANIM_MESURE_MS = 2000;
const NPF_VENT_ANIM_ESTOMPE = 0.9;          // traînée : chaque image garde 90 % de la précédente
const NPF_VENT_ANIM_VIE_MIN = 40;
const NPF_VENT_ANIM_VIE_MAX = 110;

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
    if (!etat.heure || !etat.doc || !etat.doc.grille) return;       // pas de donnée pour cette heure : rien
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
    for (let i = 0; i < n; i += 1) {
        const x = A.x[i], y = A.y[i];
        if (A.age[i] >= A.vie[i] || x < z.x0 || x >= z.x1 || y < z.y0 || y >= z.y1) { npfVentAnimNaitre(i, true); continue; }
        const q = ((y / C + 0.5) | 0) * ch.cols + ((x / C + 0.5) | 0);
        const c = ch.cls[q];
        A.age[i] += 1;
        if (c === 255) { A.k[i] = 255; A.age[i] = A.vie[i]; continue; }   // hors de la grille AROME : renaît ailleurs
        A.px[i] = x; A.py[i] = y;
        A.x[i] = x + ch.vx[q] * f; A.y[i] = y + ch.vy[q] * f;
        A.k[i] = c;
    }
    /* Un tracé par couleur (9 au plus) pour toutes les particules. */
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'butt';
    for (let c = 0; c < NPF_VENT_CLASSES.length; c += 1) {
        ctx.beginPath();
        let vide = true;
        for (let i = 0; i < n; i += 1) {
            if (A.k[i] !== c) continue;
            ctx.moveTo(A.px[i], A.py[i]); ctx.lineTo(A.x[i], A.y[i]);
            vide = false;
        }
        if (vide) continue;
        ctx.strokeStyle = NPF_VENT_CLASSES[c].couleur;
        ctx.stroke();
    }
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
        enCours: !!A.raf, canvas: A.canvas ? { w: A.canvas.width, h: A.canvas.height } : null
    };
}
