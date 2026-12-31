/* ==========================================================================
   v18.30 — CARTE GPU, étapes 4 à 6 : trafic, météo, RTBA, autres cartes et calques
   Les fonctions de l'app tournent telles quelles ; seule la SORTIE du dessin change pendant que la carte GPU est affichée :
   - avions SafeSky, Moyens Nationaux, équipe : mêmes éléments HTML que la carte actuelle, laissés visibles au-dessus de la
     carte GPU et attachés à elle pendant un geste ;
   - RTBA, foudre, communes, départements, clignotement HT : les tracés posés par l'app sont relus au lieu d'être dessinés ;
   - radar, nuages, voile du vent, barbules et particules : donnés à la carte GPU, ils suivent donc le doigt ;
   - autres fonds de carte : dalles lues par les fonctions de l'app (src/100), sans copier leurs règles.
   Carte GPU éteinte : rien de ce fichier n'est exécuté.
   ========================================================================== */
const npfCarteGpuCalques = {
    traces: new Map(),      // calque -> tracés posés par l'app
    aLire: new Set(), prevu: false,
    images: {},             // radar, nuages, voile
    imageOverlay: null,     // fonction d'origine
    vent: '', particules: false,
    rtbaVisible: null,
    rtba: null,             // minuterie du clignotement
    html: { liste: null, bouge: false },
    trafic: { max: 0, plus50: { n: 0, ms: 0, pire: 0 }, geste: { n: 0, ms: 0, pire: 0 } },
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
    if (id === 'communesNoms') return noms(communesLabelsLayer, areCommunesVisible);
    if (id === 'departementsNoms') return noms(departmentsLabelsLayer, areDepartmentsVisible);
    if (/^rtba/.test(id) && !npfRtba.visible) return [];      // éteint : l'app masque son calque, sans retirer ses tracés
    if (id === 'drones') {
        const liste = [], lire = g => g && g.eachLayer(c => { if (c instanceof L.Path) liste.push(c); else if (c.eachLayer) lire(c); });
        if (trafficLayer && map.hasLayer(trafficLayer)) lire(trafficAdvisoryLayer);
        return liste.map(traceNpfCarteGpu);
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
        if (!npfCarteGpuActive || !S.module) return;
        try { ids.forEach(i => S.module.majCalque(i, { type: 'FeatureCollection', features: lireNpfCarteGpuCalque(i) })); } catch (e) { erreurNpfCarteGpu(e); }
    });
}
function opaciteNpfCarteGpu(id, k) { npfCarteGpu.module?.opacite(id, k); }

/* ---------- RTBA à venir : clignotement de l'app (style.css), relevé sur son calque masqué ---------- */
function cadencerNpfCarteGpuRtba() {
    const C = npfCarteGpuCalques, pane = map.getPane('npfRtbaAVenirPane');
    if (C.rtba) return;
    C.rtba = setInterval(() => {
        if (!npfCarteGpuActive || document.hidden || !pane) return;
        opaciteNpfCarteGpu('rtbaAVenir', pane.classList.contains('npf-rtba-clignote') ? Number(getComputedStyle(pane).opacity) : 1);
    }, 120);
}
function majNpfCarteGpuRtba() {
    const C = npfCarteGpuCalques;
    if (C.rtbaVisible === npfRtba.visible) return;
    C.rtbaVisible = npfRtba.visible;
    ['rtbaActif', 'rtbaAVenir'].forEach(prevoirNpfCarteGpuCalque);
}
/* Éléments de la carte actuelle (masquée) sous un point : « le doigt est-il sur autre chose qu'une zone ? » (src/370). */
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
            if (!this._map || !npfCarteGpuActive || !npfCarteGpu.module) return;
            const b = this._bornes, o = b.getWest(), e = b.getEast(), n = b.getNorth(), s = b.getSouth();
            try { npfCarteGpu.module.majImage(this._id, { url: new URL(this._url, location.href).href, coordinates: [[o, n], [e, n], [e, s], [o, s]], opacite: this.options.opacity }); } catch (x) { erreurNpfCarteGpu(x); }
        });
    },
    setUrl(url) { this._url = url; this._donner(); return this; },
    setBounds(b) { this._bornes = L.latLngBounds(b); this._donner(); return this; },
    setOpacity(o) { this.options.opacity = o; this._donner(); return this; },
    getElement() { return null; }
});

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
/* Une barbule, pointée vers le nord : la carte GPU la tourne. */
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
/* Particules : le canvas animé par l'app (src/440), posé sur la carte GPU à la vue pour laquelle il est calculé. */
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

