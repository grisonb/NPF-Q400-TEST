/*
 * NPF-Q400 TEST v18.37 — CARTE NPF-Q400 NG v1 : dessin de la carte (MapLibre, processeur graphique).
 * - Chargée au lancement par src/450_carte_gpu.js. La vue, l'échelle, le suivi et les calculs restent dans l'app (noyau-carte.js) ;
 *   ce module ne fait que DESSINER et rendre les gestes du pilote. Aucune règle de vol n'est ici.
 * - Lectures, images et couches reprises telles quelles des essais validés (v18.04 à v18.33) ;
 *   LECTURE SEULE STRICTE des bases IndexedDB, de localStorage et des caches ; aucun serveur extérieur.
 * - v18.30 (étapes 4 à 6) : tracés (RTBA, foudre, zones drone, communes, départements, clignotement HT), images (radar, nuages, voile
 *   du vent), barbules et noms fournis par src/451 ; autres fonds de carte (OACI, IGN, OSM, en ligne) lus par les fonctions de l'app.
 * - PÉLIC, feu, traits, ligne rouge, Feu -> BASE (v18.25) : tracés, étiquettes et états RELUS dans la carte de l'app par
 *   src/450 (mêmes points, mêmes couleurs, mêmes étiquettes) ; ici, seulement leur dessin.
 */
const APPV = 'v18.37';
const MAPLIBRE_VERSION = '6.17.0';
const MAPLIBRE_DOSSIER = 'maplibre-6.17.0';
const MAX_DALLES_CACHE = 100;
/* Lectures IndexedDB simultanées au plus (fond + noms ensemble) ; la carte de l'app : 5 (fond) + 2 (noms). */
const LECTURES_MAX = 8;
const NOMS_DB = 'CalqueNomsCommunes';
const NOMS_PACK = 'Calque_Noms_Communes';
const NOMS_ZOOM_MIN = 8;
const NOMS_ZOOM_MAX = 13;
const HT_URL = 'lignes_ht_rte_simplifiees.geojson';
const HT_MASQUEES_NM = 50;
let ZONES_URL = '', POINTS_URL = '';      // v18.32 : données SIA fabriquées par l'app (src/452), fichiers en mémoire
/* Calque Routier : mêmes noms que l'app (src/030), lus en lecture seule par un fil de calcul à part. */
const ROUTES_DESCRIPTION_CLE = 'npfRoadOverlayManifestV1';
/* Polices : celles de l'appareil (mêmes familles que la carte de l'app) ; « npf black » ne sert qu'à demander la graisse 900. */
const POLICE_TEXTE = ['npf black', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Arial'];
const POLICE_ROUTES = ['npf black', 'Arial', 'Helvetica'];
const PNG_TRANSPARENT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
/* Dalle absente du fond : même couleur que la carte de l'app (#d8e2e8, OFFLINE_TILE_PLACEHOLDER_DATA_URL). */
const PNG_ABSENTE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGO48ejFfwAI2gOifHT6QQAAAABJRU5ErkJggg==';
const octets = b64 => {
    const s = atob(b64);
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u.buffer;
};
const BUF_TRANSPARENT = octets(PNG_TRANSPARENT);
const BUF_ABSENTE = octets(PNG_ABSENTE);

let pont = null;             // liaison avec l'app (src/450) : vue, gestes, messages, erreurs
let revisionApp = '';        // données SIA de l'app, gardées après la fermeture (le DIAG est souvent lu à ce moment-là)
let map = null;
let bibliotheque = null;
let DONNEES = null;
let contextePerduA = 0;      // performance.now() de la perte du contexte graphique (0 = contexte présent)
let dernierRendu = 0;
let demandeVueA = 0;         // dernière demande de recentrage pas encore dessinée
let revisionPrefs = '';
let marqueur = null;
let marqueurCle = '';
const dallesPretes = new Set();
const dallesAbsentes = new Set();
const cleDalle = (z, x, y) => `${z}/${x}/${y}`;
const ETAT = { ht: false, routes: false, echelle: null };
const journal = {
    bases: [],
    lectures: { fond: 0, noms: 0, trouvees: 0, absentes: 0, erreurs: 0, abandonnees: 0, durees: [], fins: [] },
    erreurs: [],
    routes: { demandes: 0, chargees: 0, entites: 0, dureesMs: [], source: '', erreurs: 0, derniere: '' }
};
const noterErreur = texte => {
    journal.erreurs.push(new Date().toLocaleTimeString('fr-FR') + ' ' + String(texte).slice(0, 200));
    while (journal.erreurs.length > 30) journal.erreurs.shift();
};
const afficherMessage = texte => { if (pont) pont.message(texte); };
/* Toute erreur du code de la carte NG ramène la carte de l'app (src/450). */
const garde = f => (...a) => {
    try { return f(...a); } catch (e) { if (pont) pont.erreur(e); return undefined; }
};
const siaConforme = () => !DONNEES || !!DONNEES.absentes || (!!DONNEES.sia && DONNEES.sia === revisionApp);
/* v18.25 — travaux de plus de 8 ms de la carte NG, pour expliquer les images lentes dans le DIAG. */
const activites = [];
function mesurer(nom, f) {
    const t0 = performance.now();
    try { return f(); } finally {
        const t1 = performance.now();
        if (t1 - t0 >= 8) { activites.push({ nom, t0, t1 }); if (activites.length > 300) activites.splice(0, 100); }
    }
}
/* Safari peut fermer une base pendant un passage en arrière-plan : une réouverture (toutes les 3 s au plus), puis une relecture. */
let reouverture = null;
let reouvertureA = -Infinity;
function rouvrirBases() {
    if (reouverture) return reouverture;
    if (performance.now() - reouvertureA < 3000) return Promise.resolve();
    reouvertureA = performance.now();
    reouverture = preparerBases().catch(() => null).then(() => { reouverture = null; });
    return reouverture;
}
let stylePret = false;
function fermerBases() {
    SOURCES.fond.forEach(s => { try { s.db.close(); } catch (_) {} });
    if (SOURCES.noms) { try { SOURCES.noms.close(); } catch (_) {} }
    SOURCES.fond = [];
    SOURCES.noms = null;
    SOURCES.app = false;
    journal.bases = [];
}

/* Carte supprimée ou téléchargée de nouveau (src/285) : bases fermées avant d'être effacées. */
export function libererBases() {
    fermerBases();
}

/* ---------- Réglages de la carte NPF-Q400 installée : LECTURE de localStorage seulement ---------- */
function lireLocal(cle) {
    try { return localStorage.getItem(cle); } catch (_) { return null; }
}
function lireJson(cle, defaut) {
    try {
        const v = JSON.parse(lireLocal(cle) || 'null');
        return v === null || v === undefined ? defaut : v;
    } catch (_) {
        return defaut;
    }
}

/* Copies des règles de nommage de l'app (src/280 normalizeOfflinePackName / getOfflinePackGroupName,
 * src/100 normalizeOfflineTileHostPrefix, isNpfOfflinePackSelection), sans rien modifier. */
function normaliserNomPack(nom) {
    const brut = String(nom || '').split(/[\\/]/).pop().replace(/\.zip$/i, '').trim();
    const propre = brut.replace(/\s*\(\d+\)\s*$/i, '').replace(/\s+(copy|copie)\s*$/i, '').trim();
    const m = propre.match(/^(.*?)[\s_-]+v(?:ersion)?[\s_-]*\d+(?:\.\d+)*(?:[\s_-]+(?:part|partie|zip)?[\s_-]*(\d{1,3}))$/i);
    if (!m) return propre;
    const prefixe = m[1].replace(/[\s_-]+$/g, '').trim();
    const partie = Number.parseInt(m[2], 10);
    if (!prefixe || !Number.isFinite(partie)) return propre;
    return `${prefixe}_${String(partie).padStart(Math.max(2, String(m[2]).length), '0')}`;
}
function groupePack(nom) {
    const propre = normaliserNomPack(nom).replace(/\s*\(\d+\)\s*$/i, '').replace(/\s+(copy|copie)\s*$/i, '').trim();
    const m = propre.match(/^(.+?)(?:[\s_-]*(?:part|partie|zip)?[\s_-]*)(\d{1,3})$/i);
    if (m && m[1].trim().length >= 2) return m[1].replace(/[\s_-]+$/g, '').trim();
    return propre;
}
function prefixeHote(nom) {
    const brut = String(nom || '').trim();
    const s = String(groupePack(brut) || brut || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (!s || /open\s*street|openstreet|\bosm\b/.test(s)) return 'a';
    if (/\bign\b|scan25|scan\s*25|oaci\s*ign/.test(s)) return 'ign';
    if (/oaci|carte\s*oaci/.test(s)) return 'oaci';
    return s.replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'pack';
}
function estPackNpf(nom) {
    const s = String(groupePack(nom) || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return /(^|[^a-z0-9])npf([^a-z0-9]|$)|npf[_\s-]*france|carte[_\s-]*npf/.test(s);
}
function lirePacksNpf() {
    let liste = [];
    try { liste = JSON.parse(lireLocal('installedMapPacks') || '[]'); } catch (_) { liste = []; }
    return (Array.isArray(liste) ? liste : []).filter(p => p && p.name && estPackNpf(p.name));
}

/* ---------- IndexedDB : LECTURE SEULE STRICTE ---------- */
async function baseListee(nom) {
    if (!indexedDB || typeof indexedDB.databases !== 'function') return null;
    try {
        const liste = await indexedDB.databases();
        return liste.some(d => d && d.name === nom);
    } catch (_) {
        return null;
    }
}
/* Ouverture SANS numéro de version : aucune mise à niveau possible. Si la base n'existe pas, la création
 * qui démarrerait est annulée aussitôt (la base n'est pas créée) et la base est déclarée absente. */
function ouvrirLectureSeule(nom) {
    return new Promise((resolve, reject) => {
        let creation = false;
        let demande;
        try {
            demande = indexedDB.open(nom);
        } catch (e) {
            reject(e);
            return;
        }
        demande.onupgradeneeded = ev => {
            creation = true;
            try { ev.target.transaction.abort(); } catch (_) {}
        };
        demande.onsuccess = () => {
            const db = demande.result;
            if (creation) {
                try { db.close(); } catch (_) {}
                reject(new Error('base absente'));
                return;
            }
            db.onversionchange = () => { try { db.close(); } catch (_) {} };
            resolve(db);
        };
        demande.onerror = ev => {
            try { ev.preventDefault(); } catch (_) {}
            reject(creation ? new Error('base absente') : (demande.error || new Error('ouverture impossible')));
        };
        demande.onblocked = () => reject(new Error('base bloquée'));
    });
}
async function ouvrirSiPresente(nom) {
    const listee = await baseListee(nom);
    if (listee === false) {
        journal.bases.push({ nom, etat: 'absente (non ouverte)' });
        return null;
    }
    try {
        const db = await ouvrirLectureSeule(nom);
        if (!db.objectStoreNames.contains('tiles')) {
            try { db.close(); } catch (_) {}
            journal.bases.push({ nom, etat: 'sans magasin « tiles » (non utilisée)' });
            return null;
        }
        journal.bases.push({ nom, etat: 'ouverte en lecture seule (version ' + db.version + ')' });
        return db;
    } catch (e) {
        journal.bases.push({ nom, etat: 'absente ou illisible : ' + (e && e.message || e) });
        return null;
    }
}
function premierTileUrl(db, packs) {
    /* Une seule lecture (curseur) pour retrouver l'adresse logique réellement rangée : lecture seule. */
    return new Promise(resolve => {
        try {
            const store = db.transaction('tiles', 'readonly').objectStore('tiles');
            const source = store.indexNames.contains('packName') && packs.length ? store.index('packName') : store;
            const req = source === store ? store.openCursor() : source.openCursor(IDBKeyRange.only(packs[0]));
            req.onsuccess = () => { const c = req.result; resolve(c && c.value ? String(c.value.tileUrl || '') : ''); };
            req.onerror = () => resolve('');
        } catch (_) {
            resolve('');
        }
    });
}
function lireEnregistrement(db, url, packs) {
    return new Promise((resolve, reject) => {
        let store;
        try {
            store = db.transaction('tiles', 'readonly').objectStore('tiles');
        } catch (e) {
            reject(e);
            return;
        }
        if (store.indexNames.contains('tileUrl')) {
            const req = store.index('tileUrl').openCursor(IDBKeyRange.only(url));
            req.onsuccess = () => {
                const c = req.result;
                if (!c) { resolve(null); return; }
                const v = c.value || {};
                if (!v.packName || packs.has(String(v.packName))) { resolve(v); return; }
                c.continue();
            };
            req.onerror = () => reject(req.error || new Error('lecture impossible'));
            return;
        }
        const cles = [...[...packs].map(p => url + '::' + p), url];
        let i = 0;
        const suivante = () => {
            if (i >= cles.length) { resolve(null); return; }
            const req = store.get(cles[i++]);
            req.onsuccess = () => (req.result ? resolve(req.result) : suivante());
            req.onerror = () => reject(req.error || new Error('lecture impossible'));
        };
        suivante();
    });
}
function lireCle(db, cle) {
    return new Promise((resolve, reject) => {
        try {
            const req = db.transaction('tiles', 'readonly').objectStore('tiles').get(cle);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error || new Error('lecture impossible'));
        } catch (e) {
            reject(e);
        }
    });
}
async function enArrayBuffer(donnee) {
    if (!donnee) return null;
    if (donnee instanceof ArrayBuffer) return donnee.slice(0);
    if (ArrayBuffer.isView(donnee)) return donnee.buffer.slice(donnee.byteOffset, donnee.byteOffset + donnee.byteLength);
    if (typeof Blob !== 'undefined' && donnee instanceof Blob) return await donnee.arrayBuffer();
    return null;
}

const SOURCES = { fond: [], noms: null, fondMin: 7, fondMax: 13, avecNoms: false, app: false };

/* v18.30 — jamais deux préparations à la fois (changement de carte pendant une réouverture). */
let preparation = Promise.resolve();
function preparerBases() {
    const p = preparation.then(preparerFond);
    preparation = p.catch(() => null);
    return p;
}
async function preparerFond() {
    fermerBases();
    if (!pont) return { ok: false, message: 'carte fermée' };
    const f = pont.fond();
    if (!f.npf) {
        /* v18.30 — autre carte (OACI, IGN, OSM importés, OSM en ligne) : dalles lues par l'app elle-même, mêmes règles que sa carte. */
        Object.assign(SOURCES, { app: true, avecNoms: false, fondMin: f.min, fondMax: f.max });
        return { ok: true };
    }
    const packs = lirePacksNpf();
    if (!packs.length) return { ok: false, message: 'Aucune carte NPF-Q400 NG v1 installée sur cet appareil : rien à afficher.' };
    const noms = new Set();
    packs.forEach(p => { noms.add(String(p.name)); if (p.sourceName) noms.add(String(p.sourceName)); });
    const dbNoms = [...new Set(packs.map(p => String(p.dbName || '').trim()).filter(Boolean))];
    if (!dbNoms.length) dbNoms.push('OfflineTilesDB_v13_70_clean');
    for (const nom of dbNoms) {
        const db = await ouvrirSiPresente(nom);
        if (!db) continue;
        const prefixes = [];
        packs.forEach(p => { const x = prefixeHote(p.name); if (!prefixes.includes(x)) prefixes.push(x); });
        const exemple = await premierTileUrl(db, [...noms]);
        const m = /^https:\/\/([^.]+)\.tile\.openstreetmap\.org\//.exec(exemple);
        if (m && !prefixes.includes(m[1])) prefixes.push(m[1]);
        SOURCES.fond.push({ db, nom, packs: noms, prefixes, ext: /\.jpe?g/i.test(exemple) ? 'jpg' : 'png' });
    }
    if (!SOURCES.fond.length) return { ok: false, message: 'La base de la carte NPF-Q400 NG v1 est absente ou illisible.' };
    /* v18.32 — mêmes bornes que la couche de dalles de la carte de l'app. Avant : 7 au moins quand l'app n'avait pas enregistré de minimum, alors que
     * la carte installée contient ses propres dalles pour 50 NM et 100 NM (zooms 6 et 5) : fond perdu à ces échelles. */
    SOURCES.fondMin = Math.max(0, Math.min(13, f.min));
    SOURCES.fondMax = Math.max(SOURCES.fondMin, Math.min(13, f.max));
    SOURCES.avecNoms = packs.every(p => p.calqueNoms === true);
    if (SOURCES.avecNoms) {
        SOURCES.noms = await ouvrirSiPresente(NOMS_DB);
        if (!SOURCES.noms) afficherMessage('Calque des noms des communes absent : la carte s’affiche sans les noms.');
    }
    return { ok: true };
}

/* ---------- Lectures limitées ---------- */
let lecturesActives = 0;
const fileLectures = [];
/* v18.25 — une dalle abandonnée par la carte (autre échelle pendant un pincement) n'est plus lue : les dalles de l'échelle
 * d'arrivée ne font plus la queue derrière elle. */
/* v18.26 — priorité au fond : sur la même file, les noms passaient devant des dalles de fond encore blanches. */
const fileNoms = [];
const prochaineLecture = () => fileLectures.shift() || fileNoms.shift();
function avecCreneau(travail, signal, noms) {
    return new Promise((resolve, reject) => {
        const lancer = () => {
            if (signal && signal.aborted) {
                journal.lectures.abandonnees += 1;
                reject(new DOMException('dalle plus demandée', 'AbortError'));
                return;
            }
            lecturesActives += 1;
            Promise.resolve().then(travail).then(resolve, reject).finally(() => {
                lecturesActives -= 1;
                while ((fileLectures.length || fileNoms.length) && lecturesActives < LECTURES_MAX) prochaineLecture()();
            });
        };
        if (lecturesActives < LECTURES_MAX) lancer(); else (noms ? fileNoms : fileLectures).push(lancer);
    });
}
async function lireDalleFond(z, x, y, signal) {
    if (SOURCES.app) return pont ? pont.lireDalle(z, x, y, signal) : null;
    for (const s of SOURCES.fond) {
        const urls = [];
        s.prefixes.forEach(p => {
            urls.push(`https://${p}.tile.openstreetmap.org/${z}/${x}/${y}.${s.ext}`);
            if (s.ext !== 'png') urls.push(`https://${p}.tile.openstreetmap.org/${z}/${x}/${y}.png`);
        });
        for (const url of urls) {
            const rec = await lireEnregistrement(s.db, url, s.packs);
            if (rec && rec.tile) return enArrayBuffer(rec.tile);
        }
    }
    return null;
}
async function lireDalleNoms(z, x, y) {
    if (!SOURCES.noms) return null;
    const url = `https://${prefixeHote(NOMS_PACK)}.tile.openstreetmap.org/${z}/${x}/${y}.png`;
    const rec = await lireCle(SOURCES.noms, url + '::' + NOMS_PACK);
    return rec && rec.tile ? enArrayBuffer(rec.tile) : null;
}

/* ---------- Échelle (même calcul que la carte de l'app : 110 px au plus, valeurs « rondes ») ---------- */
const ECHELLES = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
const choisirEchelle = maxNm => { let s = ECHELLES[0]; ECHELLES.forEach(c => { if (c <= maxNm) s = c; }); return s; };
function metresParPixel(lat, zoomMapLibre) {
    return 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * Math.pow(2, zoomMapLibre));
}
/* Zoom Leaflet entier qui donne l'échelle voulue à cette latitude ; MapLibre = Leaflet - 1 (mêmes dalles, même taille). */
function zoomPourEchelle(nm, lat) {
    for (let zl = 13; zl >= 5; zl -= 1) {
        const mpp = 156543.03392804097 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zl);
        if (choisirEchelle(mpp * 110 / 1852) === nm) return zl - 1;
    }
    return null;
}
const echelleCourante = () => {
    if (!map) return Infinity;
    const c = map.getCenter();
    return choisirEchelle(metresParPixel(c.lat, map.getZoom()) * 110 / 1852);
};

