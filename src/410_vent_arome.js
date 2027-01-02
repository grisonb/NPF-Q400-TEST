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
 *
 * v18.20 — PRÉVISION et ANIMATION pour l'usage AU SOL (demande de Bastien, 06/12/2026) :
 *  - le VPS (npf-meteo-vent 1.1.0) publie, en plus des fichiers 1.0.1 (inchangés), la prévision de l'heure en cours à +24 h :
 *    vent-<niveau>-heures.json (liste, quelques Ko) et UN petit fichier par heure et par niveau (~33 Ko, grilles zlib) ;
 *  - curseur d'heure (maintenant -> +24 h, heure par heure, heure Z + heure locale) dans le détail du bloc Vent : seule
 *    l'heure choisie est téléchargée (après le geste sur le curseur), gardée dans l'iPad (base NpfVentHeuresDB, séparée de
 *    NpfVentDB : rien n'est changé pour les versions précédentes) ; « maintenant » = exactement le chemin v18.19 ;
 *    VPS encore en 1.0.1 (liste absente) : heures du fichier 1.0.1 seulement (jusqu'à +6 h) ;
 *  - hors ligne : seulement les heures déjà téléchargées et encore valables (réseau de 12 h au plus) ; l'heure affichée est
 *    toujours recalculée depuis maintenant : jamais une heure passée présentée comme actuelle ;
 *  - animation (particules, src/440) : ▶/❚❚ dans le bloc Vent, ÉTEINTE au lancement ;
 *  - AU SOL SEULEMENT : vitesse GPS > 50 kt maintenue 5 s -> animation coupée, retour aux barbules de l'heure en cours,
 *    curseur remis à « maintenant », message court ; commandes bloquées tant que > 40 kt, jamais de reprise automatique.
 * v18.21 (retour d'essai iPad du 07/12/2026) : classes faibles (0-5 et 5-10 kt) FONCÉES (légende, barbules et particules :
 * mêmes couleurs) ; bouton pendule du bloc Vent (src/420) : barre de temps seule (2e curseur npf-vent-curseur-barre,
 * même réglage d'heure que celui du détail) ; DIAG : « barre de temps affichée / cachée ».
 * v18.22 (demande de Bastien du 07/12/2026) : couleurs des barbules et de leur légende REVENUES à la v18.20 (les classes
 * foncées de la v18.21 sont retirées) ; pendant l'animation, voile coloré continu + particules blanches fines (src/440) et
 * légende en dégradé continu (kt) ; DIAG : version et état du voile.
 * v18.23 (enquête du 07/12/2026 : Météo-France n'a plus publié AROME après le réseau 06Z) : réseau de plus de 12 h ->
 * le bloc de la barre dit « Réseau AROME trop ancien (14 h) » au lieu de « Pas de donnée » (limite de 12 h inchangée).
 *
 * v18.35 — jusqu'à +7 JOURS : AROME heure par heure jusqu'à +24 h, puis ECMWF automatiquement (données ouvertes, CC BY 4.0, sans compte ; service
 * VPS séparé npf-meteo-vent-ecmwf, dossier meteo-vent-ecmwf, mêmes formats de fichiers). Pas de 3 h jusqu'à +6 jours environ, puis 6 h. Maille réelle
 * 0,25° (28 km nord-sud, 20 km est-ouest), ramenée par le VPS sur la grille AROME. Niveaux : 10 m, FL50 (850 hPa) et FL100 (700 hPa) identiques ;
 * 2000 ft sol n'existe pas : 925 hPa (environ 2500 ft d'altitude). La barre va de position en position (npfVentPositions) ; sans liste ECMWF (service
 * pas installé, hors ligne sans copie) elle s'arrête à +24 h, sans erreur.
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
/* v18.20 : prévision heure par heure (service VPS npf-meteo-vent 1.1.0) et garde GPS. */
const NPF_VENT_BASE_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-vent/';
const NPF_VENT_PREVISION_MAX_H = 24;              // AROME ; au-delà : ECMWF (v18.35)
const NPF_VENT_ECMWF_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-vent-ecmwf/';
const NPF_VENT_ECMWF_MAX_H = 168;
const NPF_VENT_ECMWF_MAX_AGE_H = 36;              // réseaux 00Z et 12Z, publiés environ 8 h après
const NPF_VENT_ECMWF_LISTES_KEY = 'npfVentEcmwfListesV1';
const NPF_VENT_LISTE_AGE_MS = 5 * 60 * 1000;      // liste des heures relue au plus toutes les 5 min
const NPF_VENT_HEURES_DB = 'NpfVentHeuresDB';     // base séparée : NpfVentDB (v18.16 à v18.19) n'est pas modifiée
const NPF_VENT_GRILLES_MAX = 30;                  // heures gardées en mémoire (~40 Ko chacune)
const NPF_VENT_GPS_COUPURE_KT = 50;               // au-delà, maintenu NPF_VENT_GPS_COUPURE_MS : animation et prévision coupées
const NPF_VENT_GPS_COUPURE_MS = 5000;
const NPF_VENT_GPS_DEBLOCAGE_KT = 40;             // commandes de nouveau possibles sous 40 kt (jamais de reprise automatique)
const NPF_VENT_GPS_FRAIS_MS = 15000;              // position GPS plus vieille : ignorée
const NPF_VENT_GPS_MESSAGE_MS = 10000;
/* Palette douce (façon Windy), en nœuds. */
const NPF_VENT_CLASSES = [
    { max: 5, couleur: '#8fb8e8', libelle: '0' },     // v18.22 : couleur v18.20 revenue (v18.21 : #4f86d4)
    { max: 10, couleur: '#5cc3d6', libelle: '5' },    // v18.22 : couleur v18.20 revenue (v18.21 : #1f9cb8)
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
    essais: 0,
    /* v18.20 */
    decalageH: 0,           // heure affichée = heure en cours + decalageH (0 à 24) ; 0 = chemin v18.19
    prev: {},               // niveau -> vent-<niveau>-heures.json (liste des heures publiées)
    prevRecuA: {},          // niveau -> ms de réception de la liste
    prevAbsent: {},         // niveau -> true : le VPS ne publie pas encore la prévision (1.0.1, HTTP 404)
    grilles: new Map(),     // 'niveau|valide' -> { cle, niveau, valide, doc, heure, recuA, deMemoire }
    grilleEnCours: '',
    grilleErreur: '',
    prevChargements: 0,
    prevOctets: 0,
    curseurTimer: null,
    gpsRapide: false,       // > 50 kt maintenu : commandes bloquées (jusqu'à < 40 kt)
    gpsDepuis: 0,
    gpsKt: null,
    gpsCoupureA: null,
    gpsCoupureKt: null,
    gpsCoupures: 0,
    gpsMessageJusqua: 0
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
    if (npfVent.decalageH > 0) return npfVentEtatPrevision(nowMs);   // v18.20 : heure de prévision choisie au curseur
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
    if (heure.octets) return heure.octets;           // v18.20 : heure de prévision, déjà décompressée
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
    if (typeof npfVentVoileRetirer === 'function') npfVentVoileRetirer();   // v18.22 : voile de l'animation retiré aussi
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

/* Une barbule sur combien, pour garder l'écart minimal à l'écran (dx, dy : écart en pixels entre deux points de la grille). */
function npfVentPas(dx, dy) {
    return [Math.max(1, Math.ceil(NPF_VENT_ECART_PX / dx)), Math.max(1, Math.ceil(NPF_VENT_ECART_PX / dy))];
}

/* Dessin complet (jamais pendant un geste : reporté à la fin). */
function npfVentDessiner() {
    if (npfVent.moving) { npfVent.pendingDraw = true; return; }
    npfVent.pendingDraw = false;
    const etat = npfVentEtatNiveau();
    npfVent.heureAffichee = etat.heure ? new Date(etat.heure.valide) : null;
    if (!npfVent.visible || !etat.heure) {
        npfVentRetirerCouche();
        majNpfCarteGpuVent(null);
        npfVentMajLegende(etat); npfVentMajBouton(etat);
        return;
    }
    const couche = npfVentEnsureCouche();
    const canvas = couche && couche._canvas;
    if (!canvas) return;
    if (typeof npfVentAnimActive === 'function' && npfVentAnimActive()) {   // v18.20 : particules à la place des barbules (src/440)
        npfVent.barbules = 0;
        npfVentAnimPreparer(etat, canvas);
        majNpfCarteGpuVent(null); poserNpfCarteGpuParticules(canvas);     // v18.30 (src/450)
        npfVentMajLegende(etat); npfVentMajBouton(etat);
        return;
    }
    const t0 = performance.now();
    const doc = etat.doc;
    const g = doc.grille;
    const dec = npfVentDecoder(doc, etat.heure);
    npfVentRetirerCouche();
        majNpfCarteGpuVent(etat, dec);
        npfVent.dessins += 1;
        npfVent.drawMs = Math.round(performance.now() - t0);
        npfVentMajLegende(etat); npfVentMajBouton(etat);
        return;
}

/* ---------- Bloc « Vent <niveau> » de la barre météo (src/420) ---------- */
function npfVentMajLegende() {
    if (typeof npfMeteoBarreMaj === 'function') npfMeteoBarreMaj();
}

function npfVentBlocEtat(etat = npfVentEtatNiveau()) {
    const info = npfVentNiveauInfo(npfVent.niveau);
    const aJour = !!etat.reseau && etat.ageReseauH <= NPF_VENT_RESEAU_FRAIS_H;
    const prevision = !!etat.prevision;
    let message = '', messageClasse = '';
    if (npfVent.injoignable) { message = 'Serveur météo injoignable'; messageClasse = 'erreur'; }
    else if (etat.raison === 'vieux' && Number.isFinite(etat.ageReseauH)) {   // v18.23 : au lieu de « Pas de donnée » (panne Météo-France du 07/12)
        message = `Réseau ${etat.modele || 'AROME'} trop ancien (${Math.round(etat.ageReseauH)} h)`; messageClasse = 'erreur';
    }
    else if (prevision && !etat.heure) {   // v18.20
        const charge = etat.raison === 'chargement';
        message = charge ? 'Chargement…' : 'Heure non disponible'; messageClasse = charge ? '' : 'erreur';
    }
    else if (!etat.heure) { message = !etat.doc && npfVent.inFlight ? 'Chargement…' : 'Pas de donnée'; messageClasse = !etat.doc && npfVent.inFlight ? '' : 'erreur'; }
    const gpsMessage = Date.now() < npfVent.gpsMessageJusqua;
    if (gpsMessage) { message = 'Vol : animation coupée'; messageClasse = 'erreur'; }
    let texte = '';
    if (prevision) texte = npfVentTextePrevision(etat);
    else if (!etat.doc) texte = npfVent.inFlight ? 'Chargement…' : `Vent indisponible${npfVent.lastError ? ' (' + npfVent.lastError + ')' : ''} : rien affiché`;
    else if (etat.raison === 'vieux') texte = `Réseau AROME trop ancien (${Math.round(etat.ageReseauH)} h) : rien affiché`;
    else if (etat.raison === 'heure') texte = 'Pas de prévision AROME pour l\'heure en cours : rien affiché';
    else if (npfVent.injoignable) texte = `Serveur météo injoignable à ${npfMeteoHhMmSs(npfVent.dernierEchecA)} : dernière grille gardée${npfVent.deMemoire[npfVent.niveau] ? ' dans l\'iPad' : ''}`;
    else if (npfVent.deMemoire[npfVent.niveau]) texte = 'Hors ligne : dernière grille gardée dans l\'iPad';
    else if (npfVent.lastResult === 'ERREUR') texte = `Dernière grille gardée (${npfVent.lastError})`;
    if (npfVent.injoignable && !etat.heure) texte = `Serveur météo injoignable à ${npfMeteoHhMmSs(npfVent.dernierEchecA)} : ${texte || 'rien affiché'}`;
    if (gpsMessage || (npfVent.gpsRapide && npfVent.gpsCoupureA)) texte = `Vitesse GPS > ${NPF_VENT_GPS_COUPURE_KT} kt à ${npfMeteoHhMmSs(npfVent.gpsCoupureA)} : animation coupée, vent de l'heure en cours (pas de reprise automatique en vol)`;
    npfVent.etatTexte = texte;
    const reseauTxt = etat.reseau ? npfVentHhZ(etat.reseau) + (etat.reseau.getUTCDate() !== new Date().getUTCDate() ? ` (le ${String(etat.reseau.getUTCDate()).padStart(2, '0')})` : '') : '--Z';
    const lignes = [
        { texte: `Valable ${etat.heure ? npfVentHhZ(new Date(etat.heure.valide)) + (prevision ? ` (prévision +${npfVent.decalageH} h)` : '') : '--Z'} · réseau ${etat.modele || 'AROME'} ${reseauTxt}${etat.reseau ? ' (' + Math.round(etat.ageReseauH) + ' h)' : ''}`, classe: etat.reseau ? (aJour ? 'ok' : 'vieux') : '' },
        { texte: `${etat.doc ? etat.doc.niveauArome : info.titre}` },
        etat.modele === 'ECMWF'
            ? { texte: `Maille réelle : environ 25 km (AROME : 2,5 km) ; rien au-delà d'un réseau de ${NPF_VENT_ECMWF_MAX_AGE_H} h` }
            : { texte: `Réseau en vert jusqu'à ${NPF_VENT_RESEAU_FRAIS_H} h, en rouge au-delà ; rien au-delà de ${NPF_VENT_RESEAU_MAX_H} h` }
    ];
    const anime = typeof npfVentAnimActive === 'function' && npfVentAnimActive();
    if (anime) lignes.push({ texte: 'Animation : voile coloré selon la force du vent, particules blanches dans le sens du vent ; au sol seulement' });   // v18.22
    const degrade = anime && typeof npfVentVoileDegrade === 'function' ? npfVentVoileDegrade() : null;   // v18.22 : légende continue
    const heureBloc = etat.heure ? npfVentHhZ(new Date(etat.heure.valide)) : (prevision ? npfVentHhZ(new Date(etat.cible)) : '--Z');
    return {
        visible: npfVent.visible, nom: prevision ? info.bouton : `Vent ${info.bouton}`, heure: prevision ? (etat.modele === 'ECMWF' ? `${npfVentJour(etat.cible)}${heureBloc} ECMWF` : `${heureBloc} +${npfVent.decalageH} h AROME`) : heureBloc, large: prevision,      // v18.35 : nom du modèle
        etatHeure: prevision && etat.heure ? 'prevision' : (aJour ? 'ok' : 'vieux'), reseau: reseauTxt,
        echelle: NPF_VENT_CLASSES.map(c => ({ couleur: c.couleur, libelle: c.libelle })), degrade, message, messageClasse, injoignable: npfVent.injoignable,
        lecture: anime, lecturePossible: npfVent.visible && !npfVent.gpsRapide && (anime || !!etat.heure),   // v18.20 : ▶ / ❚❚
        detail: { titre: `Vent ${info.bouton}`, unite: 'kt', lignes, message: texte, source: etat.modele === 'ECMWF' ? 'ECMWF, données ouvertes (CC BY 4.0), modifiées' : 'Météo-France AROME', curseur: npfVentCurseurEtat(etat) }
    };
}

/* ---------- v18.20 : prévision (curseur d'heure, maintenant -> +24 h) ---------- */
function npfVentIsoHeure(ms) {
    return new Date(ms).toISOString().slice(0, 13) + ':00:00Z';
}

/* Heure locale de l'iPad (hh:mm). */
function npfVentHeureLocale(ms) {
    const d = new Date(ms);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* ---------- v18.35 : AROME puis ECMWF ---------- */
function npfVentModele(h = npfVent.decalageH) { return h > NPF_VENT_PREVISION_MAX_H ? 'ECMWF' : 'AROME'; }
function npfVentAgeMaxH(h) { return npfVentModele(h) === 'ECMWF' ? NPF_VENT_ECMWF_MAX_AGE_H : NPF_VENT_RESEAU_MAX_H; }
/* Clé des listes et des grilles : une même heure peut exister dans les deux modèles. */
function npfVentCleListe(niveau, modele) { return modele === 'ECMWF' ? niveau + '|ECMWF' : niveau; }
/* Positions de la barre de temps, en heures à partir de maintenant. */
function npfVentPositions() {
    const p = Array.from({ length: NPF_VENT_PREVISION_MAX_H + 1 }, (_, i) => i), liste = npfVent.prev[npfVentCleListe(npfVent.niveau, 'ECMWF')], h0 = npfVentHeureEnCours();
    const trop = Date.now() - NPF_VENT_ECMWF_MAX_AGE_H * 3600000;
    (liste ? liste.heures : []).forEach(h => {
        const d = (Date.parse(h.valide) - h0) / 3600000;
        if (d > NPF_VENT_PREVISION_MAX_H && d <= NPF_VENT_ECMWF_MAX_H && Date.parse(h.reseau) >= trop) p.push(d);
    });
    return p;
}
/* Liste ECMWF du niveau : VPS, sinon dernière copie. Absente ou en échec : AROME seul, sans message (DIAG seulement). */
async function npfVentPreparerEcmwf(niveau) {
    const cle = npfVentCleListe(niveau, 'ECMWF');
    if (npfVent.ecmwfEnCours || npfVent.prevRecuA[cle] && Date.now() - npfVent.prevRecuA[cle] < NPF_VENT_LISTE_AGE_MS) return;
    npfVent.ecmwfEnCours = true;
    let gardees = {};
    try { gardees = JSON.parse(localStorage.getItem(NPF_VENT_ECMWF_LISTES_KEY) || '{}') || {}; } catch (_) {}
    if (!npfVent.prev[cle] && gardees[niveau] && Array.isArray(gardees[niveau].heures)) npfVent.prev[cle] = gardees[niveau];
    try {
        if (navigator.onLine === false) return;
        const liste = await npfVentRequestListe(niveau, 'ECMWF');
        npfVent.ecmwfErreur = '';
        if (!liste) { npfVent.prevRecuA[cle] = Date.now(); return; }
        gardees[niveau] = liste;
        try { localStorage.setItem(NPF_VENT_ECMWF_LISTES_KEY, JSON.stringify(gardees)); } catch (_) {}
    } catch (e) {
        npfVent.ecmwfErreur = npfMeteoClasserEchec(e).raison;
    } finally {
        npfVent.ecmwfEnCours = false;
        npfVentMajLegende();
    }
}
/* Jour de la semaine devant l'heure quand ce n'est plus aujourd'hui. */
function npfVentJour(ms) {
    const d = new Date(ms);
    return d.toDateString() === new Date().toDateString() ? '' : ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'][d.getDay()] + ' ' + d.getDate() + ' ';
}

/* État d'une heure de prévision : grille téléchargée (liste 1.1.0), sinon heure du fichier 1.0.1 (jusqu'à +6 h). L'heure
 * visée est TOUJOURS recalculée depuis maintenant (jamais une heure passée présentée comme actuelle). */
function npfVentEtatPrevision(nowMs = Date.now()) {
    const cible = npfVentHeureEnCours(nowMs) + npfVent.decalageH * 3600000;
    const valide = npfVentIsoHeure(cible);
    const modele = npfVentModele();
    const cle = npfVentCleListe(npfVent.niveau, modele) + '|' + valide;
    const base = { prevision: true, cible, valide, cle, modele };
    let doc = null, heure = null, source = '';
    const g = npfVent.grilles.get(cle);
    if (g) { doc = g.doc; heure = g.heure; source = g.deMemoire ? 'iPad' : 'VPS'; }
    else {
        const leg = modele === 'AROME' ? npfVent.docs[npfVent.niveau] : null;
        const h = leg && (leg.heures || []).find(x => Date.parse(x.valide) === cible);
        if (h) { doc = leg; heure = h; source = '1.0.1'; }
    }
    if (!heure) return Object.assign(base, { doc: null, heure: null, raison: npfVent.grilleEnCours === cle ? 'chargement' : 'prevision' });
    const reseau = new Date(heure.reseau || doc.reseau);
    const ageReseauH = (nowMs - reseau.getTime()) / 3600000;
    if (!Number.isFinite(ageReseauH) || ageReseauH > npfVentAgeMaxH()) return Object.assign(base, { doc, heure: null, reseau, ageReseauH, raison: 'vieux', source });
    return Object.assign(base, { doc, heure, reseau, ageReseauH, raison: '', source });
}

function npfVentTextePrevision(etat) {
    const horsLigne = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (etat.heure) return etat.source === 'iPad' ? 'Prévision gardée dans l\'iPad' : '';
    if (etat.raison === 'chargement') return 'Chargement de l\'heure choisie…';
    if (etat.raison === 'vieux') return `Réseau ${etat.modele} trop ancien (${Math.round(etat.ageReseauH)} h) : rien affiché`;
    if (horsLigne) return 'Hors ligne : cette heure n\'a pas été téléchargée, rien affiché';
    if (etat.modele === 'AROME' && npfVent.prevAbsent[npfVent.niveau]) return 'Le serveur ne publie pas encore la prévision au-delà de +6 h : rien affiché';
    return `Heure non disponible${npfVent.grilleErreur ? ' (' + npfVent.grilleErreur + ')' : ''} : rien affiché`;
}

function npfVentPositionProche(h, positions = npfVentPositions()) {
    let k = 0;
    positions.forEach((p, i) => { if (Math.abs(p - h) < Math.abs(positions[k] - h)) k = i; });
    return k;
}
function npfVentCurseurEtat(etat) {
    const cible = etat.prevision ? etat.cible : npfVentHeureEnCours();
    const n = npfVent.decalageH;
    const positions = npfVentPositions(), loin = positions[positions.length - 1] > NPF_VENT_PREVISION_MAX_H;
    const libelle = (n === 0 ? 'Maintenant' : `+${n} h`) + ` · ${npfVentJour(cible)}${npfVentHhZ(new Date(cible))} (${npfVentHeureLocale(cible)} heure locale) · ${npfVentModele()}`;
    let etatTexte = '';
    if (npfVent.gpsRapide) etatTexte = `Bloqué en vol (vitesse GPS > ${NPF_VENT_GPS_COUPURE_KT} kt)`;
    else if (etat.prevision && etat.raison === 'chargement') etatTexte = 'Chargement…';
    else if (etat.prevision && !etat.heure) etatTexte = 'Heure non disponible';
    return { id: 'npf-vent-curseur', valeur: npfVentPositionProche(n, positions), max: positions.length - 1, fin: loin ? `+${Math.round(positions[positions.length - 1] / 24)} jours (ECMWF après +24 h)` : `+${NPF_VENT_PREVISION_MAX_H} h`, libelle, etat: etatTexte, bloque: npfVent.gpsRapide,
        aria: 'Heure du vent affichée, de maintenant à ' + (loin ? '+7 jours' : '+24 h') };
}

/* Curseur bougé : l'affichage suit tout de suite si l'heure est déjà là ; le téléchargement attend que le doigt lâche le
 * curseur (événement « change »), ou 0,8 s sans mouvement. */
function npfVentChoisirDecalage(n, lache) {      // n : numéro de la position sur la barre (v18.35)
    if (npfVent.gpsRapide) return;
    const positions = npfVentPositions();
    n = positions[Math.max(0, Math.min(positions.length - 1, Math.round(Number(n) || 0)))];
    if (n === npfVent.decalageH && !lache) return;
    npfVent.decalageH = n;
    npfVent.grilleErreur = '';
    if (npfVent.curseurTimer) clearTimeout(npfVent.curseurTimer);
    const etat = npfVentEtatNiveau();
    npfVentMajLegende(etat);
    npfVent.curseurTimer = setTimeout(() => {
        npfVent.curseurTimer = null;
        npfVentDessiner();
        if (npfVent.decalageH > 0) npfVentChargerPrevision('curseur');
    }, etat.heure ? 60 : (lache ? 0 : 800));
}

function npfVentOctetsZ(b64) {
    const t = atob(b64);
    const a = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i += 1) a[i] = t.charCodeAt(i);
    if (typeof DecompressionStream !== 'function') return Promise.reject(new Error('décompression indisponible sur cet appareil'));
    return new Response(new Blob([a]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer().then(b => new Uint8Array(b));
}

/* Télécharge (ou relit dans l'iPad) l'heure choisie, et seulement elle. */
async function npfVentChargerPrevision(raison) {
    if (npfVent.decalageH <= 0 || !npfVent.visible) return false;
    const niveau = npfVent.niveau;
    const valide = npfVentIsoHeure(npfVentHeureEnCours() + npfVent.decalageH * 3600000);
    const modele = npfVentModele(), cleListe = npfVentCleListe(niveau, modele);
    const cle = cleListe + '|' + valide;
    if (npfVent.grilleEnCours === cle) return false;
    /* Heure déjà dans le fichier 1.0.1 du niveau (jusqu'à +6 h, même réseau, relu toutes les 10 min) : rien à télécharger. */
    const leg = npfVent.docs[niveau];
    if (modele === 'AROME' && leg && !npfVent.grilles.has(cle) && (leg.heures || []).some(h => h.valide === valide)) return true;
    npfVent.grilleEnCours = cle;
    npfVentMajLegende();
    try {
        if (!npfVent.grilles.has(cle)) await npfVentLireHeureMemoire(cle);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return npfVent.grilles.has(cle);
        let liste = npfVent.prev[cleListe];
        const age = npfVent.prevRecuA[cleListe] ? Date.now() - npfVent.prevRecuA[cleListe] : Infinity;
        if (!liste || age > NPF_VENT_LISTE_AGE_MS || !liste.heures.some(h => h.valide === valide)) liste = await npfVentRequestListe(niveau, modele);
        if (!liste) return npfVent.grilles.has(cle);
        const entree = liste.heures.find(h => h.valide === valide);
        if (!entree) { npfVent.grilleErreur = 'pas encore publiée par le serveur'; return npfVent.grilles.has(cle); }
        const g = npfVent.grilles.get(cle);
        if (g && g.heure.reseau === entree.reseau) return true;
        await npfVentRequestHeure(niveau, entree, liste, modele);
        npfMeteoNoterSucces(npfVent);
        return true;
    } catch (error) {
        npfVent.failures += 1;
        npfVent.lastResult = 'ERREUR';
        npfVent.lastError = npfMeteoNoterEchec(npfVent, error);
        npfVent.grilleErreur = npfVent.lastError;
        /* Nouvel essai 30 s / 60 s / 2 min (src/420) : la grille du niveau puis l'heure choisie sont redemandées. */
        npfMeteoPlanifierEssai(npfVent, () => npfVentRefresh('nouvel essai après échec', true));
        return npfVent.grilles.has(cle);
    } finally {
        if (npfVent.grilleEnCours === cle) npfVent.grilleEnCours = '';
        npfVentDessiner();
    }
}

function npfVentFetch(url, cache) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), NPF_VENT_TIMEOUT_MS) : null;
    return fetch(url, { method: 'GET', cache, credentials: 'omit', signal: controller ? controller.signal : undefined })
        .finally(() => { if (timer) clearTimeout(timer); });
}

/* Liste des heures publiées (quelques Ko). HTTP 404 : VPS encore en 1.0.1 (pas une panne). */
async function npfVentRequestListe(niveau, modele = 'AROME') {
    const cle = npfVentCleListe(niveau, modele);
    const response = await npfVentFetch(`${modele === 'ECMWF' ? NPF_VENT_ECMWF_URL : NPF_VENT_BASE_URL}vent-${encodeURIComponent(niveau)}-heures.json`, 'no-cache');
    if (response.status === 404) { npfVent.prevAbsent[cle] = true; npfVent.grilleErreur = ''; return null; }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    let doc;
    try { doc = await response.json(); } catch (_) { throw new Error('réponse non JSON'); }
    if (!doc || doc.version !== 1 || doc.type !== 'vent-heures' || doc.niveau !== niveau || !Array.isArray(doc.heures)) throw new Error('liste des heures non reconnue');
    npfVent.prev[cle] = doc;
    npfVent.prevRecuA[cle] = Date.now();
    npfVent.prevAbsent[cle] = false;
    return doc;
}

/* Une heure d'un niveau (~33 Ko) : nom de fichier figé (heure + réseau), jamais réécrit par le VPS. */
async function npfVentRequestHeure(niveau, entree, liste, modele = 'AROME') {
    if (!/^vent-[A-Za-z0-9]+-h-\d{10}-r\d{10}\.json$/.test(String(entree.fichier || ''))) throw new Error('nom de fichier non reconnu');
    const response = await npfVentFetch((modele === 'ECMWF' ? NPF_VENT_ECMWF_URL : NPF_VENT_BASE_URL) + entree.fichier, 'default');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    let a;
    try { a = await response.json(); } catch (_) { throw new Error('réponse non JSON'); }
    if (!a || a.type !== 'vent-heure' || a.niveau !== niveau || a.valide !== entree.valide || !a.grille) throw new Error('fichier d\'heure non reconnu');
    const n = a.grille.nj * a.grille.ni;
    const [d, f] = await Promise.all([npfVentOctetsZ(a.d), npfVentOctetsZ(a.f)]);
    if (d.length !== n || f.length !== n) throw new Error('grille incomplète');
    const g = npfVentGrille(npfVentCleListe(niveau, modele), a, liste.niveauArome, d, f, false);
    npfVentGarderGrille(g);
    npfVentEnregistrerHeure(g);
    npfVent.prevChargements += 1;
    npfVent.prevOctets += Number(entree.octets) || 0;
    npfVent.injoignable = false;
    npfVent.lastResult = 'OK';
    npfVent.lastError = '';
    return g;
}

function npfVentGrille(niveau, a, niveauArome, d, f, deMemoire) {
    const doc = { niveau, reseau: a.reseau, grille: a.grille, niveauArome: niveauArome || '', heures: [] };
    const heure = { valide: a.valide, reseau: a.reseau, echeance: a.echeance, forceMaxKt: a.forceMaxKt,
        octets: { cle: niveau + '|' + a.reseau + '|' + a.valide, d, f } };
    return { cle: niveau + '|' + a.valide, niveau, valide: a.valide, doc, heure, recuA: Date.now(), deMemoire };
}

/* Mémoire : heures passées retirées, 30 heures au plus. */
function npfVentGarderGrille(g) {
    const limite = npfVentHeureEnCours() - 3600000;
    npfVent.grilles.forEach((x, k) => { if (Date.parse(x.valide) < limite) npfVent.grilles.delete(k); });
    npfVent.grilles.set(g.cle, g);
    while (npfVent.grilles.size > NPF_VENT_GRILLES_MAX) {
        let vieux = null;
        npfVent.grilles.forEach((x, k) => { if (!vieux || x.recuA < npfVent.grilles.get(vieux).recuA) vieux = k; });
        npfVent.grilles.delete(vieux);
    }
}

function npfVentHeuresDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB absent')); return; }
        const req = indexedDB.open(NPF_VENT_HEURES_DB, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('heures')) req.result.createObjectStore('heures', { keyPath: 'cle' }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/* Copie dans l'iPad (hors ligne) ; les heures passées sont effacées au passage. */
async function npfVentEnregistrerHeure(g) {
    try {
        const db = await npfVentHeuresDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction('heures', 'readwrite');
            const st = tx.objectStore('heures');
            st.put({ cle: g.cle, niveau: g.niveau, valide: g.valide, reseau: g.heure.reseau, recuA: new Date().toISOString(),
                grille: g.doc.grille, niveauArome: g.doc.niveauArome, echeance: g.heure.echeance, forceMaxKt: g.heure.forceMaxKt,
                d: g.heure.octets.d, f: g.heure.octets.f });
            const limite = npfVentHeureEnCours() - 2 * 3600000;
            st.openCursor().onsuccess = ev => {
                const c = ev.target.result;
                if (!c) return;
                if (Date.parse(c.value.valide) < limite) c.delete();
                c.continue();
            };
            tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch (_) {}
}

async function npfVentLireHeureMemoire(cle) {
    try {
        const db = await npfVentHeuresDb();
        const rec = await new Promise((resolve, reject) => {
            const req = db.transaction('heures', 'readonly').objectStore('heures').get(cle);
            req.onsuccess = () => resolve(req.result || null); req.onerror = () => reject(req.error);
        });
        db.close();
        if (rec && rec.grille && rec.d && rec.f && !npfVent.grilles.has(cle)) {
            npfVentGarderGrille(npfVentGrille(rec.niveau, { valide: rec.valide, reseau: rec.reseau, echeance: rec.echeance, forceMaxKt: rec.forceMaxKt, grille: rec.grille },
                rec.niveauArome, new Uint8Array(rec.d), new Uint8Array(rec.f), true));
            return true;
        }
    } catch (_) {}
    return false;
}

/* ---------- v18.20 : garde GPS (AU SOL SEULEMENT) ---------- */
function npfVentGpsKt() {
    let p = null;
    try { p = typeof lastPosition !== 'undefined' ? lastPosition : null; } catch (_) { p = null; }
    if (!p || !Number.isFinite(Number(p.timestamp)) || Date.now() - Number(p.timestamp) > NPF_VENT_GPS_FRAIS_MS) return null;
    if (Number.isFinite(Number(p.speedKt)) && p.speedKt !== null) return Number(p.speedKt);
    if (Number.isFinite(Number(p.speedMps)) && p.speedMps !== null) return Number(p.speedMps) * 1.9438444924406;
    return null;
}

/* Toutes les secondes : > 50 kt maintenu 5 s -> animation coupée, curseur remis à maintenant, barbules de l'heure en cours. */
function npfVentSurveillerGps() {
    const kt = npfVentGpsKt();
    npfVent.gpsKt = kt;
    const now = Date.now();
    if (kt !== null && kt > NPF_VENT_GPS_COUPURE_KT) {
        if (!npfVent.gpsDepuis) npfVent.gpsDepuis = now;
        if (!npfVent.gpsRapide && now - npfVent.gpsDepuis >= NPF_VENT_GPS_COUPURE_MS) {
            npfVent.gpsRapide = true;
            const anime = typeof npfVentAnimActive === 'function' && npfVentAnimActive();
            const coupe = anime || npfVent.decalageH !== 0;
            if (coupe) {
                npfVent.gpsCoupures += 1;
                npfVent.gpsCoupureA = new Date();
                npfVent.gpsCoupureKt = Math.round(kt);
                npfVent.gpsMessageJusqua = now + NPF_VENT_GPS_MESSAGE_MS;
                setTimeout(() => npfVentMajLegende(), NPF_VENT_GPS_MESSAGE_MS + 100);
            }
            npfVent.decalageH = 0;
            if (npfVent.curseurTimer) { clearTimeout(npfVent.curseurTimer); npfVent.curseurTimer = null; }
            if (anime) npfVentAnimArreter('vitesse GPS > ' + NPF_VENT_GPS_COUPURE_KT + ' kt');
            else if (coupe) npfVentDessiner();
            npfVentMajLegende();
        }
        return;
    }
    npfVent.gpsDepuis = 0;
    if (npfVent.gpsRapide && (kt === null || kt < NPF_VENT_GPS_DEBLOCAGE_KT)) { npfVent.gpsRapide = false; npfVentMajLegende(); }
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


function npfVentToggle() {
    npfVent.visible = !npfVent.visible;
    majNpfSiaMasqueMeteo();      // v18.35 (src/445)
    if (npfVent.visible) { npfVentChargerMemoire(npfVent.niveau).finally(() => npfVentDessiner()); npfVentRefresh('allumage'); }
    else {
        npfMeteoAnnulerEssai(npfVent);
        npfVent.decalageH = 0;   // v18.20 : rallumé sur l'heure en cours, animation éteinte
        if (typeof npfVentAnimArreter === 'function') npfVentAnimArreter('calque éteint');
        npfVentDessiner();
    }
    npfVentMajBouton();
}

function npfVentChoisirNiveau(id) {
    if (!NPF_VENT_NIVEAUX.some(n => n.id === id)) return;
    npfVent.niveau = id;
    try { localStorage.setItem(NPF_VENT_NIVEAU_KEY, id); } catch (_) {}
    /* Choisir un niveau allume le calque. */
    npfVent.visible = true;
    majNpfSiaMasqueMeteo();      // v18.35
    npfVent.lastRequestAt = 0;
    npfVentChargerMemoire(id).finally(() => { npfVentDessiner(); if (npfVent.decalageH > 0) npfVentChargerPrevision('niveau ' + id); });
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
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { npfVentPreparerEcmwf(npfVent.niveau); npfVentDessiner(); return Promise.resolve(false); }
    npfVent.lastRequestAt = now;
    const niveau = npfVent.niveau;
    npfVent.inFlight = Promise.all([npfVentRequest(niveau, reason), npfVentRequestReseaux()])
        .then(r => {
            /* v18.18 : après un échec, nouvel essai 30 s / 60 s / 2 min (src/420). */
            npfVentPreparerEcmwf(npfVent.niveau);      // v18.35
            if (r[0]) npfMeteoNoterSucces(npfVent); else npfMeteoPlanifierEssai(npfVent, () => npfVentRefresh('nouvel essai après échec', true));
            return r[0];
        }).finally(() => {
            npfVent.inFlight = null; npfVentDessiner();
            if (npfVent.decalageH > 0) npfVentChargerPrevision(reason);   // v18.20 : heure de prévision affichée revue aussi
        });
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
    /* v18.20 : curseur d'heure (détail du bloc Vent, src/420) et garde GPS (au sol seulement). */
    document.addEventListener('input', event => {
        const c = event.target;
        if (c && (c.id === 'npf-vent-curseur' || c.id === 'npf-vent-curseur-barre' || c.id === 'npf-vent-curseur-wx')) npfVentChoisirDecalage(c.value);   // v18.21 : + barre de temps
    });
    document.addEventListener('change', event => {
        const c = event.target;
        if (c && (c.id === 'npf-vent-curseur' || c.id === 'npf-vent-curseur-barre' || c.id === 'npf-vent-curseur-wx')) npfVentChoisirDecalage(c.value, true);   // doigt levé : téléchargement
    });
    setInterval(() => { try { npfVentSurveillerGps(); } catch (_) {} }, 1000);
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
        if (h !== derniereHeure) {
            /* v18.35 : ECMWF n'a pas toutes les heures : l'heure choisie reste la même, elle se rapproche. */
            if (npfVent.decalageH > NPF_VENT_PREVISION_MAX_H) npfVent.decalageH = Math.max(0, npfVent.decalageH - Math.round((h - derniereHeure) / 3600000));
            derniereHeure = h; if (npfVent.visible) { npfVentDessiner(); if (npfVent.decalageH > 0) npfVentChargerPrevision('heure suivante'); } }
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
    const A = typeof npfVentAnim !== 'undefined' ? npfVentAnim : null, E = npfVent.prev[npfVentCleListe(npfVent.niveau, 'ECMWF')];
    return 'VENT (v18.35) : ' + (npfVent.visible ? 'ON' : 'OFF') + ' | niveau ' + npfVent.niveau
        + (doc ? ' (' + doc.niveauArome + ')' : '')
        + ' | réseau ' + (etat.reseau ? npfVentHhZ(etat.reseau) + ' (' + Math.round(etat.ageReseauH) + ' h)' : '—')
        + ' | heure affichée ' + (etat.heure ? npfVentHhZ(new Date(etat.heure.valide)) : 'aucune' + (etat.raison ? ' (' + etat.raison + ')' : ''))
        + (npfVent.decalageH > 0 ? ' (prévision +' + npfVent.decalageH + ' h' + (etat.source ? ', ' + etat.source : '') + ')' : ' (heure en cours)')
        + ' | animation ' + (A && A.actif ? 'oui (' + A.n + ' particules, ' + (A.fps ? Math.round(A.fps) + ' i/s' : 'i/s en mesure') + ', image ' + A.imageMs.toFixed(1) + ' ms'
            + (A.reductions ? ', réduite ' + A.reductions + ' fois' : '') + ')'
            + ', voile ' + (A.voile && map.hasLayer(A.voile) ? 'affiché (' + Math.round(A.voile.options.opacity * 100) + ' %, image ' + A.voileMs + ' ms, ' + A.voiles + ' image(s))' : (A.voileTravail ? 'en préparation' : 'absent'))   // v18.22
            : 'non' + (A && A.arretRaison ? ' (arrêtée : ' + A.arretRaison + ')' : ''))
        + ' | barre de temps ' + (typeof npfMeteoBarre !== 'undefined' && npfMeteoBarre.temps ? 'affichée' : 'cachée')   // v18.21 : bouton pendule
        + ' | coupure GPS ' + (npfVent.gpsCoupureA ? npfMeteoHhMmSs(npfVent.gpsCoupureA) + ' (' + npfVent.gpsCoupureKt + ' kt, ' + npfVent.gpsCoupures + ' fois)' : 'aucune')
        + (npfVent.gpsRapide ? ' (COMMANDES BLOQUÉES, vitesse > ' + NPF_VENT_GPS_COUPURE_KT + ' kt)' : '')
        + ' | prévision : ' + (npfVent.prevAbsent[npfVent.niveau] ? 'non publiée par le VPS (1.0.1)' : (npfVent.prev[npfVent.niveau] ? npfVent.prev[npfVent.niveau].heures.length + ' h publiées' : 'liste non lue'))
        + ', ' + npfVent.prevChargements + ' heure(s) téléchargée(s) (' + Math.round(npfVent.prevOctets / 1024) + ' Ko), ' + npfVent.grilles.size + ' en mémoire'
        + (npfVent.grilleErreur ? ' (dernier : ' + npfVent.grilleErreur + ')' : '')
        + ' | ECMWF : ' + (E ? E.heures.length + ' h listées, réseau ' + String(E.reseau).slice(8, 13) + 'Z' : npfVent.ecmwfErreur ? 'liste non lue (' + npfVent.ecmwfErreur + ')' : npfVent.prevAbsent[npfVentCleListe(npfVent.niveau, 'ECMWF')] ? 'pas installé sur le VPS (AROME seul)' : 'liste non lue')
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
        decalageH: npfVent.decalageH, prevision: !!etat.prevision, source: etat.source || '', grilles: npfVent.grilles.size,
        prevChargements: npfVent.prevChargements, prevOctets: npfVent.prevOctets, prevAbsent: !!npfVent.prevAbsent[npfVent.niveau],
        grilleErreur: npfVent.grilleErreur, gpsRapide: npfVent.gpsRapide, gpsKt: npfVent.gpsKt, gpsCoupures: npfVent.gpsCoupures,
        gpsCoupureA: npfVent.gpsCoupureA ? npfVent.gpsCoupureA.toISOString() : null,
        anim: typeof getNpfVentAnimEtat === 'function' ? getNpfVentAnimEtat() : null,
        dernierEchec: npfVent.dernierEchecA ? npfVent.dernierEchecA.toISOString() : null, dernierEchecRaison: npfVent.dernierEchecRaison,
        diag: getNpfVentDiagLine()
    };
}
