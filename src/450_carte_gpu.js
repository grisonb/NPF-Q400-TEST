/* ==========================================================================
   v18.34 — CARTE NPF-Q400 NG v1 : la seule carte de l'app
   - src/noyau-carte.js garde la vue, l'échelle, le suivi, les objets posés et les fenêtres ; il ne dessine rien.
   - carte-gpu.js (MapLibre, processeur graphique) dessine la même vue et rend les gestes du pilote.
   - Feu, PÉLIC, traits, WP, GAAR, étiquettes : calculés et posés par l'app, RELUS ici tels quels. Aucune règle de vol n'est recopiée.
   - Appuis : le doigt est rejoué sur les zones de toucher de l'app, qui répond avec SES écouteurs et SES fenêtres.
   - Panne (contexte graphique perdu, carte blanche, image figée) : la carte se recharge seule, 3 fois au plus en 2 minutes ; ensuite un
     message avec « Réessayer ». Chiffres, bandeaux et calculs continuent pendant ce temps.
   Historique (v18.24 à v18.33, essai à côté de l'ancienne carte) : journal.
   ========================================================================== */
const NPF_CARTE_NOM = 'Carte NPF-Q400 NG v1';
const NPF_CARTE_GPU_OUVERTURE_MAX_MS = 25000;
const NPF_CARTE_GPU_RELANCES_MAX = 3;
const NPF_CARTE_GPU_RELANCES_MS = 120000;
const NPF_CARTE_GPU_BLANCHE_MS = 3000;
const NPF_CARTE_GPU_RECREER_MS = 800;
const NPF_CARTE_GPU_TIC_MS = 500;
const NPF_CARTE_GPU_VUE_MS = 250;         // vue rendue à la carte de l'app ce temps après le dernier geste
const NPF_CARTE_GPU_IMAGE_LENTE_MS = 200;

const npfCarteGpu = {
    etat: 'eteinte',        // eteinte | ouverture | active
    module: null,
    conteneur: null,
    essai: 0,               // numéro d'ouverture (une ouverture abandonnée ne fait plus rien)
    fond: null,             // couche de fond Leaflet mise de côté
    minuterie: null,
    observateur: null,
    videDepuis: 0, videTics: 0, figeeTics: 0, recree: false,
    rapide: false,          // geste du pilote en cours sur la carte NG
    appui: null, appuiLongFini: 0,
    dernierToast: 0,
    banc: null, dernierMouvement: 0,
    ht: 0,
    pertes: 0, reprises: 0, ouvertures: 0,
    relances: [],           // rechargements de la carte après une panne : { a, raison }
    erreurs: 0, derniereErreur: '', abandon: false,
    messages: [],
    vueEnAttente: null, minuterieVue: null,
    dernierAppui: null,
    feu: {},                // signatures de ce qui est dessiné (feu, PÉLIC, traits)
    fenetre: null,          // fenêtre ouverte (celle de la carte de l'app)
    poignee: null,          // poignée « Déplacer » d'un WP
    isoles: [],             // zones de toucher posées une à une sur la carte de l'app, le temps d'un appui ou d'une fenêtre
    vueDonnee: '', tics: 0, eau: null,
    lentes: [], lentesTotal: 0, boucleImages: false
};

