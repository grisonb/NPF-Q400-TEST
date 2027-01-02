/* ==========================================================================
   v18.30 — CARTE NG, étapes 4 à 6 : trafic, météo, RTBA, autres cartes et calques
   Les fonctions de l'app tournent telles quelles ; seule la SORTIE du dessin change pendant que la carte NG est affichée :
   - avions SafeSky, zones drone, Moyens Nationaux, équipe : dessinés par la carte NG (v18.31), plus rien sur la carte de l'app ;
   - RTBA, foudre, communes, départements, clignotement HT : les tracés posés par l'app sont relus au lieu d'être dessinés ;
   - radar, nuages, voile du vent, barbules et particules : donnés à la carte NG, ils suivent donc le doigt ;
   - autres fonds de carte : dalles lues par les fonctions de l'app (src/100), sans copier leurs règles.
   Carte NG éteinte : rien de ce fichier n'est exécuté.
   ========================================================================== */
const npfCarteGpuCalques = {
    traces: new Map(),      // calque -> tracés posés par l'app
    aLire: new Set(), prevu: false,
    images: {},             // radar, nuages, voile
    vent: '', particules: false,
    rtbaVisible: null,
    rtba: null,             // minuterie du clignotement
    geste: false,           // geste du pilote en cours : trafic et météo en attente
    avions: [], moyens: [], equipe: new Set(), equipeSignature: null, drones: [],
    alertes: false, alertesMoyens: false, clignotants: false,
    donnees: 0, donneesPire: 0,
    trafic: { max: 0, plus50: { n: 0, ms: 0, pire: 0 }, tous: { n: 0, ms: 0, pire: 0 } },
    htEssaiA: 0
};
const NPF_CARTE_GPU_VIDE = () => ({ type: 'FeatureCollection', features: [] });

/* ---------- Tracés : relus au lieu d'être dessinés ---------- */
const NPF_CARTE_GPU_RELEVE = {
    options: {}, _bounds: L.bounds([1e9, 1e9], [1e9 + 1, 1e9 + 1]),
    _initPath() {}, _bringToFront() {}, _bringToBack() {},
    _addPath(c) { const t = npfCarteGpuCalques.traces; if (!t.has(c.__npfCalque)) t.set(c.__npfCalque, new Set()); t.get(c.__npfCalque).add(c); prevoirNpfCarteGpuCalque(c.__npfCalque); },
    _removePath(c) { npfCarteGpuCalques.traces.get(c.__npfCalque)?.delete(c); prevoirNpfCarteGpuCalque(c.__npfCalque); },
    _updatePath(c) { prevoirNpfCarteGpuCalque(c.__npfCalque); },
    _updateStyle(c) { prevoirNpfCarteGpuCalque(c.__npfCalque); },
    _updatePoly(c) { prevoirNpfCarteGpuCalque(c.__npfCalque); },
    _updateCircle(c) { prevoirNpfCarteGpuCalque(c.__npfCalque); }
};
function calqueNpfCarteGpuDe(c) {
    const r = c.options.renderer, dans = groupe => !!groupe && groupe.getLayers().some(x => x === c || (x.hasLayer && x.hasLayer(c)));
    if (r && r === npfRtba.rendererActive) return 'rtbaActif';
    if (r && r === npfRtba.rendererUpcoming) return 'rtbaAVenir';
    if (r && r === npfFoudre.renderer) return 'foudre';
    if (r && r === npfHtBlinkRenderer) return 'htCligne';
    if (c.options.pane === 'trafficAdvisoryPane') return 'drones';       // v18.31
    if (c.options.pane !== 'overlayPane') return '';
    if (communesLayerGroup && communesLayerGroup.hasLayer(c)) return 'communes';
    return dans(departmentsLayerGroup) ? 'departements' : '';
}
const npfCarteGpuCouleurs = new Map();
let npfCarteGpuCouleurCtx = null;
function couleurNpfCarteGpu(couleur, opacite) {
    const cle = couleur + '|' + opacite;
    if (!npfCarteGpuCouleurs.has(cle)) {
        npfCarteGpuCouleurCtx = npfCarteGpuCouleurCtx || document.createElement('canvas').getContext('2d');
        npfCarteGpuCouleurCtx.fillStyle = '#000';
        npfCarteGpuCouleurCtx.fillStyle = couleur;
        const n = npfCarteGpuCouleurCtx.fillStyle, h = /^#(..)(..)(..)$/.exec(n);
        npfCarteGpuCouleurs.set(cle, h ? `rgba(${h.slice(1).map(x => parseInt(x, 16)).join(',')},${opacite})` : n);
    }
    return npfCarteGpuCouleurs.get(cle);
}
function traceNpfCarteGpu(c, k) {
    const o = c.options, p = { k, c: couleurNpfCarteGpu(o.color, o.stroke === false ? 0 : o.opacity), w: o.stroke === false ? 0 : o.weight };
    const rempli = o.fill === undefined || o.fill === null ? !(c instanceof L.Polyline) || c instanceof L.Polygon : !!o.fill;
    if (rempli && o.fillOpacity > 0) p.fc = couleurNpfCarteGpu(o.fillColor || o.color, o.fillOpacity);
    if (o.dashArray) p.d = String(o.dashArray);
    if (c instanceof L.Circle) {
        const q = c.getLatLng(), r = c.getRadius() / 6371000 * 180 / Math.PI, tour = [];
        for (let i = 0; i <= 96; i += 1) { const a = i * Math.PI / 48; tour.push([q.lng + r * Math.sin(a) / Math.cos(q.lat * Math.PI / 180), q.lat + r * Math.cos(a)]); }
        return { type: 'Feature', properties: p, geometry: { type: 'Polygon', coordinates: [tour] } };
    }
    if (c instanceof L.CircleMarker) {
        const q = c.getLatLng();
        p.r = o.radius;
        p.fc = p.fc || 'rgba(0,0,0,0)';
        return { type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [q.lng, q.lat] } };
    }
    const lieux = c.getLatLngs();
    if (c.__npfGeoDe !== lieux) { c.__npfGeoDe = lieux; c.__npfGeo = c.toGeoJSON(false).geometry; }      // une commune revient à chaque geste
    return { type: 'Feature', properties: p, geometry: c.__npfGeo };
}
/* Codes des départements, noms des communes : texte et tailles relus dans l'icône fabriquée par l'app. */
function nomNpfCarteGpu(marqueur) {
    const html = String(marqueur.options.icon?.options?.html || ''), px = nom => { const m = new RegExp('[;"\\s]' + nom + ':([^;]+);').exec(html); return m ? m[1].split(/\s+/).map(parseFloat) : [0]; };
    const boite = document.createElement('div'), s = px('font-size')[0], marges = px('padding'), bord = px('border')[0] || 0, max = px('max-width')[0];
    boite.innerHTML = html.replace(/style="[^"]*"/, '');
    let t = boite.textContent.trim();
    if (max) {
        const g = npfCarteGpuCouleurCtx || (npfCarteGpuCouleurCtx = document.createElement('canvas').getContext('2d')), place = max;
        g.font = `700 ${s}px -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Arial,sans-serif`;
        if (g.measureText(t).width > place) { while (t.length > 1 && g.measureText(t + '…').width > place) t = t.slice(0, -1); t += '…'; }
    }
    const q = marqueur.getLatLng();
    return { type: 'Feature', properties: { t, s, e: [(marges[1] + bord) / s, (marges[0] + bord) / s], b: 'boite-dep-' + bord, k: -q.lat }, geometry: { type: 'Point', coordinates: [q.lng, q.lat] } };
}
function lireNpfCarteGpuCalque(id) {
    const noms = (groupe, visible) => (groupe && visible ? groupe.getLayers().map(nomNpfCarteGpu) : []);
    if (id === 'communesNoms') return npfNomsCommunes.features;      // v18.35 (src/253)
    if (id === 'departementsNoms') return noms(departmentsLabelsLayer, areDepartmentsVisible);
    if (/^rtba/.test(id) && !npfRtba.visible) return [];      // éteint : l'app masque son calque, sans retirer ses tracés
    if (id === 'drones') {
        npfCarteGpuCalques.drones = [...(npfCarteGpuCalques.traces.get(id) || [])];
        return npfCarteGpuCalques.drones.map((c, k) => { const f = traceNpfCarteGpu(c, k); f.properties.n = k; return f; });
    }
    return [...(npfCarteGpuCalques.traces.get(id) || [])].map(traceNpfCarteGpu);
}
/* Relu une seule fois, quand l'app a fini de poser ses tracés. */
function prevoirNpfCarteGpuCalque(id) {
    const C = npfCarteGpuCalques;
    C.aLire.add(id);
    if (id === 'communes' || id === 'departements') C.aLire.add(id + 'Noms');
    if (C.prevu) return;
    C.prevu = true;
    Promise.resolve().then(() => {
        C.prevu = false;
        const ids = [...C.aLire];
        C.aLire.clear();
        const S = npfCarteGpu;
        if (!S.module || S.etat !== 'active') return;
        try { ids.forEach(i => S.module.majCalque(i, { type: 'FeatureCollection', features: lireNpfCarteGpuCalque(i) })); } catch (e) { erreurNpfCarteGpu(e); }
    });
}
function opaciteNpfCarteGpu(id, k) { npfCarteGpu.module?.opacite(id, k); }

