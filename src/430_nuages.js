/*
 * v18.19 — CALQUE NUAGES, sur le modèle du VENT (src/410) et de la barre météo (src/420). Demande de Bastien (04/12/2026).
 *  - Sources (fichiers publiés par le service VPS npf-meteo-nuages 1.0.0, https://vps-3c305ff2.vps.ovh.net/meteo-nuages/) :
 *      Bas / Moyens / Hauts : nébulosité basse, moyenne, haute du modèle AROME 0,025° de Météo-France (données publiques
 *        sans compte ; paquet SP2, paramètres GRIB2 0-6-3, 0-6-4, 0-6-5, en %) ;
 *      Plafond : AROME ne publie PAS de plafond ni de hauteur de base dans ses paquets publics (vérifié sur les 12 paquets
 *        le 04/12/2026) ; plafond CALCULÉ sur le VPS à partir de la fraction nuageuse AROME par hauteur (paquet HP2,
 *        paramètre 0-6-32, 25 niveaux de 10 à 3000 m au-dessus du sol) : hauteur du plus bas niveau où elle atteint 5/8
 *        (fragmenté ou couvert) ; rien au-dessus de 3000 m (~9800 ft) ;
 *      Satellite : masque nuageux réel du satellite MTG d'EUMETSAT (produit CLM, toutes les 10 min ; clair, nuage partiel /
 *        semi-transparent, nuage opaque, poussière) ; mention « EUMETSAT » obligatoire.
 *  - GRILLES (comme le vent), pas des images : un octet par point, compressé (zlib) par le VPS ; l'iPad en fait UNE petite
 *    image (reprojetée en Mercator une seule fois par donnée) posée sur la carte comme le radar : la carte la met à
 *    l'échelle pendant les gestes, AUCUN calcul pendant un geste.
 *  - L'heure en cours seulement (échéance AROME la plus proche ; image satellite de moins de 60 min) ; bloc « Nuages » dans
 *    la barre météo (src/420) ; niveau 416 : au-dessus de la carte, des HT et des Routes, sous le radar, le vent et la
 *    foudre ; le doigt le traverse.
 *  - Hors ligne : dernier fichier gardé dans l'iPad (IndexedDB NpfNuagesDB), affiché seulement s'il contient l'heure en
 *    cours (jamais une heure périmée) ; « Serveur météo injoignable » si le VPS ne répond pas ; ligne DIAG « NUAGES ».
 * Le service worker laisse déjà passer le VPS en direct (isNpfMapServerRequest) : rien n'est copié dans ses caches.
 *
 * v18.20 — « Plafond » devient « Plafond estimé » (bouton, bloc, détail), avec dans le détail « calculé à partir du modèle
 * AROME, pas une observation » ; plafond pas encore calculé par le VPS (fichier ou heure absents, service nuages 1.1.1) :
 * « Plafond en cours de calcul, réessaie dans quelques minutes » au lieu de « Pas de donnée ».
 * v18.23 (enquête du 07/12/2026 : Météo-France n'a plus publié AROME après le réseau 06Z) : Bas / Moyens / Hauts / Plafond
 * avec un réseau de plus de 12 h -> bloc « Réseau AROME trop ancien (14 h) » au lieu de « Pas de donnée » (limite de 12 h
 * inchangée ; satellite inchangé).
 */
const NPF_NUAGES_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-nuages/';
const NPF_NUAGES_CHOIX = [
    { id: 'bas', bouton: 'Bas', nom: 'Nuages bas', type: 'couverture', titre: 'Nuages bas (nébulosité basse AROME)' },
    { id: 'moyens', bouton: 'Moyens', nom: 'Nuages moyens', type: 'couverture', titre: 'Nuages moyens (nébulosité moyenne AROME)' },
    { id: 'hauts', bouton: 'Hauts', nom: 'Nuages hauts', type: 'couverture', titre: 'Nuages hauts (nébulosité haute AROME)' },
    { id: 'plafond', bouton: 'Plafond estimé', nom: 'Plafond estimé', type: 'plafond', titre: 'Plafond estimé AROME (base de la couche ≥ 5/8)' },
    { id: 'satellite', bouton: 'Satellite', nom: 'Satellite', type: 'satellite', titre: 'Nuages réels du satellite MTG (EUMETSAT)' }
];
const NPF_NUAGES_REFRESH_AROME_MS = 10 * 60 * 1000;
const NPF_NUAGES_REFRESH_SAT_MS = 5 * 60 * 1000;
const NPF_NUAGES_MIN_INTERVAL_MS = 30 * 1000;
const NPF_NUAGES_TIMEOUT_MS = 25000;
const NPF_NUAGES_RESEAU_FRAIS_H = 7;      // réseau AROME en vert jusqu'à 7 h (comme le vent)
const NPF_NUAGES_RESEAU_MAX_H = 12;       // au-delà : rien affiché
const NPF_NUAGES_SAT_FRAIS_MIN = 30;      // image satellite en vert jusqu'à 30 min (fin du balayage), rouge au-delà
const NPF_NUAGES_SAT_MAX_MIN = 60;        // au-delà : rien affiché
const NPF_NUAGES_DB = 'NpfNuagesDB';
const NPF_NUAGES_CHOIX_KEY = 'npfNuagesChoixV1';
/* Couverture (%) : voile gris transparent, plus opaque quand c'est plus couvert. Gris ardoise et non blanc : un voile blanc
 * disparaît sur le fond de carte clair (essai du 04/12) ; 45 % d'opacité au plus : la carte reste lisible dessous. */