function noterNpfCarteGpu(texte) {
    npfCarteGpu.messages.push(new Date().toLocaleTimeString('fr-FR') + ' ' + texte);
    while (npfCarteGpu.messages.length > 30) npfCarteGpu.messages.shift();
}
/* ---------- Messages, bandeau (créés seulement au premier usage) ---------- */
function installerNpfCarteGpuStyle() {
    if (document.getElementById('npf-carte-gpu-style')) return;
    const style = document.createElement('style');
    style.id = 'npf-carte-gpu-style';
    style.textContent = `
        #npf-carte-gpu { position: fixed; top: 0; left: 0; z-index: 0; overflow: hidden; background: #eef2f5; touch-action: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
        html.npf-carte-gpu-active #map, html.npf-carte-gpu-active #map.leaflet-container { background: transparent !important; pointer-events: none !important; }
        html.npf-carte-gpu-active #map .leaflet-map-pane > :not(.leaflet-popup-pane):not(.leaflet-npfWaypointMove-pane):not(.leaflet-npfTwoFingerRuler-pane), html.npf-carte-gpu-active #map .leaflet-map-pane > :not(.leaflet-popup-pane):not(.leaflet-npfWaypointMove-pane):not(.leaflet-npfTwoFingerRuler-pane) * { visibility: hidden !important; pointer-events: none !important; }
        html.npf-carte-gpu-active #map .leaflet-npfWaypointMove-pane { pointer-events: none !important; }
        html.npf-carte-gpu-active #map .leaflet-popup-pane > .leaflet-popup, html.npf-carte-gpu-active #map .leaflet-npfWaypointMove-pane > * { pointer-events: auto; }
        .npf-carte-gpu-bouton { flex: 0 0 auto; min-height: 44px; padding: 8px 14px; border: 0; border-radius: 9px; background: #0b5ed7; color: #fff; font: 800 15px/1.1 -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; pointer-events: auto; touch-action: manipulation; cursor: pointer; }
        .npf-carte-gpu-bouton.secondaire { background: #e5e7eb; color: #111827; }
        #npf-carte-gpu-message { position: fixed; left: 50%; top: calc(env(safe-area-inset-top, 0px) + 18%); transform: translateX(-50%); z-index: 2147483000; width: max-content; max-width: min(520px, calc(100vw - 40px)); padding: 14px 16px; border-radius: 14px; border: 2px solid #b45309; background: #fff; color: #111827; font: 700 16px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; box-shadow: 0 8px 28px rgba(0,0,0,.35); }
        #npf-carte-gpu-message .boutons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }`;
    document.head.appendChild(style);
}
function fermerNpfCarteGpuMessage() {
    document.getElementById('npf-carte-gpu-message')?.remove();
    clearTimeout(npfCarteGpu.minuterieMessage);
}
/* boutons : [{ texte, action, secondaire }] ; dureeMs 0 = jusqu'à l'appui. */
function afficherNpfCarteGpuMessage(texte, { dureeMs = 9000, boutons = null } = {}) {
    installerNpfCarteGpuStyle();
    fermerNpfCarteGpuMessage();
    const boite = document.createElement('div');
    boite.id = 'npf-carte-gpu-message';
    boite.setAttribute('role', 'alert');
    const p = document.createElement('div');
    p.textContent = texte;
    boite.appendChild(p);
    const rangee = document.createElement('div');
    rangee.className = 'boutons';
    (boutons || [{ texte: 'OK' }]).forEach(b => {
        const bouton = document.createElement('button');
        bouton.type = 'button';
        bouton.className = 'npf-carte-gpu-bouton' + (b.secondaire ? ' secondaire' : '');
        bouton.textContent = b.texte;
        bouton.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            fermerNpfCarteGpuMessage();
            if (b.action) b.action();
        });
        rangee.appendChild(bouton);
    });
    boite.appendChild(rangee);
    document.body.appendChild(boite);
    noterNpfCarteGpu(texte);
    if (dureeMs > 0) npfCarteGpu.minuterieMessage = setTimeout(fermerNpfCarteGpuMessage, dureeMs);
}
/* ---------- Gestes du pilote : mêmes états que ceux posés par la carte de l'app (src/260) ---------- */
function gesteNpfCarteGpuDebut() {
    npfCarteGpu.rapide = true;
    clearTimeout(npfCarteGpu.minuterieVue);
    lancerNpfCarteGpuImages();
    if (!isCenterGpsFollowEffective()) return;
    centerGpsFollowUserGestureActive = true;
    centerGpsFollowLastUserGestureAt = Date.now();
    scheduleCenterGpsFollowRecentering();
}
function gesteNpfCarteGpuFin() {
    npfCarteGpu.rapide = false;
    if (npfCarteGpu.vueEnAttente) armerNpfCarteGpuVue();
    centerGpsFollowUserGestureActive = false;
    if (!isCenterGpsFollowEffective()) return;
    centerGpsFollowLastUserGestureAt = Date.now();
    scheduleCenterGpsFollowRecentering();
}
function annulerNpfCarteGpuAppui() {
    clearTimeout(npfCarteGpu.appui?.minuterie);
    npfCarteGpu.appui = null;
}
/* Appui de 1,2 s (doigt encore posé) : même règle et même action que la carte de l'app (src/320). */
function appuiLongNpfCarteGpu(x, y) {
    const S = npfCarteGpu;
    if (S.etat !== 'active' || !S.module || isDrawingMode) return;      // création d'un circuit GAAR : pas de menu, comme sur la carte de l'app
    poserNpfCarteGpuVue();
    const r = S.conteneur.getBoundingClientRect(), p = L.point(x - r.left, y - r.top);
    /* Sur un terrain, un feu, un WP… : pas de menu, comme sur la carte de l'app ; le relâchement compte comme un appui court. */
    if (viserNpfCarteGpuTout(p).agir || viserNpfCarteGpu(p, isNpfAppuiLongCibleInteractive)) return;
    S.appuiLongFini = Infinity;       // le relâchement du doigt ne compte pas comme un appui court
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (_) {}
    executeMapLongPressAction(map.containerPointToLatLng(p)).catch(erreur => console.warn('Appui long :', erreur));
}
/* v18.27 — règle à deux doigts (src/080) : la carte NG s'arrête, la carte de l'app (qui mesure et dessine la règle) prend sa vue exacte. */
function figerNpfCarteGpuPourRegle(oui) {
    const S = npfCarteGpu;
    if (S.etat !== 'active' || !S.module) return;
    S.module.gestes(!oui);
    if (!oui) return;
    S.appuiLongFini = Infinity;       // le relâchement des doigts ne compte pas comme un appui
    const e = S.module.etat();
    if (e.centre) S.vueEnAttente = { lat: e.centre.lat, lng: e.centre.lng, zoom: e.zoom + 1 };
    S.vueDonnee = '';       // un recentrage de l'app vers la vue d'avant le geste doit être suivi
    poserNpfCarteGpuVue();
}
function installerNpfCarteGpuGestes(conteneur) {
    const etatPause = getNpfMapGesturePauseState();
    /* Position exacte du doigt posé (comme src/150) : le clic qui suit peut arriver décalé de quelques pixels. */
    conteneur.addEventListener('pointerdown', event => {
        const r = conteneur.getBoundingClientRect();
        npfCarteGpu.dernierAppui = { x: event.clientX - r.left, y: event.clientY - r.top, a: Date.now() };
    }, { capture: true, passive: true });
    const pose = () => {
        const deja = isNpfMapFingerDown();
        etatPause.lastInputAt = Date.now();
        return deja;
    };
    conteneur.addEventListener('touchstart', event => {
        if (npfCarteGpu.etat !== 'active') return;
        const deja = pose();
        etatPause.touches = Math.max(1, event.touches.length);
        if (!deja) noteNpfMapGestureDown();
        gesteNpfCarteGpuDebut();
        annulerNpfCarteGpuAppui();
        handleTwoFingerRulerTouchStart(event);
        const points = [...event.touches].map(t => [t.clientX, t.clientY]);
        if (points.length > 1) return;
        const [x, y] = points[0];
        npfCarteGpu.appuiLongFini = 0;
        npfCarteGpu.appui = {
            points,
            minuterie: setTimeout(() => {
                npfCarteGpu.appui = null;
                appuiLongNpfCarteGpu(x, y);
            }, NPF_FIRE_LONG_PRESS_DELAY_MS)
        };
    }, { capture: true, passive: true });
    conteneur.addEventListener('touchmove', handleTwoFingerRulerTouchMove, { capture: true, passive: false });     // règle posée : la carte NG ne reçoit plus le geste
    conteneur.addEventListener('touchmove', event => {
        if (npfCarteGpu.rapide) gesteNpfCarteGpuDebut();
        const a = npfCarteGpu.appui;
        if (a && [...event.touches].some((t, i) => !a.points[i] || Math.hypot(t.clientX - a.points[i][0], t.clientY - a.points[i][1]) > NPF_FIRE_LONG_PRESS_MOVE_TOLERANCE_PX)) annulerNpfCarteGpuAppui();
    }, { capture: true, passive: true });
    ['touchend', 'touchcancel'].forEach(type => conteneur.addEventListener(type, event => {
        handleTwoFingerRulerTouchEnd();
        annulerNpfCarteGpuAppui();
        if (event.touches.length === 0) {
            if (npfCarteGpu.appuiLongFini === Infinity) npfCarteGpu.appuiLongFini = Date.now() + 700;
            gesteNpfCarteGpuFin();
        }
    }, { capture: true, passive: true }));
    conteneur.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'mouse' || npfCarteGpu.etat !== 'active') return;
        const deja = pose();
        etatPause.mouseDown = true;
        if (!deja) noteNpfMapGestureDown();
        gesteNpfCarteGpuDebut();
        const fin = () => { window.removeEventListener('pointerup', fin, true); window.removeEventListener('pointercancel', fin, true); gesteNpfCarteGpuFin(); };
        window.addEventListener('pointerup', fin, true);
        window.addEventListener('pointercancel', fin, true);
    }, { capture: true, passive: true });
    conteneur.addEventListener('wheel', () => { gesteNpfCarteGpuDebut(); gesteNpfCarteGpuFin(); }, { capture: true, passive: true });
    conteneur.addEventListener('contextmenu', event => {
        event.preventDefault();
        if (npfCarteGpu.etat === 'active' && event.pointerType === 'mouse') { appuiLongNpfCarteGpu(event.clientX, event.clientY); npfCarteGpu.appuiLongFini = 0; }
    });
}

/* ---------- Vue : la carte de l'app est la référence ---------- */
let npfCarteGpuVueRecue = false;
function suivreNpfCarteGpuVue() {
    const S = npfCarteGpu;
    if (npfCarteGpuVueRecue || !S.module || S.etat === 'eteinte') return;
    /* Geste du pilote en cours : il garde la main ; sa vue sera rendue à la fin du geste. */
    if ((S.rapide && S.appuiLongFini !== Infinity) || S.module.enGeste()) return;     // menu d'appui long ouvert, doigt posé : le recadrage est suivi
    /* La carte de l'app vient de bouger d'elle-même (cadrage, suivi) : la vue du dernier geste n'a plus à lui être rendue. */
    clearTimeout(S.minuterieVue);
    S.vueEnAttente = null;
    reprendreNpfCarteGpuTrafic();
    try {
        const c = map.getCenter(), vue = c.lat + '|' + c.lng + '|' + map.getZoom();
        if (vue === S.vueDonnee) return;        // « move » puis « moveend » d'un même recentrage : une seule fois
        S.vueDonnee = vue;
        S.module.recentrer(c.lat, c.lng, map.getZoom());
    } catch (e) { erreurNpfCarteGpu(e); }
}
function recevoirNpfCarteGpuVue(lat, lng, zoom) {
    if (npfCarteGpu.etat !== 'active') return;
    npfCarteGpu.vueEnAttente = { lat, lng, zoom };
    npfCarteGpu.vueDonnee = '';
    if (!npfCarteGpu.rapide) armerNpfCarteGpuVue();
}
/* v18.25 — la carte de l'app (masquée) est recalée 0,25 s après le DERNIER geste : son travail ne tombe plus au milieu du
 * pincement suivant. */
function armerNpfCarteGpuVue() {
    clearTimeout(npfCarteGpu.minuterieVue);
    npfCarteGpu.minuterieVue = setTimeout(() => poserNpfCarteGpuVue(), NPF_CARTE_GPU_VUE_MS);
}
/* Nom global : suivi par le DIAG. */
function poserNpfCarteGpuVue() {
    const S = npfCarteGpu, v = S.vueEnAttente;
    clearTimeout(S.minuterieVue);
    if (!v || S.etat !== 'active') return;
    S.vueEnAttente = null;
    npfCarteGpuVueRecue = true;
    try { map.setView([v.lat, v.lng], v.zoom, { animate: false }); } finally { npfCarteGpuVueRecue = false; }
    reprendreNpfCarteGpuTrafic();
    placerNpfCarteGpuFenetre();
}
/* Toute couche de fond posée pendant le mode GPU (reprise, changement de carte) est mise de côté : aucune dalle en double. */
function surNpfCarteGpuCouche(event) {
    if (event?.layer === baseTileLayer && npfCarteGpu.etat === 'active') npfCarteGpu.module.changerFond().then(() => scheduleCommunesLayerAppearanceRefresh(0)).catch(erreurNpfCarteGpu);      // v18.30 : autre carte choisie
}
/* ---------- v18.25 — Feu, PÉLIC, traits, ligne rouge, Feu -> BASE : relus dans la carte de l'app ---------- */
function getNpfCarteGpuFeuMarqueur() {
    return routesLayer.getLayers().find(c => c instanceof L.Marker) || null;
}
/* Fenêtres : celles de la carte de l'app, visibles au-dessus de la carte NG (CSS), avec leurs boutons et leur recadrage. */
function surNpfCarteGpuPopup(event) {
    if (npfCarteGpu.etat !== 'active' || !event || !event.popup) return;
    npfCarteGpu.fenetre = event.popup;
    placerNpfCarteGpuFenetre();
}
function surNpfCarteGpuPopupFermee(event) {
    if (event.popup === npfCarteGpu.fenetre) {
        npfCarteGpu.fenetre = null;
        map.getPane('popupPane').style.transform = '';
    }
    const source = event.popup._source;
    Promise.resolve().then(() => { rangerNpfCarteGpuIsoles(); rangerNpfCarteGpuFenetreAvion(source); });
}
/* Pendant un geste, la carte de l'app ne bouge pas encore : la fenêtre (et la poignée d'un WP) est décalée pour rester à
 * sa place. */
