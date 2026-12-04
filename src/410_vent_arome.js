/*
 * v18.16 — CALQUE VENT (modèle AROME de Météo-France), sur le modèle de RADAR et FOUDRE. Demande de Bastien (01/12/2026) :
 *  - source : paquets AROME 0,025° en données publiques de Météo-France (data.gouv.fr, Licence Ouverte, AUCUN compte) ;
 *    le VPS (npf-meteo-vent 1.0.0, toutes les 15 min) publie un petit fichier de grille par niveau, PAS des images :
 *    https://vps-3c305ff2.vps.ovh.net/meteo-vent/vent-<niveau>.json (France métropolitaine + Corse, pas de 0,1°, de l'heure
 *    précédente à +6 h ; direction et force sur un octet chacune) ;
 *  - niveaux : 10 m ; 2000 ft sol -> AROME 625 m sol (2050 ft) ; FL50 -> 850 hPa ; FL100 -> 700 hPa ;
 *  - barbules aéronautiques en nœuds (fanion 50 kt, barbe 10 kt, demi-barbe 5 kt, cercle si calme), couleur selon la force
 *    (palette douce, légende) ; densité adaptée au zoom (au moins 44 px entre deux barbules : jamais de chevauchement) ;
 *  - l'heure en cours SEULEMENT (échéance la plus proche de maintenant) ; heure de validité + heure du réseau AROME (vert à
 *    jour, rouge au-delà de 7 h) ; réseau de plus de 12 h ou heure absente : rien affiché, message clair ; mention
 *    « Météo-France AROME » ;
 *  - UN SEUL canvas (pas un marqueur par barbule), niveau 418 placé juste au-dessus du radar (même niveau, après lui) et
 *    sous la foudre (419) ; le doigt le traverse ; AUCUN calcul pendant les gestes : redessin à la fin du déplacement ou du
 *    zoom (le canvas suit la carte pendant un glissement, il est masqué pendant l'animation de zoom) ;
 *  - hors ligne : dernier fichier gardé dans l'iPad (IndexedDB), affiché seulement s'il contient l'heure en cours ;
 *  - bouton VENT au début de la 2e ligne du panneau « Calques aéronautiques » (la 1re ligne est pleine ; les boutons
 *    existants ne sont pas réduits), sélecteur de niveau à côté ; ÉTEINT au lancement ; ligne DIAG « VENT ».
 * Le service worker laisse déjà passer le VPS en direct (isNpfMapServerRequest) : rien n'est copié dans ses caches.
 *
 * v18.17 — décision A de Bastien (01/12/2026) : le service VPS npf-meteo-vent 1.0.1 fait passer chaque niveau au nouveau
 * réseau AROME dès que SON paquet est publié (10 m : SP1, 2000 ft : HP1, FL50 et FL100 : IP1, publié plus tard). Chaque
 * fichier porte donc son propre réseau : la légende affiche celui du niveau affiché (vert à jour, rouge trop vieux). Le VPS
 * publie aussi vent-reseaux.json (quelques centaines d'octets : réseau de chacun des 4 niveaux), lu avec le niveau affiché
 * (calque allumé seulement) et gardé dans l'iPad : la ligne DIAG « VENT » donne le réseau des 4 niveaux.
 *
 * v18.18 — la légende devient le bloc « Vent <niveau> » de la barre météo compacte (src/420) : nom avec le niveau choisi,
 * heure de validité (vert / rouge selon l'âge du réseau AROME, mêmes règles), échelle fine des forces ; détail (nœuds, heure
 * de validité, réseau AROME, niveau AROME réel, source) sur appui. Échec de l'appel au VPS : « Serveur météo injoignable »
 * ou « Pas de donnée », en français ; nouvel essai 30 s / 60 s / 2 min ; dernier échec dans le DIAG.
 */