/* ---------- RTBA à venir : clignotement de l'app (style.css), relevé sur son calque masqué ---------- */
function cadencerNpfCarteGpuRtba() {
    const C = npfCarteGpuCalques;
    if (C.rtba) return;
    C.rtba = setInterval(() => {
        const pane = map.getPane('npfRtbaAVenirPane');
        if (document.hidden || !pane) return;
        battreNpfCarteGpuTrafic();       // v18.31
        opaciteNpfCarteGpu('rtbaAVenir', pane.classList.contains('npf-rtba-clignote') ? Number(getComputedStyle(pane).opacity) : 1);
    }, 120);
}
function majNpfCarteGpuRtba() {
    const C = npfCarteGpuCalques;
    if (C.rtbaVisible === npfRtba.visible) return;
    C.rtbaVisible = npfRtba.visible;
    ['rtbaActif', 'rtbaAVenir'].forEach(prevoirNpfCarteGpuCalque);
}
/* Éléments de la carte de l'app (masquée) sous un point : « le doigt est-il sur autre chose qu'une zone ? » (src/370). */
function pileNpfCarteGpu(x, y) {
    const racine = document.documentElement;
    racine.classList.remove('npf-carte-gpu-active');
    try { return document.elementsFromPoint(x, y).filter(el => map.getContainer().contains(el)); } finally { racine.classList.add('npf-carte-gpu-active'); }
}

/* ---------- Images : radar, nuages, voile du vent ---------- */
const NPF_CARTE_GPU_IMAGES = { npfRadarPane: 'radar', npfNuagesPane: 'nuages', npfVentVoilePane: 'voile' };
const NpfCarteGpuImage = L.Layer.extend({
    initialize(url, bornes, options) { this._url = url; this._bornes = L.latLngBounds(bornes); L.setOptions(this, options); this._id = NPF_CARTE_GPU_IMAGES[options.pane]; },
    onAdd() { this._donner(); },
    onRemove() { npfCarteGpu.module?.majImage(this._id, null); },
    /* L'app change l'adresse puis l'emprise : donnés ensemble. */
    _donner() {
        if (this._prevu) return;
        this._prevu = true;
        Promise.resolve().then(() => {
            this._prevu = false;
            if (!this._map || !npfCarteGpu.module) return;
            const b = this._bornes, o = b.getWest(), e = b.getEast(), n = b.getNorth(), s = b.getSouth();
            try { npfCarteGpu.module.majImage(this._id, { url: new URL(this._url, location.href).href, coordinates: [[o, n], [e, n], [e, s], [o, s]], opacite: this.options.opacity }); } catch (x) { erreurNpfCarteGpu(x); }
        });
    },
    setUrl(url) { this._url = url; this._donner(); return this; },
    setBounds(b) { this._bornes = L.latLngBounds(b); this._donner(); return this; },
    setOpacity(o) { this.options.opacity = o; this._donner(); return this; },
    getElement() { return null; }
});
L.imageOverlay = (url, bornes, options) => new NpfCarteGpuImage(url, bornes, options);

/* ---------- Vent : barbules (mêmes points, mêmes dessins) et particules au sol ---------- */
function majNpfCarteGpuVent(etat, dec) {
    const C = npfCarteGpuCalques, m = npfCarteGpu.module;
    if (!m) return;
    if (C.particules) { C.particules = false; m.majParticules(null); }
    if (!etat) { if (C.vent) { C.vent = ''; m.majCalque('vent', null); } npfVent.barbules = 0; return; }
    const g = etat.doc.grille, latMil = g.nord - (g.nj - 1) * g.pas / 2, lonMil = g.ouest + (g.ni - 1) * g.pas / 2, jMil = Math.floor(g.nj / 2);
    const point = (la, lo) => map.latLngToContainerPoint([la, lo]);
    const dx = Math.abs(point(latMil, g.ouest + g.pas).x - point(latMil, g.ouest).x) || 1;
    const dy = Math.abs(point(g.nord - jMil * g.pas, lonMil).y - point(g.nord - (jMil - 1) * g.pas, lonMil).y) || 1;
    const [si, sj] = npfVentPas(dx, dy);
    npfVent.pas = Math.max(si, sj);
    /* Trois écrans de large et de haut : un glissement ou un pincement ne découvre pas de zone vide. */
    const vue = map.getBounds().pad(1), pres = map.getBounds().pad(NPF_VENT_MARGE), features = [];
    let n = 0;
    for (let j = 0; j < g.nj; j += sj) {
        const lat = g.nord - j * g.pas;
        if (lat > vue.getNorth() || lat < vue.getSouth()) continue;
        for (let i = 0; i < g.ni; i += si) {
            const lon = g.ouest + i * g.pas;
            if (lon < vue.getWest() || lon > vue.getEast()) continue;
            const k = j * g.ni + i, f = dec.f[k], d = dec.d[k];
            if (f === 255 || d === 255) continue;
            if (pres.contains([lat, lon])) n += 1;
            features.push({ type: 'Feature', properties: f < 3 ? { i: 'vent-calme', a: 0 } : { i: `vent-${Math.round(f / 5)}-${npfVentClasse(f)}`, a: d * 2 }, geometry: { type: 'Point', coordinates: [lon, lat] } });
        }
    }
    C.vent = 'barbules';
    npfVent.barbules = n;
    m.majCalque('vent', { type: 'FeatureCollection', features });
}
/* Une barbule, pointée vers le nord : la carte NG la tourne. */
function imageNpfCarteGpuVent(id, dpr) {
    const cote = 84, toile = document.createElement('canvas'), m = /^vent-(\d+)-(\d+)$/.exec(id);
    toile.width = toile.height = cote * dpr;
    const g = toile.getContext('2d'), trait = new Path2D(), plein = new Path2D(), couleur = NPF_VENT_CLASSES[m ? Number(m[2]) : 0].couleur;
    g.scale(dpr, dpr);
    if (m) npfVentTracer(trait, plein, cote / 2, cote / 2, 0, -1, Number(m[1])); else trait.arc(cote / 2, cote / 2, 3.5, 0, Math.PI * 2);
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = 'rgba(15, 23, 42, 0.62)';
    g.lineWidth = 3.6;
    g.stroke(trait); g.stroke(plein);
    g.strokeStyle = g.fillStyle = couleur;
    g.lineWidth = 1.8;
    g.stroke(trait); g.fill(plein);
    return g.getImageData(0, 0, toile.width, toile.height);
}
/* Particules : le canvas animé par l'app (src/440), posé sur la carte NG à la vue pour laquelle il est calculé. */
function poserNpfCarteGpuParticules(canvas) {
    const m = npfCarteGpu.module;
    if (!m || !canvas.width || !canvas.height) return;
    const coin = (x, y) => { const q = map.containerPointToLatLng([x, y]); return [q.lng, q.lat]; }, w = canvas.width, h = canvas.height;
    npfCarteGpuCalques.particules = true;
    m.majParticules({ canvas, coordinates: [coin(0, 0), coin(w, 0), coin(w, h), coin(0, h)] });
}