function placerNpfCarteGpuFenetre() {
    const S = npfCarteGpu;
    if (!S.module) return;
    [['popupPane', S.fenetre], ['npfWaypointMovePane', S.poignee]].forEach(([nom, c]) => {
        const q = c && c.getLatLng(), g = q && S.module.projeter(q.lat, q.lng), pane = map.getPane(nom);
        if (!g || !pane) return;
        const l = map.latLngToContainerPoint(q), dx = Math.round(g.x - l.x), dy = Math.round(g.y - l.y);
        pane.style.transform = dx || dy ? `translate3d(${dx}px, ${dy}px, 0)` : '';
    });
}

/* Styles des PÉLIC lus une fois sur de vrais éléments de l'app (style.css reste la seule référence). */
function lireNpfCarteGpuStylePelic() {
    const etats = {};
    const couleurs = (classes, html) => {
        const el = document.createElement('div');
        el.className = 'leaflet-marker-icon custom-marker-icon airport-marker-base airport-marker-pelic ' + classes;
        el.style.cssText = 'position:absolute;left:-200px;top:-200px;';
        el.innerHTML = html;
        document.body.appendChild(el);
        try {
            const s = getComputedStyle(el), dessin = el.querySelector('path');
            return {
                fond: s.backgroundColor, bord: s.borderTopColor, ombre: (/rgba?\([^)]*\)/.exec(s.boxShadow) || ['rgba(0,0,0,.34)'])[0],
                avion: dessin ? getComputedStyle(dessin).fill : '', croix: dessin ? '' : getComputedStyle(el.firstElementChild, '::before').backgroundColor
            };
        } finally { el.remove(); }
    };
    const avion = buildPelicanAircraftSymbolHtml();
    etats.retardant = couleurs('airport-marker-retardant', avion);
    etats.eau = couleurs('airport-marker-water', avion);
    etats['retardant-choisi'] = couleurs('airport-marker-retardant airport-marker-selected', avion);
    etats['eau-choisi'] = couleurs('airport-marker-water airport-marker-selected', avion);
    etats.desactive = couleurs('airport-marker-disabled', buildPelicanDisabledSymbolHtml());
    return { etats, avion: / d="([^"]+)"/.exec(avion)[1], tailles: [6, 7, 8, 9].map(zoom => ({ zoom, ...getPelicanVisualMetricsForZoom(zoom) })) };
}
/* État affiché = classes du marqueur posé par l'app (buildPelicanMapIconClass) : aucune règle recopiée. */
function lireNpfCarteGpuPelics() {
    const liste = [];
    npfAirportViewWindow.entries.forEach(entree => {
        const classes = String(entree.marker.options?.icon?.options?.className || '');
        if (!/\bairport-marker-pelic\b/.test(classes)) return;
        const etat = /airport-marker-disabled/.test(classes) ? 'desactive'
            : (/airport-marker-water/.test(classes) ? 'eau' : 'retardant') + (/airport-marker-selected/.test(classes) ? '-choisi' : '');
        liste.push({ type: 'Feature', properties: { e: etat, oaci: entree.key }, geometry: { type: 'Point', coordinates: [entree.lng, entree.lat] } });
    });
    return liste;
}
function lireNpfCarteGpuTraits(groupes) {
    const liste = [];
    groupes.forEach(groupe => (groupe ? groupe.getLayers() : []).forEach(c => {
        if (!(c instanceof L.Polyline) || !c._map || c.options.className === 'npf-pelic-route-touch') return;       // sans _map : aperçu déjà remplacé (src/205)
        const o = c.options, variable = /^var\((--[^)]+)\)$/.exec(o.color);
        const p = { k: liste.length, c: variable ? getComputedStyle(document.documentElement).getPropertyValue(variable[1]).trim() : o.color, w: o.weight, o: o.opacity, r: o.weight > 5 ? 'bord' : 'trait' };
        if (o.dashArray) p.d = 1;
        if (o.dashArray === '6 6') p.a = 1;      // aperçu pendant « Déplacer » (src/205)
        if (o.pane === 'npfWaypointGotoPane') p.wp = 1;
        liste.push({ type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: c.getLatLngs().map(q => [q.lng, q.lat]) } });
    }));
    return liste;
}
/* v18.26 — route WP : traits et cercle de 1 NM du WP actif. */
function lireNpfCarteGpuWp() {
    return (npfWaypointLineLayer ? npfWaypointLineLayer.getLayers() : []).map((c, k) => {
        const o = c.options, p = { k, c: o.color, w: o.weight, o: o.opacity };
        if (!(c instanceof L.Circle)) return { type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: c.getLatLngs().map(q => [q.lng, q.lat]) } };
        const q = c.getLatLng(), r = c.getRadius() / 6371000 * 180 / Math.PI, tour = [];
        for (let i = 0; i <= 96; i += 1) { const a = i * Math.PI / 48; tour.push([q.lng + r * Math.sin(a) / Math.cos(q.lat * Math.PI / 180), q.lat + r * Math.cos(a)]); }
        return { type: 'Feature', properties: { ...p, d: 1, fc: o.fillColor, fo: o.fillOpacity }, geometry: { type: 'Polygon', coordinates: [tour] } };
    });
}
/* v18.26 — plans d'eau : points de l'app, style lu une fois sur l'un d'eux (style.css reste la seule référence). */
function lireNpfCarteGpuEau() {
    const points = waterPointsLayer.getLayers().filter(c => c instanceof L.Marker);
    if (points.length && !npfCarteGpu.eau) {
        const rond = points[0].getElement()?.querySelector('span');
        if (!rond) return [];
        const s = getComputedStyle(rond), bord = parseFloat(s.borderTopWidth) || 0;
        npfCarteGpu.eau = { r: rond.offsetWidth / 2 - bord, fc: s.backgroundColor, sc: s.borderTopColor, sw: bord, oc: (/rgba?\([^)]*\)/.exec(s.boxShadow) || ['rgba(0,0,0,0)'])[0] };
    }
    return points.map(c => { const q = c.getLatLng(); return { type: 'Feature', properties: npfCarteGpu.eau, geometry: { type: 'Point', coordinates: [q.lng, q.lat] } }; });
}
/* v18.27 — circuits GAAR (traits et points) et point de l'adresse trouvée (src/217). Zones de toucher : non dessinées. */
function lireNpfCarteGpuFormes() {
    const couches = gaarLayer ? gaarLayer.getLayers() : [];
    if (npfAdressePoint && npfAdressePoint._map) couches.push(npfAdressePoint);
    return couches.filter(c => c instanceof L.Path && !/^gaar\w+TouchPane$/.test(c.options.pane)).map((c, k) => {
        const o = c.options, p = { k, c: o.color, w: o.weight, o: o.opacity };
        if (c instanceof L.CircleMarker) { const q = c.getLatLng(); return { type: 'Feature', properties: { ...p, r: o.radius, fc: o.fillColor, fo: o.fillOpacity }, geometry: { type: 'Point', coordinates: [q.lng, q.lat] } }; }
        const ferme = c instanceof L.Polygon, points = (ferme ? c.getLatLngs()[0] : c.getLatLngs()).map(q => [q.lng, q.lat]);
        if (ferme && points.length) points.push(points[0]);
        return { type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: points } };
    });
}
/* v18.26 — zone SIA choisie : surlignage de l'app. */
function lireNpfCarteGpuSelection() {
    const couches = [];
    const lire = g => g && g.eachLayer(c => { if (c.eachLayer) lire(c); else couches.push(c); });
    if (typeof siaSelectionLayer !== 'undefined') lire(siaSelectionLayer);
    if (!couches.length || !siaSelectedAirspaceGeometry) return [];
    const o = couches[0].options;
    return [{ type: 'Feature', properties: { c: o.color, w: o.weight, o: o.opacity, fo: o.fillOpacity, r: o.radius || 0 }, geometry: siaSelectedAirspaceGeometry }];
}
/* Flamme, étiquette du feu, étiquettes PÉLIC et BASE : copie des éléments de l'app, au même décalage du point. */
function lireNpfCarteGpuEtiquettes() {
    const liste = [];
    const ajouter = (cle, couche, z) => {
        const el = couche.getElement && couche.getElement(), q = couche.getLatLng && couche.getLatLng();
        if (!el || !q) return;
        const s = getComputedStyle(el), pos = L.DomUtil.getPosition(el), base = map.latLngToLayerPoint(q);
        const dx = Math.round(pos.x - base.x + (parseFloat(s.marginLeft) || 0)), dy = Math.round(pos.y - base.y + (parseFloat(s.marginTop) || 0));
        const oaci = (el.classList.contains('route-tooltip-clickable') && el.querySelector('.route-label-oaci')?.textContent.trim()) || '';
        const texte = el.className + '|' + el.innerHTML;
        liste.push({
            cle, lat: q.lat, lng: q.lng, dx, dy, z, signature: [q.lat, q.lng, dx, dy, texte].join('|'),
            creer: () => {
                const boite = document.createElement('div'), copie = el.cloneNode(true), police = getComputedStyle(map.getContainer());
                boite.style.font = police.font;
                boite.style.color = police.color;
                copie.removeAttribute('id');
                copie.removeAttribute('aria-describedby');
                [['position', 'relative'], ['transform', 'none'], ['left', '0'], ['top', '0'], ['margin', '0']].forEach(([n, v]) => copie.style.setProperty(n, v, 'important'));
                if (oaci) copie.dataset.npfPelic = oaci;
                boite.appendChild(copie);
                return boite;
            }
        });
    };
    /* Même ordre que les niveaux de la carte de l'app : noms des segments WP, flammes, étiquettes, losanges WP, WP perso. */
    [[npfWaypointLabelLayer, 'segment', 1, 1], [npfTraitsFeuLabelLayer, 'segment-trait', 1, 1], [fireHistoryLayer, 'ancien', 2, 3], [routesLayer, 'feu', 2, 3], [lftwRouteLayer, 'base', 2, 3],
        [waterPointsLayer, 'eau', 0, 3], [npfWaypointMarkerLayer, 'wp', 4, 4], [npfTraitsFeuLayer, 'wp-trait', 4, 4], [npfWpPersoLayer, 'wp-perso', 5, 5], [gaarLayer, 'gaar', 0, 3]].forEach(([groupe, nom, zMarqueur, zEtiquette]) => (groupe ? groupe.getLayers() : []).forEach((c, i) => {
        if (c instanceof L.Marker) {
            if (zMarqueur) ajouter(`${nom}-${i}`, c, zMarqueur);      // plans d'eau : points dessinés par la carte NG
            if (c.getTooltip()) ajouter(`${nom}-nom-${i}`, c.getTooltip(), zEtiquette);
        } else if (c instanceof L.Tooltip) ajouter(`${nom}-etiquette-${i}`, c, zEtiquette);
        else if (nom === 'gaar' && c.getTooltip()) ajouter(`gaar-nom-${i}`, c.getTooltip(), zEtiquette);     // noms des points, en création / modification
    }));
    return liste;
}
const relireNpfCarteGpuFeu = () => majNpfCarteGpuFeu();
/* Nom global : suivi par le DIAG. Ne redonne à la carte NG que ce qui a changé. seulementRouge : seule la ligne rouge a
 * bougé (à chaque position de l'avion) ; le reste n'est pas relu. */
