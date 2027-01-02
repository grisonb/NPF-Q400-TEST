/* ==========================================================================
 * v18.35 — NOMS DES COMMUNES : place calculée une fois pour toutes sur le PC, à partir du contour IGN complet (ADMIN EXPRESS).
 * Avant : le nom partait du centre du RECTANGLE de la commune, vers la droite et vers le bas : il pouvait tomber sur une limite, chez la voisine
 * ou hors de l'écran.
 * - data/noms-communes.bin (texte compressé, 1 Mo, gardé hors ligne) : code, nom, population, meilleur point intérieur et zoom à partir duquel
 *   le nom y tient, bourg (chef-lieu) et zoom à partir duquel le nom y tient. Le bourg est préféré dès que le nom y tient sans toucher la limite.
 * - La carte NG place les noms : jamais deux l'un sur l'autre, les communes les plus peuplées d'abord.
 * - De près, une commune dont la place normale est hors de l'écran a son nom dans sa partie visible, s'il y tient.
 * ========================================================================== */
const npfNomsCommunes = { liste: [], parCode: new Map(), etat: 'non lu', erreur: '', edition: '', pret: null, features: [], deplaces: 0 };
const NPF_NOMS_COMMUNES_MAX = 1500;
const NPF_NOMS_COMMUNES_PARTIE_ZOOM = 12.5;      // de près seulement (environ 2 NM et moins)