/* Distance au sol (NM) d'un trait de px points, au centre de la carte : valeur de la poignée (src/080). */
export function longueurNm(px) {
    if (!map) return NaN;
    const c = map.getCenter();
    return metresParPixel(c.lat, map.getZoom()) * px / 1852;
}

/* ---------- Préférences de l'utilisateur (filtres SIA, PÉLIC…) : LECTURE de localStorage seulement ---------- */
const PREFS = { cles: [], zones: true, vrp: true, fl115: false, desactives: [], eau: [], pelicAjoutes: [], ht: false, routes: false, filtresActifs: 0, invisibles: false };
function lirePreferences(donnees) {
    const r = donnees.regles || {};
    const filtres = lireJson(r.cleFiltres || 'npfSiaLayerPrefs_v1', {});
    const prefs = filtres && typeof filtres === 'object' && !Array.isArray(filtres) ? { ...filtres } : {};
    /* Même reprise que l'app (src/340 migrateSiaSivFilterPreference), sans rien enregistrer. */
    if (prefs['ase:SIV'] === undefined && prefs['ase:RAS'] !== undefined) prefs['ase:SIV'] = prefs['ase:RAS'] === true;
    const cleFl = r.cleFl115 || '__npfHideAirspacesAboveFL115';
    PREFS.cles = Object.entries(prefs).filter(([k, v]) => k !== cleFl && v === true).map(([k]) => k);
    PREFS.filtresActifs = PREFS.cles.length;
    PREFS.fl115 = prefs[cleFl] === true;
    PREFS.zones = lireLocal(r.cleZonesVisibles || 'npfSiaMapAirspacesVisible_v1') !== 'false';
    PREFS.vrp = lireLocal(r.cleVrpVisibles || 'npfSiaMapVrpVisible_v1') !== 'false';
    /* v18.35 — vent ou foudre allumé : zones et points VFR masqués par l'app, réglages du pilote inchangés. */
    if (pont && pont.siaMasque()) { PREFS.zones = false; PREFS.vrp = false; PREFS.cles = PREFS.cles.filter(k => k !== 'dpn:OTHER'); }
    const ensemble = cle => { const v = lireJson(cle, []); return Array.isArray(v) ? v.map(x => String(x || '').trim().toUpperCase()).filter(Boolean) : []; };
    PREFS.desactives = ensemble('disabled_airports');
    PREFS.eau = ensemble('water_airports');
    PREFS.pelicAjoutes = ensemble('custom_pelican_airports');
    /* Garde AIRAC (v18.24) : données SIA de la carte NG ≠ données SIA de l'app -> zones et points SIA non affichés. */
    /* v18.30 — cartes OACI : zones invisibles mais touchables (règle de l'app, src/350). */
    PREFS.invisibles = !!(pont && pont.zonesInvisibles());
    if (!siaConforme()) { PREFS.cles = []; PREFS.zones = false; PREFS.vrp = false; }
}
/* ---------- Lignes HT : même couleur, mêmes traits et même règle d'affichage (63 kV) que src/110 ---------- */
const BANDES_HT = [
    { b: '400', w: 3.0, o: 0.86, d: null, zMin: 0 },
    { b: '225', w: 2.4, o: 0.82, d: null, zMin: 0 },
    /* Leaflet : 90 kV au-delà du zoom 8, 63 kV au-delà du zoom 9, autres au-delà du zoom 10 ; MapLibre = Leaflet - 1. */
    { b: '90', w: 1.9, o: 0.78, d: [7, 4], zMin: 8 },
    { b: '63', w: 1.6, o: 0.70, d: [4, 4], zMin: 9 },
    { b: 'autres', w: 1.5, o: 0.72, d: [5, 4], zMin: 10 }
];
const TENSION = ['downcase', ['to-string', ['coalesce', ['get', 'tension'], '']]];
const BANDE = ['case', ['in', '400', TENSION], '400', ['in', '225', TENSION], '225', ['in', '90', TENSION], '90', ['in', '63', TENSION], '63', 'autres'];
let htUrl = null;
async function lireHtDuCache() {
    /* Même lecture que l'app (src/110 fetchHighVoltageLinesGeojson) : cache existant seulement, rien n'y est écrit. */
    if (!('caches' in window)) return null;
    try {
        const r = await caches.match(HT_URL, { ignoreSearch: true });
        if (!r || !r.ok) return null;
        return URL.createObjectURL(await r.blob());
    } catch (_) {
        return null;
    }
}
/* ---------- Images (dessinées une fois à l'ouverture, sur l'appareil) ---------- */
const DPR = 2;
const pxCss = v => { const n = parseFloat(String(v || '')); return Number.isFinite(n) ? n : 0; };
function toile(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * DPR);
    c.height = Math.ceil(h * DPR);
    const g = c.getContext('2d');
    g.scale(DPR, DPR);
    return { c, g };
}
const imageDe = ({ c, g }) => g.getImageData(0, 0, c.width, c.height);
function rectArrondi(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
}
/* Boîte étirable (fond + bordure arrondie) pour icon-text-fit : étiquettes des points, terrains, routes, noms de terrains. */
/* marge : espace entre la bordure et le texte, compris dans l'image (v18.31, étiquettes du trafic) : côtés, haut, bas (v18.37). */
function ajouterBoite(id, fond, bordure, epaisseur, rayon, ombre = null, marge = [0, 0]) {
    const m = Math.ceil(Math.max(rayon + epaisseur + 2, Math.ceil(1.5 + epaisseur) + Math.max(...marge)));
    const w = m * 2 + 4, h = m * 2 + 4;
    const t = toile(w, h);
    if (ombre) { t.g.shadowColor = ombre; t.g.shadowBlur = 3; t.g.shadowOffsetY = 1; }
    rectArrondi(t.g, 1.5 + epaisseur / 2, 1.5 + epaisseur / 2, w - 3 - epaisseur, h - 3 - epaisseur, rayon);
    t.g.fillStyle = fond;
    t.g.fill();
    t.g.shadowColor = 'transparent';
    if (epaisseur > 0) { t.g.lineWidth = epaisseur; t.g.strokeStyle = bordure; t.g.stroke(); }
    /* Contenu = tout l'intérieur de la bordure : la boîte entoure le texte comme dans l'app (padding CSS seulement). */
    const c = Math.ceil(1.5 + epaisseur), [mx, mh, mb = mh] = marge;
    map.addImage(id, imageDe(t), {
        pixelRatio: DPR,
        stretchX: [[m * DPR, (w - m) * DPR]],
        stretchY: [[m * DPR, (h - m) * DPR]],
        content: [(c + mx) * DPR, (c + mh) * DPR, (w - c - mx) * DPR, (h - c - mb) * DPR]
    });
}
/* Icônes AER / VOL / PJE (copie du dessin de l'app, src/350 getSiaDotherRadioSprite / getSiaDotherEmojiSprite). */
function dessinerRadio(c, B) {
    const dy = 0.07 * B; /* contenu de 0,07 B à 0,93 B : centré verticalement */
    c.fillStyle = '#000000';
    c.strokeStyle = '#000000';
    /* antenne courte, sortant du haut du boîtier */
    c.lineCap = 'round';
    c.lineWidth = 0.11 * B;
    c.beginPath();
    c.moveTo(0.64 * B, 0.07 * B + dy);
    c.lineTo(0.64 * B, 0.3 * B + dy);
    c.stroke();
    /* boîtier rectangulaire aux coins arrondis */
    const x = 0.08 * B, y = 0.28 * B + dy, w = 0.84 * B, h = 0.58 * B, r = 0.14 * B;
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.fill();
    /* deux manches : cercle blanc et point noir au centre */
    for (const cx of [0.3 * B, 0.7 * B]) {
        const cy = 0.57 * B + dy;
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(cx, cy, 0.155 * B, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = '#000000';
        c.beginPath();
        c.arc(cx, cy, 0.06 * B, 0, Math.PI * 2);
        c.fill();
    }
}
function ajouterIcone(id, symbole, retourne) {
    const r = DONNEES.regles || {};
    const D = Number(r.iconeDisquePx) || 20, B = Number(r.iconeDessinPx) || 14;
    const t = toile(D + 2, D + 2);
    const cx = (D + 2) / 2;
    t.g.beginPath();
    t.g.arc(cx, cx, D / 2, 0, Math.PI * 2);
    t.g.fillStyle = 'rgba(255,255,255,0.85)';
    t.g.fill();
    t.g.lineWidth = 1;
    t.g.strokeStyle = 'rgba(0,0,0,0.35)';
    t.g.stroke();
    if (symbole === 'radiocommande') {
        t.g.save();
        t.g.translate(cx - B / 2, cx - B / 2);
        dessinerRadio(t.g, B);
        t.g.restore();
    } else {
        /* Émoji de l'appareil (Apple Color Emoji sur l'iPad), centré, retourné pour la voltige comme dans l'app. */
        const k = 4, cote = B * k * 3;
        const tmp = document.createElement('canvas');
        tmp.width = cote; tmp.height = cote;
        const gt = tmp.getContext('2d', { willReadFrequently: true });
        gt.font = `${B * k}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        gt.textAlign = 'center';
        gt.textBaseline = 'middle';
        gt.fillStyle = '#000000';
        gt.fillText(symbole, cote / 2, cote / 2);
        const d = gt.getImageData(0, 0, cote, cote).data;
        let x0 = cote, x1 = -1, y0 = cote, y1 = -1;
        for (let y = 0; y < cote; y += 1) for (let x = 0; x < cote; x += 1) if (d[(y * cote + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 >= 0) {
            const w = x1 - x0 + 1, h = y1 - y0 + 1, f = Math.min(1, B * k / w, B * k / h) / k;
            t.g.save();
            t.g.translate(cx, cx);
            if (retourne) t.g.scale(1, -1);
            t.g.drawImage(tmp, x0, y0, w, h, -w * f / 2, -h * f / 2, w * f, h * f);
            t.g.restore();
        }
    }
    map.addImage(id, imageDe(t), { pixelRatio: DPR });
}
/* Terrains (src/190 buildTerrainAirportSymbolHtml) : fond fixe + piste tournée (icon-rotate), même dessin que l'app. */
function ajouterTerrain(id, inverse, taille) {
    const k = taille / 64;
    const bleu = '#3358d4', fond = inverse ? '#ffffff' : bleu, trait = inverse ? bleu : '#ffffff';
    const t = toile(taille, taille);
    t.g.scale(k, k);
    if (!inverse) {
        [[28, 2.5, 8, 10], [28, 51.5, 8, 10], [2.5, 28, 10, 8], [51.5, 28, 10, 8]].forEach(([x, y, w, h]) => {
            rectArrondi(t.g, x, y, w, h, 2.4);
            t.g.fillStyle = fond; t.g.fill();
            t.g.lineWidth = 3; t.g.strokeStyle = trait; t.g.stroke();
        });
    }
    t.g.beginPath(); t.g.arc(32, 32, 20.5, 0, Math.PI * 2);
    t.g.fillStyle = fond; t.g.fill();
    t.g.lineWidth = 4; t.g.strokeStyle = bleu; t.g.stroke();
    if (!inverse) { t.g.beginPath(); t.g.arc(32, 32, 20.5, 0, Math.PI * 2); t.g.lineWidth = 1.6; t.g.globalAlpha = 0.95; t.g.strokeStyle = '#ffffff'; t.g.stroke(); t.g.globalAlpha = 1; }
    map.addImage(id, imageDe(t), { pixelRatio: DPR });
    const p = toile(taille, taille);
    p.g.scale(k, k);
    rectArrondi(p.g, 15, 27.6, 34, 8.8, 4.4);
    p.g.fillStyle = inverse ? bleu : '#ffffff';
    p.g.fill();
    map.addImage(id + '-piste', imageDe(p), { pixelRatio: DPR });
}
/* v18.25 — PÉLIC : même dessin que la carte de l'app, d'après les styles réellement appliqués par l'app (src/450) :
 * disque et bord selon l'état, fond vert si choisi, avion ou X rouge, 4 tailles selon l'échelle. */
function ajouterImagesPelic() {
    const { tailles, etats, avion } = pont.stylePelic();
    tailles.forEach(m => Object.entries(etats).forEach(([etat, s]) => {
        const marge = 6, cote = m.size + 2 * marge, cx = cote / 2;
        const t = toile(cote, cote);
        t.g.shadowColor = s.ombre;
        t.g.shadowBlur = 4 * DPR;
        t.g.shadowOffsetY = DPR;
        t.g.beginPath(); t.g.arc(cx, cx, m.size / 2, 0, Math.PI * 2);
        t.g.fillStyle = s.bord; t.g.fill();
        t.g.shadowColor = 'transparent';
        t.g.beginPath(); t.g.arc(cx, cx, m.size / 2 - m.border, 0, Math.PI * 2);
        t.g.fillStyle = s.fond; t.g.fill();
        t.g.translate(cx, cx);
        if (s.croix) {
            t.g.fillStyle = s.croix;
            [45, -45].forEach(a => { t.g.save(); t.g.rotate(a * Math.PI / 180); rectArrondi(t.g, -m.xLine / 2, -m.xWeight / 2, m.xLine, m.xWeight, Math.min(2, m.xWeight / 2)); t.g.fill(); t.g.restore(); });
        } else {
            t.g.scale(m.aircraft / 24, m.aircraft / 24);
            t.g.translate(-12, -12);
            t.g.fillStyle = s.avion;
            t.g.fill(new Path2D(avion));
        }
        map.addImage('pelic-' + etat + '-' + m.zoom, imageDe(t), { pixelRatio: DPR });
    }));
}
function preparerImages() {
    const S = DONNEES.styles || {};
    const et = S.etiquettes || {};
    const boiteDe = (id, s, defauts) => {
        const v = s || {};
        ajouterBoite(id, v['background-color'] || defauts[0], v['border-top-color'] || defauts[1], pxCss(v['border-top-width']) || defauts[2], pxCss(v['border-top-left-radius']) || defauts[3], defauts[4] || null);
    };
    boiteDe('boite-point', et.point, ['rgba(255,255,255,0.92)', 'rgba(17,24,39,0.65)', 1, 4, 'rgba(0,0,0,0.25)']);
    boiteDe('boite-terrain', et.terrain, ['#e7f2ff', '#0b2f6b', 1, 4, 'rgba(0,0,0,0.25)']);
    const ro = S.routes || {};
    boiteDe('route-A', ro.A, ['#e85d04', '#ffffff', 2, 6, 'rgba(0,0,0,0.58)']);
    boiteDe('route-N', ro.N, ['#d62828', '#ffffff', 2, 6, 'rgba(0,0,0,0.58)']);
    boiteDe('route-D', ro.D, ['#f0c419', '#ffffff', 2, 6, 'rgba(0,0,0,0.58)']);
    const tn = (S.terrainNom || {}).boite || {};
    ajouterBoite('boite-nom-terrain', tn['background-color'] || 'rgba(255,255,255,0.82)', 'transparent', 0, pxCss(tn['border-top-left-radius']) || 4, 'rgba(0,0,0,0.12)');
    const icones = DONNEES.icones || {}, retournees = DONNEES.iconesRetournees || {};
    Object.entries(icones).forEach(([code, symbole]) => ajouterIcone('icone-' + code, symbole, !!retournees[code]));
    ajouterTerrain('terrain-choix', false, 30);
    ajouterTerrain('terrain-ajoute', true, 22);
}

/* ---------- Couches SIA, terrains, pistes (données de l'app, src/452 + préférences de l'utilisateur) ---------- */
const TYPE_PT = ['get', 'g'];
function filtreSia() {
    return ['in', ['get', 'f'], ['literal', PREFS.cles]];
}
function filtreFl115() {
    const lim = Number((DONNEES.regles || {}).fl115Pieds) || 11500;
    return PREFS.fl115 ? ['any', ['!', ['has', 'lf']], ['<', ['get', 'lf'], lim]] : true;
}
function estPelic() {
    return ['any', ['==', TYPE_PT, 'pelic'], ['all', ['==', TYPE_PT, 'autre'], ['in', ['get', 'oaci'], ['literal', PREFS.pelicAjoutes]]]];
}
function tailleNoms() {
    const z = (DONNEES.styles || {}).zoneNoms || {};
    const t = (v, d) => pxCss(v) || d;
    const lot = s => ({ nom: t(s && s.nom && s.nom['font-size'], 11), fr: t(s && s.frequence && s.frequence['font-size'], 12), alt: t(s && s.altitude && s.altitude['font-size'], 10) });
    return { loin: lot(z.loin), pres: lot(z.pres), sivLoin: lot(z.sivLoin), sivPres: lot(z.sivPres), couleur: (z.loin && z.loin.nom && z.loin.nom.color) || '#000000' };
}
function texteNomsZones(pres) {
    const T = tailleNoms();
    const a = pres ? T.pres : T.loin, s = pres ? T.sivPres : T.sivLoin;
    const echelle = (cle) => ['case', ['has', 'siv'], s[cle] / s.nom, a[cle] / a.nom];
    return ['format',
        ['get', 'n1'], {},
        ['case', ['has', 'n2'], ['concat', '\n', ['get', 'n2']], ''], { 'font-scale': echelle('fr') },
        ['case', ['has', 'n3'], ['concat', '\n', ['get', 'n3']], ''], { 'font-scale': echelle('alt') }
    ];
}
function tailleNomsZones(pres) {
    const T = tailleNoms();
    return ['case', ['has', 'siv'], (pres ? T.sivPres : T.sivLoin).nom, (pres ? T.pres : T.loin).nom];
}

function construireCouches(couches, sources) {
    const R = DONNEES.regles || {};
    const zl = v => Math.max(0, Number(v) - 1);
    /* Leaflet -> MapLibre : même dalle de 256 px = un zoom de moins. */
    const contourZoom = zl(R.contourZoomLeaflet || 9);
    const pistesZoom = zl(R.pistesZoomLeaflet || 12);
    const ajoutesZoom = zl(R.terrainsAjoutesZoomLeaflet || 7);

    couchesTraces(couches, sources, ['htCligne']);

    /* Pistes (z390, sous les routes). */
    couches.push({ id: 'pistes-blanc', type: 'line', source: 'points', minzoom: pistesZoom, filter: ['==', TYPE_PT, 'piste'], layout: { 'line-cap': 'butt', 'line-join': 'miter' }, paint: { 'line-color': '#ffffff', 'line-width': 5, 'line-opacity': 0.96 } });
    couches.push({ id: 'pistes-noir', type: 'line', source: 'points', minzoom: pistesZoom, filter: ['==', TYPE_PT, 'piste'], layout: { 'line-cap': 'butt', 'line-join': 'miter' }, paint: { 'line-color': '#111111', 'line-width': 2.4, 'line-opacity': 1 } });

    couchesTraits(couches, sources);

    /* Calque Routier (z405 / 410 / 415) : mêmes couleurs, épaisseurs et seuils que src/120. */
    sources.routes = { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, maxzoom: 12, tolerance: 0.375, buffer: 64 };
    const largeur = (c, fort) => {
        if (c === 'A') return ['step', ['zoom'], fort ? 5.5 : 3.9, 11, fort ? 6.3 : 4.6];
        if (c === 'N') return ['step', ['zoom'], fort ? 4.9 : 3.3, 11, fort ? 5.6 : 4.0];
        return ['step', ['zoom'], fort ? 4.2 : 2.5, 12, fort ? 4.8 : 3.0];
    };
    const classes = [['A', ['==', ['get', 'c'], 'A'], '#e85d04', 10], ['N', ['in', ['get', 'c'], ['literal', ['N', 'T']]], '#d62828', 11], ['D', ['in', ['get', 'c'], ['literal', ['D', 'M']]], '#f0a202', 11]];
    classes.forEach(([c, f, couleur, zmin]) => couches.push({ id: 'routes-bord-' + c, type: 'line', source: 'routes', minzoom: zmin, filter: f, layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': '#ffffff', 'line-width': largeur(c, true), 'line-opacity': 0.32 } }));
    classes.forEach(([c, f, couleur, zmin]) => couches.push({ id: 'routes-' + c, type: 'line', source: 'routes', minzoom: zmin, filter: f, layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' }, paint: { 'line-color': couleur, 'line-width': largeur(c, false), 'line-opacity': 0.78 } }));
    const ro = (DONNEES.styles || {}).routes || {};
    const couleurTexte = (s, d) => (s && s.color) || d;
    couches.push({
        id: 'routes-numeros', type: 'symbol', source: 'routes', minzoom: 10,
        filter: ['any', ['==', ['get', 'c'], 'A'], ['>=', ['zoom'], 11]],
        layout: {
            visibility: 'none',
            'symbol-placement': 'line',
            'symbol-spacing': ['step', ['zoom'], 240, 11, 280, 12, 300],
            'text-field': ['get', 'ref'],
            'text-font': POLICE_ROUTES,
            'text-size': pxCss(ro.A && ro.A['font-size']) || 13,
            'text-rotation-alignment': 'viewport',
            'icon-rotation-alignment': 'viewport',
            'icon-image': ['match', ['get', 'c'], 'A', 'route-A', ['N', 'T'], 'route-N', 'route-D'],
            'icon-text-fit': 'both',
            'icon-text-fit-padding': [1, 5, 1, 5],
            'text-max-width': 40,
            'text-padding': 3,
            'text-max-angle': 180
        },
        paint: { 'text-color': ['match', ['get', 'c'], 'A', couleurTexte(ro.A, '#ffffff'), ['N', 'T'], couleurTexte(ro.N, '#ffffff'), couleurTexte(ro.D, '#17212b')] }
    });

    couchesMeteo(couches, sources);

    /* Noms des communes (z420) : posés après les routes, avant les zones (z440). */
    if (SOURCES.noms) {
        sources.noms = { type: 'raster', tiles: ['npfidb://noms/{z}/{x}/{y}'], tileSize: 256, minzoom: NOMS_ZOOM_MIN, maxzoom: NOMS_ZOOM_MAX, scheme: 'xyz' };
        couches.push({ id: 'noms', type: 'raster', source: 'noms', minzoom: NOMS_ZOOM_MIN - 1, maxzoom: nomsMasques ? 9.5 : 24, paint: { 'raster-fade-duration': 0 } });
    }

    /* Zones SIA (z440) : voiles P / D, bordures intérieures, contours, noms. */
    if (PREFS.zones && PREFS.cles.length) {
        sources.zones = { type: 'geojson', data: ZONES_URL, filter: ['all', filtreSia(), filtreFl115()], maxzoom: 12, tolerance: 0.375, buffer: 128 };
        couches.push({ id: 'zones-voiles', type: 'fill', source: 'zones', filter: ['has', 'v'], layout: { visibility: 'none' }, paint: { 'fill-color': ['get', 'c'], 'fill-opacity': ['get', 'v'], 'fill-antialias': false } });
        const bd = R.bordure || { decalagePx: 7, largeurPx: 12, opacite: 0.22 };
        couches.push({ id: 'zones-bordures', type: 'line', source: 'zones', filter: ['all', ['has', 'bd'], ['!=', ['geometry-type'], 'Point']], layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': bd.largeurPx, 'line-offset': bd.decalagePx, 'line-opacity': bd.opacite } });
        /* Contours : une seule couche ; pointillés propres à chaque zone (en pixels dans l'app, en largeurs de trait ici). */
        const motifs = { '7 5': 2.2, '9 6': 2.2, '6 5': 2.2, '5 4': 2.2, '0.1 7': 3.4 };
        const tirets = ['match', ['get', 'd']];
        Object.entries(motifs).forEach(([m, w]) => tirets.push(m, ['literal', m.split(' ').map(Number).map(v => Math.max(0.01, v / w))]));
        tirets.push(['literal', [1, 0]]);
        couches.push({ id: 'zones-contours', type: 'line', source: 'zones', minzoom: contourZoom, filter: ['!=', ['geometry-type'], 'Point'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'], 'line-dasharray': tirets } });
        couches.push({ id: 'zones-ponctuelles', type: 'circle', source: 'zones', minzoom: contourZoom, filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'nom']]], paint: { 'circle-radius': 5, 'circle-color': ['get', 'c'], 'circle-opacity': 0, 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': ['get', 'w'], 'circle-stroke-opacity': ['get', 'o'] } });
        const T = tailleNoms();
        /* Noms : points d'ancrage préparés sur le PC (angle de la limite, côté intérieur) ; texte tourné une fois pour toutes,
         * décalé vers l'intérieur de la zone ; collisions entre noms comme dans l'app (un nom qui chevauche est caché). */
        couches.push({
            id: 'zones-noms', type: 'symbol', source: 'zones',
            filter: ['has', 'nom'],
            layout: {
                visibility: 'none',
                'symbol-sort-key': ['get', 'pr'],
                'text-field': texteNomsZones(false),
                'text-font': POLICE_TEXTE,
                'text-size': tailleNomsZones(false),
                'text-rotate': ['get', 'a'],
                'text-rotation-alignment': 'map',
                'text-anchor': ['case', ['==', ['get', 'sd'], 1], 'top', 'bottom'],
                'text-offset': ['case', ['==', ['get', 'sd'], 1], ['literal', [0, 1.25]], ['literal', [0, -1.25]]],
                'text-padding': 6,
                'text-line-height': 1.15,
                'text-max-width': 60
            },
            paint: { 'text-color': T.couleur }
        });
    }

    if (PREFS.invisibles) {
        /* Seules restent, transparentes, les zones ponctuelles : la carte NG les cherche à l'écran au moment d'un appui. */
        for (let i = couches.length - 1; i >= 0; i -= 1) if (/^zones-/.test(couches[i].id) && couches[i].id !== 'zones-ponctuelles') couches.splice(i, 1);
        const p = couches.find(c => c.id === 'zones-ponctuelles');
        if (p) { p.paint['circle-opacity'] = 0; p.paint['circle-stroke-opacity'] = 0; }
    }
    couchesTraces(couches, sources, ['rtbaAVenir', 'rtbaActif']);

    /* Points SIA (z550 / 555) et étiquettes (z650), terrains de l'app (z600). */
    const filtrePoints = ['case',
        ['==', TYPE_PT, 'vrp'], ['all', filtreSia(), PREFS.vrp],
        ['==', TYPE_PT, 'icone'], ['all', filtreSia(), filtreFl115(), PREFS.zones && !PREFS.invisibles],
        ['in', TYPE_PT, ['literal', ['terrain', 'point']]], filtreSia(),
        true];
    sources.points = { type: 'geojson', data: POINTS_URL, filter: filtrePoints, maxzoom: 12, buffer: 64 };
    const icones = Object.keys(DONNEES.icones || {});
    couchesRougeWp(couches, sources);
    couches.push({ id: 'sia-icones', type: 'symbol', source: 'points', filter: ['==', TYPE_PT, 'icone'], layout: { visibility: 'none', 'icon-image': ['concat', 'icone-', ['get', 'ic']], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    void icones;
    const cercle = (id, genre) => ({ id, type: 'circle', source: 'points', filter: ['==', TYPE_PT, genre], layout: genre === 'point' ? { visibility: 'none' } : {}, paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'fc'], 'circle-opacity': ['get', 'fo'], 'circle-stroke-color': ['get', 'sc'], 'circle-stroke-width': ['get', 'sw'] } });
    couches.push(cercle('sia-terrains', 'terrain'));
    couches.push(cercle('sia-points', 'point'));
    const vrp = ((DONNEES.styles || {}).vrp || {}).rond || {};
    const bordVrp = pxCss(vrp['border-top-width']) || 2;
    couches.push({ id: 'sia-vrp', type: 'circle', source: 'points', filter: ['==', TYPE_PT, 'vrp'], layout: { visibility: 'none' }, paint: { 'circle-radius': ['-', ['/', ['get', 'dia'], 2], bordVrp], 'circle-color': ['get', 'fc'], 'circle-stroke-color': vrp['border-top-color'] || '#000000', 'circle-stroke-width': bordVrp } });
    couches.push({ id: 'sia-vrp-texte', type: 'symbol', source: 'points', filter: ['==', TYPE_PT, 'vrp'], layout: { visibility: 'none', 'text-field': ['get', 'e'], 'text-font': POLICE_TEXTE, 'text-size': ['get', 'ts'], 'text-letter-spacing': ['/', -0.3, ['get', 'ts']], 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': ['get', 'tc'] } });

    /* Terrains de l'app (z600) : noms + fréquences (2 NM), terrains ajoutés, terrains PÉLIC possibles, PÉLIC. */
    const tn = (DONNEES.styles || {}).terrainNom || {};
    const tailleNom = pxCss(tn.nom && tn.nom['font-size']) || 14, tailleFq = pxCss(tn.frequence && tn.frequence['font-size']) || 18;
    couches.push({
        id: 'terrains-noms', type: 'symbol', source: 'points', filter: ['all', ['has', 'nm'], ['!', estPelic()]],
        layout: {
            visibility: 'none',
            'text-field': ['format', ['get', 'nm'], {}, ['case', ['has', 'fq'], ['concat', '\n', ['get', 'fq']], ''], { 'font-scale': tailleFq / tailleNom, 'text-color': (tn.frequence && tn.frequence.color) || '#0b4f8a' }],
            'text-font': POLICE_TEXTE,
            'text-size': tailleNom,
            'text-anchor': 'left',
            'text-justify': 'center',
            'text-offset': [(13 + 4) / tailleNom, 0],
            'text-line-height': 1.08,
            'text-max-width': 60,
            'icon-image': 'boite-nom-terrain',
            'icon-text-fit': 'both',
            'icon-text-fit-padding': [2, 4, 2, 4],
            'text-allow-overlap': true,
            'text-ignore-placement': true,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true
        },
        paint: { 'text-color': (tn.boite && tn.boite.color) || '#111827' }
    });
    const icone = (id, filtre, image, zmin, avecPiste) => {
        couches.push({ id, type: 'symbol', source: 'points', minzoom: zmin, filter: filtre, layout: { 'icon-image': image, 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
        if (avecPiste) couches.push({ id: id + '-piste', type: 'symbol', source: 'points', minzoom: zmin, filter: filtre, layout: { 'icon-image': image + '-piste', 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'viewport', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    };
    icone('terrains-ajoutes', ['==', TYPE_PT, 'ajoute'], 'terrain-ajoute', ajoutesZoom, true);
    icone('terrains-choix', ['all', ['==', TYPE_PT, 'autre'], ['!', ['in', ['get', 'oaci'], ['literal', PREFS.pelicAjoutes]]]], 'terrain-choix', 0, true);
    couchesPelic(couches, sources);

    /* Étiquettes des terrains SIA et des points (z650, au-dessus des marqueurs). */
    const et = (DONNEES.styles || {}).etiquettes || {};
    const etiquette = (id, genre, boite, s, zmin) => {
        const taille = pxCss(s && s['font-size']) || 10;
        couches.push({
            id, type: 'symbol', source: 'points', minzoom: zmin, filter: ['all', ['==', TYPE_PT, genre], ['!=', ['get', 'e'], '']],
            layout: {
                visibility: genre === 'point' ? 'none' : 'visible',
                'text-field': ['get', 'e'], 'text-font': POLICE_TEXTE, 'text-size': taille,
                'text-anchor': 'left', 'text-offset': [(5 + 2 + 6) / taille, 0], 'text-max-width': 40,
                'icon-image': boite, 'icon-text-fit': 'both', 'icon-text-fit-padding': [3, 6, 2, 6],
                'text-allow-overlap': true, 'text-ignore-placement': true, 'icon-allow-overlap': true, 'icon-ignore-placement': true
            },
            paint: { 'text-color': (s && s.color) || '#172033' }
        });
    };
    etiquette('sia-terrains-noms', 'terrain', 'boite-terrain', et.terrain, 7);
    etiquette('sia-points-noms', 'point', 'boite-point', et.point, 7);
}

/* Règles selon l'échelle (comme l'app : appliquées à la fin d'un zoom et à l'ouverture). */
function majSelonEchelle(force = false) {
    if (!map || !DONNEES) return;
    const nm = echelleCourante();
    const R = DONNEES.regles || {};
    const voir = (id, oui) => { try { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', oui ? 'visible' : 'none'); } catch (_) {} };
    const cle = nm + '|' + ETAT.ht + '|' + ETAT.routes;
    if (!force && cle === ETAT.echelle) return;
    ETAT.echelle = cle;
    const pres = nm <= 5.000001;
    /* HT : masquées à 50 NM et plus (src/110). */
    BANDES_HT.forEach(x => voir('ht-' + x.b, ETAT.ht && nm < HT_MASQUEES_NM - 0.000001));
    ['routes-bord-A', 'routes-bord-N', 'routes-bord-D', 'routes-A', 'routes-N', 'routes-D', 'routes-numeros'].forEach(id => voir(id, ETAT.routes));
    voir('zones-voiles', nm >= (Number(R.voileEchelleMinNm) || 5) - 1e-6);
    const decorations = nm < (Number(R.decorationsEchelleMaxNm) || 10);
    voir('zones-bordures', decorations);
    /* Noms des zones : moins de 10 NM ; avec HT + Routes allumées, 5 NM et moins seulement (src/350 v17.58). */
    const lourd = PREFS.zones && ETAT.routes && ETAT.ht;
    voir('zones-noms', decorations && (!lourd || pres));
    try {
        if (map.getLayer('zones-noms')) {
            map.setLayoutProperty('zones-noms', 'text-field', texteNomsZones(pres));
            map.setLayoutProperty('zones-noms', 'text-size', tailleNomsZones(pres));
        }
    } catch (_) {}
    const points = nm <= (Number(R.pointsEchelleMaxNm) || 5) + 1e-6;
    ['sia-points', 'sia-points-noms', 'sia-vrp', 'sia-vrp-texte'].forEach(id => voir(id, points));
    voir('sia-icones', nm <= (Number(R.iconesEchelleMaxNm) || 5) + 1e-6);
    voir('terrains-noms', nm <= (Number(R.nomsTerrainsEchelleMaxNm) || 2) + 1e-6);
}

/* ---------- Calque Routier : lecture seule dans un fil de calcul à part (carte-gpu-routes.js) ---------- */
let filRoutes = null;
const ROUTES = { tier: 0, boite: null, demande: 0, enCours: false, url: null, attente: false };
function partiesRoutes() {
    const d = lireJson(ROUTES_DESCRIPTION_CLE, null);
    return d && Array.isArray(d.parts) ? d.parts.filter(p => p && typeof p.key === 'string').map(p => ({ key: p.key, bbox: Array.isArray(p.bbox) && p.bbox.length === 4 ? p.bbox.map(Number) : null })) : [];
}
function niveauRoutes() {
    /* src/120 getRoadOverlayZoomTier : Leaflet 12 et plus = toutes les routes, 11 = autoroutes ; MapLibre = Leaflet - 1. */
    const z = map.getZoom();
    if (z >= 11) return 2;
    if (z >= 10) return 1;
    return 0;
}
function majRoutes() {
    if (!map || !ETAT.routes) return;
    const tier = niveauRoutes();
    if (!tier) return;
    const b = map.getBounds();
    const vue = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    const contient = ROUTES.boite && ROUTES.tier === tier && ROUTES.boite[0] <= vue[0] && ROUTES.boite[1] <= vue[1] && ROUTES.boite[2] >= vue[2] && ROUTES.boite[3] >= vue[3];
    if (contient) return;
    if (ROUTES.enCours) { ROUTES.attente = true; return; }
    const parties = partiesRoutes();
    if (!parties.length) {
        if (!majRoutes.prevenu) { majRoutes.prevenu = true; afficherMessage('Calque Routier absent : importe-le dans Gestion des Cartes.'); }
        return;
    }
    if (!filRoutes) {
        try {
            filRoutes = new Worker(new URL('carte-gpu-routes.js?appv=' + APPV, location.href).href);
        } catch (e) {
            noterErreur('fil des routes : ' + (e && e.message || e));
            return;
        }
        filRoutes.onmessage = garde(ev => recevoirRoutes(ev.data || {}));
        filRoutes.onerror = e => { journal.routes.erreurs += 1; noterErreur('fil des routes : ' + (e && e.message || 'erreur')); ROUTES.enCours = false; };
    }
    const dx = (vue[2] - vue[0]) * 0.5, dy = (vue[3] - vue[1]) * 0.5;
    const boite = [vue[0] - dx, vue[1] - dy, vue[2] + dx, vue[3] + dy];
    ROUTES.enCours = true;
    ROUTES.demande += 1;
    journal.routes.demandes += 1;
    filRoutes.postMessage({ id: ROUTES.demande, tier, boite, parties });
}
function recevoirRoutes(m) {
    ROUTES.enCours = false;
    if (!m.ok) {
        journal.routes.erreurs += 1;
        noterErreur('routes : ' + (m.erreur || 'lecture impossible'));
    } else if (map && map.getSource('routes')) {
        const url = URL.createObjectURL(new Blob([m.octets], { type: 'application/json' }));
        const ancienne = ROUTES.url;
        ROUTES.url = url;
        ROUTES.tier = m.tier;
        ROUTES.boite = m.boite;
        mesurer('routes données à la carte (' + m.entites + ')', () => map.getSource('routes').setData(url));
        activites.push({ nom: 'nouvelles routes (' + m.entites + ', ' + Math.round(m.octets.byteLength / 1024) + ' Ko)', t0: performance.now(), t1: performance.now() });
        if (ancienne) setTimeout(() => URL.revokeObjectURL(ancienne), 5000);
        journal.routes.chargees += 1;
        journal.routes.entites = m.entites;
        journal.routes.source = m.source;
        journal.routes.dureesMs.push(m.ms);
        if (journal.routes.dureesMs.length > 200) journal.routes.dureesMs.shift();
        journal.routes.derniere = new Date().toLocaleTimeString('fr-FR') + ' : ' + m.entites + ' routes (' + (m.tier >= 2 ? 'A N D M T' : 'autoroutes') + '), ' + Math.round(m.octets.byteLength / 1024) + ' Ko, ' + m.ms + ' ms dans le fil à part';
    }
    if (ROUTES.attente) { ROUTES.attente = false; majRoutes(); }
}

/* ---------- Couches affichées (ligne « couches : » du DIAG) : états + décomptes dans la vue (±25 %) ---------- */
function texteCouches() {
    if (!map || !DONNEES) return '—';
    const nm = echelleCourante();
    const visible = id => { try { return !!map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none' && map.getZoom() >= (map.getLayer(id).minzoom || 0); } catch (_) { return false; } };
    const parties = ['fond'];
    if (SOURCES.noms && map.getZoom() >= NOMS_ZOOM_MIN - 1 && !(nomsMasques && map.getZoom() >= 9.5)) parties.push('noms');
    if (htUrl && BANDES_HT.some(x => visible('ht-' + x.b))) parties.push('HT');
    if (ETAT.routes && niveauRoutes() > 0 && journal.routes.chargees) parties.push('Routes (' + (niveauRoutes() >= 2 ? 'A N D M T' : 'autoroutes') + ')');
    const b = map.getBounds();
    const w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth();
    const dx = (e - w) * 0.25, dy = (n - s) * 0.25;
    const boite = [w - dx, s - dy, e + dx, n + dy];
    const cles = new Set(PREFS.cles);
    const lim = Number((DONNEES.regles || {}).fl115Pieds) || 11500;
    if (map.getSource('zones')) {
        let zones = 0;
        for (const [bb, f, lf] of DONNEES.index || []) {
            if (!cles.has(f)) continue;
            if (PREFS.fl115 && Number.isFinite(lf) && lf >= lim) continue;
            if (bb && (bb[2] < boite[0] || bb[0] > boite[2] || bb[3] < boite[1] || bb[1] > boite[3])) continue;
            zones += 1;
        }
        const details = [];
        if (visible('zones-contours')) details.push('contours');
        if (visible('zones-voiles')) details.push('voiles P/D');
        if (visible('zones-bordures')) details.push('bordures');
        if (visible('zones-noms')) details.push('noms');
        if (zones) parties.push('zones SIA ' + zones + ' dans la vue' + (details.length ? ' (' + details.join(', ') + ')' : ''));
    }
    const compte = { vrp: 0, point: 0, terrain: 0, icone: 0, pelic: 0, autre: 0, ajoute: 0 };
    const pelic = new Set(PREFS.pelicAjoutes);
    const dedans = (lo, la) => lo >= boite[0] && lo <= boite[2] && la >= boite[1] && la <= boite[3];
    for (const [lo, la, g, f] of DONNEES.indexPoints || []) {
        if (!dedans(lo, la)) continue;
        if (g === 'vrp' || g === 'point' || g === 'terrain' || g === 'icone') { if (!cles.has(f)) continue; if (g === 'vrp' && !PREFS.vrp) continue; if (g === 'icone' && !PREFS.zones) continue; }
        if (g === 'autre' && pelic.has(f)) compte.pelic += 1;
        else if (compte[g] !== undefined) compte[g] += 1;
    }
    if (visible('sia-vrp') || visible('sia-points')) { const v = compte.vrp + compte.point; if (v) parties.push('VFR / points ' + v); }
    if (compte.terrain) parties.push('terrains SIA ' + compte.terrain);
    if (visible('sia-icones') && compte.icone) parties.push('icônes AER/VOL/PJE ' + compte.icone);
    const terrains = compte.autre + (map.getZoom() >= ((DONNEES.regles || {}).terrainsAjoutesZoomLeaflet || 7) - 1 ? compte.ajoute : 0);
    if (terrains) parties.push('terrains ' + terrains);
    const pelics = FEU.pelic.features.filter(f => dedans(f.geometry.coordinates[0], f.geometry.coordinates[1])).length;
    if (pelics) parties.push('PÉLIC ' + pelics);
    if (FEU.html.length) parties.push('feu et ' + Math.round(FEU.traits.features.length / 2) + ' traits');
    if (FEU.rouge.features.length) parties.push('ligne rouge');
    if (visible('terrains-noms')) parties.push('noms des terrains');
    if (visible('pistes-noir')) parties.push('pistes');
    if (SOURCES.app) parties[0] = 'fond ' + pont.fond().nom;
    const x = pont.texteCalques();
    if (x) parties.push(x);
    void nm;
    return parties.join(' + ');
}

/* ---------- Avion et vecteur vitesse : positions, icône et tracé fournis par l'app (mêmes que la carte de l'app) ---------- */
const VIDE = { type: 'FeatureCollection', features: [] };
let vecteurCourant = VIDE;
/* v18.31 — trafic : une source par type, mise à jour d'un bloc ; symbole, vecteur, trait et boîte sont des images partagées (src/451), les textes
 * sont écrits par la carte. Ordre de la carte de l'app : équipe, Moyens Nationaux, zones drone, SafeSky ; l'avion du pilote (élément HTML) et son
 * vecteur restent au-dessus de tout. */
const POLICE_TRAFIC = ['npf black', 'Helvetica Neue', 'Arial', 'sans-serif'];
const OPACITE = ['coalesce', ['get', 'op'], 1];
const TOUJOURS = { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'text-allow-overlap': true, 'text-ignore-placement': true, 'symbol-sort-key': ['get', 'k'] };
function couchesAvions(couches, sources, id) {
    const source = 'x-' + id, icone = (nom, champ, angle, plus = {}) => couches.push({ id: source + nom, type: 'symbol', source, filter: ['has', champ], layout: { ...TOUJOURS, 'icon-image': ['get', champ], 'icon-rotate': ['get', angle], ...plus } });
    sources[source] = { type: 'geojson', data: TRACES[id], maxzoom: 12, buffer: 64 };
    if (id === 'equipe') couches.push({ id: source + '-rond', type: 'circle', source, paint: { 'circle-radius': 7, 'circle-color': ['get', 'f'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-opacity': OPACITE, 'circle-stroke-opacity': OPACITE } });
    else {
        couches.push({ id: source + '-alerte-bord', type: 'circle', source, filter: ['has', 'al'], paint: { 'circle-radius': 23, 'circle-color': 'rgba(220,38,38,.12)', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 8 } });
        couches.push({ id: source + '-alerte', type: 'circle', source, filter: ['has', 'al'], paint: { 'circle-radius': 25, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#dc2626', 'circle-stroke-width': 4 } });
        const bas = { 'icon-anchor': 'bottom', 'icon-offset': [0, 8] };
        if (id === 'trafic') icone('-vecteur', 'v', 'vr', bas);
        icone('-lien', 't', 'ta', bas);
    }
    const lignes = [['get', 'l1'], { 'font-scale': ['get', 'k1'] }, ['get', 'l2'], { 'font-scale': ['get', 'k2'] }];
    couches.push({
        id: source + '-etiquette', type: 'symbol', source, filter: ['has', 'b'],
        layout: {
            ...TOUJOURS, 'icon-image': ['get', 'b'], 'icon-text-fit': 'both', 'text-font': POLICE_TRAFIC, 'text-size': 12.5, 'text-anchor': ['get', 'a'], 'text-offset': ['get', 'o'], 'text-line-height': 1.05, 'text-max-width': 60, 'text-justify': 'center',
            'text-field': ['case', ['has', 'tt'], ['format', ...lignes, ['image', ['get', 'tt']], {}], ['format', ...lignes]]
        },
        paint: { 'text-color': ['get', 'c'], 'text-opacity': OPACITE, 'icon-opacity': OPACITE }
    });
    if (id !== 'equipe') icone('', 'i', 'r');
}
/* Cercle rouge « moins de 4 NM » et symboles clignotants : seules des opacités et des rayons changent, sans refaire la source. */
export function battreAlerte(opacite, taille) {
    ['x-moyens-alerte', 'x-trafic-alerte'].forEach(id => {
        if (!map || !map.getLayer(id)) return;
        [[id, 25], [id + '-bord', 23]].forEach(([c, r]) => {
            map.setPaintProperty(c, 'circle-radius', r * taille);
            ['circle-opacity', 'circle-stroke-opacity'].forEach(p => map.setPaintProperty(c, p, opacite * (p === 'circle-stroke-opacity' && c !== id ? 0.8 : 1)));
        });
    });
}
let clignoteA = 1;
export function battreSymboles(k) {
    if (clignoteA === k || !map || !map.getLayer('x-trafic')) return;
    clignoteA = k;
    map.setPaintProperty('x-trafic', 'icon-opacity', ['case', ['has', 'bl'], k, 1]);
}
/* Images du trafic : dessinées à la première demande, gardées tant qu'elles servent ; au-delà de 160, celles qui ne servent plus partent. */
const imagesTrafic = new Map();       // nom -> octets
const IMAGES_TRAFIC_MAX = 160, CALQUES_AVIONS = ['trafic', 'moyens', 'equipe'], CHAMPS_IMAGES = ['i', 'v', 't', 'b', 'tt'];
function fournirImagesTrafic(id) {
    TRACES[id].features.forEach(f => CHAMPS_IMAGES.forEach(p => { const nom = f.properties[p]; if (nom && !imagesTrafic.has(nom)) fournirImage(nom); }));
}
function rangerImagesTrafic() {
    if (imagesTrafic.size <= IMAGES_TRAFIC_MAX) return;
    const utiles = new Set();
    CALQUES_AVIONS.forEach(id => TRACES[id].features.forEach(f => CHAMPS_IMAGES.forEach(p => { if (f.properties[p]) utiles.add(f.properties[p]); })));
    imagesTrafic.forEach((o, nom) => { if (!utiles.has(nom)) { if (map.hasImage(nom)) map.removeImage(nom); imagesTrafic.delete(nom); } });
}
function fournirImage(nom) {
    if (map.hasImage(nom)) return;
    if (/^tb\|/.test(nom)) {
        const [, fond, bord, ep, rayon, px, haut, bas] = nom.split('|');
        ajouterBoite(nom, fond, bord, Number(ep), Number(rayon), 'rgba(15,23,42,.28)', [Number(px), Number(haut), Number(bas)]);
        imagesTrafic.set(nom, 4096);
        return;
    }
    const image = pont.image(nom, DPR);
    map.addImage(nom, image, { pixelRatio: DPR });
    if (!/^vent-/.test(nom)) imagesTrafic.set(nom, image.width * image.height * 4);
}
/* v18.31 — ce qui est dessiné sous ce point, dans ces couches (zones drone). */
export function sous(x, y, couches) { return map ? map.queryRenderedFeatures([x, y], { layers: couches.filter(c => map.getLayer(c)) }).map(f => f.properties) : []; }

function couchesVecteur(couches, sources) {
    ['equipe', 'moyens'].forEach(id => couchesAvions(couches, sources, id));
    couchesTraces(couches, sources, ['drones']);
    couchesAvions(couches, sources, 'trafic');
    sources.vecteur = { type: 'geojson', data: vecteurCourant, tolerance: 0, buffer: 64 };
    const ligne = (id, couleur, w, o) => ({ id, type: 'line', source: 'vecteur', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': couleur, 'line-width': w, 'line-opacity': o, 'line-dasharray': [12 / w, 7 / w] } });
    couches.push(ligne('vecteur-bord', '#111827', 9, 0.82));
    couches.push(ligne('vecteur', '#ffea00', 5, 1));
    couches.push({ id: 'vecteur-reperes', type: 'circle', source: 'vecteur', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#ffea00', 'circle-stroke-color': '#111827', 'circle-stroke-width': 4 } });
    couches.push({ id: 'vecteur-minutes', type: 'symbol', source: 'vecteur', filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': ['get', 't'], 'text-font': POLICE_TEXTE, 'text-size': 17, 'text-anchor': 'left', 'text-offset': [8 / 17, 0], 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': '#ffea00', 'text-halo-color': '#111827', 'text-halo-width': 2 } });
}
function majVecteur(v) {
    vecteurCourant = !v ? VIDE : {
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: v.ligne } },
            ...v.reperes.map(r => ({ type: 'Feature', properties: { t: r.texte }, geometry: { type: 'Point', coordinates: r.lngLat } }))
        ]
    };
    const s = map && map.getSource('vecteur');
    if (s) s.setData(vecteurCourant);
}
/* ---------- v18.25 — Feu, PÉLIC, traits PÉLIC -> feu, ligne rouge, Feu -> BASE : fournis par l'app (src/450) ---------- */
const FEU = { pelic: VIDE, traits: VIDE, rouge: VIDE, formes: VIDE, wp: VIDE, eau: VIDE, selection: VIDE, html: [] };
const TRAIT_BORD = ['==', ['get', 'r'], 'bord'];
/* Pointillés de l'app : « 5, 10 » en pixels ; MapLibre : en largeurs de trait (bord blanc 9 px, trait 5 px). */
const ligneFeu = (id, source, filtre, w, tirets) => ({
    id, type: 'line', source, filter: filtre,
    layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'k'] },
    paint: { 'line-color': ['get', 'c'], 'line-width': w, 'line-opacity': ['get', 'o'], ...(tirets ? { 'line-dasharray': [5 / tirets, 10 / tirets] } : {}) }
});
/* Niveau des traits de la carte de l'app (z400) : au-dessus des pistes, sous les routes et les zones. */
function couchesTraits(couches, sources) {
    const o = { type: 'geojson', tolerance: 0, buffer: 64 };
    sources.traits = { ...o, data: FEU.traits };
    sources.rouge = { ...o, data: FEU.rouge };
    const plein = ['!', ['has', 'd']], apercu = ['has', 'a'], pt = ['==', ['geometry-type'], 'Point'];
    couchesTraces(couches, sources, ['departements', 'communes']);
    coucheContours(couches, sources);
    /* v18.27 — circuits GAAR et point d'une adresse. Bord posé à cheval sur le rayon, comme dans la carte de l'app. */
    sources.formes = { ...o, data: FEU.formes };
    couches.push(ligneFeu('formes-traits', 'formes', ['!', pt], ['get', 'w'], 0));
    couches.push({ id: 'formes-points', type: 'circle', source: 'formes', filter: pt, layout: { 'circle-sort-key': ['get', 'k'] }, paint: { 'circle-radius': ['-', ['get', 'r'], ['/', ['get', 'w'], 2]], 'circle-color': ['get', 'fc'], 'circle-opacity': ['get', 'fo'], 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': ['get', 'w'], 'circle-stroke-opacity': ['get', 'o'] } });
    couches.push(ligneFeu('traits-pelic', 'traits', plein, ['get', 'w'], 0));
    couches.push(ligneFeu('trait-base-bord', 'traits', ['all', ['!', plein], TRAIT_BORD], ['get', 'w'], 9));
    couches.push(ligneFeu('trait-base', 'traits', ['all', ['!', plein], ['!', apercu], ['!', TRAIT_BORD]], ['get', 'w'], 5));
    const a = ligneFeu('trait-apercu', 'traits', apercu, ['get', 'w'], 4);
    a.paint['line-dasharray'] = [1.5, 1.5];       // « 6 6 » pour un trait de 4 px
    couches.push(a);
    couches.push(ligneFeu('rouge-bord', 'rouge', ['all', ['!', ['has', 'wp']], TRAIT_BORD], ['get', 'w'], 9));
    couches.push(ligneFeu('rouge', 'rouge', ['all', ['!', ['has', 'wp']], ['!', TRAIT_BORD]], ['get', 'w'], 5));
}
/* Ligne rouge vers un WP : même niveau que dans l'app (z549), au-dessus des zones. */
function couchesRougeWp(couches, sources) {
    /* v18.26 — zone SIA choisie, route WP (traits, cercle de 1 NM), plans d'eau : styles donnés par l'app. */
    sources.selection = { type: 'geojson', data: FEU.selection };
    sources.wp = { type: 'geojson', tolerance: 0, buffer: 64, data: FEU.wp };
    sources.eau = { type: 'geojson', data: FEU.eau };
    const point = ['==', ['geometry-type'], 'Point'];
    couches.push({ id: 'selection-fond', type: 'fill', source: 'selection', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'c'], 'fill-opacity': ['get', 'fo'], 'fill-antialias': false } });
    couches.push({ id: 'selection-contour', type: 'line', source: 'selection', filter: ['!', point], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'] } });
    couches.push({ id: 'selection-point', type: 'circle', source: 'selection', filter: point, paint: { 'circle-radius': ['-', ['get', 'r'], ['/', ['get', 'w'], 2]], 'circle-color': ['get', 'c'], 'circle-opacity': ['get', 'fo'], 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': ['get', 'w'], 'circle-stroke-opacity': ['get', 'o'] } });
    couches.push({ id: 'wp-cercle', type: 'fill', source: 'wp', filter: ['has', 'd'], paint: { 'fill-color': ['get', 'fc'], 'fill-opacity': ['get', 'fo'], 'fill-antialias': false } });
    couches.push({ id: 'wp-cercle-bord', type: 'line', source: 'wp', filter: ['has', 'd'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'], 'line-opacity': ['get', 'o'], 'line-dasharray': ['literal', [3.5, 3.5]] } });
    couches.push(ligneFeu('wp-traits', 'wp', ['!', ['has', 'd']], ['get', 'w'], 0));
    couches.push(ligneFeu('rouge-wp-bord', 'rouge', ['all', ['has', 'wp'], TRAIT_BORD], ['get', 'w'], 9));
    couches.push(ligneFeu('rouge-wp', 'rouge', ['all', ['has', 'wp'], ['!', TRAIT_BORD]], ['get', 'w'], 5));
}
/* Tailles : zoom 7, 8 et 9 de la carte de l'app = 6, 7 et 8 ici. */
function couchesPelic(couches, sources) {
    couchesNoms(couches, sources);
    couches.push({ id: 'eau-halo', type: 'circle', source: 'eau', paint: { 'circle-radius': ['+', ['get', 'r'], ['get', 'sw'], 1], 'circle-color': ['get', 'oc'] } });
    couches.push({ id: 'eau', type: 'circle', source: 'eau', paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'fc'], 'circle-stroke-color': ['get', 'sc'], 'circle-stroke-width': ['get', 'sw'] } });
    sources.pelic = { type: 'geojson', data: FEU.pelic };
    const im = z => ['concat', 'pelic-', ['get', 'e'], '-' + z];
    couches.push({ id: 'pelic', type: 'symbol', source: 'pelic', layout: { 'icon-image': ['step', ['zoom'], im(6), 6, im(7), 7, im(8), 8, im(9)], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
}
/* d = { pelic, traits, rouge, formes, wp, eau, selection } (collections GeoJSON) et html (étiquettes, flamme) ; seules les parties fournies changent. */
function majFeu(d) {
    ['pelic', 'traits', 'rouge', 'formes', 'wp', 'eau', 'selection'].forEach(id => {
        if (!d[id]) return;
        FEU[id] = d[id];
        const s = map && map.getSource(id);
        if (s) s.setData(d[id]);
    });
    if (d.html) { FEU.html = d.html; poserHtml(); }
}
/* Étiquettes et flamme : copies des éléments de la carte de l'app, au même décalage ; elles suivent la carte à chaque image. */
const htmlPoses = new Map();
function poserHtml() {
    if (!map) return;
    const vus = new Set(FEU.html.map(h => h.cle));
    htmlPoses.forEach((p, cle) => { if (!vus.has(cle)) { p.m.remove(); htmlPoses.delete(cle); } });
    FEU.html.forEach(h => {
        let p = htmlPoses.get(h.cle);
        if (p && p.signature === h.signature) return;
        if (p) p.m.remove();
        const el = h.creer();
        el.style.pointerEvents = 'none';
        el.style.zIndex = String(h.z);
        p = { signature: h.signature, m: new bibliotheque.Marker({ element: el, anchor: 'top-left', offset: [h.dx, h.dy] }).setLngLat([h.lng, h.lat]).addTo(map) };
        htmlPoses.set(h.cle, p);
    });
}
let avionCourant = null;
/* a = { lng, lat, cap, classe, html, texte } ; élément HTML de l'app recopié (même icône, même altitude, même « SIM »). */
function majAvion(a) {
    avionCourant = a;
    if (!map) return;
    if (!a) {
        if (marqueur) { marqueur.remove(); marqueur = null; marqueurCle = ''; }
        return;
    }
    if (!marqueur) {
        const el = document.createElement('div');
        el.style.width = '96px';
        el.style.height = '78px';
        el.style.pointerEvents = 'none';
        el.style.zIndex = '5';       // au-dessus des étiquettes et du feu, comme dans la carte de l'app
        marqueur = new bibliotheque.Marker({ element: el, anchor: 'top-left', offset: [-48, -45] }).setLngLat([a.lng, a.lat]).addTo(map);
        marqueurCle = '';
    }
    const el = marqueur.getElement();
    if (marqueurCle !== a.classe) {
        marqueurCle = a.classe;
        [...el.classList].filter(c => c.startsWith('own-gps') || c.startsWith('has-own') || c.startsWith('no-own')).forEach(c => el.classList.remove(c));
        a.classe.split(/\s+/).filter(Boolean).forEach(c => el.classList.add(c));
        el.innerHTML = a.html();
    }
    const alt = el.querySelector('.own-gps-plane-altitude');
    if (alt && alt.textContent !== a.texte) alt.textContent = a.texte;
    const corps = el.querySelector('.own-gps-plane-body');
    if (corps && a.rotation !== corps.style.transform) corps.style.transform = a.rotation;
    marqueur.setLngLat([a.lng, a.lat]);
}

/* ---------- v18.30 — Calques des étapes 4 à 6, fournis par l'app (src/451) : seulement leur dessin ----------
 * Couleur et transparence sont ensemble dans la couleur (rgba) : le clignotement ne change qu'une opacité fixe par couche, sans
 * refaire les tracés. */
const TRACES = { htCligne: VIDE, departements: VIDE, communes: VIDE, foudre: VIDE, rtbaAVenir: VIDE, rtbaActif: VIDE, drones: VIDE, departementsNoms: VIDE, communesNoms: VIDE, vent: VIDE, equipe: VIDE, moyens: VIDE, trafic: VIDE };
const OPACITES = { ht: 1, htCligne: 1, rtbaAVenir: 1 };
const opaciteDe = id => (OPACITES[id] === undefined ? 1 : OPACITES[id]);
const tiretsDe = id => { const f = TRACES[id].features.find(x => x.properties.d); return f ? f.properties.d.split(/[ ,]+/).map(v => Number(v) / f.properties.w) : [2, 2]; };
function couchesTraces(couches, sources, ids) {
    const pt = ['==', ['geometry-type'], 'Point'];
    ids.forEach(id => {
        const source = 'x-' + id, o = opaciteDe(id);
        sources[source] = { type: 'geojson', data: TRACES[id], tolerance: id === 'communes' || id === 'departements' ? 0.375 : 0, buffer: 64, maxzoom: 12 };
        couches.push({ id: source + '-fond', type: 'fill', source, filter: ['all', ['!', pt], ['has', 'fc']], paint: { 'fill-color': ['get', 'fc'], 'fill-opacity': o, 'fill-antialias': false } });
        const trait = { id: source + '-trait', type: 'line', source, filter: ['all', ['!', pt], ['!', ['has', 'd']]], layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'k'] }, paint: { 'line-color': ['get', 'c'], 'line-width': ['get', 'w'], 'line-opacity': o } };
        couches.push(trait);
        couches.push({ ...trait, id: source + '-tirets', filter: ['all', ['!', pt], ['has', 'd']], paint: { ...trait.paint, 'line-dasharray': tiretsDe(id) } });
        couches.push({ id: source + '-point', type: 'circle', source, filter: pt, layout: { 'circle-sort-key': ['get', 'k'] }, paint: { 'circle-radius': ['-', ['get', 'r'], ['/', ['get', 'w'], 2]], 'circle-color': ['get', 'fc'], 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': ['get', 'w'] } });
    });
}
/* v18.34 — contours détaillés des communes (src/252) : tuiles vectorielles lues à la demande, zooms 8 à 12 puis agrandies. Traits de l'app
 * (getCommunesBoundaryStyle, src/250) ; les zooms de la carte NG sont ceux de l'app moins 1. */
const CONTOURS = { visible: false, revision: 0 };
const adresseContours = () => ['npfcom://{z}/{x}/{y}?r=' + CONTOURS.revision];
function coucheContours(couches, sources) {
    sources.contours = { type: 'vector', tiles: adresseContours(), minzoom: 8, maxzoom: 12 };
    couches.push({
        id: 'contours', type: 'line', source: 'contours', 'source-layer': 'c', minzoom: 9.5,
        layout: { visibility: CONTOURS.visible ? 'visible' : 'none', 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#111111', 'line-width': ['step', ['zoom'], 1.15, 11, 1.65, 13, 2.15], 'line-opacity': ['step', ['zoom'], 0.82, 11, 0.92, 13, 1] }
    });
}
export function contoursCommunes(visible, revision) {
    const change = CONTOURS.revision !== revision;
    CONTOURS.visible = visible;
    CONTOURS.revision = revision;
    if (!map || !map.getLayer('contours')) return;
    if (change) map.getSource('contours').setTiles(adresseContours());
    map.setLayoutProperty('contours', 'visibility', visible ? 'visible' : 'none');
}
/* Carte NPF-Q400 V11 : noms des communes dans un calque à part (src/252), masqué à partir du seuil du calque Communes (zoom 10,5 de l'app). */
let nomsMasques = false;
export function nomsSepares() { return SOURCES.avecNoms === true; }
export function masquerNomsCarte(oui) {
    nomsMasques = oui;
    if (map && map.getLayer('noms')) map.setLayerZoomRange('noms', NOMS_ZOOM_MIN - 1, oui ? 9.5 : 24);
}
/* Images posées sur la carte (radar, nuages, voile du vent) : elles suivent le doigt comme le fond. */
const IMAGES = { nuages: null, voile: null, radar: null };
const IMAGE_VIDE = { url: 'npfimg://vide', coordinates: [[0, 1], [1, 1], [1, 0], [0, 0]] };
const octetsImages = new Map();       // adresse -> { octets, l, h } ; 16 au plus (l'animation du radar en a 12)
function couchesMeteo(couches, sources) {
    ['nuages', 'voile', 'radar'].forEach(id => {
        const i = IMAGES[id];
        sources['x-' + id] = { type: 'image', ...(i ? { url: 'npfimg://' + encodeURIComponent(i.url), coordinates: i.coordinates } : IMAGE_VIDE) };
        couches.push({ id: 'x-' + id, type: 'raster', source: 'x-' + id, paint: { 'raster-fade-duration': 0, 'raster-opacity': i ? i.opacite : 0 } });
    });
    sources['x-vent'] = { type: 'geojson', data: TRACES.vent, maxzoom: 12, buffer: 64 };
    couches.push({ id: 'x-vent', type: 'symbol', source: 'x-vent', layout: { 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'a'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    couchesTraces(couches, sources, ['foudre']);
}
/* Codes des départements : texte et tailles de l'app, coin haut gauche sur le point comme chez elle.
 * v18.35 — noms des communes : centrés sur la place calculée (src/253), jamais l'un sur l'autre (les plus peuplées d'abord, rang k), et jamais dessinés
 * sous le seuil du calque Communes, même avant que l'app ait relu la vue. */
function couchesNoms(couches, sources) {
    const poser = (id, minzoom, layout, couleur) => {
        const source = 'x-' + id;
        sources[source] = { type: 'geojson', data: TRACES[id], maxzoom: 12, buffer: 64 };
        couches.push({
            id: source, type: 'symbol', source, minzoom,
            layout: { 'text-field': ['get', 't'], 'text-font': POLICE_TEXTE, 'text-line-height': 1.05, 'text-max-width': 60, 'icon-text-fit': 'both', 'symbol-sort-key': ['get', 'k'], 'symbol-z-order': 'source', ...layout },
            paint: { 'text-color': couleur }
        });
    };
    poser('departementsNoms', 0, {
        'text-size': ['get', 's'], 'text-anchor': 'top-left', 'text-offset': ['get', 'e'], 'icon-image': ['get', 'b'],
        'icon-text-fit-padding': ['step', ['zoom'], ['literal', [2, 5, 2, 5]], 6, ['literal', [3, 6, 3, 6]], 8, ['literal', [4, 8, 4, 8]], 10, ['literal', [5, 10, 5, 10]]],
        'text-allow-overlap': true, 'text-ignore-placement': true, 'icon-allow-overlap': true, 'icon-ignore-placement': true
    }, '#000000');
    poser('communesNoms', 9.5, { 'text-size': ['step', ['zoom'], 10, 12, 11, 14, 12], 'text-anchor': 'center', 'text-padding': 1, 'icon-padding': 1, 'icon-image': 'boite-commune', 'icon-text-fit-padding': [1, 4, 1, 4] }, '#050505');
}
export function majCalque(id, donnees) {
    TRACES[id] = donnees || VIDE;
    const s = map && map.getSource('x-' + id);
    if (!s) return;
    mesurer(id + ' donnés à la carte (' + TRACES[id].features.length + ')', () => {
        if (map.getLayer('x-' + id + '-tirets') && TRACES[id].features.some(f => f.properties.d)) map.setPaintProperty('x-' + id + '-tirets', 'line-dasharray', tiretsDe(id));
        if (CALQUES_AVIONS.includes(id)) fournirImagesTrafic(id);       // avant les données : aucun avion ne passe par une image absente
        s.setData(TRACES[id]);
        if (id === 'trafic') rangerImagesTrafic();
    });
}
export function opacite(id, k) {
    if (OPACITES[id] === k) return;
    OPACITES[id] = k;
    if (!map) return;
    const poser = (couche, nom, v) => { try { if (map.getLayer(couche)) map.setPaintProperty(couche, nom, v); } catch (_) {} };
    if (id === 'ht') { BANDES_HT.forEach(x => poser('ht-' + x.b, 'line-opacity', x.o * k)); return; }
    poser('x-' + id + '-fond', 'fill-opacity', k);
    poser('x-' + id + '-trait', 'line-opacity', k);
    poser('x-' + id + '-tirets', 'line-opacity', k);
}
/* i = { url, coordinates (4 coins), opacite } ou null. */
export function majImage(id, i) {
    const avant = IMAGES[id];
    IMAGES[id] = i;
    if (!map || !map.getSource('x-' + id)) return;
    if (i && (!avant || avant.url !== i.url || JSON.stringify(avant.coordinates) !== JSON.stringify(i.coordinates))) {
        map.getSource('x-' + id).updateImage({ url: 'npfimg://' + encodeURIComponent(i.url), coordinates: i.coordinates });
    }
    map.setPaintProperty('x-' + id, 'raster-opacity', i ? i.opacite : 0);
    if (!i) map.getSource('x-' + id).updateImage(IMAGE_VIDE);       // image précédente libérée
}
/* Particules du vent (au sol seulement) : le canvas de l'app, posé à sa place ; p = { canvas, coordinates } ou null. */
let particules = null;
export function majParticules(p) {
    particules = p;
    if (!map || !stylePret) return;
    if (map.getLayer('x-particules')) map.removeLayer('x-particules');
    if (map.getSource('x-particules')) map.removeSource('x-particules');
    if (!p || !p.canvas.width || !map.getLayer('x-vent')) return;
    map.addSource('x-particules', { type: 'canvas', canvas: p.canvas, coordinates: p.coordinates, animate: true });
    map.addLayer({ id: 'x-particules', type: 'raster', source: 'x-particules', paint: { 'raster-fade-duration': 0 } }, 'x-vent');
}
async function lireImage(url, signal) {
    if (url === 'vide') return BUF_TRANSPARENT.slice(0);
    let i = octetsImages.get(url);
    if (!i) {
        const r = await fetch(url, { signal, credentials: 'omit' });
        if (!r.ok) throw new Error('image météo : HTTP ' + r.status);
        const octets = await r.arrayBuffer(), v = new DataView(octets), png = octets.byteLength > 24 && v.getUint32(0) === 0x89504e47;
        i = { octets, l: png ? v.getUint32(16) : 0, h: png ? v.getUint32(20) : 0 };
        octetsImages.set(url, i);
        while (octetsImages.size > 16) octetsImages.delete(octetsImages.keys().next().value);
    }
    return i.octets.slice(0);
}
/* v18.30 — la part de chaque calque, pour le DIAG : images dépliées (4 octets par point) et sommets des tracés (≈ 60 octets chacun). */
function memoireCalques() {
    const parts = [];
    let mo = 0;
    Object.entries(IMAGES).forEach(([id, i]) => {
        const o = i && octetsImages.get(i.url);
        if (!o) return;
        const m = o.l * o.h * 4 / 1048576;
        mo += m;
        parts.push(id + ' ' + o.l + '×' + o.h + ' ' + m.toFixed(1).replace('.', ',') + ' Mo');
    });
    const sommets = g => { let n = 0; const f = c => { if (typeof c[0] === 'number') n += 1; else c.forEach(f); }; f(g.coordinates); return n; };
    Object.entries(TRACES).forEach(([id, d]) => {
        if (!d.features.length) return;
        if (d.sommets === undefined) d.sommets = d.features.reduce((n, f) => n + sommets(f.geometry), 0);
        const m = d.sommets * 60 / 1048576 + d.features.length / 1024;
        mo += m;
        parts.push(id + ' ' + d.features.length + ' (' + (m < 0.1 ? '< 0,1' : m.toFixed(1).replace('.', ',')) + ' Mo)');
    });
    if (imagesTrafic.size) { let o = 0; imagesTrafic.forEach(v => { o += v; }); mo += o / 1048576; parts.push('images du trafic ' + imagesTrafic.size + ' (' + (o / 1048576).toFixed(1).replace('.', ',') + ' Mo)'); }
    let brut = 0;
    octetsImages.forEach(o => { brut += o.octets.byteLength; });
    if (brut) { mo += brut / 1048576; parts.push('fichiers météo gardés ' + (brut / 1048576).toFixed(1).replace('.', ',') + ' Mo'); }
    return { mo, texte: parts.join(', ') || 'aucun' };
}

/* ---------- Style complet ---------- */
function composer() {
    const couches = [
        { id: 'fond-uni', type: 'background', paint: { 'background-color': '#eef2f5' } },
        { id: 'fond', type: 'raster', source: 'fond', paint: { 'raster-fade-duration': 0 } }
    ];
    const sources = {
        fond: { type: 'raster', tiles: ['npfidb://fond/{z}/{x}/{y}?r=' + fondRevision], tileSize: 256, minzoom: SOURCES.fondMin, maxzoom: SOURCES.fondMax, scheme: 'xyz' }
    };
    if (htUrl) {
        sources.ht = { type: 'geojson', data: htUrl, maxzoom: 12, tolerance: 0.375, buffer: 32 };
        BANDES_HT.forEach(x => {
            const couche = {
                id: 'ht-' + x.b, type: 'line', source: 'ht', minzoom: x.zMin, filter: ['==', BANDE, x.b],
                layout: { 'line-cap': 'round', 'line-join': 'round', visibility: ETAT.ht ? 'visible' : 'none' },
                paint: { 'line-color': '#d8232a', 'line-width': x.w, 'line-opacity': x.o * OPACITES.ht }
            };
            /* Leaflet : pointillés en pixels ; MapLibre : en largeurs de trait. */
            if (x.d) couche.paint['line-dasharray'] = x.d.map(v => v / x.w);
            couches.push(couche);
        });
    }
    if (DONNEES.absentes) {
        sources.routes = { type: 'geojson', data: VIDE };
        couchesTraces(couches, sources, ['htCligne']);
        couchesMeteo(couches, sources);
        if (SOURCES.noms) {
            sources.noms = { type: 'raster', tiles: ['npfidb://noms/{z}/{x}/{y}'], tileSize: 256, minzoom: NOMS_ZOOM_MIN, maxzoom: NOMS_ZOOM_MAX, scheme: 'xyz' };
            couches.push({ id: 'noms', type: 'raster', source: 'noms', minzoom: NOMS_ZOOM_MIN - 1, maxzoom: nomsMasques ? 9.5 : 24, paint: { 'raster-fade-duration': 0 } });
        }
        couchesTraits(couches, sources);
        couchesTraces(couches, sources, ['rtbaAVenir', 'rtbaActif']);
        couchesRougeWp(couches, sources);
        couchesPelic(couches, sources);
    } else {
        construireCouches(couches, sources);
    }
    couchesVecteur(couches, sources);
    return { couches, sources };
}
/* Remplace une source et ses couches à leur place (réglages SIA changés, lignes HT arrivées). */
function reposer(id, compo) {
    (map.getStyle().layers || []).filter(c => c.source === id).forEach(c => map.removeLayer(c.id));
    if (map.getSource(id)) map.removeSource(id);
    if (!compo.sources[id]) return;
    map.addSource(id, compo.sources[id]);
    let avant;
    for (let i = compo.couches.length - 1; i >= 0; i -= 1) {
        const c = compo.couches[i];
        if (c.source === id) map.addLayer(c, avant);
        if (map.getLayer(c.id)) avant = c.id;
    }
}

function creerCarte() {
    const vue = pont.vue();
    const { couches, sources } = composer();
    dallesPretes.clear();
    ROUTES.boite = null;
    ROUTES.tier = 0;
    ETAT.echelle = null;
    marqueur = null;
    marqueurCle = '';
    htmlPoses.clear();
    imagesTrafic.clear();
    clignoteA = 1;
    contextePerduA = 0;
    stylePret = false;
    const m = new bibliotheque.Map({
        container: pont.conteneur,
        style: { version: 8, sources, layers: couches },
        center: [vue.lng, vue.lat],
        zoom: vue.zoom - 1,
        minZoom: Math.max(0, vue.zoomMin - 1),
        maxZoom: vue.zoomMax - 1,
        maxTileCacheSize: MAX_DALLES_CACHE,
        fadeDuration: 0,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        maxPitch: 0,
        renderWorldCopies: false,
        cancelPendingTileRequestsWhileZooming: true
    });
    map = m;
    poserMarge(pont.marge());
    m.touchZoomRotate.disableRotation();
    try { m.keyboard.disableRotation(); } catch (_) {}
    /* v18.25 — durée du dessin d'une image (DIAG des images lentes) ; sans effet si la bibliothèque change de forme. */
    if (typeof m._render === 'function') { const dessiner = m._render; m._render = function (...a) { return mesurer('dessin de la carte', () => dessiner.apply(this, a)); }; }
    if (!DONNEES.absentes) preparerImages();
    ajouterBoite('boite-commune', 'rgba(255,255,255,0.93)', 'transparent', 0, 6, 'rgba(0,0,0,0.22)');
    [2, 3].forEach(e => ajouterBoite('boite-dep-' + e, 'rgba(255,255,255,0.92)', '#000000', e, 8, 'rgba(0,0,0,0.45)'));
    ajouterImagesPelic();
    /* Événements d'une carte déjà remplacée (reprise après perte du contexte) : ignorés. */
    const sur = (nom, f) => m.on(nom, garde(e => { if (m === map) f(e); }));
    sur('styleimagemissing', e => {
        if (e && /^(vent-|t[bcmstv]\|)/.test(e.id)) { fournirImage(e.id); return; }      // v18.30 : barbule, v18.31 : trafic, dessinés à la demande
        if (e && e.id) noterErreur('image absente : ' + e.id);
    });
    sur('move', e => { pont.mouvement(!(e && e.npfRecentrage)); });
    sur('zoomstart', () => { pont.zoomCommence(); });        // v18.27
    sur('render', () => { dernierRendu = performance.now(); demandeVueA = 0; });
    /* v18.27 — WebKit : la toute dernière image d'une mise à jour pouvait ne pas s'afficher (trait d'un WP déplacé resté à l'avant-dernière place,
     * données pourtant justes). Une image de plus, une seule, à chaque retour au repos. */
    let change = false;
    ['data', 'move'].forEach(nom => sur(nom, () => { change = true; }));
    sur('idle', () => {
        if (!change) return;
        change = false;
        setTimeout(garde(() => { if (m === map) m.triggerRepaint(); }), 50);
    });
    sur('zoomend', () => mesurer('règles selon l’échelle', () => majSelonEchelle()));
    sur('moveend', e => {
        majSelonEchelle();
        majRoutes();
        /* Geste du pilote : la carte de l'app (référence) suit. Recentrage venu d'elle : rien à lui rendre. */
        if (!(e && e.npfRecentrage)) {
            const c = m.getCenter();
            pont.vueDuPilote(c.lat, c.lng, m.getZoom() + 1);
        }
    });
    sur('click', e => {
        pont.appui(e.point.x, e.point.y);
    });
    sur('sourcedata', e => {
        if (e.sourceId !== 'fond' || !e.tile || !e.tile.tileID || e.tile.state !== 'loaded') return;
        const c = e.tile.tileID.canonical;
        const k = cleDalle(c.z, c.x, c.y);
        if (!dallesAbsentes.has(k)) dallesPretes.add(k);
        pont.dalle('affichee', k);
    });
    sur('webglcontextlost', () => {
        contextePerduA = performance.now();
        dallesPretes.clear();
        pont.contexte(false);
    });
    sur('webglcontextrestored', () => {
        contextePerduA = 0;
        ETAT.echelle = null;
        ROUTES.boite = null;
        pont.contexte(true);
        /* Reprise active : règles d'échelle, routes et avion reposés, image redemandée. */
        ['styledata', 'idle'].forEach(nom => m.once(nom, garde(() => { if (m === map) reposerEtat(); })));
        m.triggerRepaint();
    });
    sur('error', e => noterErreur('MapLibre : ' + (e && e.error && e.error.message || 'erreur')));
    m.once('load', garde(() => { if (m === map) { stylePret = true; reposerEtat(); pont.chargee(); } }));
}
function reposerEtat() {
    majSelonEchelle(true);
    majRoutes();
    majVecteurCourant();
    poserHtml();
    if (avionCourant) majAvion(avionCourant);
    majParticules(particules);
}
function majVecteurCourant() {
    const s = map && map.getSource('vecteur');
    if (s) s.setData(vecteurCourant);
}

let protocolePose = false;
function poserProtocole() {
    if (protocolePose) return;
    protocolePose = true;
    bibliotheque.addProtocol('npfimg', async (params, annulation) => ({ data: await lireImage(decodeURIComponent(params.url.slice(9)), annulation && annulation.signal) }));
    bibliotheque.addProtocol('npfcom', async (params, annulation) => {
        const m = /^npfcom:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url), d = pont && m ? await pont.contours(+m[1], +m[2], +m[3], annulation && annulation.signal) : null;
        return { data: d || new ArrayBuffer(0) };
    });
    bibliotheque.addProtocol('npfidb', async (params, annulation) => {
        const signal = annulation && annulation.signal;
        const m = /^npfidb:\/\/(fond|noms)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
        if (!m) throw new Error('adresse inconnue');
        const revision = Number((/r=(\d+)/.exec(params.url) || [])[1] || 0);
        const couche = m[1], z = +m[2], x = +m[3], y = +m[4];
        const k = cleDalle(z, x, y);
        if (couche === 'fond') {
            dallesPretes.delete(k);
            if (pont) pont.dalle('demandee', k);
        }
        journal.lectures[couche] += 1;
        const t0 = performance.now();
        let donnees = null;
        try {
            const lire = () => avecCreneau(() => (couche === 'fond' ? lireDalleFond(z, x, y, signal) : lireDalleNoms(z, x, y)), signal, couche !== 'fond');
            try {
                donnees = await lire();
            } catch (e) {
                if (!pont || (signal && signal.aborted)) throw e;
                await rouvrirBases();
                if (!SOURCES.fond.length && !SOURCES.app) throw e;
                donnees = await lire();
            }
        } catch (e) {
            if (signal && signal.aborted) throw e;
            /* Erreur de lecture : la dalle n'est PAS comptée comme absente (une carte qui ne se lit plus est une carte blanche). */
            journal.lectures.erreurs += 1;
            noterErreur('lecture ' + couche + ' ' + k + ' : ' + (e && e.message || e));
            throw e;
        }
        journal.lectures.durees.push(performance.now() - t0);
        if (journal.lectures.durees.length > 3000) journal.lectures.durees.splice(0, 1500);
        journal.lectures.fins.push(performance.now());
        if (journal.lectures.fins.length > 400) journal.lectures.fins.splice(0, 200);
        if (donnees) {
            journal.lectures.trouvees += 1;
            return { data: donnees };
        }
        journal.lectures.absentes += 1;
        if (couche === 'fond' && revision !== fondRevision) return { data: BUF_ABSENTE.slice(0) };      // carte changée entre-temps
        if (couche === 'fond') {
            dallesAbsentes.add(k);
            if (pont) pont.dalle('absente', k);
            return { data: BUF_ABSENTE.slice(0) };
        }
        return { data: BUF_TRANSPARENT.slice(0) };
    });
}

function couverture() {
    if (!map) return { total: 0, chargees: 0 };
    const tuiles = map.coveringTiles({ tileSize: 256, minzoom: SOURCES.fondMin, maxzoom: SOURCES.fondMax, roundZoom: true });
    let chargees = 0;
    tuiles.forEach(t => {
        const c = t.canonical;
        const k = cleDalle(c.z, c.x, c.y);
        if (dallesPretes.has(k) || dallesAbsentes.has(k)) chargees += 1;
    });
    return { total: tuiles.length, chargees: contextePerduA ? 0 : chargees };
}
function memoire() {
    if (!map) return { mo: 0, texte: 'carte fermée' };
    const canvas = map.getCanvas();
    const gestionnaires = (map.style && map.style.tileManagers) || {};
    const parties = [];
    let dalles = 0;
    ['fond', 'noms', 'ht', 'zones', 'points', 'routes', 'contours'].forEach(id => {
        const g = gestionnaires[id];
        if (!g) return;
        let vues = 0, cache = 0;
        try { vues = g.getIds().length; } catch (_) {}
        try { cache = g._outOfViewCache.order.length; } catch (_) {}
        if (id === 'fond' || id === 'noms') dalles += vues + cache;
        parties.push(id + ' ' + vues + ' + ' + cache + ' en cache');
    });
    /* Images de dalles (256 Ko chacune) + image à l'écran (couleur ×2 et profondeur) ; les tracés ne sont pas comptés. */
    const ecran = canvas.width * canvas.height * 4 * 3 / 1048576;
    const calques = memoireCalques();
    const mo = Math.round(dalles * 0.25 + ecran + calques.mo);
    return { mo, texte: '≈ ' + mo + ' Mo (dalles ' + Math.round(dalles * 0.25) + ' Mo, écran ' + canvas.width + '×' + canvas.height + ' ' + Math.round(ecran) + ' Mo) | ' + parties.join(', ') + ' | calques ≈ ' + Math.round(calques.mo) + ' Mo : ' + calques.texte + ' | au plus ' + MAX_DALLES_CACHE + ' dalles hors écran par source' };
}

/* ---------- Interface pour l'app ---------- */
export async function ouvrir(p) {
    pont = p;
    revisionApp = p.revisionSia;
    if (!bibliotheque) {
        bibliotheque = await import('./' + MAPLIBRE_DOSSIER + '/maplibre-gl.mjs?appv=' + APPV);
        bibliotheque.setWorkerUrl(new URL('./' + MAPLIBRE_DOSSIER + '/maplibre-gl-worker.mjs?appv=' + APPV, location.href).href);
        bibliotheque.setMaxParallelImageRequests(LECTURES_MAX);
    }
    fondCle = p.fond().cle;
    fondRevision += 1;
    const prep = await preparerBases();
    if (!prep.ok) throw new Error(prep.message);
    let sia = null;
    try { sia = await p.donneesSia(); } catch (e) { noterErreur('données SIA : ' + (e && e.message || e)); }
    if (pont !== p) return;
    if (sia) {
        DONNEES = sia.donnees;
        ZONES_URL = sia.zones;
        POINTS_URL = sia.points;
    } else {
        DONNEES = { regles: {}, styles: {}, index: [], indexPoints: [], icones: {}, iconesRetournees: {}, comptes: {}, absentes: true };
        afficherMessage('Données SIA de la carte non fabriquées : zones, points VFR et terrains NON affichés.');
    }
    if (!siaConforme()) afficherMessage('Données SIA de la carte différentes de celles de l’app : zones et points SIA NON affichés.');
    lirePreferences(DONNEES);
    revisionPrefs = JSON.stringify(PREFS);
    ETAT.ht = !!p.ht();
    ETAT.routes = !!p.routes();
    if (!htUrl) htUrl = await lireHtDuCache();
    /* Abandon pendant le chargement (retour demandé entre-temps). */
    if (pont !== p) return;
    poserProtocole();
    creerCarte();
}
/* Relu toutes les 0,5 s par l'app : ne fait quelque chose que si un réglage a changé. */
export async function majReglages() {
    if (!map || !DONNEES || !stylePret || contextePerduA) return;
    const ht = !!pont.ht(), routes = !!pont.routes();
    if (ht !== ETAT.ht || routes !== ETAT.routes) {
        ETAT.ht = ht;
        ETAT.routes = routes;
        majSelonEchelle(true);
        majRoutes();
    }
    if (DONNEES.absentes) return;
    lirePreferences(DONNEES);
    const r = JSON.stringify(PREFS);
    if (r === revisionPrefs) return;
    revisionPrefs = r;
    mesurer('zones et points SIA refaits', () => {
        const compo = composer();
        reposer('zones', compo);
        reposer('points', compo);
        majSelonEchelle(true);
    });
}
/* v18.33 — zones et points SIA arrivés après l'ouverture (src/452) : posés sur place, sans refaire la carte. */
export function remplacerSia(sia) {
    DONNEES = sia.donnees;
    ZONES_URL = sia.zones;
    POINTS_URL = sia.points;
    lirePreferences(DONNEES);
    revisionPrefs = JSON.stringify(PREFS);
    if (!map || !stylePret || contextePerduA) return;
    mesurer('zones et points SIA posés', () => {
        const compo = composer();
        reposer('zones', compo);
        reposer('points', compo);
        majSelonEchelle(true);
    });
}
/* Calque Routier importé, remplacé, supprimé ou son index fabriqué : tout est relu. */
export function routesChangees() {
    if (filRoutes) { try { filRoutes.terminate(); } catch (_) {} filRoutes = null; }
    Object.assign(ROUTES, { enCours: false, attente: false });
    ROUTES.boite = null;
    if (partiesRoutes().length) majRoutes();
}
/* Lignes HT allumées mais absentes du cache au premier affichage : l'app vient de les y ranger. */
export async function chargerHt() {
    if (htUrl || !map || !stylePret) return !!htUrl;
    const url = await lireHtDuCache();
    if (!url || !map) return false;
    htUrl = url;
    reposer('ht', composer());
    majSelonEchelle(true);
    return true;
}
/* v18.30 — autre carte choisie dans l'app : fond, noms et zones refaits sur place, sans fermer la carte NG. */
let fondRevision = 0, fondCle = '', changementA = -Infinity;
export async function changerFond(force = false) {
    if (!map || !pont) return;
    const f = pont.fond();
    if (f.cle === fondCle && !force) return;
    fondCle = f.cle;
    const revision = ++fondRevision;
    changementA = performance.now();
    const prep = await preparerBases();
    if (!map || !pont || revision !== fondRevision) return;
    if (!prep.ok) { pont.erreur(new Error(prep.message)); return; }
    dallesPretes.clear();
    dallesAbsentes.clear();
    const v = pont.vue();
    map.setMinZoom(0);
    map.setMaxZoom(v.zoomMax - 1);
    map.setMinZoom(Math.max(0, v.zoomMin - 1));
    ETAT.ht = !!pont.ht();
    ETAT.routes = !!pont.routes();
    if (!DONNEES.absentes) lirePreferences(DONNEES);
    revisionPrefs = JSON.stringify(PREFS);
    const compo = composer();
    ['fond', 'noms', 'zones', 'points'].forEach(id => reposer(id, compo));
    majSelonEchelle(true);
    majRoutes();
}
export function recentrer(lat, lng, zoomLeaflet) {
    if (!map || contextePerduA) return;
    demandeVueA = demandeVueA || performance.now();
    map.jumpTo({ center: [lng, lat], zoom: zoomLeaflet - 1 }, { npfRecentrage: true });
}
/* v18.26 — hauteur non visible de la carte de l'app (px) : la marge garde le même centre à l'écran que chez elle. */
export function poserMarge(px) {
    if (!map) return;
    const c = map.getCenter();
    map.jumpTo({ center: c, padding: { top: px, bottom: 0, left: 0, right: 0 } }, { npfRecentrage: true });
}
/* v18.27 — règle à deux doigts : gestes de la carte suspendus pendant la mesure. */
export function gestes(oui) {
    if (!map) return;
    [map.dragPan, map.touchZoomRotate].forEach(g => (oui ? g.enable() : g.disable()));
    if (oui) map.touchZoomRotate.disableRotation(); else map.stop();
}
/* v18.26 — points SIA et zones ponctuelles montrés à moins de « rayon » px : { genre, cle (filtre de l'app), lat, lng }. */
export function pointsSous(x, y, rayon) {
    if (!map) return [];
    const genres = { 'sia-vrp': 'vrp', 'sia-points': 'point', 'sia-terrains': 'terrain', 'sia-icones': 'icone', 'zones-ponctuelles': 'zone' };
    const ids = Object.keys(genres).filter(id => map.getLayer(id));
    if (!ids.length) return [];
    return map.queryRenderedFeatures([[x - rayon, y - rayon], [x + rayon, y + rayon]], { layers: ids })
        .filter(f => f.geometry.type === 'Point')
        .map(f => ({ genre: genres[f.layer.id], cle: f.properties.f, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }));
}
export function recreer() {
    const ancienne = map;
    map = null;
    marqueur = null;
    try { ancienne.remove(); } catch (_) {}
    creerCarte();
}
/* Point de l'écran (px dans la carte) d'une position : fenêtre du feu suivie pendant un geste. */
export function projeter(lat, lng) { return map ? map.project([lng, lat]) : null; }
const enGeste = () => !!(map && (map.dragPan.isActive() || map.touchZoomRotate.isActive() || map.scrollZoom.isActive()));
/* Travaux de la carte NG et lectures de dalles finies entre deux instants (DIAG des images lentes). */
export function activitesEntre(t0, t1) {
    return {
        travaux: activites.filter(a => a.t0 < t1 && a.t1 >= t0).sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0)).slice(0, 4).map(a => a.nom + (a.t1 - a.t0 >= 1 ? ' ' + Math.round(a.t1 - a.t0) + ' ms' : '')),
        lectures: journal.lectures.fins.filter(t => t >= t0 && t <= t1).length
    };
}
export function redimensionner() { if (map) map.resize(); }
export function etat() {
    let perdu = contextePerduA > 0;
    try { if (map && !perdu && map.painter.context.gl.isContextLost()) perdu = true; } catch (_) {}
    const c = map ? couverture() : { total: 0, chargees: 0 };
    const canvas = map ? map.getCanvas() : null;
    return {
        ouverte: !!map, perdu, total: c.total, chargees: c.chargees,
        vide: !map || perdu || (c.total > 0 && c.chargees === 0) || !canvas.width || !canvas.height,
        /* Recentrage demandé et jamais dessiné : image figée. */
        figee: demandeVueA > 0 && performance.now() - demandeVueA > 3000,
        geste: enGeste(),
        changement: performance.now() - changementA < 20000,      // v18.30 : nouvelle carte en cours de lecture
        zoom: map ? map.getZoom() : null, centre: map ? map.getCenter() : null
    };
}
export function fermer() {
    const m = map;
    map = null;
    pont = null;
    marqueur = null;
    avionCourant = null;
    vecteurCourant = VIDE;
    Object.assign(FEU, { pelic: VIDE, traits: VIDE, rouge: VIDE, formes: VIDE, wp: VIDE, eau: VIDE, selection: VIDE, html: [] });
    Object.keys(TRACES).forEach(id => { TRACES[id] = VIDE; });
    Object.keys(IMAGES).forEach(id => { IMAGES[id] = null; });
    Object.keys(OPACITES).forEach(id => { OPACITES[id] = 1; });
    octetsImages.clear();
    particules = null;
    htmlPoses.clear();
    if (m) { try { m.remove(); } catch (_) {} }
    if (filRoutes) { try { filRoutes.terminate(); } catch (_) {} filRoutes = null; }
    ROUTES.enCours = false;
    ROUTES.attente = false;
    if (ROUTES.url) { URL.revokeObjectURL(ROUTES.url); ROUTES.url = null; }
    if (htUrl) { URL.revokeObjectURL(htUrl); htUrl = null; }
    fermerBases();
    dallesPretes.clear();
    dallesAbsentes.clear();
}
export { majAvion, majVecteur, majFeu, enGeste, couverture, memoire, texteCouches, echelleCourante, journal, MAPLIBRE_VERSION };
export const carte = () => map;
/* « conforme » ne dépend plus de la carte ouverte (v18.25) : le DIAG lu carte NG fermée annonçait à tort « DIFFÉRENTES ». */
export const donneesSia = () => ({ gpu: DONNEES && DONNEES.sia || '', absentes: !!(DONNEES && DONNEES.absentes), conforme: siaConforme() });