function majNpfCarteGpuFeu(seulementRouge) {
    const S = npfCarteGpu;
    if (!S.module || S.etat === 'eteinte') return;
    /* Zoom animé de la carte de l'app en cours : positions des étiquettes provisoires, relues à la fin. */
    const d = {}, changer = (nom, signature, valeur) => { if (S.feu[nom] === signature) return; S.feu[nom] = signature; d[nom] = valeur; };
    try {
        const sources = [['rouge', () => lireNpfCarteGpuTraits([userToTargetLayer])]];
        if (seulementRouge !== true) sources.push(['pelic', lireNpfCarteGpuPelics], ['traits', () => lireNpfCarteGpuTraits([routesLayer, lftwRouteLayer, npfTraitsFeuLayer])], ['formes', lireNpfCarteGpuFormes], ['wp', lireNpfCarteGpuWp], ['eau', lireNpfCarteGpuEau], ['selection', lireNpfCarteGpuSelection]);
        sources.forEach(([nom, lire]) => { const features = lire(); changer(nom, JSON.stringify(features), { type: 'FeatureCollection', features }); });
        if (seulementRouge !== true && !map._animatingZoom) { const html = lireNpfCarteGpuEtiquettes(); changer('html', html.map(h => h.cle + h.signature).join('¦'), html); }
        if (Object.keys(d).length) S.module.majFeu(d);
    } catch (e) { erreurNpfCarteGpu(e); }
}
let npfCarteGpuFeuPrevu = false, npfCarteGpuRougeSeul = true;
/* Tout tracé, marqueur ou étiquette posé ou retiré par l'app : relu aussitôt, une seule fois, quand elle a fini. */
function prevoirNpfCarteGpuFeu(event) {
    const c = event && event.layer;
    if (event) {
        if (!(c instanceof L.Path || c instanceof L.Marker || c instanceof L.Tooltip)) return;
        if (c instanceof L.Marker && c.options.pane === 'npfWaypointMovePane') {
            npfCarteGpu.poignee = event.type === 'layeradd' ? c : null;
            map.getPane('npfWaypointMovePane').style.transform = '';
        }
        if (npfCarteGpu.isoles.includes(c) || c === userMarker || c.options.pane === TWO_FINGER_RULER_PANE_NAME || trierNpfCarteGpuCouche(c)) return;
        if (!userToTargetLayer.hasLayer(c)) npfCarteGpuRougeSeul = false;
    } else npfCarteGpuRougeSeul = false;
    if (npfCarteGpuFeuPrevu) return;
    npfCarteGpuFeuPrevu = true;
    Promise.resolve().then(() => {
        const rougeSeul = npfCarteGpuRougeSeul;
        npfCarteGpuFeuPrevu = false;
        npfCarteGpuRougeSeul = true;
        if (!rougeSeul) rangerNpfCarteGpuIsoles();
        majNpfCarteGpuFeu(rougeSeul);
    });
}

/* ---------- v18.26 — Appuis : rejoués sur la carte de l'app ----------
 * Les zones de toucher des terrains et des points SIA ne sont plus posées sur la carte de l'app (1 000 éléments cachés) :
 * seules celles qui sont sous le doigt y sont remises, le temps de l'appui, ou tant que leur fenêtre est ouverte. */