/* ---------- Clignotement HT ---------- */
function isNpfCarteGpuHtVisible() {
    const C = npfCarteGpuCalques, nm = getCurrentNpfScaleNm();
    if (!showHighVoltageLinesLayer || !isNpfHeavyOverlayBaseMapAllowed() || (Number.isFinite(nm) && nm >= HIGH_VOLTAGE_LINES_HIDE_SCALE_NM - 0.000001)) return false;
    if (npfHtBlinkSettings.all || hasLoadedHighVoltageLines) return true;
    /* « Autour de l'avion / du feu » : l'app a besoin de ses lignes pour couper celles du cercle. */
    if (!isHighVoltageLinesLoading && Date.now() - C.htEssaiA > 15000) { C.htEssaiA = Date.now(); loadHighVoltageLinesLayerData().catch(() => {}); }
    return false;
}

/* ---------- v18.31 — Trafic, Moyens Nationaux, équipe : dessinés par la carte NG, plus aucun élément de page ----------
 * Avant (v18.30), chaque avion restait un élément HTML au-dessus de la carte NG. Le navigateur gardait pour chacun une grande image (vecteur
 * vitesse : 560 × 560 points) et la refaisait 20 fois par seconde. Ici : une source par type de trafic, mise à jour d'un bloc, et des images
 * partagées (un dessin par type d'appareil et par couleur, jamais un par avion). Règles, textes et couleurs : ceux de l'app (src/140, src/180,
 * src/300, style.css lu sur de vrais éléments). */
const NPF_CARTE_GPU_TRAFIC_MS = 200;       // positions données au plus 5 fois par seconde, et seulement si un avion a bougé à l'écran
const NPF_CARTE_GPU_TEXTE = 12.5;          // taille de base des étiquettes de trafic (carte-gpu.js, couchesAvions)
const npfCarteGpuStyles = new Map(), npfCarteGpuSvg = new Map(), npfCarteGpuMesures = new Map();
let npfCarteGpuRegle = null;
/* Lecture, une seule fois par cas, sur un vrai élément de l'app posé hors de l'écran. */
function lireNpfCarteGpuStyle(cle, html, lire) {
    if (!npfCarteGpuStyles.has(cle)) {
        const boite = document.createElement('div');
        boite.style.cssText = 'position:absolute;left:-600px;top:-600px;width:200px;height:200px;visibility:hidden';
        boite.innerHTML = html;
        map.getContainer().appendChild(boite);
        try { npfCarteGpuStyles.set(cle, lire(boite)); } finally { boite.remove(); }
    }
    return npfCarteGpuStyles.get(cle);
}
const enveloppeNpfCarteGpuAvion = (type, etat, suivi, dedans) => `<div class="leaflet-marker-icon traffic-aircraft-icon"><span class="traffic-aircraft-symbol-wrap traffic-altitude-${etat} traffic-status-${etat === 'grounded' ? 'grounded' : 'airborne'} traffic-type-${type}${suivi ? ' traffic-aircraft-tracked' : ''}">${dedans}</span></div>`;
const enveloppeNpfCarteGpuSilhouette = (type, etat) => enveloppeNpfCarteGpuAvion(type, etat, false, `<span class="traffic-aircraft-arrow"><svg viewBox="0 0 64 64">${npfCarteGpuSvg.get(type)}</svg></span>`);
const enveloppeNpfCarteGpuMoyen = (type, off) => `<div class="leaflet-marker-icon global-link-aircraft-marker"><div class="global-link-aircraft-symbol${off ? ' stale' : ''} glr-type-${type}"><span class="global-link-aircraft-silhouette"><svg viewBox="0 0 64 64">${npfCarteGpuSvg.get(type)}</svg></span></div></div>`;
const pxNpfCarteGpu = v => parseFloat(v) || 0;
function boiteNpfCarteGpu(el, texte1, texte2, fleche) {
    const s = getComputedStyle(el), t = q => { const e = q && el.querySelector(q); return e ? pxNpfCarteGpu(getComputedStyle(e).fontSize) : 0; };
    return {
        fond: s.backgroundColor, bord: s.borderTopColor, ep: pxNpfCarteGpu(s.borderTopWidth), rayon: pxNpfCarteGpu(s.borderTopLeftRadius), encre: s.color,
        px: pxNpfCarteGpu(s.paddingLeft), py: pxNpfCarteGpu(s.paddingTop), min: pxNpfCarteGpu(s.minWidth), s1: t(texte1), s2: t(texte2), st: t(fleche)
    };
}
function styleNpfCarteGpuEtiquette(etat, suivi, altSeule) {
    return lireNpfCarteGpuStyle(`e|${etat}|${suivi}|${altSeule}`, enveloppeNpfCarteGpuAvion('airplane', etat, suivi, `<svg><path class="traffic-speed-vector-path"></path></svg><span class="traffic-aircraft-altitude-label${altSeule ? ' traffic-label-alt-seule' : ''}">
        <span class="traffic-label-line traffic-label-line-primary">A</span><span class="traffic-label-line traffic-label-line-secondary"><span class="traffic-label-altitude-value">1</span><span class="traffic-vertical-trend traffic-trend-climb">↗︎</span></span></span>`),
    b => ({ ...boiteNpfCarteGpu(b.querySelector('.traffic-aircraft-altitude-label'), '.traffic-label-line-primary', '.traffic-label-altitude-value', '.traffic-vertical-trend'), vecteur: getComputedStyle(b.querySelector('path')).stroke }));
}
/* Même couleur de trait que l'app (src/140 updateTrafficMarkerLabelConnector) : la forme pleine du symbole, sinon ses lignes. */
function couleurNpfCarteGpuSymbole(type, etat) {
    return lireNpfCarteGpuStyle(`c|${type}|${etat}`, enveloppeNpfCarteGpuSilhouette(type, etat), b => {
        const plein = b.querySelector('.ss-fill'), ligne = b.querySelector('.ss-line');
        return plein ? getComputedStyle(plein).fill : ligne ? getComputedStyle(ligne).stroke : '#080c13';
    });
}
function largeurNpfCarteGpuTexte(texte, taille) {
    if (!texte) return 0;
    if (npfCarteGpuMesures.size > 2000) npfCarteGpuMesures.clear();
    if (!npfCarteGpuMesures.has(texte)) {
        npfCarteGpuRegle = npfCarteGpuRegle || document.createElement('canvas').getContext('2d');
        npfCarteGpuRegle.font = '900 100px "Helvetica Neue",Arial,sans-serif';
        npfCarteGpuMesures.set(texte, npfCarteGpuRegle.measureText(texte).width / 100);
    }
    return npfCarteGpuMesures.get(texte) * taille;
}
/* Textes et taille d'une étiquette. Trop courte pour la largeur voulue : complétée par des espaces insécables, comme la boîte de l'app. */
/* v18.37 — marges du haut et du bas (px) qui centrent le texte dans la boîte. MapLibre ne pose pas la ligne d'écriture au même
 * endroit selon l'échelle du texte, la flèche et l'ancre : texte jusqu'à 4 px trop bas, bande vide au-dessus. Même calcul que lui :
 * unité = 1/24 de la taille du texte, ligne de 1,05, ligne d'écriture à 27,5 unités, capitale de 0,72. lignes : [échelle, flèche px]. */