function preparerNpfNomsCommunes() {
    const N = npfNomsCommunes;
    return N.pret || (N.pret = (async () => {
        const r = await fetch('./data/noms-communes.bin', { cache: 'force-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const texte = await new Response(new Response(await r.arrayBuffer()).body.pipeThrough(new DecompressionStream('gzip'))).text();
        const lignes = texte.split('\n'), tete = lignes[0].split('\t');
        if (tete[0] !== 'NOMS1' || lignes.length - 1 !== Number(tete[2])) throw new Error('fichier non reconnu');
        N.liste = lignes.slice(1).map(l => {
            const v = l.split('\t'), n = i => Number(v[i]);
            return { code: v[0], nom: v[1], pop: n(2), lng: n(3) / 1e5, lat: n(4) / 1e5, zoom: n(5) / 10, bourg: v.length > 6 ? { lng: n(6) / 1e5, lat: n(7) / 1e5, zoom: n(8) / 10 } : null };
        });
        N.parCode = new Map(N.liste.map(c => [c.code, c]));
        N.edition = tete[1];
        N.etat = 'prêt';
        if (areCommunesVisible && hasLoadedCommunes) renderVisibleCommuneLabels();
        return true;
    })().catch(e => {
        N.etat = 'illisible';
        N.erreur = String(e && e.message || e);
        N.pret = null;      // nouvel essai à l'allumage suivant
        return false;
    }));
}

let npfNomsCommunesCtx = null;
/* Demi-largeur et demi-hauteur du nom à l'écran (mêmes tailles que carte-gpu.js). */
function mesurerNpfNomCommune(nom, zoom) {
    const g = npfNomsCommunesCtx || (npfNomsCommunesCtx = document.createElement('canvas').getContext('2d')), s = zoom >= 15 ? 12 : zoom >= 13 ? 11 : 10;
    g.font = `700 ${s}px -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif`;
    return [g.measureText(nom).width / 2 + 6, s / 2 + 4];
}
/* Point de la partie visible de la commune où le nom tient, ou null. Contour simplifié de l'app : 12 points d'écran de marge. */
function placerNpfNomVisible(commune, nom, zoom, ecran) {
    const [w, h] = mesurerNpfNomCommune(nom, zoom), b = commune.bounds;
    const a = map.latLngToContainerPoint([b.maxLat, b.minLon]), c = map.latLngToContainerPoint([b.minLat, b.maxLon]);
    const x0 = Math.max(a.x, 0) + w, x1 = Math.min(c.x, ecran.x) - w, y0 = Math.max(a.y, 0) + h, y1 = Math.min(c.y, ecran.y) - h;
    if (x1 <= x0 || y1 <= y0) return null;
    const dedans = (x, y) => { const q = map.containerPointToLatLng([x, y]); return isPointInPolygonSets(q.lat, q.lng, commune.polygons); };
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, essais = [];
    for (let i = 0; i < 7; i += 1) for (let j = 0; j < 7; j += 1) { const x = x0 + (x1 - x0) * i / 6, y = y0 + (y1 - y0) * j / 6; essais.push([Math.hypot(x - cx, y - cy), x, y]); }
    essais.sort((p, q) => p[0] - q[0]);
    const bon = essais.find(([, x, y]) => [[0, 0], [-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1], [-1, 0], [1, 0]].every(([i, j]) => dedans(x + i * (w + 12), y + j * (h + 12))));
    return bon ? map.containerPointToLatLng([bon[1], bon[2]]) : null;
}

/* Partie de la carte vraiment à l'écran : sur l'iPad, la carte dépasse en bas de la page. */
function getNpfEcranCarte() {
    const t = map.getSize(), r = map.getContainer().getBoundingClientRect();
    return L.point(Math.min(t.x, innerWidth - r.left), Math.min(t.y, innerHeight - r.top));
}

/* Noms donnés à la carte NG, écran et alentours (ils arrivent déjà écrits quand on fait glisser la carte). */
function calculerNpfNomsCommunes() {
    const N = npfNomsCommunes, zoom = map.getZoom(), vue = map.getBounds(), large = vue.pad(0.4);
    const o = large.getWest(), e = large.getEast(), s = large.getSouth(), n = large.getNorth();
    /* Fichier des noms illisible : centre de chaque commune, comme avant. */
    const liste = N.liste.length ? N.liste : communesLabelData.map(c => ({ code: c.inseeCode, nom: c.name, pop: Number(c.population) || 0, lng: c.latLng.lng, lat: c.latLng.lat, bourg: null }));
    const actuelle = liste.length && currentCommune ? liste.find(c => isCurrentCommuneLabel({ inseeCode: c.code, name: c.nom })) : null;
    const places = new Map();
    for (const c of liste) {
        const p = c.bourg && c.bourg.zoom <= zoom ? c.bourg : c;
        if (p.lng >= o && p.lng <= e && p.lat >= s && p.lat <= n) places.set(c, p);
    }
    N.deplaces = 0;
    if (zoom >= NPF_NOMS_COMMUNES_PARTIE_ZOOM && N.liste.length) {
        const ecran = getNpfEcranCarte();
        for (const item of communesViewportLayerData) {
            if (!vue.intersects(item.bounds)) continue;
            const c = N.parCode.get(String(item.commune.codeInsee || ''));
            if (!c) continue;
            const p = places.get(c), q = p && map.latLngToContainerPoint([p.lat, p.lng]), [w, h] = mesurerNpfNomCommune(c.nom, zoom);
            if (q && q.x >= w && q.y >= h && q.x <= ecran.x - w && q.y <= ecran.y - h) continue;
            const v = placerNpfNomVisible(item.commune, c.nom, zoom, ecran);
            if (v) { places.set(c, v); N.deplaces += 1; }
        }
    }
    const rang = c => (c === actuelle ? 1e9 : c.pop);
    return [...places].sort((a, b) => rang(b[0]) - rang(a[0])).slice(0, NPF_NOMS_COMMUNES_MAX)
        .map(([c, p], k) => ({ type: 'Feature', properties: { t: c.nom, k }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }));
}

function renderVisibleCommuneLabels() {
    if (!map) return;
    const ecrire = areCommunesVisible && hasLoadedCommunes && map.getZoom() >= COMMUNES_DISPLAY_MIN_ZOOM && doitNpfEcrireNomsCommunes();
    if (ecrire) preparerNpfNomsCommunes();
    npfNomsCommunes.features = ecrire && npfNomsCommunes.etat !== 'non lu' ? calculerNpfNomsCommunes() : [];
    prevoirNpfCarteGpuCalque('communesNoms');
}

function getNpfNomsCommunesDiagLine() {
    const N = npfNomsCommunes;
    return `Noms des communes : ${N.etat === 'prêt' ? `${N.liste.length} places calculées (${N.edition})` : N.etat === 'illisible' ? 'fichier illisible (' + N.erreur + '), centres approchés' : 'pas encore lus'} | donnés à la carte ${N.features.length}, dont ${N.deplaces} replacé(s) dans la partie visible`;
}