const NPF_VENT_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-vent/vent-';
const NPF_VENT_NIVEAUX = [
    { id: '10m', bouton: '10 m', titre: 'Vent à 10 m (AROME 10 m)' },
    { id: '2000ft', bouton: '2000 ft', titre: 'Vent à 2000 ft sol (AROME 625 m sol, 2050 ft)' },
    { id: 'FL50', bouton: 'FL50', titre: 'Vent au FL50 (AROME 850 hPa)' },
    { id: 'FL100', bouton: 'FL100', titre: 'Vent au FL100 (AROME 700 hPa)' }
];
const NPF_VENT_REFRESH_MS = 10 * 60 * 1000;
const NPF_VENT_MIN_INTERVAL_MS = 30 * 1000;
const NPF_VENT_TIMEOUT_MS = 25000;
const NPF_VENT_RESEAU_FRAIS_H = 7;       // heure du réseau en vert jusqu'à 7 h (réseau toutes les 3 h, publié ~3 h 30 après)
const NPF_VENT_RESEAU_MAX_H = 12;        // au-delà : réseau trop ancien, rien affiché
const NPF_VENT_ECART_PX = 44;            // écart minimal entre deux barbules
const NPF_VENT_MARGE = 0.15;             // marge du canvas autour de l'écran (glissement sans trou)
const NPF_VENT_DB = 'NpfVentDB';
const NPF_VENT_NIVEAU_KEY = 'npfVentNiveauV1';
const NPF_VENT_RESEAUX_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-vent/vent-reseaux.json';   // v18.17
const NPF_VENT_RESEAUX_KEY = 'npfVentReseauxV1';
/* Palette douce (façon Windy), en nœuds. */
const NPF_VENT_CLASSES = [
    { max: 5, couleur: '#8fb8e8', libelle: '0' },
    { max: 10, couleur: '#5cc3d6', libelle: '5' },
    { max: 15, couleur: '#5bc78f', libelle: '10' },
    { max: 20, couleur: '#a9d15a', libelle: '15' },
    { max: 25, couleur: '#ead64a', libelle: '20' },
    { max: 30, couleur: '#f2a640', libelle: '25' },
    { max: 40, couleur: '#ec6d42', libelle: '30' },
    { max: 50, couleur: '#d4475e', libelle: '40' },
    { max: Infinity, couleur: '#a453b0', libelle: '50+' }
];

const npfVent = {
    installed: false,
    visible: false,
    niveau: '10m',
    docs: {},               // niveau -> fichier vent-<niveau>.json (le dernier valable)
    recuA: {},              // niveau -> Date de réception
    deMemoire: {},          // niveau -> true si relu dans l'iPad (hors ligne)
    decode: null,           // { cle, d: Uint8Array, f: Uint8Array }
    couche: null,
    inFlight: null,
    lastRequestAt: 0,
    lastResult: '',
    lastError: '',
    failures: 0,
    downloads: 0,
    notModified: 0,
    moving: false,
    pendingDraw: false,
    drawMs: 0,
    dessins: 0,
    barbules: 0,
    pas: 1,
    heureAffichee: null,
    etatTexte: '',
    reseaux: null,          // v18.17 : vent-reseaux.json (réseau de chacun des 4 niveaux)
    reseauxRecusA: null,
    reseauxErreur: '',
    injoignable: false,     // v18.18 : dernier appel sans réponse (délai dépassé, pas de réponse du serveur)
    dernierEchecA: null,
    dernierEchecRaison: '',
    echecsSuite: 0,
    essaiTimer: null,
    essaiPrevuA: null,
    essais: 0
};

function npfVentHhZ(date, minutes) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '--Z';
    const h = String(date.getUTCHours()).padStart(2, '0');
    return minutes ? `${h}:${String(date.getUTCMinutes()).padStart(2, '0')}Z` : `${h}Z`;
}

function npfVentNiveauInfo(id) {
    return NPF_VENT_NIVEAUX.find(n => n.id === id) || NPF_VENT_NIVEAUX[0];
}

function npfVentClasse(kt) {
    for (let i = 0; i < NPF_VENT_CLASSES.length; i += 1) if (kt < NPF_VENT_CLASSES[i].max) return i;
    return NPF_VENT_CLASSES.length - 1;
}

/* Heure en cours : échéance horaire la plus proche de maintenant. */
function npfVentHeureEnCours(nowMs = Date.now()) {
    return Math.round(nowMs / 3600000) * 3600000;
}

/* État du fichier du niveau choisi : { doc, heure (entrée de l'heure en cours) | null, reseau, ageReseauH, raison }. */
function npfVentEtatNiveau(nowMs = Date.now()) {
    const doc = npfVent.docs[npfVent.niveau];
    if (!doc) return { doc: null, heure: null, raison: 'absent' };
    const reseau = new Date(doc.reseau);
    const ageReseauH = (nowMs - reseau.getTime()) / 3600000;
    const cible = npfVentHeureEnCours(nowMs);
    const heure = (doc.heures || []).find(h => Date.parse(h.valide) === cible) || null;
    if (!Number.isFinite(ageReseauH) || ageReseauH > NPF_VENT_RESEAU_MAX_H) return { doc, heure: null, reseau, ageReseauH, raison: 'vieux' };
    if (!heure) return { doc, heure: null, reseau, ageReseauH, raison: 'heure' };
    return { doc, heure, reseau, ageReseauH, raison: '' };
}