function poserNpfCarteGpuIsoles(p) {
    const S = npfCarteGpu, loin = c => { const q = map.latLngToContainerPoint(c.getLatLng()); return Math.hypot(q.x - p.x, q.y - p.y) > Number(c.options.radius); };
    const poser = c => { if (!c || c._map) return; S.isoles.push(c); map.addLayer(c); };
    /* Terrains : zone de 32 px de l'app ; ceux de la règle « à partir du zoom 7 » la gardent (src/220). */
    const terrains = new Map(), zoom = Number(map.getZoom());
    permanentAirportLayer.eachLayer(c => { if (c instanceof L.CircleMarker) terrains.set(c._leaflet_id, c); });
    npfAirportViewWindow.entries.forEach(e => {
        if (!(e.marker instanceof L.CircleMarker)) return;
        if (e.minZoom && zoom < e.minZoom - 0.001 && !npfAirportViewWindow.isAlwaysShown(e)) terrains.delete(L.stamp(e.marker)); else terrains.set(L.stamp(e.marker), e.marker);
    });
    [...terrains.values()].filter(c => !loin(c)).sort((a, b) => L.stamp(a) - L.stamp(b)).forEach(poser);
    /* Points SIA : ceux que la carte NG montre sous le doigt, retrouvés dans les données de l'app, avec SES zones de toucher. */
    if (!siaDataset) return;
    /* v18.34 — le groupe était créé par l'ancien dessin des zones ; il ne sert plus qu'aux zones de toucher, créé au premier appui.
     * La liste repart de zéro à chaque appui : elle ne grossit pas et une zone n'est jamais proposée deux fois. */
    if (!siaLayerGroup) siaLayerGroup = L.layerGroup();
    if (!map.hasLayer(siaLayerGroup)) siaLayerGroup.addTo(map);
    siaAirspaceTouchEntries = [];
    ensureSiaMapPanes();
    ensureSiaIconPane();
    const zones = [], vus = { icone: new Set(), autre: new Set() }, ecart = Math.max(0.0002, 180 / (256 * Math.pow(2, zoom)));       // un demi-pixel
    S.module.pointsSous(p.x, p.y, 30).forEach(s => {
        const zone = s.genre === 'icone' || s.genre === 'zone';
        const lieu = o => (zone ? [(Number(o.b?.[1]) + Number(o.b?.[3])) / 2, (Number(o.b?.[0]) + Number(o.b?.[2])) / 2] : [Number(o.x), Number(o.y)]);
        const liste = zone ? siaDataset.airspaces : s.genre === 'terrain' ? siaDataset.terrain : siaDataset.points;
        const pres = (liste || []).filter(o => (zone ? o.t === 'D-OTHER' && getSiaEffectiveFilterKey(o) : o.k) === s.cle)
            .map(o => ({ o, l: lieu(o) })).map(x => ({ ...x, d: Math.hypot(x.l[0] - s.lat, x.l[1] - s.lng) })).filter(x => x.d < ecart);
        const min = Math.min(...pres.map(x => x.d));
        const deja = vus[s.genre] || vus.autre;       // v18.27 : un D-OTHER avec icône a DEUX zones de toucher dans l'app (icône, et 30 px autour)
        pres.filter(x => x.d <= min + 1e-6 && !deja.has(x.o)).forEach(x => { deja.add(x.o); zones.push({ genre: s.genre, rang: liste.indexOf(x.o), item: x.o, latlng: L.latLng(x.l[0], x.l[1]) }); });
    });
    const avant = new Set(siaLayerGroup.getLayers());
    /* Même ordre que refreshSiaLayers : terrains, puis points et VRP dans l'ordre des données ; le dernier posé est au-dessus. */
    const niveau = { zone: 0, terrain: 1, vrp: 2, point: 2 };
    zones.filter(z => z.genre !== 'icone').sort((a, b) => niveau[a.genre] - niveau[b.genre] || a.rang - b.rang).forEach(z => {
        if (z.genre === 'zone') addSiaCtrTouchSurface({ type: 'Feature', geometry: getSiaCachedGeometry(z.item), properties: { siaItem: z.item } });
        else if (z.genre === 'terrain') addSiaTouchHitbox(z.latlng, buildSiaTerrainPopup(z.item));
        else addSiaTouchHitbox(z.latlng, buildSiaPointPopup(z.item), z.genre === 'vrp' ? () => buildSiaPointPopup(z.item) : null);
    });
    siaLayerGroup.eachLayer(c => { if (!avant.has(c)) S.isoles.push(c); });
    zones.filter(z => z.genre === 'icone').forEach(z => poser(creerSiaDotherIconeToucher({ item: z.item, latlng: z.latlng, feature: { geometry: getSiaCachedGeometry(z.item) } })));
}
/* Zones de toucher rendues dès qu'elles ne servent plus. Terrain redessiné par l'app pendant que sa fenêtre est ouverte :
 * fenêtre fermée, comme sur la carte de l'app. */
function rangerNpfCarteGpuIsoles() {
    const S = npfCarteGpu, ouverte = map._popup && map.hasLayer(map._popup) ? map._popup._source : null;
    const encore = c => c === ouverte && (!c._npfAirportOaci || permanentAirportLayer.hasLayer(c) || npfAirportViewWindow.entries.some(e => e.marker === c));
    S.isoles.filter(c => !encore(c)).forEach(c => {
        S.isoles.splice(S.isoles.indexOf(c), 1);
        if (siaLayerGroup && siaLayerGroup.hasLayer(c)) siaLayerGroup.removeLayer(c); else if (c._map) map.removeLayer(c);
    });
}
/* Rend agir(élément de la carte de l'app sous ce point). Tout se passe entre deux images : rien ne se voit. */
function viserNpfCarteGpu(p, agir) {
    const racine = document.documentElement, r = map.getContainer().getBoundingClientRect(), X = p.x + r.left, Y = p.y + r.top;
    let cible = null;
    poserNpfCarteGpuIsoles(p);
    racine.classList.remove('npf-carte-gpu-active');
    try { cible = document.elementFromPoint(X, Y); } finally { racine.classList.add('npf-carte-gpu-active'); }
    try { return cible && map.getContainer().contains(cible) ? agir(cible, X, Y) : null; } finally { rangerNpfCarteGpuIsoles(); }
}
/* v18.31 — trafic sous le doigt, au même niveau que sur la carte de l'app : avions SafeSky et zones drone au-dessus de tout ; Moyens Nationaux sous
 * les zones de toucher des terrains et des points SIA ; équipe sous tout élément touchable. */
function viserNpfCarteGpuTout(p) {
    const haut = isDrawingMode ? null : viserNpfCarteGpuTrafic(p, 'avions');
    if (haut || isDrawingMode) return { agir: haut };
    const moyen = viserNpfCarteGpuTrafic(p, 'moyens'), equipe = moyen ? null : viserNpfCarteGpuTrafic(p, 'equipe');
    if (!moyen && !equipe) return { agir: null };
    const occupe = viserNpfCarteGpu(p, cible => {
        const panneaux = [];
        for (let e = cible; e; e = e.parentElement) if (e.classList && e.classList.contains('leaflet-pane')) panneaux.push(Number(getComputedStyle(e).zIndex) || 0);
        return moyen ? Math.max(0, ...panneaux.slice(0, -1)) > NPF_GLOBAL_LINK_PANE_Z_INDEX : isNpfAppuiLongCibleInteractive(cible);
    });
    return { agir: occupe ? null : moyen || equipe };
}
function appuiNpfCarteGpu(x, y) {
    const S = npfCarteGpu;
    if (S.etat !== 'active' || Date.now() < S.appuiLongFini) return;
    const a = S.dernierAppui, p = a && Date.now() - a.a < 1000 ? L.point(a.x, a.y) : L.point(x, y);
    /* Hors de l'appel de MapLibre : une erreur d'une fonction de l'app n'est pas une erreur de la carte NG. */
    setTimeout(() => {
        if (S.etat !== 'active') return;
        poserNpfCarteGpuVue();
        const trafic = viserNpfCarteGpuTout(p).agir;
        if (trafic) { trafic(); return; }
        viserNpfCarteGpu(p, (cible, clientX, clientY) => cible.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1, clientX, clientY })));
    }, 0);
}

/* ---------- v18.25 — Images de plus de 200 ms, pendant un geste ou un trajet : détail pour le DIAG ---------- */
function lancerNpfCarteGpuImages() {
    const S = npfCarteGpu;
    if (S.boucleImages || S.etat !== 'active') return;
    S.boucleImages = true;
    let avant = null, finGeste = 0;
    const image = t => {
        const n = performance.now(), geste = S.rapide || !!(S.module && S.etat === 'active' && S.module.enGeste());
        if (geste) finGeste = n;
        const trajet = !!(S.banc && S.banc.trajetEnCours());
        if (avant !== null && t - avant.t >= NPF_CARTE_GPU_IMAGE_LENTE_MS && avant.visible === S.visibleDepuis && S.etat === 'active') {
            try { noterNpfCarteGpuImageLente(avant.n, n, t - avant.t, geste || n - finGeste < 300, trajet); } catch (_) {}
        }
        if (S.etat !== 'active' || document.visibilityState !== 'visible' || !(trajet || geste || n - finGeste < 1500)) { S.boucleImages = false; return; }
        avant = { t, n, visible: S.visibleDepuis };
        requestAnimationFrame(image);
    };
    requestAnimationFrame(image);
}
function noterNpfCarteGpuImageLente(t0, t1, ms, geste, trajet) {
    const S = npfCarteGpu, gpu = S.module.activitesEntre(t0, t1), app = window.npfDiagFenetre ? window.npfDiagFenetre(t0, t1) : {};
    const quoi = [...gpu.travaux];
    if (app.sync) quoi.push('app : ' + app.sync);
    if (app.async) quoi.push('app en cours : ' + app.async);
    if (gpu.lectures) quoi.push(gpu.lectures + ' dalle(s) lue(s)');
    S.lentesTotal += 1;
    S.lentes.push({ a: Date.now(), ms: Math.round(ms), nm: S.module.echelleCourante(), geste, trajet, quoi: quoi.join(' ; ') });
    while (S.lentes.length > 40) S.lentes.shift();
}