function margesNpfCarteGpuTexte(lignes, h, ep, ancre) {
    const a = 1.05 * 24, px = NPF_CARTE_GPU_TEXTE / 24, b = /^top/.test(ancre) ? 0 : /^bottom/.test(ancre) ? 1 : 0.5;
    const plus = lignes.map(([k, fleche]) => Math.max(0, fleche / px - 24 * k)), hauts = lignes.map(([k], i) => a * k + plus[i]), total = hauts.reduce((x, y) => x + y, 0);
    const base = Math.max(...hauts) === a ? 0.5 * a - 17 - b * (lignes.length * a - total) : 0, n = lignes.length - 1;
    const haut = base + plus[0] + (27.5 - 0.72 * 24) * lignes[0][0], bas = base + total - hauts[n] + plus[n] + 27.5 * lignes[n][0];
    const demi = v => Math.round(v * 2) / 2, marge = demi(h / 2 - ep - (haut + bas) / 2 * px);
    return [Math.max(-ep, marge), Math.max(-ep, demi(h - 2 * ep - total * px - marge))];
}
function texteNpfCarteGpuEtiquette(s, un, deux, tendance, largeurVoulue, hauteurVoulue, ancre) {
    const large = Math.max(largeurNpfCarteGpuTexte(un, s.s1), largeurNpfCarteGpuTexte(deux, s.s2) + (tendance ? s.st + 6 : 0));
    const cote = 2 * (s.px + s.ep), w = Math.max(large + cote, largeurVoulue), espace = largeurNpfCarteGpuTexte('\u00a0', un ? s.s1 : s.s2);
    const n = Math.max(0, Math.round((w - cote - (un ? largeurNpfCarteGpuTexte(un, s.s1) : large)) / espace / 2)), marge = w > large + cote ? '\u00a0'.repeat(n) : '';
    const p = { k1: s.s1 / NPF_CARTE_GPU_TEXTE, k2: s.s2 / NPF_CARTE_GPU_TEXTE, c: s.encre };
    if (un) p.l1 = marge + un + marge + (deux || tendance ? '\n' : ''); else deux = marge + deux;
    p.l2 = deux + (tendance ? '\u00a0' : un ? '' : marge);
    if (tendance) p.tt = tendance;
    const texte = ((un ? s.s1 : 0) + (deux || tendance ? s.s2 : 0)) * 1.08, h = Math.max(hauteurVoulue, texte + 2 * (s.py + s.ep));
    const seconde = [p.k2, tendance ? s.st : 0], [haut, bas] = margesNpfCarteGpuTexte(un ? (deux || tendance ? [[p.k1, 0], seconde] : [[p.k1, 0]]) : [seconde], h, s.ep, ancre);
    p.b = ['tb', s.fond, s.bord, s.ep, s.rayon, s.px, haut, bas].join('|');
    return { p, w, h, haut, bas };
}
const NPF_CARTE_GPU_ANCRES = { top: [0, 1], 'top-right': [-1, 1], right: [-1, 0], 'bottom-right': [-1, -1], bottom: [0, -1], 'bottom-left': [1, -1], left: [1, 0], 'top-left': [1, 1] };
const pointNpfCarteGpu = (lng, lat, properties) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lng, lat] } });
/* Trait symbole -> étiquette : longueur au pas de 4 px (le bout est caché sous l'étiquette), pour partager les images. */
function traitNpfCarteGpu(p, dx, dy, epaisseur, couleur) {
    p.t = ['tc', Math.max(4, Math.round(Math.hypot(dx, dy) / 4) * 4), epaisseur, couleur].join('|');
    p.ta = Math.round(Math.atan2(dx, -dy) * 1800 / Math.PI) / 10;
}
function decrireNpfCarteGpuAvion(entree) {
    const d = decrireTrafficMarker(entree.aircraft), type = d.visual.className, etat = entree.aircraft.isGrounded ? 'grounded' : d.altitudeState.className.replace('traffic-altitude-', '');
    if (!npfCarteGpuSvg.has(type)) npfCarteGpuSvg.set(type, d.visual.svg);
    const s = styleNpfCarteGpuEtiquette(etat, d.isTrackedAircraft, d.labelAltOnly), p = { i: `ts|${type}|${etat}` };
    if (d.proximityAlert) p.al = 1;
    if (d.shouldBlinkSource) p.bl = 1;
    if (d.vectorLengthPx > 0) {
        const vire = Math.max(-70, Math.min(70, (Number(entree.aircraft.turnRateDegPerSec) || 0) * TRAFFIC_VECTOR_TURN_HORIZON_SECONDS));
        p.v = ['tv', Math.round(d.vectorLengthPx), Math.abs(vire) < 2 ? 0 : Math.round(vire / 5) * 5 || Math.sign(vire) * 3, s.vecteur].join('|');
    }
    let zone = null;
    if (d.avecEtiquette) {
        const tendance = d.verticalTrend.symbol ? ['tt', d.verticalTrend.className, s.st].join('|') : '';
        const ancre = d.labelAnchorClass.replace('traffic-label-anchor-', '');
        const e = texteNpfCarteGpuEtiquette(s, d.firstLineParts.join('\u00a0\u00a0\u00a0'), d.permanentAltitude ? String(d.permanentAltitude) : '', tendance, d.isTrackedAircraft ? 0 : s.min, 0, ancre);
        const [ax, ay] = NPF_CARTE_GPU_ANCRES[ancre], x = d.altitudeLabelLeft - 21, y = d.altitudeLabelTop - 21;
        Object.assign(p, e.p, { a: ancre, o: [(x + ax * (s.px + s.ep)) / NPF_CARTE_GPU_TEXTE, (y + (ay > 0 ? e.haut + s.ep : ay < 0 ? -e.bas - s.ep : (e.haut - e.bas) / 2)) / NPF_CARTE_GPU_TEXTE] });
        const cx = x + ax * e.w / 2, cy = y + ay * e.h / 2;
        traitNpfCarteGpu(p, cx, cy, 4, couleurNpfCarteGpuSymbole(type, etat));
        zone = [cx, cy, e.w / 2, e.h / 2];
    }
    entree.gpu = { p, tourne: !!d.visual.directional, zone };
}
/* Avions reçus : liste refaite. Positions : la même liste, déplacée. */
function majNpfCarteGpuTrafic() {
    const C = npfCarteGpuCalques, liste = [];
    if (showTrafficLayer) trafficMarkerRegistry.forEach(e => {
        if (!e || !e.marker || !e.aircraft) return;
        try { decrireNpfCarteGpuAvion(e); } catch (erreur) { console.warn('Avion non dessiné :', erreur); return; }
        liste.push(e);
    });
    C.avions = liste;
    C.alertes = liste.some(e => e.gpu.p.al);
    C.clignotants = liste.some(e => e.gpu.p.bl);
    donnerNpfCarteGpuTrafic();
}
function donnerNpfCarteGpuTrafic() {
    const C = npfCarteGpuCalques, S = npfCarteGpu;
    if (!S.module || S.etat !== 'active') return;
    const t0 = performance.now(), features = C.avions.map((e, k) => {
        const q = e.marker.getLatLng(), route = Number.isFinite(e.renderedTrack) ? e.renderedTrack : 0;
        e.gpu.donne = [q.lat, q.lng, route];
        return pointNpfCarteGpu(q.lng, q.lat, { ...e.gpu.p, k, r: e.gpu.tourne ? Math.round(route * 10) / 10 : 0, vr: Math.round(route * 10) / 10 });
    });
    try { S.module.majCalque('trafic', { type: 'FeatureCollection', features }); } catch (e) { erreurNpfCarteGpu(e); }
    C.donnees += 1;
    C.donneesPire = Math.max(C.donneesPire, performance.now() - t0);
}
function deplacerNpfCarteGpuTrafic() {
    const parDegre = 256 * Math.pow(2, map.getZoom()) / 360;       // points d'écran par degré de longitude
    if (npfCarteGpuCalques.avions.some(e => {
        const q = e.marker.getLatLng(), d = e.gpu.donne;
        return !d || Math.abs(q.lng - d[1]) * parDegre > 0.7 || Math.abs(q.lat - d[0]) * parDegre * 1.4 > 0.7 || Math.abs((((Number(e.renderedTrack) || 0) - d[2] + 540) % 360) - 180) > 2;
    })) donnerNpfCarteGpuTrafic();
}
function majNpfCarteGpuMoyens(liste) {
    const C = npfCarteGpuCalques;
    C.moyens = liste;
    if (!npfCarteGpu.module) return;
    const features = liste.map((m, k) => {
        const type = m.visuel.className, off = m.item.stale ? 1 : 0, p = { i: `tm|${type}|${off}`, k, r: 0 };
        if (!npfCarteGpuSvg.has(type)) npfCarteGpuSvg.set(type, m.visuel.svg);
        if (m.alerte) p.al = 1;
        if (m.etiquette) {
            const s = lireNpfCarteGpuStyle(`m|${off}|${m.altSeule}|${m.altitude ? 1 : 0}`, `<div class="leaflet-marker-icon global-link-aircraft-label-marker"><div class="global-link-aircraft-label${m.altSeule ? ' glr-label-alt-seule' : ''}${off ? ' stale' : ''}${m.altitude ? ' glr-with-altitude' : ''}"><span class="glr-label-name">A</span><span class="glr-label-altitude">1</span></div></div>`,
                b => boiteNpfCarteGpu(b.querySelector('.global-link-aircraft-label'), '.glr-label-name', '.glr-label-altitude', null));
            const sens = m.altSeule ? npfGlobalLinkAltitudeTrends.get(getGlobalLinkTrendKey(m.item))?.trend : '';
            const e = texteNpfCarteGpuEtiquette({ ...s, st: 16.5 }, m.altSeule ? '' : m.item.name, m.altitude, sens === 'climb' || sens === 'descent' ? `tt|traffic-trend-${sens}|16.5` : '', m.etiquette.w, m.etiquette.h, 'center');
            Object.assign(p, e.p, { a: 'center', o: [m.etiquette.dx / NPF_CARTE_GPU_TEXTE, (m.etiquette.dy + (e.haut - e.bas) / 2) / NPF_CARTE_GPU_TEXTE] });
            traitNpfCarteGpu(p, m.etiquette.dx, m.etiquette.dy, 5, off ? '#8b5a2b' : '#198754');       // couleurs du trait de l'app (src/180)
        }
        return pointNpfCarteGpu(m.item.lon, m.item.lat, p);
    });
    C.alertesMoyens = liste.some(m => m.alerte);
    try { npfCarteGpu.module.majCalque('moyens', { type: 'FeatureCollection', features }); } catch (e) { erreurNpfCarteGpu(e); }
}
/* Équipe : rond, textes, couleurs et décalage relus dans l'icône fabriquée par l'app (src/300). */
const estNpfCarteGpuEquipe = c => c instanceof L.Marker && c.options.icon?.options?.className === 'chat-location-marker';
function majNpfCarteGpuEquipe() {
    const C = npfCarteGpuCalques, signature = [...C.equipe].map(m => { const q = m.getLatLng(); return q.lat + '|' + q.lng + '|' + m.options.icon.options.html; }).join('¦');
    if (signature === C.equipeSignature || !npfCarteGpu.module) return;
    C.equipeSignature = signature;
    const features = [...C.equipe].map((m, k) => {
        const b = document.createElement('div');
        b.innerHTML = m.options.icon.options.html;
        const [rond, bulle] = b.firstElementChild.children, q = m.getLatLng(), t = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(bulle.style.transform) || [0, 0, 0];
        const texte = bulle.innerHTML.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''), lire = document.createElement('textarea');
        lire.innerHTML = texte;
        const lignes = lire.value.split('\n').map(x => x.trim()), l = Math.max(44 - 14, ...lignes.map(x => largeurNpfCarteGpuTexte(x, 11))), dx = 16 + Number(t[1]), dy = Number(t[2]);
        m._npfGpuZone = [dx + l / 2 + 7, dy, l / 2 + 7, lignes.length * 6.4 + 4];
        const [haut, bas] = margesNpfCarteGpuTexte(lignes.map(() => [11 / NPF_CARTE_GPU_TEXTE, 0]), lignes.length * 11 * 1.05 + 8, 1, 'left');
        return pointNpfCarteGpu(q.lng, q.lat, { k, op: Number(b.firstElementChild.style.opacity) || 1, f: rond.style.background || rond.style.backgroundColor, l1: lignes.join('\n'), l2: '', k1: 11 / NPF_CARTE_GPU_TEXTE, k2: 11 / NPF_CARTE_GPU_TEXTE, c: '#111111', a: 'left', o: [(dx + 7) / NPF_CARTE_GPU_TEXTE, (dy + (haut - bas) / 2) / NPF_CARTE_GPU_TEXTE], b: ['tb', '#ffffff', bulle.style.borderColor || '#2563eb', 1, 8, 6, haut, bas].join('|') });
    });
    try { npfCarteGpu.module.majCalque('equipe', { type: 'FeatureCollection', features }); } catch (e) { erreurNpfCarteGpu(e); }
}