function npfVentDecoder(doc, heure) {
    const cle = doc.niveau + '|' + doc.reseau + '|' + heure.valide;
    if (npfVent.decode && npfVent.decode.cle === cle) return npfVent.decode;
    const b64 = s => { const t = atob(s); const a = new Uint8Array(t.length); for (let i = 0; i < t.length; i += 1) a[i] = t.charCodeAt(i); return a; };
    npfVent.decode = { cle, d: b64(heure.d), f: b64(heure.f) };
    return npfVent.decode;
}

/* ---------- Canvas unique (couche Leaflet maison) ---------- */
function npfVentEnsurePane() {
    if (!map.getPane('npfVentPane')) {
        const pane = map.createPane('npfVentPane');
        pane.style.zIndex = '418';
        pane.style.pointerEvents = 'none';
    }
    /* Même niveau que le radar (418) mais placé APRÈS lui : le vent passe au-dessus du radar, sous la foudre (419). */
    const vent = map.getPane('npfVentPane');
    const radar = map.getPane('npfRadarPane');
    if (radar && radar.parentNode === vent.parentNode) {
        let apres = false;
        for (let n = radar.nextSibling; n; n = n.nextSibling) if (n === vent) { apres = true; break; }
        if (!apres) radar.parentNode.insertBefore(vent, radar.nextSibling);
    }
    return vent;
}

function npfVentEnsureCouche() {
    if (!map || !map.createPane || !window.L) return null;
    npfVentEnsurePane();
    if (!npfVent.couche) {
        const Couche = L.Layer.extend({
            onAdd(m) {
                this._canvas = L.DomUtil.create('canvas', 'npf-vent-canvas leaflet-zoom-hide');
                this._canvas.style.position = 'absolute';
                this._canvas.style.pointerEvents = 'none';
                m.getPane('npfVentPane').appendChild(this._canvas);
            },
            onRemove() {
                if (this._canvas) { L.DomUtil.remove(this._canvas); this._canvas.width = 0; this._canvas.height = 0; }
                this._canvas = null;
            }
        });
        npfVent.couche = new Couche({ pane: 'npfVentPane' });
    }
    if (!map.hasLayer(npfVent.couche)) npfVent.couche.addTo(map);
    return npfVent.couche;
}

function npfVentRetirerCouche() {
    if (npfVent.couche && map.hasLayer(npfVent.couche)) { try { map.removeLayer(npfVent.couche); } catch (_) {} }
    npfVent.barbules = 0;
}

/* Tracé d'une barbule : hampe vers d'où vient le vent, fanions 50 kt, barbes 10 kt, demi-barbe 5 kt, à l'extrémité. */
function npfVentTracer(trait, plein, x, y, ux, uy, n5) {
    const L1 = 26, LB = 11, ECART = 4.5;
    const px = -uy, py = ux;                         // perpendiculaire (côté horaire : barbes au nord d'un vent d'ouest)
    const tx = x + ux * L1, ty = y + uy * L1;
    trait.moveTo(x, y); trait.lineTo(tx, ty);
    let pos = 0;
    let reste = n5;
    while (reste >= 10) {                            // fanion 50 kt
        const ax = tx - ux * pos, ay = ty - uy * pos;
        const bx = tx - ux * (pos + 6), by = ty - uy * (pos + 6);
        plein.moveTo(ax, ay); plein.lineTo(ax + px * LB, ay + py * LB); plein.lineTo(bx, by); plein.closePath();
        pos += 7.5; reste -= 10;
    }
    while (reste >= 2) {                             // barbe 10 kt
        const sx = tx - ux * pos, sy = ty - uy * pos;
        trait.moveTo(sx, sy); trait.lineTo(sx + px * LB + ux * 3, sy + py * LB + uy * 3);
        pos += ECART; reste -= 2;
    }
    if (reste === 1) {                               // demi-barbe 5 kt (en retrait si elle est seule)
        if (pos === 0) pos = ECART;
        const sx = tx - ux * pos, sy = ty - uy * pos;
        trait.moveTo(sx, sy); trait.lineTo(sx + px * LB * 0.55 + ux * 1.6, sy + py * LB * 0.55 + uy * 1.6);
    }
}