/* ---------- Avion et vecteur : ceux de la carte de l'app, relus tels quels ---------- */
let npfCarteGpuVecteurPrevu = false;
function majNpfCarteGpuAvion() {
    const S = npfCarteGpu;
    if (!S.module || S.etat === 'eteinte') return;
    try {
        const el = userMarker && map.hasLayer(userMarker) && userMarker.getElement();
        if (!el) { S.module.majAvion(null); return; }
        const p = userMarker.getLatLng();
        const alt = el.querySelector('.own-gps-plane-altitude');
        S.module.majAvion({
            lat: p.lat, lng: p.lng,
            classe: [...el.classList].filter(c => /^(own-gps|has-own|no-own)/.test(c)).join(' '),
            html: () => el.innerHTML,
            texte: alt ? alt.textContent : '',
            rotation: el.querySelector('.own-gps-plane-body')?.style.transform || ''
        });
    } catch (e) { erreurNpfCarteGpu(e); }
}
/* Appelé au début du dessin du vecteur (src/260) : relu juste après, une fois le tracé posé. */
function majNpfCarteGpuVecteur() {
    if (npfCarteGpuVecteurPrevu) return;
    npfCarteGpuVecteurPrevu = true;
    Promise.resolve().then(() => {
        npfCarteGpuVecteurPrevu = false;
        const S = npfCarteGpu;
        if (!S.module || S.etat === 'eteinte') return;
        try {
            const couches = ownGpsVectorLayer ? ownGpsVectorLayer.getLayers() : [];
            const ligne = couches.find(c => c instanceof L.Polyline);
            if (!ligne) { S.module.majVecteur(null); return; }
            S.module.majVecteur({
                ligne: ligne.getLatLngs().map(q => [q.lng, q.lat]),
                reperes: ownGpsVectorMarkers.map(m => {
                    const q = m.getLatLng();
                    return { lngLat: [q.lng, q.lat], texte: String(m.options.icon.options.html || '').replace(/<[^>]*>/g, '').trim() };
                })
            });
        } catch (e) { erreurNpfCarteGpu(e); }
    });
}

/* ---------- Mesures du DIAG (même banc que la carte de l'app, src/360) ---------- */
function preparerNpfCarteGpuBanc() {
    const S = npfCarteGpu;
    if (S.banc) return;
    const banc = npfBancCreer({
        nom: 'MapLibre GL JS ' + S.module.MAPLIBRE_VERSION + ' (' + NPF_CARTE_NOM + ')',
        contexteSansObjet: false,
        trancheMs: 0,
        conteneur: () => S.conteneur,
        dernierMouvement: () => S.dernierMouvement,
        echelleNm: () => S.module.echelleCourante(),
        couverture: () => S.module.couverture(),
        memoire: () => S.module.memoire().texte,
        couches: () => S.module.texteCouches()
    });
    if (banc.brancher()) S.banc = banc;
}
function appendNpfCarteGpuDiagLines(lines) {
    const S = npfCarteGpu;
    lines.push('');
    lines.push('################ CARTE NPF-Q400 NG v1 (v18.37) ################');
    lines.push('Carte : ' + NPF_CARTE_NOM + ' (seule carte de l’app) | état : ' + S.etat + ' | ouvertures : ' + S.ouvertures + (S.abandon ? ' | ⚠ ARRÊTÉE après ' + NPF_CARTE_GPU_RELANCES_MAX + ' rechargements' : ''));
    try { lines.push('Mémoire estimée : ' + (S.module && S.etat === 'active' ? S.module.memoire().texte : 'carte pas encore affichée')); } catch (_) {}
    lines.push('Contexte graphique : ' + S.pertes + ' perte(s), ' + S.reprises + ' reprise(s)');
    lines.push('Rechargements après une panne : ' + S.relances.length + (S.relances.length ? ' | ' + S.relances.map(r => new Date(r.a).toLocaleTimeString('fr-FR') + ' ' + r.raison).join(' ; ') : '') + ' | erreurs de dessin : ' + S.erreurs + (S.derniereErreur ? ' (dernière : ' + S.derniereErreur + ')' : ''));
    if (S.etat === 'active') lines.push('Fond : ' + fondNpfCarteGpu().nom + ' | calques : ' + (texteNpfCarteGpuCalques() || 'aucun'));
    lines.push(getNpfCarteIgnDiagLine());
    lines.push(getNpfContoursDiagLine());
    lines.push(getNpfNomsCommunesDiagLine());
    lines.push(getNpfWxDiagLine());
    lines.push(getNpfTemsiDiagLine());
    lines.push(getNpfTemsiDiagLine(npfWintem));
    try { appendNpfCarteGpuTraficLines(lines); } catch (_) {}
    try {
        const m = S.module;
        if (m) {
            lines.push(texteNpfCarteGpuSia());
            const j = m.journal, d = m.donneesSia(), t = j.lectures.durees.slice().sort((a, b) => a - b);
            lines.push('Données SIA : carte NG ' + (d.gpu || 'absentes') + ' | app ' + (window.NPF_SIA_DATA_REVISION || '?') + (d.absentes ? ' | zones et points SIA non affichés sur la carte NG' : d.conforme ? ' | identiques' : ' | ⚠ DIFFÉRENTES : zones et points SIA non affichés sur la carte NG'));
            lines.push('Lectures : fond ' + j.lectures.fond + ', noms ' + j.lectures.noms + ' | abandonnées avant lecture ' + j.lectures.abandonnees + ' | absentes ' + j.lectures.absentes + ' | erreurs ' + j.lectures.erreurs + (t.length ? ' | médiane ' + Math.round(t[t.length >> 1]) + ' ms' : ''));
            if (j.routes.derniere) lines.push('Routes : ' + j.routes.derniere);
            j.erreurs.slice(-10).forEach(e => lines.push('  erreur ' + e));
        }
    } catch (_) {}
    lines.push('Objets posés par l’app : ' + Object.keys(map._layers || {}).length);
    lines.push('Images de plus de ' + NPF_CARTE_GPU_IMAGE_LENTE_MS + ' ms (gestes et trajets) : ' + S.lentesTotal + (S.lentesTotal > S.lentes.length ? ' (les ' + S.lentes.length + ' dernières)' : ''));
    S.lentes.forEach(i => lines.push('  ' + new Date(i.a).toLocaleTimeString('fr-FR') + ' | ' + i.ms + ' ms | ' + String(i.nm).replace('.', ',') + ' NM | ' + (i.geste ? 'geste' : 'sans geste') + (i.trajet ? ', trajet' : '') + ' | ' + (i.quoi || 'rien de connu : ni l’app ni la carte NG (système, mémoire ou puce graphique)')));
    S.messages.slice(-12).forEach(m => lines.push('  message ' + m));
    if (S.banc) { try { S.banc.lignes().forEach(l => lines.push(l)); } catch (_) {} }
}

/* ---------- Surveillance ---------- */
/* Une erreur de dessin est notée au DIAG ; la carte affichée reste affichée. Seules une ouverture ratée, une carte blanche ou une image
 * figée la font recharger. */