/* ---------- Trafic, Moyens Nationaux, équipe : éléments HTML attachés à la carte GPU pendant un geste ---------- */
const NPF_CARTE_GPU_PANNEAUX = ['trafficPane', NPF_GLOBAL_LINK_PANE_NAME, NPF_GLOBAL_LINK_CONNECTOR_PANE_NAME, 'markerPane'];
const estNpfCarteGpuEquipe = c => c instanceof L.Marker && c.options.icon?.options?.className === 'chat-location-marker';
function listerNpfCarteGpuHtml() {
    const liste = [], ajouter = c => {
        if (!c || !c._icon || !c._map || !c._icon._leaflet_pos) return;
        const q = L.latLng(c.options.npfAncre || c.getLatLng()), l = map.latLngToLayerPoint(q), p = c._icon._leaflet_pos;
        liste.push({ el: c._icon, lat: q.lat, lng: q.lng, dx: p.x - l.x, dy: p.y - l.y });
    };
    if (showTrafficLayer) trafficMarkerRegistry.forEach(e => ajouter(e && e.marker));
    if (npfGlobalLinkLayer) npfGlobalLinkLayer.eachLayer(ajouter);
    map.eachLayer(c => { if (estNpfCarteGpuEquipe(c)) ajouter(c); });
    return liste;
}
function tenirNpfCarteGpuMeteo(oui) { [npfRadar, npfVent, npfNuages, npfFoudre, npfRtba].forEach(c => { c.moving = oui; }); }
/* À chaque image d'un geste du pilote. Glissement : les calques entiers sont décalés ; pincement : chaque élément est placé. */
function suivreNpfCarteGpuHtml() {
    const H = npfCarteGpuCalques.html, m = npfCarteGpu.module;
    if (!m || !npfCarteGpuActive) return;
    const t0 = performance.now();
    if (!H.liste) {
        suspendTrafficVisualUpdates('carte-gpu-geste');
        tenirNpfCarteGpuMeteo(true);        // rendu par le « moveend » de la carte actuelle, juste après le geste
        const c = map.getCenter();
        H.repere = { lat: c.lat, lng: c.lng, p: map.latLngToContainerPoint(c) };
        H.zoom = map.getZoom();
        H.origine = map.containerPointToLayerPoint([0, 0]);
        H.relire = true;
    }
    if (H.relire) { H.relire = false; H.liste = listerNpfCarteGpuHtml(); }
    if (!H.liste.length) return;
    const glisse = Math.abs(m.carte().getZoom() + 1 - H.zoom) < 1e-6;
    if (glisse && H.bouge) detacherNpfCarteGpuHtml();
    const p = m.projeter(H.repere.lat, H.repere.lng), decalage = glisse ? `translate3d(${p.x - H.repere.p.x}px, ${p.y - H.repere.p.y}px, 0)` : '';
    NPF_CARTE_GPU_PANNEAUX.forEach(n => { const pane = map.getPane(n); if (pane && pane.style.transform !== decalage) pane.style.transform = decalage; });
    if (!glisse) {
        H.bouge = true;
        const o = H.origine;
        H.liste.forEach(x => { const q = m.projeter(x.lat, x.lng); x.el.style.transform = `translate3d(${q.x + o.x + x.dx}px, ${q.y + o.y + x.dy}px, 0)`; });
    }
    noterNpfCarteGpuTrafic('geste', performance.now() - t0, H.liste.length);
}
function detacherNpfCarteGpuHtml() {
    const H = npfCarteGpuCalques.html;
    H.bouge = false;
    (H.liste || []).forEach(x => { if (x.el.isConnected && x.el._leaflet_pos) L.DomUtil.setPosition(x.el, x.el._leaflet_pos); });
}
/* La carte actuelle a repris la vue du geste : ses propres positions sont de nouveau exactes. */
function rendreNpfCarteGpuHtml() {
    const H = npfCarteGpuCalques.html;
    if (!H.liste) return;
    if (H.bouge) detacherNpfCarteGpuHtml();
    NPF_CARTE_GPU_PANNEAUX.forEach(n => { const pane = map.getPane(n); if (pane) pane.style.transform = ''; });
    H.liste = null;
    resumeTrafficVisualUpdates('carte-gpu-geste', { redraw: false });
}
/* Temps par image du mouvement des avions (DIAG) ; mesure à part au-delà de 50 avions. */
function noterNpfCarteGpuTrafic(genre, ms, n) {
    const T = npfCarteGpuCalques.trafic, ajouter = m => { m.n += 1; m.ms += ms; m.pire = Math.max(m.pire, ms); };
    if (genre === 'geste') { if (n) ajouter(T.geste); } else T.max = Math.max(T.max, n);
    if (n > 50) ajouter(T.plus50);
}
/* Un élément ou un tracé vient d'être posé ou retiré : vrai s'il est pris en charge ici (pas de relecture du feu et des WP). */
function trierNpfCarteGpuCouche(c) {
    if (c._renderer === NPF_CARTE_GPU_RELEVE) return true;
    if (c.options.pane === 'trafficAdvisoryPane') { prevoirNpfCarteGpuCalque('drones'); return true; }
    if (!(c instanceof L.Marker) || !(NPF_CARTE_GPU_PANNEAUX.slice(0, 3).includes(c.options.pane) || estNpfCarteGpuEquipe(c))) return false;
    const H = npfCarteGpuCalques.html;
    if (H.liste && !H.relire) { H.relire = true; Promise.resolve().then(() => { if (H.liste && H.relire) suivreNpfCarteGpuHtml(); }); }
    return true;
}