const NPF_NUAGES_VOILE = { r: 96, g: 108, b: 126 };
const NPF_NUAGES_ECHELLE_COUV = [
    { couleur: '#606c7e1b', libelle: '10' }, { couleur: '#606c7e2c', libelle: '25' }, { couleur: '#606c7e45', libelle: '50' },
    { couleur: '#606c7e5d', libelle: '75' }, { couleur: '#606c7e73', libelle: '100' }
];
/* Plafond (ft au-dessus du sol) : palette claire, rouge pour les plafonds bas. Codage du VPS : ft / 50 sur un octet. */
const NPF_NUAGES_PLAFOND = [
    { max: 500, couleur: '#e0303f', libelle: '<500' },
    { max: 1000, couleur: '#f2704a', libelle: '500' },
    { max: 1500, couleur: '#f5a742', libelle: '1000' },
    { max: 3000, couleur: '#efe05a', libelle: '1500' },
    { max: 5000, couleur: '#9fd48c', libelle: '3000' },
    { max: Infinity, couleur: '#9fc6ea', libelle: '5000+' }
];
/* Satellite (codes du VPS) : 0 clair, 1 nuage partiel / semi-transparent, 2 nuage opaque, 3 poussière, 4 clair (neige ou
 * glace au sol), 255 sans donnée. */
const NPF_NUAGES_SAT = [
    { code: 1, couleur: '#9aa6b6', alpha: 0.40, libelle: 'partiel' },
    { code: 2, couleur: '#5f6b7d', alpha: 0.55, libelle: 'opaque' },
    { code: 3, couleur: '#c49a5a', alpha: 0.45, libelle: 'poussière' }
];

const npfNuages = {
    installed: false,
    visible: false,
    choix: 'bas',
    docs: {},               // choix -> dernier fichier valable
    recuA: {},
    deMemoire: {},          // choix -> true si relu dans l'iPad (hors ligne)
    grille: null,           // { cle, octets: Uint8Array } décodée (une seule à la fois)
    decodage: null,         // promesse de décodage en cours
    overlay: null,
    url: '',                // adresse de l'image affichée (objet local)
    imageCle: '',
    inFlight: null,
    lastRequestAt: 0,
    lastResult: '',
    lastError: '',
    failures: 0,
    downloads: 0,
    notModified: 0,
    octets: 0,              // octets reçus (fichiers complets)
    moving: false,
    pendingDraw: false,
    drawMs: 0,
    dessins: 0,
    injoignable: false,     // src/420 : dernier appel sans réponse
    dernierEchecA: null,
    dernierEchecRaison: '',
    echecsSuite: 0,
    essaiTimer: null,
    essaiPrevuA: null,
    essais: 0
};

function npfNuagesInfo(id = npfNuages.choix) {
    return NPF_NUAGES_CHOIX.find(c => c.id === id) || NPF_NUAGES_CHOIX[0];
}

function npfNuagesHhZ(date, minutes) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return minutes ? '--:--Z' : '--Z';
    const h = String(date.getUTCHours()).padStart(2, '0');
    return minutes ? `${h}:${String(date.getUTCMinutes()).padStart(2, '0')}Z` : `${h}Z`;
}

function npfNuagesHeureEnCours(nowMs = Date.now()) {
    return Math.round(nowMs / 3600000) * 3600000;
}