/* ---------- Images partagées du trafic ---------- */
function toileNpfCarteGpu(w, h, dpr) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * dpr);
    c.height = Math.ceil(h * dpr);
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.lineCap = g.lineJoin = 'round';
    return { c, g, w, h };
}
/* Silhouette SVG de l'app, avec les couleurs et épaisseurs que style.css lui donne. */
function tracerNpfCarteGpuSilhouette(g, svg, x, y, taille) {
    const k = taille / 64;
    svg.querySelectorAll('path, circle, ellipse, rect').forEach(el => {
        const s = getComputedStyle(el), n = a => Number(el.getAttribute(a)) || 0, brut = new Path2D(el.tagName === 'path' ? el.getAttribute('d') : undefined), p = new Path2D();
        if (el.tagName === 'circle') brut.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2);
        if (el.tagName === 'ellipse') brut.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2);
        if (el.tagName === 'rect') brut.rect(n('x'), n('y'), n('width'), n('height'));
        p.addPath(brut, new DOMMatrix([k, 0, 0, k, x, y]));
        if (s.fill !== 'none') { g.fillStyle = s.fill; g.fill(p); }
        const l = pxNpfCarteGpu(s.strokeWidth);
        if (s.stroke !== 'none' && l > 0) { g.strokeStyle = s.stroke; g.lineWidth = s.vectorEffect === 'non-scaling-stroke' ? l : l * k; g.stroke(p); }
    });
}
function imageNpfCarteGpuTrafic(id, dpr) {
    const [genre, a, b, c] = id.split('|');
    if (genre === 'ts') return lireNpfCarteGpuStyle('i|' + id, enveloppeNpfCarteGpuSilhouette(a, b), boite => {
        const svg = boite.querySelector('svg'), s = getComputedStyle(svg), taille = pxNpfCarteGpu(s.width) || 28, halo = Math.max(1, ...[...String(s.filter).matchAll(/\)\s*(-?[\d.]+)px/g)].map(m => Math.abs(m[1])));
        const cote = Math.ceil(taille + 8), dessin = toileNpfCarteGpu(cote, cote, dpr), blanc = toileNpfCarteGpu(cote, cote, dpr), t = toileNpfCarteGpu(cote, cote, dpr);
        tracerNpfCarteGpuSilhouette(dessin.g, svg, (cote - taille) / 2, (cote - taille) / 2, taille);
        blanc.g.drawImage(dessin.c, 0, 0, cote, cote);
        blanc.g.globalCompositeOperation = 'source-in';
        blanc.g.fillStyle = '#fff';
        blanc.g.fillRect(0, 0, cote, cote);
        t.g.shadowColor = 'rgba(15,23,42,.28)';
        t.g.shadowBlur = 1;
        t.g.shadowOffsetY = dpr;
        for (let i = 0; i < 8; i += 1) t.g.drawImage(blanc.c, halo * Math.cos(i * Math.PI / 4), halo * Math.sin(i * Math.PI / 4), cote, cote);
        t.g.shadowColor = 'transparent';
        t.g.drawImage(dessin.c, 0, 0, cote, cote);
        return t.g.getImageData(0, 0, t.c.width, t.c.height);
    });
    if (genre === 'tm') return lireNpfCarteGpuStyle('i|' + id, enveloppeNpfCarteGpuMoyen(a, b === '1'), boite => {
        const rond = boite.querySelector('.global-link-aircraft-symbol'), s = getComputedStyle(rond), svg = rond.querySelector('svg'), l = pxNpfCarteGpu(s.width), bord = pxNpfCarteGpu(s.borderTopWidth), t = toileNpfCarteGpu(l + 14, l + 14, dpr), m = (l + 14) / 2;
        const cercle = (r, couleur, ombre) => { t.g.shadowColor = ombre || 'transparent'; t.g.shadowBlur = ombre ? 8 * dpr / 2 : 0; t.g.shadowOffsetY = ombre ? 2 * dpr : 0; t.g.fillStyle = couleur; t.g.beginPath(); t.g.arc(m, m, r, 0, Math.PI * 2); t.g.fill(); };
        cercle(l / 2 + 1, 'rgba(255,255,255,.92)', 'rgba(0,0,0,.38)');
        cercle(l / 2, s.borderTopColor);
        cercle(l / 2 - bord, '#ffffff');
        const taille = pxNpfCarteGpu(getComputedStyle(svg).width);
        tracerNpfCarteGpuSilhouette(t.g, svg, m - taille / 2, m - taille / 2, taille);
        return t.g.getImageData(0, 0, t.c.width, t.c.height);
    });
    let t;
    if (genre === 'tv') {       // vecteur vitesse : même tracé que l'app, départ au bas de l'image, au milieu
        const l = Number(a), d = buildTrafficCurvedVectorPath(l, Number(b) / TRAFFIC_VECTOR_TURN_HORIZON_SECONDS), el = document.createElementNS('http://www.w3.org/2000/svg', 'path'), o = TRAFFIC_VECTOR_CANVAS_CENTER_PX, p = new Path2D();
        el.setAttribute('d', d);
        const reel = el.getTotalLength() / l, large = 2 * Math.ceil(Math.abs(Math.sin(Number(b) * Math.PI / 180)) * l + 8);
        t = toileNpfCarteGpu(large, l + 16, dpr);
        t.g.setLineDash([TRAFFIC_VECTOR_SEGMENT_LENGTH_PX * reel, TRAFFIC_VECTOR_SEGMENT_GAP_PX * reel]);
        t.g.lineWidth = 4;
        p.addPath(new Path2D(d), new DOMMatrix([1, 0, 0, 1, large / 2 - o, l + 8 - o]));
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([x, y]) => { t.g.save(); t.g.translate(x, y); t.g.strokeStyle = 'rgba(255,255,255,.98)'; t.g.stroke(p); t.g.restore(); });
        t.g.strokeStyle = c;
        t.g.stroke(p);
    } else if (genre === 'tc') {        // trait symbole -> étiquette
        const l = Number(a), e = Number(b);
        t = toileNpfCarteGpu(e + 4, l + 16, dpr);
        t.g.lineWidth = e;
        t.g.strokeStyle = c;
        t.g.beginPath();
        t.g.moveTo(e / 2 + 2, l + 8);
        t.g.lineTo(e / 2 + 2, 8);
        t.g.stroke();
    } else {        // tt : flèche de tendance, même caractère et même couleur
        const taille = Number(b), couleur = lireNpfCarteGpuStyle('t|' + a, `<span class="traffic-vertical-trend ${a}">.</span>`, x => getComputedStyle(x.firstElementChild).color);
        t = toileNpfCarteGpu(taille + 2, 14, dpr);
        t.g.font = `900 ${taille}px "Arial Unicode MS","Helvetica Neue",Arial,sans-serif`;
        t.g.textAlign = 'center';
        t.g.textBaseline = 'middle';
        t.g.fillStyle = t.g.strokeStyle = couleur;
        t.g.lineWidth = 0.85;
        t.g.fillText(a.endsWith('climb') ? '↗︎' : '↘︎', taille / 2 + 1, 7.5);
        t.g.strokeText(a.endsWith('climb') ? '↗︎' : '↘︎', taille / 2 + 1, 7.5);
    }
    return t.g.getImageData(0, 0, t.c.width, t.c.height);
}
const imageNpfCarteGpu = (id, dpr) => (/^vent-/.test(id) ? imageNpfCarteGpuVent(id, dpr) : imageNpfCarteGpuTrafic(id, dpr));
/* Cercle rouge « moins de 4 NM » et symboles clignotants : mêmes rythmes que style.css (1 s et 1,4 s). */
function battreNpfCarteGpuTrafic() {
    const C = npfCarteGpuCalques, m = npfCarteGpu.module, t = Date.now(), k = (1 - Math.cos(t % 1000 / 1000 * 2 * Math.PI)) / 2;
    if (!m) return;
    if (C.alertes || C.alertesMoyens) m.battreAlerte(1 - 0.65 * k, 1 + 0.12 * k);
    if (C.clignotants) m.battreSymboles(t % 1400 < 700 ? 1 : 0.18);
}