/* ---------- Fond de carte ---------- */
function fondNpfCarteGpu() {
    const npf = !!offlineTilesMode && isNpfOfflinePackSelection(), o = (npfCarteGpu.fond || baseTileLayer || {}).options || {};
    const min = Number.isFinite(o.minNativeZoom) ? o.minNativeZoom : map.getMinZoom(), max = Number.isFinite(o.maxNativeZoom) ? o.maxNativeZoom : map.getMaxZoom();
    return {
        npf, min, max, nom: offlineTilesMode ? getOfflineMapGroupDisplayName(getQuickOfflineActiveGroupName()) || 'hors ligne' : 'OSM en ligne',
        cle: [offlineTilesMode, ...(offlineTilesMode ? activeOfflinePacks : []), min, max, map.getMinZoom(), map.getMaxZoom()].join('|')
    };
}
/* Mêmes lectures que la couche de dalles de la carte actuelle (src/100) : base de l'iPad, dalle parente pour l'OACI 1/500 000, ou réseau. */
async function lireNpfCarteGpuDalle(z, x, y, signal) {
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
    const modele = npfCarteGpu.fond && npfCarteGpu.fond._url || 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png';
    try {
        const r = await fetch(L.Util.template(modele, coords), { signal, credentials: 'omit' });      // le Service Worker garde son repli hors ligne
        return r.ok ? await r.arrayBuffer() : null;
    } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        return null;        // sans réseau : dalle vide, comme sur la carte actuelle
    }
}
function reseauNpfCarteGpuRevenu() { if (npfCarteGpuActive && !offlineTilesMode) npfCarteGpu.module?.changerFond(true).catch(erreurNpfCarteGpu); }