/* État du choix affiché : { doc, heure (entrée affichée) | null, raison, age (h AROME ou min satellite), aJour }. */
function npfNuagesEtatChoix(nowMs = Date.now()) {
    const info = npfNuagesInfo();
    const doc = npfNuages.docs[info.id];
    if (!doc) return { info, doc: null, heure: null, raison: 'absent' };
    if (info.type === 'satellite') {
        const h = (doc.heures || []).slice().sort((a, b) => Date.parse(b.valide) - Date.parse(a.valide))[0] || null;
        const ageMin = h ? (nowMs - Date.parse(h.valide)) / 60000 : Infinity;
        if (!h || !Number.isFinite(ageMin) || ageMin > NPF_NUAGES_SAT_MAX_MIN) return { info, doc, heure: null, raison: 'vieux', ageMin };
        return { info, doc, heure: h, raison: '', ageMin, aJour: ageMin <= NPF_NUAGES_SAT_FRAIS_MIN };
    }
    const reseau = new Date(doc.reseau);
    const ageReseauH = (nowMs - reseau.getTime()) / 3600000;
    if (!Number.isFinite(ageReseauH) || ageReseauH > NPF_NUAGES_RESEAU_MAX_H) return { info, doc, heure: null, raison: 'vieux', reseau, ageReseauH };
    const cible = npfNuagesHeureEnCours(nowMs);
    const heure = (doc.heures || []).find(h => Date.parse(h.valide) === cible) || null;
    if (!heure) return { info, doc, heure: null, raison: 'heure', reseau, ageReseauH };
    return { info, doc, heure, raison: '', reseau, ageReseauH, aJour: ageReseauH <= NPF_NUAGES_RESEAU_FRAIS_H };
}

/* ---------- Décodage : base64 -> zlib -> octets (DecompressionStream, Safari 16.4+) ---------- */
async function npfNuagesOctets(b64) {
    const t = atob(b64);
    const a = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i += 1) a[i] = t.charCodeAt(i);
    if (typeof DecompressionStream !== 'function') throw new Error('décompression indisponible sur cet appareil');
    const flux = new Blob([a]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(flux).arrayBuffer());
}

/* ---------- Image : grille lat/lon -> petite image Mercator (une seule fois par donnée, jamais pendant un geste) ---------- */
function npfNuagesTable(type) {
    const t = new Uint8ClampedArray(256 * 4);   // couleur RGBA par code (0 à 255)
    const hex = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
    for (let v = 0; v < 255; v += 1) {
        let rgb = null, a = 0;
        if (type === 'couverture') {
            if (v >= 5 && v <= 100) { rgb = [NPF_NUAGES_VOILE.r, NPF_NUAGES_VOILE.g, NPF_NUAGES_VOILE.b]; a = 0.05 + 0.40 * Math.pow(v / 100, 0.85); }
        } else if (type === 'plafond') {
            if (v < 254) { const ft = v * 50; const c = NPF_NUAGES_PLAFOND.find(x => ft < x.max); rgb = hex(c.couleur); a = 0.50; }
        } else {
            const c = NPF_NUAGES_SAT.find(x => x.code === v);
            if (c) { rgb = hex(c.couleur); a = c.alpha; }
        }
        if (rgb) { t[v * 4] = rgb[0]; t[v * 4 + 1] = rgb[1]; t[v * 4 + 2] = rgb[2]; t[v * 4 + 3] = Math.round(a * 255); }
    }
    return t;
}