/* Dessin complet (jamais pendant un geste : reporté à la fin). */
function npfVentDessiner() {
    if (npfVent.moving) { npfVent.pendingDraw = true; return; }
    npfVent.pendingDraw = false;
    const etat = npfVentEtatNiveau();
    npfVent.heureAffichee = etat.heure ? new Date(etat.heure.valide) : null;
    if (!npfVent.visible || !etat.heure) {
        npfVentRetirerCouche();
        npfVentMajLegende(etat); npfVentMajBouton(etat);
        return;
    }
    const couche = npfVentEnsureCouche();
    const canvas = couche && couche._canvas;
    if (!canvas) return;
    const t0 = performance.now();
    const doc = etat.doc;
    const g = doc.grille;
    const dec = npfVentDecoder(doc, etat.heure);
    const taille = map.getSize();
    const mx = Math.round(taille.x * NPF_VENT_MARGE), my = Math.round(taille.y * NPF_VENT_MARGE);
    const W = taille.x + 2 * mx, H = taille.y + 2 * my;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
        canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([-mx, -my]));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    /* Mercator : x ne dépend que de la longitude, y que de la latitude -> une projection par colonne et par ligne. */
    const latMil = g.nord - (g.nj - 1) * g.pas / 2;
    const lonMil = g.ouest + (g.ni - 1) * g.pas / 2;
    const xs = new Float32Array(g.ni), ys = new Float32Array(g.nj);
    for (let i = 0; i < g.ni; i += 1) xs[i] = map.latLngToContainerPoint([latMil, g.ouest + i * g.pas]).x + mx;
    for (let j = 0; j < g.nj; j += 1) ys[j] = map.latLngToContainerPoint([g.nord - j * g.pas, lonMil]).y + my;
    const dx = Math.abs(xs[1] - xs[0]) || 1;
    const dy = Math.abs(ys[Math.floor(g.nj / 2)] - ys[Math.floor(g.nj / 2) - 1]) || 1;
    const si = Math.max(1, Math.ceil(NPF_VENT_ECART_PX / dx));
    const sj = Math.max(1, Math.ceil(NPF_VENT_ECART_PX / dy));
    npfVent.pas = Math.max(si, sj);
    /* Barbules regroupées par couleur : un tracé par couleur (et un halo sombre commun) pour toutes. */
    const traits = NPF_VENT_CLASSES.map(() => new Path2D());
    const pleins = NPF_VENT_CLASSES.map(() => new Path2D());
    const halo = new Path2D(), haloPlein = new Path2D();
    const calmes = new Path2D();
    let n = 0;
    for (let j = 0; j < g.nj; j += sj) {
        const y = ys[j];
        if (y < -30 || y > H + 30) continue;
        for (let i = 0; i < g.ni; i += si) {
            const x = xs[i];
            if (x < -30 || x > W + 30) continue;
            const k = j * g.ni + i;
            const f = dec.f[k], d = dec.d[k];
            if (f === 255 || d === 255) continue;
            n += 1;
            if (f < 3) { calmes.moveTo(x + 3.5, y); calmes.arc(x, y, 3.5, 0, Math.PI * 2); continue; }
            const a = d * 2 * Math.PI / 180;
            const ux = Math.sin(a), uy = -Math.cos(a);
            const n5 = Math.round(f / 5);
            const c = npfVentClasse(f);
            npfVentTracer(traits[c], pleins[c], x, y, ux, uy, n5);
            npfVentTracer(halo, haloPlein, x, y, ux, uy, n5);
        }
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.62)';
    ctx.lineWidth = 3.6;
    ctx.stroke(halo); ctx.stroke(haloPlein); ctx.stroke(calmes);
    ctx.lineWidth = 1.8;
    for (let c = 0; c < NPF_VENT_CLASSES.length; c += 1) {
        ctx.strokeStyle = NPF_VENT_CLASSES[c].couleur;
        ctx.fillStyle = NPF_VENT_CLASSES[c].couleur;
        ctx.stroke(traits[c]);
        ctx.fill(pleins[c]);
    }
    ctx.strokeStyle = NPF_VENT_CLASSES[0].couleur;
    ctx.stroke(calmes);
    npfVent.barbules = n;
    npfVent.dessins += 1;
    npfVent.drawMs = Math.round(performance.now() - t0);
    npfVentMajLegende(etat); npfVentMajBouton(etat);
}

/* ---------- Bloc « Vent <niveau> » de la barre météo (src/420) ---------- */
function npfVentMajLegende() {
    if (typeof npfMeteoBarreMaj === 'function') npfMeteoBarreMaj();
}