/* ---------- Aller et retour ---------- */
function viderNpfCarteGpuCalques(tenter) {
    tenter(npfRtbaClearLayers);
    tenter(npfFoudreRemoveAll);
    tenter(npfRadarRemoveOverlay);
    tenter(npfNuagesRetirer);
    tenter(npfVentRetirerCouche);
    tenter(clearNpfHtBlinkLayer);
    [departmentsLayerGroup, departmentsLabelsLayer, communesLayerGroup, communesLabelsLayer].forEach(g => tenter(() => { if (g && map.hasLayer(g)) map.removeLayer(g); }));
}
function redessinerNpfCarteGpuCalques(tenter) {
    tenter(npfRtbaRender);
    tenter(() => { if (npfRadar.visible) npfRadarApply(); });
    tenter(() => { if (npfFoudre.visible) npfFoudreApply(); });
    tenter(() => { if (npfVent.visible) npfVentDessiner(); });
    tenter(() => { if (npfNuages.visible) npfNuagesDessiner(); });
    tenter(() => { if (!areDepartmentsVisible) return; departmentsLayerGroup.addTo(map); if (!npfCarteGpuActive) departmentsLabelsLayer.addTo(map); updateDepartmentsLayerAppearance(); });
    tenter(() => { if (areCommunesVisible) scheduleCommunesLayerAppearanceRefresh(0); });
    tenter(applyNpfHtBlinkSettings);
}
function allumerNpfCarteGpuCalques(tenter) {
    const C = npfCarteGpuCalques;
    viderNpfCarteGpuCalques(tenter);
    C.traces.clear();
    C.vent = '';
    C.particules = false;
    C.rtbaVisible = npfRtba.visible;
    map.getRenderer = function (c) {
        const id = calqueNpfCarteGpuDe(c);
        if (!id) return L.Map.prototype.getRenderer.call(this, c);
        c.__npfCalque = id;
        return NPF_CARTE_GPU_RELEVE;
    };
    C.imageOverlay = L.imageOverlay;
    L.imageOverlay = (url, bornes, options) => (options && NPF_CARTE_GPU_IMAGES[options.pane] ? new NpfCarteGpuImage(url, bornes, options) : C.imageOverlay(url, bornes, options));
    redessinerNpfCarteGpuCalques(tenter);
    prevoirNpfCarteGpuCalque('drones');
    cadencerNpfCarteGpuRtba();
    window.addEventListener('online', reseauNpfCarteGpuRevenu);
}
function eteindreNpfCarteGpuCalques(tenter) {
    const C = npfCarteGpuCalques;
    tenter(rendreNpfCarteGpuHtml);
    tenter(() => tenirNpfCarteGpuMeteo(false));
    window.removeEventListener('online', reseauNpfCarteGpuRevenu);
    clearInterval(C.rtba);
    C.rtba = null;
    viderNpfCarteGpuCalques(tenter);
    delete map.getRenderer;
    if (C.imageOverlay) { L.imageOverlay = C.imageOverlay; C.imageOverlay = null; }
    C.traces.clear();
    C.aLire.clear();
    redessinerNpfCarteGpuCalques(tenter);
}

/* ---------- DIAG ---------- */
function memoireNpfCarteGpuHtml() {
    const L0 = [];
    let mo = 0;
    [['SafeSky', '.leaflet-traffic-pane > *'], ['Moyens Nationaux', '.leaflet-npfGlobalLink-pane > *, .leaflet-npfGlobalLinkConnector-pane > *'], ['équipe', '.chat-location-marker']].forEach(([nom, sel]) => {
        const els = [...map.getContainer().querySelectorAll(sel)];
        if (!els.length) return;
        const m = els.reduce((n, e) => n + (e.offsetWidth || 0) * (e.offsetHeight || 0), 0) * 16 / 1048576;      // écran Retina, 4 octets par point
        mo += m;
        L0.push(`${nom} ${els.length} éléments (${m.toFixed(1).replace('.', ',')} Mo au plus)`);
    });
    return { mo, texte: L0.join(', ') };
}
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
    if (areCommunesVisible) l.push('communes ' + n('communes'));
    if (npfHtBlinkSettings.enabled && showHighVoltageLinesLayer) l.push('clignotement HT');
    return l.join(' + ');
}
function appendNpfCarteGpuTraficLines(lines) {
    const T = npfCarteGpuCalques.trafic, ms = m => (m.n ? `${m.n} image(s), ${(m.ms / m.n).toFixed(1).replace('.', ',')} ms en moyenne, ${m.pire.toFixed(1).replace('.', ',')} ms au plus` : 'rien mesuré');
    lines.push('Trafic sur la carte GPU : ' + T.max + ' avions au plus | pendant les gestes : ' + ms(T.geste) + ' | à plus de 50 éléments : ' + ms(T.plus50));
}