/* ---------- Appuis sur le trafic : mêmes zones et mêmes niveaux que la carte de l'app ---------- */
function ouvrirNpfCarteGpuFenetreAvion(marker, groupe, preparer) {
    if (preparer) preparer();
    if (!marker.getPopup()) return;
    if (!marker._map) groupe.addLayer(marker);       // le temps de sa fenêtre seulement
    marker.openPopup();
}
function rangerNpfCarteGpuFenetreAvion(marker) {
    if (!marker || !(marker.options?.icon === NPF_TRAFIC_SANS_DESSIN || npfCarteGpuCalques.equipe.has(marker)) || marker.isPopupOpen?.()) return;
    [trafficLayer, npfGlobalLinkLayer, map].forEach(g => { if (g && g.hasLayer(marker)) g.removeLayer(marker); });
}
/* niveau : 'avions' (SafeSky, puis zones drone), 'moyens', 'equipe'. Rend ce qu'il faut faire, ou null. */
function viserNpfCarteGpuTrafic(p, niveau) {
    const C = npfCarteGpuCalques, dans = (q, demi, zone) => {
        const x = p.x - q.x, y = p.y - q.y;
        if (Math.abs(x) <= demi && Math.abs(y) <= demi) return Math.hypot(x, y);
        return zone && Math.abs(x - zone[0]) <= zone[2] && Math.abs(y - zone[1]) <= zone[3] ? 100 : Infinity;
    };
    const plusPres = (liste, mesure) => { let choix = null, min = Infinity; liste.forEach(e => { const d = mesure(e); if (d < min) { min = d; choix = e; } }); return choix; };
    const lieu = q => map.latLngToContainerPoint(q);
    if (niveau === 'avions') {
        const e = showTrafficLayer && plusPres(C.avions, x => dans(lieu(x.marker.getLatLng()), 21, x.gpu.zone));
        if (e) return () => ouvrirTrafficPopup(e.marker);
        const zone = npfCarteGpu.module.sous(p.x, p.y, ['x-drones-fond', 'x-drones-tirets'])[0], couche = zone && C.drones[zone.n];
        return couche && couche._map ? () => couche.openPopup(map.containerPointToLatLng(p)) : null;
    }
    if (niveau === 'moyens') {
        const m = plusPres(C.moyens, x => dans(lieu([x.item.lat, x.item.lon]), 19, x.etiquette && [x.etiquette.dx, x.etiquette.dy, x.etiquette.w / 2, x.etiquette.h / 2]));
        return m && (() => ouvrirNpfCarteGpuFenetreAvion(creerGlobalLinkMarqueur(m.item, m.safeName, NPF_TRAFIC_SANS_DESSIN), ensureGlobalLinkLayer()));
    }
    const m = plusPres([...C.equipe], x => dans(lieu(x.getLatLng()), 14, x._npfGpuZone));
    return m && (() => ouvrirNpfCarteGpuFenetreAvion(m, map));
}