function npfNuagesFabriquerImage(octets, g, type) {
    const merc = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
    const nord = g.nord + g.pas / 2, sud = g.nord - (g.nj - 1) * g.pas - g.pas / 2;
    const yN = merc(nord), yS = merc(sud);
    const W = g.ni, H = Math.min(1400, Math.round(g.nj * 1.5));
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data;
    const table = npfNuagesTable(type);
    const interpoler = type === 'couverture';
    for (let r = 0; r < H; r += 1) {
        const y = yN + (r + 0.5) / H * (yS - yN);
        const lat = (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
        const jf = Math.max(0, Math.min(g.nj - 1, (g.nord - lat) / g.pas));
        const j0 = Math.floor(jf), j1 = Math.min(g.nj - 1, j0 + 1), w = jf - j0;
        const jn = w < 0.5 ? j0 : j1;
        for (let i = 0; i < W; i += 1) {
            let v;
            if (interpoler) {
                const a = octets[j0 * W + i], b = octets[j1 * W + i];
                v = a > 100 || b > 100 ? (a > 100 ? b : a) : Math.round(a + (b - a) * w);
                if (v > 100) v = 255;
            } else v = octets[jn * W + i];
            const k = (r * W + i) * 4, c = v * 4;
            d[k] = table[c]; d[k + 1] = table[c + 1]; d[k + 2] = table[c + 2]; d[k + 3] = table[c + 3];
        }
    }
    ctx.putImageData(img, 0, 0);
    const bornes = L.latLngBounds([[sud, g.ouest - g.pas / 2], [nord, g.ouest + (g.ni - 1) * g.pas + g.pas / 2]]);
    return new Promise(resolve => canvas.toBlob(b => { canvas.width = 0; canvas.height = 0; resolve({ blob: b, bornes }); }, 'image/png'));
}

function npfNuagesEnsurePane() {
    if (!map.getPane('npfNuagesPane')) {
        const pane = map.createPane('npfNuagesPane');
        pane.style.zIndex = '416';            // au-dessus des HT (385) et des Routes (405-415), sous radar / vent (418) et foudre (419)
        pane.style.pointerEvents = 'none';
    }
}

function npfNuagesRetirer() {
    if (npfNuages.overlay) { try { map.removeLayer(npfNuages.overlay); } catch (_) {} }
    npfNuages.overlay = null;
    if (npfNuages.url) { try { URL.revokeObjectURL(npfNuages.url); } catch (_) {} }
    npfNuages.url = '';
    npfNuages.imageCle = '';
}

/* Affichage de l'état courant (jamais pendant un geste : reporté à la fin). */
function npfNuagesDessiner() {
    if (npfNuages.moving) { npfNuages.pendingDraw = true; return; }
    npfNuages.pendingDraw = false;
    const etat = npfNuagesEtatChoix();
    if (!npfNuages.visible || !etat.heure || npfCarteGpuActive) { npfNuagesRetirer(); npfNuagesMajBarre(); npfNuagesMajBouton(etat); return; }
    const cle = etat.info.id + '|' + (etat.doc.reseau || '') + '|' + etat.heure.valide + '|' + (etat.doc.genereA || '');
    npfNuagesMajBarre(); npfNuagesMajBouton(etat);
    if (npfNuages.imageCle === cle && npfNuages.overlay) return;
    if (npfNuages.decodage && npfNuages.decodage.cle === cle) return;
    const t0 = performance.now();
    const travail = (async () => {
        const octets = await npfNuagesOctets(etat.heure.z);
        const g = etat.doc.grille;
        if (octets.length !== g.ni * g.nj) throw new Error('grille de taille inattendue');
        return npfNuagesFabriquerImage(octets, g, etat.info.type);
    })();
    npfNuages.decodage = { cle, travail };
    travail.then(res => {
        if (!npfNuages.decodage || npfNuages.decodage.cle !== cle) return;
        npfNuages.decodage = null;
        if (!npfNuages.visible || !res.blob) return;
        const url = URL.createObjectURL(res.blob);
        npfNuagesEnsurePane();
        const ancienne = npfNuages.url;
        if (!npfNuages.overlay) {
            npfNuages.overlay = L.imageOverlay(url, res.bornes, { pane: 'npfNuagesPane', interactive: false, className: 'npf-nuages-image', opacity: 1 });
            npfNuages.overlay.addTo(map);
        } else {
            npfNuages.overlay.setUrl(url);
            npfNuages.overlay.setBounds(res.bornes);
        }
        npfNuages.url = url;
        npfNuages.imageCle = cle;
        if (ancienne) setTimeout(() => { try { URL.revokeObjectURL(ancienne); } catch (_) {} }, 2000);
        npfNuages.dessins += 1;
        npfNuages.drawMs = Math.round(performance.now() - t0);
        if (npfNuages.pendingDraw) npfNuagesDessiner();
    }).catch(error => {
        if (npfNuages.decodage && npfNuages.decodage.cle === cle) npfNuages.decodage = null;
        npfNuages.lastResult = 'ERREUR';
        npfNuages.lastError = 'image : ' + String(error && error.message || error);
        npfNuagesRetirer(); npfNuagesMajBarre(); npfNuagesMajBouton();
    });
}

/* ---------- Bloc « Nuages » de la barre météo (src/420) ---------- */
function npfNuagesMajBarre() {
    if (typeof npfMeteoBarreMaj === 'function') npfMeteoBarreMaj();
}

function npfNuagesBlocEtat(etat = npfNuagesEtatChoix()) {
    const info = etat.info;
    const sat = info.type === 'satellite';
    let message = '', messageClasse = '';
    if (npfNuages.injoignable) { message = 'Serveur météo injoignable'; messageClasse = 'erreur'; }
    else if (etat.raison === 'vieux' && Number.isFinite(etat.ageReseauH)) {   // v18.23 : AROME seulement (satellite : inchangé)
        message = `Réseau AROME trop ancien (${Math.round(etat.ageReseauH)} h)`; messageClasse = 'erreur';
    }
    else if (!etat.heure) { message = !etat.doc && npfNuages.inFlight ? 'Chargement…' : 'Pas de donnée'; messageClasse = !etat.doc && npfNuages.inFlight ? '' : 'erreur'; }
    /* v18.20 : plafond pas encore calculé (fichier absent ou sans l'heure en cours) : ce n'est pas une panne. */
    const plafondEnCalcul = info.type === 'plafond' && !npfNuages.injoignable && !etat.heure
        && (etat.doc ? etat.raison === 'heure' : !npfNuages.inFlight && /404/.test(npfNuages.lastError || ''));
    if (plafondEnCalcul) { message = 'En cours de calcul'; messageClasse = ''; }
    let heure = sat ? '--:--Z' : '--Z';
    if (etat.heure) heure = sat ? npfNuagesHhZ(new Date(etat.heure.valide), true) : npfNuagesHhZ(new Date(etat.heure.valide));
    const echelle = info.type === 'couverture' ? NPF_NUAGES_ECHELLE_COUV
        : (info.type === 'plafond' ? NPF_NUAGES_PLAFOND.map(c => ({ couleur: c.couleur, libelle: c.libelle }))
            : NPF_NUAGES_SAT.map(c => ({ couleur: c.couleur, libelle: c.libelle })));
    const lignes = [];
    if (sat) {
        lignes.push({ texte: etat.heure ? `Image ${heure} (fin du balayage, il y a ${Math.round(etat.ageMin)} min)` : (etat.doc ? `Dernière image trop vieille (plus de ${NPF_NUAGES_SAT_MAX_MIN} min) : rien affiché` : 'Aucune image reçue'), classe: etat.heure ? (etat.aJour ? 'ok' : 'vieux') : '' });
        lignes.push({ texte: 'Masque nuageux MTG (CLM) : gris foncé = nuage opaque, gris clair = nuage partiel ou semi-transparent, ocre = poussière ; ciel clair : rien' });
        lignes.push({ texte: `Heure en vert jusqu'à ${NPF_NUAGES_SAT_FRAIS_MIN} min, en rouge au-delà ; rien au-delà de ${NPF_NUAGES_SAT_MAX_MIN} min` });
    } else {
        const r = etat.reseau;
        lignes.push({ texte: `Valable ${etat.heure ? heure : '--Z'} · réseau AROME ${r ? npfNuagesHhZ(r) + (r.getUTCDate() !== new Date().getUTCDate() ? ' (le ' + String(r.getUTCDate()).padStart(2, '0') + ')' : '') + ' (' + Math.round(etat.ageReseauH) + ' h)' : '--Z'}`, classe: r ? (etat.ageReseauH <= NPF_NUAGES_RESEAU_FRAIS_H ? 'ok' : 'vieux') : '' });
        lignes.push({ texte: etat.doc && etat.doc.parametre ? etat.doc.parametre : info.titre });
        if (info.type === 'plafond') {
            lignes.push({ texte: 'Plafond estimé : calculé à partir du modèle AROME, pas une observation', classe: 'avertissement' });
            lignes.push({ texte: 'Couleur : hauteur de la base en ft au-dessus du sol (rouge = plafond bas) ; rien = pas de couche ≥ 5/8 sous 3000 m (~9800 ft)' });
        }
        else lignes.push({ texte: 'Voile plus opaque quand le ciel est plus couvert (%)' });
    }
    let texte = '';
    if (npfNuages.injoignable) texte = `Serveur météo injoignable à ${npfMeteoHhMmSs(npfNuages.dernierEchecA)} : ${etat.heure ? 'dernière donnée gardée' + (npfNuages.deMemoire[info.id] ? ' dans l\'iPad' : '') : 'rien affiché'}`;
    else if (!etat.doc) texte = npfNuages.inFlight ? 'Chargement…' : `Nuages indisponibles${npfNuages.lastError ? ' (' + npfNuages.lastError + ')' : ''} : rien affiché`;
    else if (etat.raison === 'vieux') texte = sat ? 'Image satellite trop vieille : rien affiché' : `Réseau AROME trop ancien (${Math.round(etat.ageReseauH)} h) : rien affiché`;
    else if (etat.raison === 'heure') texte = 'Pas de prévision AROME pour l\'heure en cours : rien affiché';
    else if (npfNuages.deMemoire[info.id]) texte = 'Hors ligne : dernière donnée gardée dans l\'iPad';
    else if (npfNuages.lastResult === 'ERREUR') texte = `Dernière donnée gardée (${npfNuages.lastError})`;
    if (plafondEnCalcul) texte = 'Plafond en cours de calcul, réessaie dans quelques minutes';
    return {
        visible: npfNuages.visible, nom: info.nom, heure, etatHeure: etat.heure && etat.aJour ? 'ok' : 'vieux',
        echelle, message, messageClasse, injoignable: npfNuages.injoignable,
        detail: {
            titre: info.titre, unite: info.type === 'couverture' ? '%' : (info.type === 'plafond' ? 'ft sol' : ''), lignes, message: texte,
            source: sat ? 'EUMETSAT MTG (masque nuageux CLM) — contient des données EUMETSAT modifiées' : 'Météo-France AROME'
        }
    };
}

/* ---------- Bouton NUAGES + sélecteur (panneau « Calques aéronautiques ») ---------- */
function npfNuagesMajBouton(etat = npfNuagesEtatChoix()) {
    const button = document.getElementById('sia-filter-nuages');
    if (button) {
        button.classList.toggle('active', npfNuages.visible);
        button.setAttribute('aria-pressed', npfNuages.visible ? 'true' : 'false');
        const t1 = `NUAGES ${npfNuages.visible ? 'ON' : 'OFF'}`;
        const sat = etat.info.type === 'satellite';
        const t2 = !npfNuages.visible ? 'AROME · MTG'
            : (npfNuages.injoignable ? 'Serveur météo injoignable'
                : (etat.heure ? `${etat.info.bouton.toLowerCase()} ${sat ? npfNuagesHhZ(new Date(etat.heure.valide), true) : npfNuagesHhZ(new Date(etat.heure.valide))}`
                    : (npfNuages.inFlight ? 'chargement…' : 'pas de donnée')));
        const titre = button.querySelector('.sia-filter-nuages-titre'), sous = button.querySelector('.sia-filter-nuages-heure');
        if (titre && titre.textContent !== t1) titre.textContent = t1;
        if (sous && sous.textContent !== t2) sous.textContent = t2;
        button.classList.toggle('nuages-sans-donnee', npfNuages.visible && (!etat.heure || npfNuages.injoignable));
    }
    document.querySelectorAll('#sia-filter-nuages-choix .sia-nuages-choix').forEach(b => {
        const actif = b.dataset.choix === npfNuages.choix;
        b.classList.toggle('active', actif);
        b.setAttribute('aria-pressed', actif ? 'true' : 'false');
    });
}

/* Appelé par le modèle du panneau (src/340, créé une seule fois) : choix marqué dès la première ouverture. */
function npfNuagesClasseChoix(id) {
    return id === npfNuages.choix ? 'active' : '';
}

function npfNuagesToggle() {
    npfNuages.visible = !npfNuages.visible;
    if (npfNuages.visible) { npfNuagesChargerMemoire(npfNuages.choix).finally(() => npfNuagesDessiner()); npfNuagesRefresh('allumage'); }
    else { npfMeteoAnnulerEssai(npfNuages); npfNuagesDessiner(); }
    npfNuagesMajBouton();
}

function npfNuagesChoisir(id) {
    if (!NPF_NUAGES_CHOIX.some(c => c.id === id)) return;
    npfNuages.choix = id;
    try { localStorage.setItem(NPF_NUAGES_CHOIX_KEY, id); } catch (_) {}
    npfNuages.visible = true;              // choisir une option allume le calque
    npfNuages.lastRequestAt = 0;
    npfNuagesChargerMemoire(id).finally(() => npfNuagesDessiner());
    npfNuagesRefresh('choix ' + id, true);
    npfNuagesMajBouton();
}

/* ---------- Copie dans l'iPad (hors ligne) ---------- */
function npfNuagesDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB absent')); return; }
        const req = indexedDB.open(NPF_NUAGES_DB, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('docs')) req.result.createObjectStore('docs', { keyPath: 'choix' }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function npfNuagesEnregistrer(doc) {
    try {
        const db = await npfNuagesDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction('docs', 'readwrite');
            tx.objectStore('docs').put({ choix: doc.choix, recuA: new Date().toISOString(), doc });
            tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch (_) {}
}

async function npfNuagesChargerMemoire(choix) {
    if (npfNuages.docs[choix]) return false;
    try {
        const db = await npfNuagesDb();
        const rec = await new Promise((resolve, reject) => {
            const req = db.transaction('docs', 'readonly').objectStore('docs').get(choix);
            req.onsuccess = () => resolve(req.result || null); req.onerror = () => reject(req.error);
        });
        db.close();
        if (rec && rec.doc && rec.doc.type === 'nuages' && rec.doc.choix === choix && !npfNuages.docs[choix]) {
            npfNuages.docs[choix] = rec.doc;
            npfNuages.recuA[choix] = new Date(rec.recuA);
            npfNuages.deMemoire[choix] = true;
            return true;
        }
    } catch (_) {}
    return false;
}

/* ---------- Téléchargement du choix affiché ---------- */
function npfNuagesRefresh(reason, force) {
    if (npfNuages.inFlight) return npfNuages.inFlight;
    const now = Date.now();
    if (!force && now - npfNuages.lastRequestAt < NPF_NUAGES_MIN_INTERVAL_MS) return Promise.resolve(false);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { npfNuagesDessiner(); return Promise.resolve(false); }
    npfNuages.lastRequestAt = now;
    const choix = npfNuages.choix;
    npfNuages.inFlight = npfNuagesRequest(choix).then(ok => {
        /* Après un échec : nouvel essai 30 s / 60 s / 2 min (src/420). */
        if (ok) npfMeteoNoterSucces(npfNuages); else npfMeteoPlanifierEssai(npfNuages, () => npfNuagesRefresh('nouvel essai après échec', true));
        return ok;
    }).finally(() => { npfNuages.inFlight = null; npfNuagesDessiner(); });
    npfNuagesMajBouton();
    return npfNuages.inFlight;
}

async function npfNuagesRequest(choix) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), NPF_NUAGES_TIMEOUT_MS) : null;
    try {
        /* « no-cache » : le serveur répond 304 si le fichier n'a pas changé (pas de retéléchargement). */
        const response = await fetch(`${NPF_NUAGES_URL}nuages-${encodeURIComponent(choix)}.json`, {
            method: 'GET', cache: 'no-cache', credentials: 'omit', signal: controller ? controller.signal : undefined
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const texte = await response.text();
        let doc;
        try { doc = JSON.parse(texte); } catch (_) { throw new Error('réponse non JSON'); }
        if (!doc || doc.version !== 1 || doc.type !== 'nuages' || doc.choix !== choix || !doc.grille || !Array.isArray(doc.heures)) throw new Error('fichier nuages non reconnu');
        const avant = npfNuages.docs[choix];
        if (avant && avant.genereA === doc.genereA && !npfNuages.deMemoire[choix]) npfNuages.notModified += 1;
        else { npfNuages.docs[choix] = doc; npfNuages.octets += texte.length; npfNuagesEnregistrer(doc); }
        npfNuages.recuA[choix] = new Date();
        npfNuages.deMemoire[choix] = false;
        npfNuages.downloads += 1;
        npfNuages.lastResult = 'OK';
        npfNuages.lastError = '';
        npfNuages.injoignable = false;
        return true;
    } catch (error) {
        npfNuages.failures += 1;
        npfNuages.lastResult = 'ERREUR';
        npfNuages.lastError = npfMeteoNoterEchec(npfNuages, error);   // en français, injoignable ou non
        await npfNuagesChargerMemoire(choix);
        return false;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/* ---------- Installation ---------- */
function installNpfNuages() {
    if (npfNuages.installed) return true;
    if (typeof map === 'undefined' || !map || !window.L || !map.on) return false;
    npfNuages.installed = true;
    npfNuages.visible = false;     // éteint au lancement
    try { const c = localStorage.getItem(NPF_NUAGES_CHOIX_KEY); if (NPF_NUAGES_CHOIX.some(x => x.id === c)) npfNuages.choix = c; } catch (_) {}
    document.addEventListener('click', event => {
        const cible = event.target && event.target.closest ? event.target : null;
        if (!cible) return;
        if (cible.closest('#sia-filter-nuages')) { event.preventDefault(); npfNuagesToggle(); return; }
        const choix = cible.closest('#sia-filter-nuages-choix .sia-nuages-choix');
        if (choix) { event.preventDefault(); npfNuagesChoisir(choix.dataset.choix); }
    });
    map.on('movestart zoomstart', () => { npfNuages.moving = true; });
    map.on('moveend zoomend', () => {
        npfNuages.moving = false;
        setTimeout(() => { if (!npfNuages.moving && npfNuages.pendingDraw) npfNuagesDessiner(); }, 150);
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        if (npfNuages.visible) { npfNuagesDessiner(); npfNuagesRefresh('retour au premier plan'); }
    });
    setInterval(() => {
        if (!npfNuages.visible || document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
        if (npfNuages.moving) return;
        const sat = npfNuagesInfo().type === 'satellite';
        if (Date.now() - npfNuages.lastRequestAt >= (sat ? NPF_NUAGES_REFRESH_SAT_MS : NPF_NUAGES_REFRESH_AROME_MS) - 5000) npfNuagesRefresh(sat ? 'actualisation 5 min' : 'actualisation 10 min');
    }, 60000);
    /* Changement d'heure, âge de l'image satellite ou du réseau : vérifié chaque minute (redessin seulement si ça change). */
    setInterval(() => { if (npfNuages.visible && !npfNuages.moving) npfNuagesDessiner(); }, 60000);
    return true;
}

(function startNpfNuagesWhenMapReady() {
    let attempts = 0;
    const attempt = () => {
        attempts += 1;
        let ok = false;
        try { ok = installNpfNuages(); } catch (_) { ok = false; }
        if (!ok && attempts < 240) setTimeout(attempt, 500);
    };
    setTimeout(attempt, 1050);
})();

function getNpfNuagesDiagLine() {
    const etat = npfNuagesEtatChoix();
    const docs = NPF_NUAGES_CHOIX.map(c => {
        const d = npfNuages.docs[c.id];
        if (!d) return c.id + ' —';
        if (c.type === 'satellite') { const h = (d.heures || [])[d.heures.length - 1]; return c.id + ' ' + (h ? npfNuagesHhZ(new Date(h.valide), true) : '—') + (npfNuages.deMemoire[c.id] ? ' (iPad)' : ''); }
        return c.id + ' réseau ' + npfNuagesHhZ(new Date(d.reseau)) + (npfNuages.deMemoire[c.id] ? ' (iPad)' : '');
    }).join(' · ');
    return 'NUAGES (v18.19) : ' + (npfNuages.visible ? 'ON' : 'OFF') + ' | choix ' + npfNuages.choix
        + ' | heure affichée ' + (etat.heure ? (etat.info.type === 'satellite' ? npfNuagesHhZ(new Date(etat.heure.valide), true) + ' (' + Math.round(etat.ageMin) + ' min)' : npfNuagesHhZ(new Date(etat.heure.valide)) + ' (réseau ' + npfNuagesHhZ(etat.reseau) + ', ' + Math.round(etat.ageReseauH) + ' h)') : 'aucune' + (etat.raison ? ' (' + etat.raison + ')' : ''))
        + ' | image ' + (npfNuages.overlay ? 'sur la carte' : 'aucune') + ', fabriquée en ' + npfNuages.drawMs + ' ms (' + npfNuages.dessins + ')'
        + ' | reçus : ' + docs
        + ' | téléchargements ' + npfNuages.downloads + ' (inchangés ' + npfNuages.notModified + ', ' + Math.round(npfNuages.octets / 1024) + ' Ko) | échecs ' + npfNuages.failures
        + (npfNuages.injoignable ? ' | SERVEUR MÉTÉO INJOIGNABLE' : '') + npfMeteoDiagEchec(npfNuages);
}

function getNpfNuagesEtat() {
    const etat = npfNuagesEtatChoix();
    return {
        visible: npfNuages.visible, choix: npfNuages.choix, raison: etat.raison, heure: etat.heure ? etat.heure.valide : null,
        reseau: etat.doc ? etat.doc.reseau || null : null, aJour: !!etat.aJour, deMemoire: !!npfNuages.deMemoire[npfNuages.choix],
        overlay: !!npfNuages.overlay, imageCle: npfNuages.imageCle, drawMs: npfNuages.drawMs, dessins: npfNuages.dessins,
        downloads: npfNuages.downloads, notModified: npfNuages.notModified, octets: npfNuages.octets, failures: npfNuages.failures,
        lastError: npfNuages.lastError, injoignable: npfNuages.injoignable, echecsSuite: npfNuages.echecsSuite, essaiPrevu: !!npfNuages.essaiTimer,
        essais: npfNuages.essais, dernierEchecRaison: npfNuages.dernierEchecRaison, diag: getNpfNuagesDiagLine()
    };
}