function npfVentBlocEtat(etat = npfVentEtatNiveau()) {
    const info = npfVentNiveauInfo(npfVent.niveau);
    const aJour = !!etat.reseau && etat.ageReseauH <= NPF_VENT_RESEAU_FRAIS_H;
    let message = '', messageClasse = '';
    if (npfVent.injoignable) { message = 'Serveur météo injoignable'; messageClasse = 'erreur'; }
    else if (!etat.heure) { message = !etat.doc && npfVent.inFlight ? 'Chargement…' : 'Pas de donnée'; messageClasse = !etat.doc && npfVent.inFlight ? '' : 'erreur'; }
    let texte = '';
    if (!etat.doc) texte = npfVent.inFlight ? 'Chargement…' : `Vent indisponible${npfVent.lastError ? ' (' + npfVent.lastError + ')' : ''} : rien affiché`;
    else if (etat.raison === 'vieux') texte = `Réseau AROME trop ancien (${Math.round(etat.ageReseauH)} h) : rien affiché`;
    else if (etat.raison === 'heure') texte = 'Pas de prévision AROME pour l\'heure en cours : rien affiché';
    else if (npfVent.injoignable) texte = `Serveur météo injoignable à ${npfMeteoHhMmSs(npfVent.dernierEchecA)} : dernière grille gardée${npfVent.deMemoire[npfVent.niveau] ? ' dans l\'iPad' : ''}`;
    else if (npfVent.deMemoire[npfVent.niveau]) texte = 'Hors ligne : dernière grille gardée dans l\'iPad';
    else if (npfVent.lastResult === 'ERREUR') texte = `Dernière grille gardée (${npfVent.lastError})`;
    if (npfVent.injoignable && !etat.heure) texte = `Serveur météo injoignable à ${npfMeteoHhMmSs(npfVent.dernierEchecA)} : ${texte || 'rien affiché'}`;
    npfVent.etatTexte = texte;
    const reseauTxt = etat.reseau ? npfVentHhZ(etat.reseau) + (etat.reseau.getUTCDate() !== new Date().getUTCDate() ? ` (le ${String(etat.reseau.getUTCDate()).padStart(2, '0')})` : '') : '--Z';
    const lignes = [
        { texte: `Valable ${etat.heure ? npfVentHhZ(new Date(etat.heure.valide)) : '--Z'} · réseau AROME ${reseauTxt}${etat.reseau ? ' (' + Math.round(etat.ageReseauH) + ' h)' : ''}`, classe: etat.reseau ? (aJour ? 'ok' : 'vieux') : '' },
        { texte: `${etat.doc ? etat.doc.niveauArome : info.titre}` },
        { texte: `Réseau en vert jusqu'à ${NPF_VENT_RESEAU_FRAIS_H} h, en rouge au-delà ; rien au-delà de ${NPF_VENT_RESEAU_MAX_H} h` }
    ];
    return {
        visible: npfVent.visible, nom: `Vent ${info.bouton}`, heure: etat.heure ? npfVentHhZ(new Date(etat.heure.valide)) : '--Z',
        etatHeure: aJour ? 'ok' : 'vieux', reseau: reseauTxt,
        echelle: NPF_VENT_CLASSES.map(c => ({ couleur: c.couleur, libelle: c.libelle })), message, messageClasse, injoignable: npfVent.injoignable,
        detail: { titre: `Vent ${info.bouton}`, unite: 'kt', lignes, message: texte, source: 'Météo-France AROME' }
    };
}

/* ---------- Bouton VENT + sélecteur de niveau (panneau « Calques aéronautiques ») ---------- */
function npfVentMajBouton(etat = npfVentEtatNiveau()) {
    const button = document.getElementById('sia-filter-vent');
    if (button) {
        button.classList.toggle('active', npfVent.visible);
        button.setAttribute('aria-pressed', npfVent.visible ? 'true' : 'false');
        const titre = button.querySelector('.sia-filter-vent-titre');
        const sous = button.querySelector('.sia-filter-vent-heure');
        const t1 = `VENT ${npfVent.visible ? 'ON' : 'OFF'}`;
        const t2 = !npfVent.visible ? 'AROME'
            : (npfVent.injoignable ? 'Serveur météo injoignable'
                : (etat.heure ? `valable ${npfVentHhZ(new Date(etat.heure.valide))}` : (npfVent.inFlight ? 'chargement…' : 'pas de donnée')));
        if (titre && titre.textContent !== t1) titre.textContent = t1;
        if (sous && sous.textContent !== t2) sous.textContent = t2;
        button.classList.toggle('vent-sans-donnee', npfVent.visible && (!etat.heure || npfVent.injoignable));
    }
    document.querySelectorAll('#sia-filter-vent-niveaux .sia-vent-niveau').forEach(b => {
        const actif = b.dataset.niveau === npfVent.niveau;
        b.classList.toggle('active', actif);
        b.setAttribute('aria-pressed', actif ? 'true' : 'false');
    });
}

/* Appelé par le modèle du panneau (src/340, créé une seule fois) : niveau choisi marqué dès la première ouverture. */
function npfVentClasseNiveau(id) {
    return id === npfVent.niveau ? 'active' : '';
}