/* ---------- Geste du pilote : le trafic (dans la carte) suit le doigt tout seul ; ses mises à jour et la météo attendent la fin ---------- */
function tenirNpfCarteGpuMeteo(oui) { [npfRadar, npfVent, npfNuages, npfFoudre, npfRtba].forEach(c => { c.moving = oui; }); }
function suspendreNpfCarteGpuTrafic() {
    const C = npfCarteGpuCalques;
    if (C.geste) return;
    C.geste = true;
    suspendTrafficVisualUpdates('carte-gpu-geste');
    tenirNpfCarteGpuMeteo(true);        // rendu par le « moveend » de la carte de l'app, juste après le geste
}
function reprendreNpfCarteGpuTrafic() {
    const C = npfCarteGpuCalques;
    if (!C.geste) return;
    C.geste = false;
    resumeTrafficVisualUpdates('carte-gpu-geste', { redraw: false });
}
/* Temps de chaque déplacement du trafic (DIAG) ; mesure à part au-delà de 50 avions. */
function noterNpfCarteGpuTrafic(ms, n) {
    const T = npfCarteGpuCalques.trafic, ajouter = m => { m.n += 1; m.ms += ms; m.pire = Math.max(m.pire, ms); };
    T.max = Math.max(T.max, n);
    ajouter(T.tous);
    if (n > 50) ajouter(T.plus50);
}
/* Un élément ou un tracé vient d'être posé ou retiré : vrai s'il est pris en charge ici (pas de relecture du feu et des WP). */
function trierNpfCarteGpuCouche(c) {
    if (c._renderer === NPF_CARTE_GPU_RELEVE) return true;
    return c instanceof L.Marker && (['trafficPane', NPF_GLOBAL_LINK_PANE_NAME].includes(c.options.pane) || estNpfCarteGpuEquipe(c));
}
/* Carte qui vient de s'ouvrir : trafic déjà reçu, aux positions courantes. */
function redonnerNpfCarteGpuTrafic() {
    npfCarteGpuCalques.equipeSignature = null;
    majNpfCarteGpuTrafic();
    majNpfCarteGpuEquipe();
    if (npfGlobalLinkEnabled) renderGlobalLinkPositions(npfGlobalLinkLastPositions);
    if (lastTrafficAircraftSnapshot?.length && showTrafficLayer) renderSafeSkyAdvisories(lastTrafficAircraftSnapshot);
}