function erreurNpfCarteGpu(erreur) {
    const S = npfCarteGpu, texte = String(erreur && erreur.message || erreur).slice(0, 200);
    S.erreurs += 1;
    if (texte === S.derniereErreur) return;
    S.derniereErreur = texte;
    console.error(NPF_CARTE_NOM + ' :', erreur);
    noterNpfCarteGpu('erreur : ' + texte);
}
function surNpfCarteGpuErreurPage(event) {
    const e = event.reason || event.error;
    if (e && e.name === 'AbortError') return;
    const trace = String(event.filename || '') + ' ' + String(e && e.stack || '');
    if (/carte-gpu\.js|maplibre-6\.17\.0/.test(trace)) erreurNpfCarteGpu(e || event.message);
}
/* Panne : la carte est fermée puis rouverte, à la même vue. Jamais plus de 3 fois en 2 minutes. */
function relancerNpfCarteGpu(raison) {
    const S = npfCarteGpu;
    if (S.relancePrevue) return;
    fermerNpfCarteGpu();
    const recentes = S.relances.filter(r => Date.now() - r.a < NPF_CARTE_GPU_RELANCES_MS).length;
    S.relances.push({ a: Date.now(), raison });
    while (S.relances.length > 20) S.relances.shift();
    noterNpfCarteGpu('carte rechargée : ' + raison);
    npfOuverture.etape('carte rechargée : ' + raison);
    if (recentes >= NPF_CARTE_GPU_RELANCES_MAX) {
        S.abandon = true;
        afficherNpfCarteGpuMessage('CARTE NON AFFICHÉE (' + raison + '). Les chiffres, les bandeaux et la position restent justes.', { dureeMs: 0, boutons: [{ texte: 'Réessayer', action: () => { S.relances = []; ouvrirNpfCarteGpu(); } }] });
        return;
    }
    S.relancePrevue = setTimeout(() => { S.relancePrevue = null; ouvrirNpfCarteGpu(); }, [300, 2000, 8000][recentes]);
}
function surNpfCarteGpuVisibilite() {
    npfCarteGpu.visibleDepuis = performance.now();     // une image à cheval sur l'arrière-plan n'est pas une image lente
    npfCarteGpu.videDepuis = 0;
    npfCarteGpu.videTics = 0;
    npfCarteGpu.figeeTics = 0;
}
function ticNpfCarteGpu() {
    const S = npfCarteGpu;
    if (S.etat !== 'active' || !S.module) return;
    try {
        /* v18.25 — doigt posé : seule la surveillance continue, le reste attend la fin du geste. */
        const geste = S.rapide && isNpfMapFingerDown();
        /* v18.30 — geste fini sans vue rendue : la carte de l'app est recalée, trafic et météo reprennent. */
        if (npfCarteGpuCalques.geste && !S.rapide && !S.vueEnAttente && !S.module.enGeste() && performance.now() - S.dernierMouvement > 1000) {
            const v = S.module.etat();
            S.vueEnAttente = { lat: v.centre.lat, lng: v.centre.lng, zoom: v.zoom + 1 };
            poserNpfCarteGpuVue();
        }
        if (S.banc && S.banc.trajetEnCours()) lancerNpfCarteGpuImages();
        if (!geste) S.module.majReglages().catch(erreurNpfCarteGpu);
        if (!geste && showHighVoltageLinesLayer && S.ht < 3) {
            S.ht += 1;
            S.module.chargerHt().then(ok => {
                if (ok) { S.ht = 3; return null; }
                return fetchHighVoltageLinesGeojson();     // l'app range elle-même le fichier dans son cache
            }).catch(() => {});
        }
        if (!geste) {
            majNpfCarteGpuAvion();
            majNpfCarteGpuEquipe();      // v18.31
            /* Filet de sécurité : tout changement est déjà relu aussitôt (prevoirNpfCarteGpuFeu). */
            if ((S.tics += 1) % 4 === 0) majNpfCarteGpuFeu();
        }
        if (document.visibilityState !== 'visible') return;
        const e = S.module.etat(), t = performance.now();
        S.figeeTics = e.figee ? S.figeeTics + 1 : 0;
        if (!e.vide || e.changement) {
            S.videDepuis = 0;
            S.videTics = 0;
            S.recree = false;
        } else {
            S.videDepuis = S.videDepuis || t;
            S.videTics += 1;
            const depuis = t - S.videDepuis;
            /* Reprise active : le navigateur ne rend pas toujours le contexte ; la carte est refaite une fois. */
            if (e.perdu && depuis >= NPF_CARTE_GPU_RECREER_MS && !S.recree) {
                S.recree = true;
                noterNpfCarteGpu('contexte graphique pas revenu : carte refaite');
                S.module.recreer();
            }
            if (depuis >= NPF_CARTE_GPU_BLANCHE_MS && S.videTics >= 4) {
                relancerNpfCarteGpu(S.perteEnCours ? 'contexte graphique perdu et pas revenu' : 'carte blanche plus de 3 s');
                return;
            }
        }
        if (S.figeeTics >= 4) { relancerNpfCarteGpu('image figée'); return; }
    } catch (erreur) { erreurNpfCarteGpu(erreur); }
}

/* Réglage HT ou Routes changé : appliqué tout de suite, sans attendre le contrôle suivant (0,5 s). */
function relireNpfCarteGpuReglages() {
    if (npfCarteGpu.etat === 'active') npfCarteGpu.module.majReglages().catch(erreurNpfCarteGpu);
}
/*
 * v18.34 — réglages qui ne servaient qu'au choix entre les deux cartes : effacés (les caches de la page « Prototype » le sont par sw.js).
 * Cartes téléchargées, calque Routier et tous les autres réglages : jamais touchés.
 */