function npfVentToggle() {
    npfVent.visible = !npfVent.visible;
    if (npfVent.visible) { npfVentChargerMemoire(npfVent.niveau).finally(() => npfVentDessiner()); npfVentRefresh('allumage'); }
    else { npfMeteoAnnulerEssai(npfVent); npfVentDessiner(); }
    npfVentMajBouton();
}

function npfVentChoisirNiveau(id) {
    if (!NPF_VENT_NIVEAUX.some(n => n.id === id)) return;
    npfVent.niveau = id;
    try { localStorage.setItem(NPF_VENT_NIVEAU_KEY, id); } catch (_) {}
    /* Choisir un niveau allume le calque. */
    npfVent.visible = true;
    npfVent.lastRequestAt = 0;
    npfVentChargerMemoire(id).finally(() => npfVentDessiner());
    npfVentRefresh('niveau ' + id);
    npfVentMajBouton();
}

/* ---------- Copie dans l'iPad (hors ligne) ---------- */
function npfVentDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB absent')); return; }
        const req = indexedDB.open(NPF_VENT_DB, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('grilles')) req.result.createObjectStore('grilles', { keyPath: 'niveau' }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function npfVentEnregistrer(doc) {
    try {
        const db = await npfVentDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction('grilles', 'readwrite');
            tx.objectStore('grilles').put({ niveau: doc.niveau, recuA: new Date().toISOString(), doc });
            tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch (_) {}
}

async function npfVentChargerMemoire(niveau) {
    if (npfVent.docs[niveau]) return false;
    try {
        const db = await npfVentDb();
        const rec = await new Promise((resolve, reject) => {
            const req = db.transaction('grilles', 'readonly').objectStore('grilles').get(niveau);
            req.onsuccess = () => resolve(req.result || null); req.onerror = () => reject(req.error);
        });
        db.close();
        if (rec && rec.doc && rec.doc.type === 'vent' && !npfVent.docs[niveau]) {
            npfVent.docs[niveau] = rec.doc;
            npfVent.recuA[niveau] = new Date(rec.recuA);
            npfVent.deMemoire[niveau] = true;
            return true;
        }
    } catch (_) {}
    return false;
}

/* ---------- Téléchargement du niveau choisi ---------- */
function npfVentRefresh(reason, force) {
    if (npfVent.inFlight) return npfVent.inFlight;
    const now = Date.now();
    if (!force && now - npfVent.lastRequestAt < NPF_VENT_MIN_INTERVAL_MS) return Promise.resolve(false);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { npfVentDessiner(); return Promise.resolve(false); }
    npfVent.lastRequestAt = now;
    const niveau = npfVent.niveau;
    npfVent.inFlight = Promise.all([npfVentRequest(niveau, reason), npfVentRequestReseaux()])
        .then(r => {
            /* v18.18 : après un échec, nouvel essai 30 s / 60 s / 2 min (src/420). */
            if (r[0]) npfMeteoNoterSucces(npfVent); else npfMeteoPlanifierEssai(npfVent, () => npfVentRefresh('nouvel essai après échec', true));
            return r[0];
        }).finally(() => { npfVent.inFlight = null; npfVentDessiner(); });
    npfVentMajBouton();
    return npfVent.inFlight;
}

async function npfVentRequest(niveau) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), NPF_VENT_TIMEOUT_MS) : null;
    try {
        /* « no-cache » : le navigateur redemande, le serveur répond 304 si le fichier n'a pas changé (pas de retéléchargement). */
        const response = await fetch(`${NPF_VENT_URL}${encodeURIComponent(niveau)}.json`, {
            method: 'GET', cache: 'no-cache', credentials: 'omit', signal: controller ? controller.signal : undefined
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        let doc;
        try { doc = await response.json(); } catch (_) { throw new Error('réponse non JSON'); }
        if (!doc || doc.version !== 1 || doc.type !== 'vent' || doc.niveau !== niveau || !doc.grille || !Array.isArray(doc.heures)) throw new Error('fichier vent non reconnu');
        const avant = npfVent.docs[niveau];
        if (avant && avant.reseau === doc.reseau && avant.genereA === doc.genereA && !npfVent.deMemoire[niveau]) npfVent.notModified += 1;
        else { npfVent.docs[niveau] = doc; npfVentEnregistrer(doc); }
        npfVent.recuA[niveau] = new Date();
        npfVent.deMemoire[niveau] = false;
        npfVent.downloads += 1;
        npfVent.lastResult = 'OK';
        npfVent.lastError = '';
        npfVent.injoignable = false;
        return true;
    } catch (error) {
        npfVent.failures += 1;
        npfVent.lastResult = 'ERREUR';
        npfVent.lastError = npfMeteoNoterEchec(npfVent, error);   // v18.18 : en français, injoignable ou non
        await npfVentChargerMemoire(niveau);
        return false;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/* ---------- Installation ---------- */
function installNpfVent() {
    if (npfVent.installed) return true;
    if (typeof map === 'undefined' || !map || !window.L || !map.on) return false;
    npfVent.installed = true;
    npfVent.visible = false;     // éteint au lancement
    try { const n = localStorage.getItem(NPF_VENT_NIVEAU_KEY); if (NPF_VENT_NIVEAUX.some(x => x.id === n)) npfVent.niveau = n; } catch (_) {}
    try {   /* v18.17 : dernier relevé des réseaux des 4 niveaux (DIAG, hors ligne compris) */
        const r = JSON.parse(localStorage.getItem(NPF_VENT_RESEAUX_KEY) || 'null');
        if (r && r.doc && r.doc.type === 'vent-reseaux' && r.doc.niveaux) { npfVent.reseaux = r.doc; npfVent.reseauxRecusA = new Date(r.recuA); }
    } catch (_) {}
    document.addEventListener('click', event => {
        const cible = event.target && event.target.closest ? event.target : null;
        if (!cible) return;
        if (cible.closest('#sia-filter-vent')) { event.preventDefault(); npfVentToggle(); return; }
        const choix = cible.closest('#sia-filter-vent-niveaux .sia-vent-niveau');
        if (choix) { event.preventDefault(); npfVentChoisirNiveau(choix.dataset.niveau); return; }
        /* Radar ou foudre allumé / éteint : légende replacée, vent remis au-dessus du radar. */
        if ((cible.closest('#sia-filter-radar') || cible.closest('#sia-filter-foudre')) && npfVent.visible) {
            setTimeout(() => { try { npfVentEnsurePane(); } catch (_) {} npfVentMajLegende(); }, 0);
        }
    });
    map.on('movestart zoomstart', () => { npfVent.moving = true; });
    map.on('moveend zoomend', () => {
        npfVent.moving = false;
        setTimeout(() => { if (!npfVent.moving && npfVent.visible) npfVentDessiner(); }, 120);
    });
    map.on('resize', () => { if (npfVent.visible && !npfVent.moving) npfVentDessiner(); });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        if (npfVent.visible) { npfVentDessiner(); npfVentRefresh('retour au premier plan'); }
    });
    setInterval(() => {
        if (!npfVent.visible || document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
        if (npfVent.moving) return;
        npfVentRefresh('actualisation 10 min');
    }, NPF_VENT_REFRESH_MS);
    /* Changement d'heure (échéance suivante) ou réseau devenu trop vieux : redessin. */
    let derniereHeure = npfVentHeureEnCours();
    setInterval(() => {
        const h = npfVentHeureEnCours();
        if (h !== derniereHeure) { derniereHeure = h; if (npfVent.visible) npfVentDessiner(); }
        else if (npfVent.visible) { npfVentMajLegende(); npfVentMajBouton(); }
    }, 60000);
    return true;
}

(function startNpfVentWhenMapReady() {
    let attempts = 0;
    const attempt = () => {
        attempts += 1;
        let ok = false;
        try { ok = installNpfVent(); } catch (_) { ok = false; }
        if (!ok && attempts < 240) setTimeout(attempt, 500);
    };
    setTimeout(attempt, 950);
})();

/* v18.17 — réseau de chacun des 4 niveaux (vent-reseaux.json). Erreur : sans effet sur le calque (le DIAG garde le dernier). */
async function npfVentRequestReseaux() {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), NPF_VENT_TIMEOUT_MS) : null;
    try {
        const response = await fetch(NPF_VENT_RESEAUX_URL, {
            method: 'GET', cache: 'no-cache', credentials: 'omit', signal: controller ? controller.signal : undefined
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const doc = await response.json();
        if (!doc || doc.type !== 'vent-reseaux' || !doc.niveaux) throw new Error('fichier non reconnu');
        npfVent.reseaux = doc;
        npfVent.reseauxRecusA = new Date();
        npfVent.reseauxErreur = '';
        try { localStorage.setItem(NPF_VENT_RESEAUX_KEY, JSON.stringify({ recuA: npfVent.reseauxRecusA.toISOString(), doc })); } catch (_) {}
        return true;
    } catch (error) {
        const c = npfMeteoClasserEchec(error);   // v18.18 : en français
        npfVent.reseauxErreur = c.injoignable ? 'Serveur météo injoignable (' + c.raison + ')' : c.raison;
        return false;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/* Réseau de chaque niveau : celui annoncé par le VPS, sinon celui du fichier gardé dans l'iPad. */
function npfVentReseauxNiveaux(nowMs = Date.now()) {
    const vps = (npfVent.reseaux && npfVent.reseaux.niveaux) || {};
    return NPF_VENT_NIVEAUX.map(n => {
        const v = vps[n.id] && vps[n.id].reseau ? vps[n.id].reseau : null;
        const ipad = npfVent.docs[n.id] ? npfVent.docs[n.id].reseau : null;
        const reseau = v || ipad;
        const t = reseau ? new Date(reseau).getTime() : NaN;
        const ageH = Number.isFinite(t) ? (nowMs - t) / 3600000 : null;
        return { niveau: n.id, reseau, source: v ? 'VPS' : (ipad ? 'iPad' : ''), ageH,
            aJour: ageH !== null && ageH <= NPF_VENT_RESEAU_FRAIS_H };
    });
}

function getNpfVentDiagLine() {
    const etat = npfVentEtatNiveau();
    const doc = etat.doc;
    const reseaux = npfVentReseauxNiveaux().map(r => r.niveau + ' ' + (r.reseau
        ? npfVentHhZ(new Date(r.reseau)) + ' (' + Math.round(r.ageH) + ' h, ' + (r.aJour ? 'à jour' : 'VIEUX') + (r.source === 'iPad' ? ', iPad' : '') + ')'
        : '—')).join(' · ');
    return 'VENT (v18.18) : ' + (npfVent.visible ? 'ON' : 'OFF') + ' | niveau ' + npfVent.niveau
        + (doc ? ' (' + doc.niveauArome + ')' : '')
        + ' | réseau ' + (etat.reseau ? npfVentHhZ(etat.reseau) + ' (' + Math.round(etat.ageReseauH) + ' h)' : '—')
        + ' | heure affichée ' + (etat.heure ? npfVentHhZ(new Date(etat.heure.valide)) : 'aucune' + (etat.raison ? ' (' + etat.raison + ')' : ''))
        + (npfVent.deMemoire[npfVent.niveau] ? ' | grille gardée dans l\'iPad' : '')
        + ' | barbules ' + npfVent.barbules + ' (1 sur ' + npfVent.pas + ') | dessin ' + npfVent.drawMs + ' ms'
        + ' | téléchargements ' + npfVent.downloads + ' (inchangés ' + npfVent.notModified + ') | échecs ' + npfVent.failures
        + (npfVent.lastError ? ' (dernier : ' + npfVent.lastError + ')' : '')
        + ' | réseaux des 4 niveaux : ' + reseaux
        + (npfVent.reseauxRecusA ? ' (relevés à ' + npfVent.reseauxRecusA.toTimeString().slice(0, 5) + ')' : ' (pas encore relevés)')
        + (npfVent.reseauxErreur ? ' (dernier relevé : ' + npfVent.reseauxErreur + ')' : '')
        + (npfVent.injoignable ? ' | SERVEUR MÉTÉO INJOIGNABLE' : '') + npfMeteoDiagEchec(npfVent);
}

function getNpfVentEtat() {
    const etat = npfVentEtatNiveau();
    const c = npfVent.couche && npfVent.couche._canvas;
    return {
        visible: npfVent.visible, niveau: npfVent.niveau, raison: etat.raison, heure: etat.heure ? etat.heure.valide : null,
        reseau: etat.doc ? etat.doc.reseau : null, ageReseauH: etat.ageReseauH, niveauArome: etat.doc ? etat.doc.niveauArome : null,
        deMemoire: !!npfVent.deMemoire[npfVent.niveau], barbules: npfVent.barbules, pas: npfVent.pas, drawMs: npfVent.drawMs, dessins: npfVent.dessins,
        canvas: c ? { w: c.width, h: c.height, surCarte: !!c.parentNode } : null, message: npfVent.etatTexte,
        downloads: npfVent.downloads, failures: npfVent.failures, notModified: npfVent.notModified, lastError: npfVent.lastError,
        reseauxNiveaux: npfVentReseauxNiveaux(), reseauxRecusA: npfVent.reseauxRecusA ? npfVent.reseauxRecusA.toISOString() : null,
        reseauxErreur: npfVent.reseauxErreur,
        injoignable: npfVent.injoignable, echecsSuite: npfVent.echecsSuite, essaiPrevu: !!npfVent.essaiTimer, essais: npfVent.essais,
        dernierEchec: npfVent.dernierEchecA ? npfVent.dernierEchecA.toISOString() : null, dernierEchecRaison: npfVent.dernierEchecRaison,
        diag: getNpfVentDiagLine()
    };
}