/* ---------- Fond de carte ---------- */
function fondNpfCarteGpu() {
    const npf = !!offlineTilesMode && isNpfOfflinePackSelection(), o = (baseTileLayer || {}).options || {};
    const min = Number.isFinite(o.minNativeZoom) ? o.minNativeZoom : map.getMinZoom(), max = Number.isFinite(o.maxNativeZoom) ? o.maxNativeZoom : map.getMaxZoom();
    return {
        npf, min, max, nom: offlineTilesMode ? getOfflineMapGroupDisplayName(getQuickOfflineActiveGroupName()) || 'hors ligne' : 'OSM en ligne',
        cle: [offlineTilesMode, ...(offlineTilesMode ? activeOfflinePacks : []), min, max, map.getMinZoom(), map.getMaxZoom()].join('|')
    };
}
/* v18.37 — Carte IGN affichée : mention « © IGN » à côté de l'échelle, et compte des tuiles pour le DIAG. */
const npfCarteIgn = { lues: 0, absentes: 0, erreurs: 0 };
function estNpfFondIgn() { return !!offlineTilesMode && Array.isArray(activeOfflinePacks) && activeOfflinePacks.length > 0 && activeOfflinePacks.every(isNpfCarteIgn); }
function majNpfMentionIgn() {
    const mention = document.getElementById('npf-mention-ign');
    if (mention) mention.hidden = !estNpfFondIgn();
}
function getNpfCarteIgnDiagLine() {
    const pack = getInstalledMapPacksSafe().find(p => p && isNpfCarteIgn(p.name)), n = npfCarteIgn;
    if (!pack) return 'Carte IGN : non installée';
    return `Carte IGN : installée | ${formatNpfStorageSizeForUser(Number(pack.sizeBytes) || 0)} | version ${pack.versionCarte || '?'} | ${estNpfFondIgn() ? 'affichée' : 'pas affichée'}`
        + ` | tuiles lues ${n.lues}, absentes (hors de France) ${n.absentes}, erreurs ${n.erreurs}`;
}
/* Mêmes lectures que la couche de dalles de la carte de l'app (src/100) : base de l'iPad, dalle parente pour l'OACI 1/500 000, ou réseau. */
async function lireNpfCarteGpuDalle(z, x, y, signal) {
    if (!estNpfFondIgn()) return lireNpfCarteGpuDalleSimple(z, x, y, signal);
    try {
        const image = await lireNpfCarteGpuDalleSimple(z, x, y, signal);
        npfCarteIgn[image ? 'lues' : 'absentes'] += 1;
        return image;
    } catch (e) {
        if (!e || e.name !== 'AbortError') npfCarteIgn.erreurs += 1;
        throw e;
    }
}
async function lireNpfCarteGpuDalleSimple(z, x, y, signal) {
    const coords = { z, x, y };
    if (offlineTilesMode) {
        for (let essai = 0; ; essai += 1) {
            const blob = await resolveOaci500000MissingTile(coords, await findDirectOfflineTileBlob(coords));
            if (blob && blob !== DIRECT_OFFLINE_TILE_ABORTED) return blob.arrayBuffer();
            if (!blob && directOfflineTileMissCache.has(buildDirectOfflineTileBlobCacheKey(coords))) return null;      // absence sûre
            if (signal && signal.aborted) throw new DOMException('abandon', 'AbortError');
            if (essai >= 2) throw new Error('dalle illisible');
            await new Promise(r => setTimeout(r, 300));
        }
    }
    const modele = baseTileLayer && baseTileLayer._url || 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png';
    try {
        const r = await fetch(L.Util.template(modele, coords), { signal, credentials: 'omit' });      // le Service Worker garde son repli hors ligne
        return r.ok ? await r.arrayBuffer() : null;
    } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        return null;        // sans réseau : dalle vide, comme sur la carte de l'app
    }
}
function reseauNpfCarteGpuRevenu() { if (!offlineTilesMode) npfCarteGpu.module?.changerFond(true).catch(erreurNpfCarteGpu); }

/* ---------- Branchements et redonne de tout ---------- */
function brancherNpfCarteGpuCalques() {
    map.getRenderer = function (c) {
        const id = calqueNpfCarteGpuDe(c);
        if (!id) return L.Map.prototype.getRenderer.call(this, c);
        c.__npfCalque = id;
        return NPF_CARTE_GPU_RELEVE;
    };
    npfCarteGpuCalques.rtbaVisible = npfRtba.visible;
    cadencerNpfCarteGpuRtba();
    window.addEventListener('online', reseauNpfCarteGpuRevenu);
}
function redessinerNpfCarteGpuCalques() {
    const C = npfCarteGpuCalques, tenter = f => { try { f(); } catch (e) { erreurNpfCarteGpu(e); } };
    C.vent = '';
    C.particules = false;
    [...C.traces.keys(), 'communesNoms', 'departementsNoms'].forEach(prevoirNpfCarteGpuCalque);
    map.eachLayer(c => { if (c instanceof NpfCarteGpuImage) c._donner(); });
    tenter(npfRtbaRender);
    tenter(() => { if (npfRadar.visible) npfRadarApply(); });
    tenter(() => { if (npfFoudre.visible) npfFoudreApply(); });
    tenter(() => { if (npfVent.visible) npfVentDessiner(); });
    tenter(() => { if (npfNuages.visible) npfNuagesDessiner(); });
    tenter(() => { if (!areDepartmentsVisible) return; departmentsLayerGroup.addTo(map); updateDepartmentsLayerAppearance(); });
    tenter(majNpfContoursCarte);
    tenter(() => { if (areCommunesVisible) scheduleCommunesLayerAppearanceRefresh(0); });
    tenter(applyNpfHtBlinkSettings);
    tenter(redonnerNpfCarteGpuTrafic);
}

/* ---------- DIAG ---------- */
function texteNpfCarteGpuCalques() {
    const l = [], n = id => (npfCarteGpuCalques.traces.get(id) || { size: 0 }).size;
    if (showTrafficLayer) l.push('SafeSky ' + trafficMarkerRegistry.size);
    if (npfGlobalLinkEnabled) l.push('Moyens Nationaux ' + npfGlobalLinkRenderedCount);
    if (npfRtba.visible && npfRtba.shown.length) l.push('RTBA ' + npfRtba.shown.length);
    if (npfRadar.overlay) l.push('radar' + (npfRadar.playing ? ' animé' : ''));
    if (npfNuages.overlay) l.push('nuages');
    if (npfFoudre.visible) l.push('foudre ' + n('foudre'));
    if (npfVent.visible) l.push(npfVentAnimActive() ? 'vent animé' : 'vent ' + npfVent.barbules + ' barbules');
    if (areDepartmentsVisible) l.push('départements');
    if (areCommunesVisible) l.push(sontNpfContoursPrets() ? 'communes (contours détaillés)' : 'communes ' + n('communes'));
    if (npfHtBlinkSettings.enabled && showHighVoltageLinesLayer) l.push('clignotement HT');
    return l.join(' + ');
}
function appendNpfCarteGpuTraficLines(lines) {
    const C = npfCarteGpuCalques, T = C.trafic, ms = m => (m.n ? `${m.n} mise(s) à jour, ${(m.ms / m.n).toFixed(1).replace('.', ',')} ms en moyenne, ${m.pire.toFixed(1).replace('.', ',')} ms au plus` : 'rien mesuré');
    lines.push('Trafic sur la carte NG : ' + T.max + ' avions au plus | déplacements : ' + ms(T.tous) + ' | à plus de 50 avions : ' + ms(T.plus50)
        + ' | données remises à la carte ' + C.donnees + ' fois');
}