const NPF_CARTE_ANCIENS_REGLAGES = ['npfCarteGpuEssaiV1', 'npfCarteGpuLancementV1'];
NPF_CARTE_ANCIENS_REGLAGES.forEach(cle => { try { localStorage.removeItem(cle); } catch (_) {} });
/* ---------- Ouverture ---------- */
/* Première dalle à l'écran : l'écran de lancement s'efface et la suite du démarrage part (src/060). */
function marquerNpfPremiereDalle() {
    if (npfStartupDiagHasMark('first_tile')) return;
    npfStartupDiagMark('first_tile', 'Première tuile affichée');
    window.dispatchEvent(new CustomEvent('npf-startup-first-tile'));
    window.markNpfAppReady?.();
}
async function ouvrirNpfCarteGpu() {
    const S = npfCarteGpu;
    if (S.etat !== 'eteinte' || !map) return false;
    const essai = ++S.essai;
    const encore = () => S.essai === essai && S.etat === 'ouverture';
    S.etat = 'ouverture';
    S.ouvertures += 1;
    S.ht = 0;
    S.perteEnCours = false;
    S.abandon = false;
    S.feu = {};
    S.vueEnAttente = null;
    S.vueDonnee = '';
    S.poignee = null;
    surNpfCarteGpuVisibilite();
    S.recree = false;
    fermerNpfCarteGpuMessage();
    installerNpfCarteGpuStyle();
    window.addEventListener('error', surNpfCarteGpuErreurPage);
    window.addEventListener('unhandledrejection', surNpfCarteGpuErreurPage);
    try {
        const appv = encodeURIComponent(NPF_SCRIPT_BUILD_VERSION);
        if (!document.getElementById('npf-carte-gpu-maplibre-css')) {
            const lien = document.createElement('link');
            lien.id = 'npf-carte-gpu-maplibre-css';
            lien.rel = 'stylesheet';
            lien.href = `./maplibre-6.17.0/maplibre-gl.css?appv=${appv}`;
            document.head.appendChild(lien);
        }
        if (!S.conteneur) {
            S.conteneur = document.createElement('div');
            S.conteneur.id = 'npf-carte-gpu';
            installerNpfCarteGpuGestes(S.conteneur);
        }
        const cadrer = () => {
            const r = map.getContainer().getBoundingClientRect();
            /* v18.26 — iPad en paysage : la carte de l'app fait 1080 points de haut pour 810 visibles (src/010). La carte NG ne
             * dessine que la partie visible (un quart de moins) ; la marge garde son centre au même endroit de l'écran. */
            const e = window.screen || {}, cote = innerWidth > innerHeight ? Math.min : Math.max;
            const visible = Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 0, cote(e.width || 0, e.height || 0) - (document.documentElement.classList.contains('npf-sous-barre') ? 32 : 0));      // v18.29 : page sous la barre d'état
            const haut = visible > 0 ? Math.min(r.height, Math.ceil(visible - r.top)) : r.height;
            S.marge = Math.max(0, r.height - haut);
            S.conteneur.style.top = r.top + 'px';        // v18.27 : sous la bande du haut, comme la carte de l'app
            S.conteneur.style.width = r.width + 'px';
            S.conteneur.style.height = haut + 'px';
            if (S.module) S.module.poserMarge(S.marge);
        };
        S.cadrer = cadrer;
        window.addEventListener('resize', cadrer);
        cadrer();
        map.getContainer().before(S.conteneur);
        S.observateur = new ResizeObserver(cadrer);
        S.observateur.observe(map.getContainer());

        const module = await import(new URL(`./carte-gpu.js?appv=${appv}`, document.baseURI).href);
        if (!encore()) return false;
        S.module = module;
        map.on('move zoomend moveend', suivreNpfCarteGpuVue);
        let pret = null;
        const chargee = new Promise(resolve => { pret = resolve; });
        await module.ouvrir({
            conteneur: S.conteneur,
            revisionSia: String(window.NPF_SIA_DATA_REVISION || ''),
            donneesSia: fournirNpfCarteGpuSia,        // v18.32 (src/452)
            vue: () => { const c = map.getCenter(); return { lat: c.lat, lng: c.lng, zoom: map.getZoom(), zoomMin: map.getMinZoom(), zoomMax: map.getMaxZoom() }; },
            /* Lignes HT et Routes : carte NPF-Q400 et OSM en ligne seulement (règle de l'app, src/110). */
            ht: () => showHighVoltageLinesLayer && isNpfHeavyOverlayBaseMapAllowed(),
            routes: () => showRoadOverlayLayer && isNpfHeavyOverlayBaseMapAllowed(),
            fond: fondNpfCarteGpu,
            lireDalle: lireNpfCarteGpuDalle,
            contours: lireNpfContoursTuile,
            zonesInvisibles: () => isCurrentOfflineOaciMap(),
        siaMasque: isNpfSiaMasqueParMeteo,      // v18.35
            image: imageNpfCarteGpu,
            texteCalques: texteNpfCarteGpuCalques,
            vueDuPilote: recevoirNpfCarteGpuVue,
            marge: () => S.marge || 0,
            mouvement: pilote => { S.dernierMouvement = performance.now(); updateNauticalScale(); if (pilote) S.dernierGeste = S.dernierMouvement; if (S.fenetre || S.poignee) placerNpfCarteGpuFenetre(); if (pilote) suspendreNpfCarteGpuTrafic(); },
            zoomCommence: () => { cancelTwoFingerRulerTimer(); if (!twoFingerRulerActive) twoFingerRulerStartPoints = null; },     // règle v17.11 (src/090) : un pincement reconnu ne devient jamais la règle
            stylePelic: () => S.stylePelic || (S.stylePelic = lireNpfCarteGpuStylePelic()),
            appui: appuiNpfCarteGpu,
            dalle: (type, k) => {
                if (type === 'affichee') marquerNpfPremiereDalle();
                if (!S.banc) return;
                if (type === 'demandee') S.banc.tuileDemandee(k); else if (type === 'absente') S.banc.tuileAbsente(k); else S.banc.tuileAffichee(k);
            },
            contexte: present => {
                if (present) { S.reprises += 1; S.perteEnCours = false; S.banc?.contexteRestaure(); } else { S.pertes += 1; S.perteEnCours = true; S.banc?.contextePerdu(); }
                noterNpfCarteGpu('contexte graphique ' + (present ? 'rendu' : 'perdu'));
            },
            chargee: () => {
                if (S.perteEnCours) { S.perteEnCours = false; S.reprises += 1; S.banc?.contexteRestaure(); }
                pret();
            },
            message: texte => { S.messageOuverture = texte; if (S.etat === 'active') afficherNpfCarteGpuMessage(texte, { dureeMs: 12000 }); },
            erreur: erreurNpfCarteGpu
        });
        if (!encore()) { if (S.etat === 'eteinte') module.fermer(); return false; }
        const limite = performance.now() + NPF_CARTE_GPU_OUVERTURE_MAX_MS;
        await Promise.race([chargee, new Promise(r => setTimeout(r, NPF_CARTE_GPU_OUVERTURE_MAX_MS))]);
        for (;;) {
            if (!encore()) return false;
            const e = module.etat();
            if (!e.vide && e.chargees >= e.total) break;
            if (performance.now() > limite) throw new Error('la carte ne s’affiche pas');
            await new Promise(r => setTimeout(r, 100));
        }
    } catch (erreur) {
        if (S.essai === essai && S.etat === 'ouverture') {
            noterNpfCarteGpu('erreur : ' + String(erreur && erreur.message || erreur).slice(0, 200));
            relancerNpfCarteGpu('ouverture impossible');
        }
        return false;
    }

    S.etat = 'active';
    if (!npfStartupDiagHasMark('base_tiles_loaded')) npfStartupDiagMark('base_tiles_loaded', 'Fond de carte visible chargé');
    document.addEventListener('visibilitychange', surNpfCarteGpuVisibilite);
    redessinerNpfCarteGpuTout();
    try { preparerNpfCarteGpuBanc(); } catch (_) {}
    S.minuterie = setInterval(ticNpfCarteGpu, NPF_CARTE_GPU_TIC_MS);
    noterNpfCarteGpu('carte affichée');
    npfOuverture.etape('carte affichée');
    if (npfCarteGpuSia.aFabriquer) preparerNpfCarteGpuSia();        // v18.33 (src/452) : jamais pendant l'ouverture
    if (S.messageOuverture) { afficherNpfCarteGpuMessage(S.messageOuverture, { dureeMs: 12000 }); S.messageOuverture = ''; }
    return true;
}
/* Tout ce que l'app a déjà posé est donné à la carte qui vient de s'ouvrir. */
function redessinerNpfCarteGpuTout() {
    const tenter = f => { try { return f(); } catch (e) { erreurNpfCarteGpu(e); return null; } };
    tenter(redessinerNpfCarteGpuCalques);
    tenter(majNpfCarteGpuAvion);
    tenter(majNpfCarteGpuVecteur);
    tenter(majNpfCarteGpuFeu);
    ensureSiaDatasetForMapRefresh().catch(() => {});       // appuis sur les points et zones SIA
    setTimeout(preparerNpfIndexRoutes, 45000);        // src/120 : une seule fois, si l'index manque
}
/* ---------- Fermeture (avant un rechargement de la carte) ---------- */
function fermerNpfCarteGpu() {
    const S = npfCarteGpu, tenter = f => { try { return f(); } catch (e) { console.warn('Fermeture de la carte :', e); return null; } };
    if (S.etat === 'eteinte') return;
    S.essai += 1;
    clearInterval(S.minuterie);
    clearTimeout(S.minuterieVue);
    fermerNpfCarteGpuMessage();
    annulerNpfCarteGpuAppui();
    map.off('move zoomend moveend', suivreNpfCarteGpuVue);
    if (S.rapide) tenter(gesteNpfCarteGpuFin);
    if (S.vueEnAttente) tenter(poserNpfCarteGpuVue);
    tenter(reprendreNpfCarteGpuTrafic);
    tenter(() => tenirNpfCarteGpuMeteo(false));
    document.removeEventListener('visibilitychange', surNpfCarteGpuVisibilite);
    window.removeEventListener('resize', S.cadrer);
    window.removeEventListener('error', surNpfCarteGpuErreurPage);
    window.removeEventListener('unhandledrejection', surNpfCarteGpuErreurPage);
    S.etat = 'eteinte';
    tenter(() => S.module && S.module.fermer());
    tenter(libererNpfCarteGpuSia);
    tenter(() => S.observateur && S.observateur.disconnect());
    tenter(() => S.conteneur && S.conteneur.remove());
    S.messageOuverture = '';
}
/* ---------- Branchements permanents, posés à la création de la vue (src/090) ---------- */
function brancherNpfCarteGpu() {
    installerNpfCarteGpuStyle();
    document.documentElement.classList.add('npf-carte-gpu-active');
    /* Zoom continu. Cadrages (choix d'un feu, Go To) : toujours une échelle entière. */
    map.options.zoomSnap = 0;
    map.getBoundsZoom = function (...a) {
        this.options.zoomSnap = 1;
        try { return Math.floor(L.Map.prototype.getBoundsZoom.apply(this, a)); } finally { this.options.zoomSnap = 0; }
    };
    map.on('layeradd layerremove', prevoirNpfCarteGpuFeu);
    map.on('zoomend', relireNpfCarteGpuFeu);
    map.on('popupclose', surNpfCarteGpuPopupFermee);
    map.on('layeradd', surNpfCarteGpuCouche);
    map.on('popupopen', surNpfCarteGpuPopup);
    brancherNpfCarteGpuCalques();
}
/* ---------- Nom de la carte dans la fenêtre « Cartes Offline » (src/280) ---------- */
function ajouterNpfCarteGpuLigne(liste) {
    const ligne = document.createElement('div');
    ligne.id = 'npf-carte-gpu-ligne';
    ligne.className = 'npf-carte-gpu-ligne';
    ligne.textContent = NPF_CARTE_NOM;
    liste.appendChild(ligne);
}
