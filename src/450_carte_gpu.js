/* ==========================================================================
   v18.24 — CARTE GPU (essai), étape 1 : socle ; v18.25 : vol minimal ; v18.26 : étape 2, fenêtres et appuis
   Réglage « Carte GPU (essai) » dans la fenêtre de choix de carte (appui court sur le bouton de carte), éteint par
   défaut. ÉTEINT : rien n'est chargé et rien n'est exécuté (une lecture de localStorage au lancement), la carte
   actuelle est identique. ALLUMÉ : le module carte-gpu.js et MapLibre sont chargés à ce moment-là.
   Principe : la carte actuelle (Leaflet) reste vivante mais masquée et sans dalles ; elle garde la vue, l'échelle, le
   suivi, le retour automatique et tous les calculs. La carte GPU, posée dessous, dessine la même vue et rend les
   gestes du pilote. Le moteur de tuiles (src/100) n'est pas modifié.
   v18.25 — feu actif, PÉLIC, traits PÉLIC -> feu, ligne rouge, Feu -> BASE et PÉLIC auto : l'app continue de les calculer
   et de les poser dans la carte actuelle (masquée) ; ils sont RELUS ici tels quels et dessinés par la carte GPU. Aucune
   règle de vol n'est recopiée. Le reste est annoncé dans le bandeau, d'après les calques réellement allumés.
   v18.26 — appuis : le doigt est rejoué sur la carte actuelle (masquée, même vue), qui répond avec SES écouteurs, SES zones
   de toucher et SES fenêtres ; les fenêtres s'affichent au-dessus de la carte GPU. Tout ce que la carte actuelle dessinait
   pour rien (terrains, noms, pistes, trafic, météo…) est retiré d'elle pendant ce temps et y revient au retour.
   v18.27 — étape 3 : règle à deux doigts (celle de src/080, affichée au-dessus de la carte GPU), circuits GAAR, point d'une
   adresse trouvée, aperçu pendant « Déplacer » : relus comme le reste.
   ========================================================================== */

const NPF_CARTE_GPU_CLE = 'npfCarteGpuEssaiV1';                 // '1' = carte GPU demandée
const NPF_CARTE_GPU_LANCEMENT_CLE = 'npfCarteGpuLancementV1';   // posée à l'ouverture, retirée après 10 s de carte affichée
const NPF_CARTE_GPU_OUVERTURE_MAX_MS = 25000;
const NPF_CARTE_GPU_BLANCHE_MS = 3000;
const NPF_CARTE_GPU_RECREER_MS = 800;
const NPF_CARTE_GPU_TIC_MS = 500;
const NPF_CARTE_GPU_VUE_MS = 250;         // vue rendue à la carte actuelle ce temps après le dernier geste
const NPF_CARTE_GPU_IMAGE_LENTE_MS = 200;

const npfCarteGpu = {
    etat: 'eteinte',        // eteinte | ouverture | active | retour
    module: null,
    conteneur: null,
    essai: 0,               // numéro d'ouverture (une ouverture abandonnée ne fait plus rien)
    fond: null,             // couche de fond Leaflet mise de côté
    snapAvant: 1,
    minuterie: null,
    observateur: null,
    videDepuis: 0, videTics: 0, figeeTics: 0, recree: false,
    affichee: false, afficheeA: 0,
    rapide: false,          // geste du pilote en cours sur la carte GPU
    appui: null, appuiLongFini: 0,
    dernierToast: 0,
    banc: null, dernierMouvement: 0,
    ht: 0,
    pertes: 0, reprises: 0, ouvertures: 0,
    retours: [],            // retours automatiques : { a, raison }
    messages: [],
    vueEnAttente: null, minuterieVue: null,
    dernierAppui: null,
    feu: {},                // signatures de ce qui est dessiné (feu, PÉLIC, traits)
    fenetre: null,          // fenêtre ouverte (celle de la carte actuelle)
    poignee: null,          // poignée « Déplacer » d'un WP
    isoles: [],             // zones de toucher posées une à une sur la carte actuelle, le temps d'un appui ou d'une fenêtre
    pause: [],              // calques retirés de la carte actuelle : [calque, à remettre ?]
    vueDonnee: '', tics: 0, eau: null,
    lentes: [], lentesTotal: 0, boucleImages: false,
    dessinsLiberes: 0
};

function isNpfCarteGpuDemandee() {
    try { return localStorage.getItem(NPF_CARTE_GPU_CLE) === '1'; } catch (_) { return false; }
}
function noterNpfCarteGpu(texte) {
    npfCarteGpu.messages.push(new Date().toLocaleTimeString('fr-FR') + ' ' + texte);
    while (npfCarteGpu.messages.length > 30) npfCarteGpu.messages.shift();
}
function isNpfCarteGpuPossible() {
    try { return !!offlineTilesMode && Array.isArray(activeOfflinePacks) && activeOfflinePacks.length > 0 && isNpfOfflinePackSelection(); } catch (_) { return false; }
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
        #npf-carte-gpu-bandeau { position: fixed; left: 50%; bottom: calc(env(safe-area-inset-bottom, 0px) + 136px); transform: translateX(-50%); z-index: 990; display: flex; align-items: center; gap: 10px; width: max-content; max-width: calc(100vw - 270px); padding: 6px 6px 6px 12px; border-radius: 12px; border: 2px solid #b45309; background: rgba(255, 247, 224, 0.95); color: #111827; font: 700 14px/1.25 -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; box-shadow: 0 2px 8px rgba(0,0,0,.25); pointer-events: none; }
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
const npfCarteGpuBoutonRetour = () => ({ texte: 'Carte actuelle', action: () => quitterNpfCarteGpu() });
function annoncerNpfCarteGpuAbsent(nom, { dureeMs = 0, boutonsPlus = [] } = {}) {
    afficherNpfCarteGpuMessage(`${nom} : pas encore sur la carte GPU. Reviens à la carte actuelle pour l’utiliser.`, {
        dureeMs, boutons: [npfCarteGpuBoutonRetour(), ...boutonsPlus, { texte: 'Rester ici', secondaire: true }]
    });
}

/* ---------- Bandeau « Pas encore sur la carte GPU » : calques réellement allumés ---------- */
function listerNpfCarteGpuManquants() {
    const liste = [];
    const si = (test, nom) => { try { if (test()) liste.push(nom); } catch (_) {} };
    si(() => npfRtba.visible && npfRtba.layers.size > 0, 'RTBA');
    si(() => showTrafficLayer, 'SafeSky');
    si(() => npfGlobalLinkEnabled, 'Moyens Nationaux');
    si(() => !!map.getPane('markerPane').querySelector('.chat-location-marker'), 'équipe');
    si(() => npfRadar.visible, 'radar');
    si(() => npfFoudre.visible, 'foudre');
    si(() => npfVent.visible, 'vent');
    si(() => npfNuages.visible, 'nuages');
    si(() => areDepartmentsVisible, 'départements');
    si(() => areCommunesVisible, 'communes');
    si(() => showHighVoltageLinesLayer && npfHtBlinkSettings.enabled, 'clignotement HT');
    return liste;
}
function majNpfCarteGpuBandeau() {
    let bandeau = document.getElementById('npf-carte-gpu-bandeau');
    if (npfCarteGpu.etat !== 'active') { bandeau?.remove(); return; }
    if (!bandeau) {
        bandeau = document.createElement('div');
        bandeau.id = 'npf-carte-gpu-bandeau';
        const texte = document.createElement('span');
        const bouton = document.createElement('button');
        bouton.type = 'button';
        bouton.id = 'npf-carte-gpu-retour';
        bouton.className = 'npf-carte-gpu-bouton';
        bouton.textContent = 'Carte actuelle';
        bouton.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            quitterNpfCarteGpu();
        });
        bandeau.append(texte, bouton);
        document.body.appendChild(bandeau);
    }
    const manquants = listerNpfCarteGpuManquants();
    const texte = manquants.length ? 'Pas encore sur la carte GPU : ' + manquants.join(', ') : 'Carte GPU (essai)';
    if (bandeau.firstChild.textContent !== texte) bandeau.firstChild.textContent = texte;
}

/* ---------- Boutons des fonctions pas encore portées : message clair au lieu d'un calque invisible ---------- */
const NPF_CARTE_GPU_BOUTONS = [
    ['#departments-layer-button', 'Départements', () => areDepartmentsVisible],
    ['#communes-layer-button', 'Communes', () => areCommunesVisible],
    ['#traffic-layer-button', 'SafeSky', () => showTrafficLayer],
    ['#global-link-layer-button', 'Moyens Nationaux', () => npfGlobalLinkEnabled],
    ['#sia-filter-rtba', 'RTBA', () => npfRtba.visible],
    ['#sia-filter-radar', 'Radar de pluie', () => npfRadar.visible],
    ['#sia-filter-foudre', 'Foudre', () => npfFoudre.visible],
    ['#sia-filter-vent', 'Vent', () => npfVent.visible],
    ['#sia-filter-nuages', 'Nuages', () => npfNuages.visible]
];
/* Un calque déjà allumé peut être éteint normalement ; seul l'allumage est arrêté ici. */
function intercepterNpfCarteGpuBouton(event) {
    if (npfCarteGpu.etat !== 'active' || !event.target?.closest) return;
    for (const [selecteur, nom, allume] of NPF_CARTE_GPU_BOUTONS) {
        if (!event.target.closest(selecteur)) continue;
        let on = false;
        try { on = !!allume(); } catch (_) {}
        if (on) return;
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (event.type === 'click') {
            event.preventDefault();
            annoncerNpfCarteGpuAbsent(nom);
        }
        return;
    }
}
const NPF_CARTE_GPU_EVENEMENTS_BOUTON = ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup', 'contextmenu', 'click'];

/* ---------- Gestes du pilote : mêmes états que ceux posés par la carte actuelle (src/260) ---------- */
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
/* Appui de 1,2 s (doigt encore posé) : même règle et même action que la carte actuelle (src/320). */
function appuiLongNpfCarteGpu(x, y) {
    const S = npfCarteGpu;
    if (S.etat !== 'active' || !S.module || isDrawingMode) return;      // création d'un circuit GAAR : pas de menu, comme sur la carte actuelle
    poserNpfCarteGpuVue();
    const r = S.conteneur.getBoundingClientRect(), p = L.point(x - r.left, y - r.top);
    /* Sur un terrain, un feu, un WP… : pas de menu, comme sur la carte actuelle ; le relâchement compte comme un appui court. */
    if (viserNpfCarteGpu(p, isNpfAppuiLongCibleInteractive)) return;
    S.appuiLongFini = Infinity;       // le relâchement du doigt ne compte pas comme un appui court
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (_) {}
    executeMapLongPressAction(map.containerPointToLatLng(p)).catch(erreur => console.warn('Appui long :', erreur));
}
/* v18.27 — règle à deux doigts (src/080) : la carte GPU s'arrête, la carte actuelle (qui mesure et dessine la règle) prend sa vue exacte. */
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
    conteneur.addEventListener('touchmove', handleTwoFingerRulerTouchMove, { capture: true, passive: false });     // règle posée : la carte GPU ne reçoit plus le geste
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

/* ---------- Vue : la carte actuelle est la référence ---------- */
let npfCarteGpuVueRecue = false;
function suivreNpfCarteGpuVue() {
    const S = npfCarteGpu;
    if (npfCarteGpuVueRecue || !S.module || S.etat === 'eteinte' || S.etat === 'retour') return;
    /* Geste du pilote en cours : il garde la main ; sa vue sera rendue à la fin du geste. */
    if ((S.rapide && S.appuiLongFini !== Infinity) || S.module.enGeste()) return;     // menu d'appui long ouvert, doigt posé : le recadrage est suivi
    /* La carte actuelle vient de bouger d'elle-même (cadrage, suivi) : la vue du dernier geste n'a plus à lui être rendue. */
    clearTimeout(S.minuterieVue);
    S.vueEnAttente = null;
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
/* v18.25 — la carte actuelle (masquée) est recalée 0,25 s après le DERNIER geste : son travail ne tombe plus au milieu du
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
    placerNpfCarteGpuFenetre();
}
/* Toute couche de fond posée pendant le mode GPU (reprise, changement de carte) est mise de côté : aucune dalle en double. */
function surNpfCarteGpuCouche(event) {
    if (!(event?.layer instanceof L.GridLayer)) return;
    const couche = event.layer;
    Promise.resolve().then(() => { if (npfCarteGpuActive) ecarterNpfCarteGpuFond(couche); });
}
function ecarterNpfCarteGpuFond(couche) {
    if (!couche) return;
    if (couche.__npfCalqueNoms) {
        if (npfCalqueNomsLayer === couche) npfCalqueNomsLayer = null;
    } else if (baseTileLayer === couche) {
        npfCarteGpu.fond = couche;
        baseTileLayer = null;
    }
    try { map.removeLayer(couche); } catch (_) {}
}
/* ---------- v18.25 — Feu, PÉLIC, traits, ligne rouge, Feu -> BASE : relus dans la carte actuelle ---------- */
function getNpfCarteGpuFeuMarqueur() {
    return routesLayer.getLayers().find(c => c instanceof L.Marker) || null;
}
/* Fenêtres : celles de la carte actuelle, visibles au-dessus de la carte GPU (CSS), avec leurs boutons et leur recadrage. */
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
    Promise.resolve().then(rangerNpfCarteGpuIsoles);
}
/* Pendant un geste, la carte actuelle ne bouge pas encore : la fenêtre (et la poignée d'un WP) est décalée pour rester à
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
    return couches.filter(c => c instanceof L.Path && c.options.pane !== 'gaarEditTouchPane').map((c, k) => {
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
    /* Même ordre que les niveaux de la carte actuelle : noms des segments WP, flammes, étiquettes, losanges WP, WP perso. */
    [[npfWaypointLabelLayer, 'segment', 1, 1], [npfTraitsFeuLabelLayer, 'segment-trait', 1, 1], [fireHistoryLayer, 'ancien', 2, 3], [routesLayer, 'feu', 2, 3], [lftwRouteLayer, 'base', 2, 3],
        [waterPointsLayer, 'eau', 0, 3], [npfWaypointMarkerLayer, 'wp', 4, 4], [npfTraitsFeuLayer, 'wp-trait', 4, 4], [npfWpPersoLayer, 'wp-perso', 5, 5], [gaarLayer, 'gaar', 0, 3]].forEach(([groupe, nom, zMarqueur, zEtiquette]) => (groupe ? groupe.getLayers() : []).forEach((c, i) => {
        if (c instanceof L.Marker) {
            if (zMarqueur) ajouter(`${nom}-${i}`, c, zMarqueur);      // plans d'eau : points dessinés par la carte GPU
            if (c.getTooltip()) ajouter(`${nom}-nom-${i}`, c.getTooltip(), zEtiquette);
        } else if (c instanceof L.Tooltip) ajouter(`${nom}-etiquette-${i}`, c, zEtiquette);
        else if (nom === 'gaar' && c.getTooltip()) ajouter(`gaar-nom-${i}`, c.getTooltip(), zEtiquette);     // noms des points, en création / modification
    }));
    return liste;
}
const relireNpfCarteGpuFeu = () => majNpfCarteGpuFeu();
/* Nom global : suivi par le DIAG. Ne redonne à la carte GPU que ce qui a changé. seulementRouge : seule la ligne rouge a
 * bougé (à chaque position de l'avion) ; le reste n'est pas relu. */
function majNpfCarteGpuFeu(seulementRouge) {
    const S = npfCarteGpu;
    if (!S.module || S.etat === 'eteinte' || S.etat === 'retour') return;
    /* Zoom animé de la carte actuelle en cours : positions des étiquettes provisoires, relues à la fin. */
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
        if (npfCarteGpu.isoles.includes(c) || c === userMarker || c.options.pane === TWO_FINGER_RULER_PANE_NAME) return;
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

/* ---------- v18.26 — Appuis : rejoués sur la carte actuelle ----------
 * Les zones de toucher des terrains et des points SIA ne sont plus posées sur la carte actuelle (1 000 éléments cachés) :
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
    /* Points SIA : ceux que la carte GPU montre sous le doigt, retrouvés dans les données de l'app, avec SES zones de toucher. */
    if (!siaDataset || !siaLayerGroup) return;
    if (!map.hasLayer(siaLayerGroup)) siaLayerGroup.addTo(map);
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
 * fenêtre fermée, comme sur la carte actuelle. */
function rangerNpfCarteGpuIsoles() {
    const S = npfCarteGpu, ouverte = map._popup && map.hasLayer(map._popup) ? map._popup._source : null;
    const encore = c => c === ouverte && (!c._npfAirportOaci || permanentAirportLayer.hasLayer(c) || npfAirportViewWindow.entries.some(e => e.marker === c));
    S.isoles.filter(c => !encore(c)).forEach(c => {
        S.isoles.splice(S.isoles.indexOf(c), 1);
        if (siaLayerGroup && siaLayerGroup.hasLayer(c)) siaLayerGroup.removeLayer(c); else if (c._map) map.removeLayer(c);
    });
}
/* Rend agir(élément de la carte actuelle sous ce point). Tout se passe entre deux images : rien ne se voit. */
function viserNpfCarteGpu(p, agir) {
    const racine = document.documentElement, r = map.getContainer().getBoundingClientRect(), X = p.x + r.left, Y = p.y + r.top;
    let cible = null;
    poserNpfCarteGpuIsoles(p);
    racine.classList.remove('npf-carte-gpu-active');
    try { cible = document.elementFromPoint(X, Y); } finally { racine.classList.add('npf-carte-gpu-active'); }
    try { return cible && map.getContainer().contains(cible) ? agir(cible, X, Y) : null; } finally { rangerNpfCarteGpuIsoles(); }
}
function appuiNpfCarteGpu(x, y) {
    const S = npfCarteGpu;
    if (S.etat !== 'active' || Date.now() < S.appuiLongFini) return;
    const a = S.dernierAppui, p = a && Date.now() - a.a < 1000 ? L.point(a.x, a.y) : L.point(x, y);
    /* Hors de l'appel de MapLibre : une erreur d'une fonction de l'app n'est pas une erreur de la carte GPU. */
    setTimeout(() => {
        if (S.etat !== 'active') return;
        poserNpfCarteGpuVue();
        viserNpfCarteGpu(p, (cible, clientX, clientY) => cible.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: 1, clientX, clientY })));
    }, 0);
}

/* ---------- v18.26 — Pause du dessin de la carte actuelle ----------
 * Elle garde sa vue (chiffres : échelle, suivi, calculs, fenêtres), son feu, ses traits et ses WP, relus ici. Le reste est
 * retiré d'elle, contenu gardé ; les fonctions qui le dessinent ne font rien tant que npfCarteGpuActive est vrai. */
function pauserNpfCarteGpuCouches() {
    const S = npfCarteGpu, tenter = f => { try { f(); } catch (e) { console.warn('Pause de la carte actuelle :', e); } };
    const retirer = (couche, remettre = () => true) => { if (!couche || !map.hasLayer(couche)) return; map.removeLayer(couche); S.pause.push([couche, remettre]); };
    S.pause = [];
    tenter(() => { trafficRefreshGeneration += 1; stopTrafficSmoothAnimation(); retirer(trafficLayer, () => showTrafficLayer); });
    tenter(() => renderGlobalLinkPositions(npfGlobalLinkLastPositions));
    [[permanentAirportLayer], [airportOperationalLabelLayer], [npfRunwayMapLayer],
        [departmentsLayerGroup, () => areDepartmentsVisible], [departmentsLabelsLayer, () => areDepartmentsVisible],
        [communesLayerGroup, () => areCommunesVisible], [communesLabelsLayer, () => areCommunesVisible]].forEach(([c, r]) => tenter(() => retirer(c, r)));
    tenter(() => npfRtbaClearLayers());
    tenter(() => { if (npfFoudre.visible) npfFoudreRemoveAll(); });
    tenter(() => { if (npfRadar.visible) npfRadarApply(); });
    tenter(() => { if (npfVent.visible) npfVentDessiner(); });
    tenter(() => { if (npfNuages.visible) npfNuagesDessiner(); });
}
function reprendreNpfCarteGpuCouches() {
    const S = npfCarteGpu, tenter = f => { try { f(); } catch (e) { console.warn('Reprise de la carte actuelle :', e); } };
    S.isoles.splice(0).forEach(c => tenter(() => { if (siaLayerGroup && siaLayerGroup.hasLayer(c)) siaLayerGroup.removeLayer(c); else if (c._map) map.removeLayer(c); }));
    S.pause.splice(0).forEach(([couche, remettre]) => tenter(() => { if (remettre() && !map.hasLayer(couche)) couche.addTo(map); }));
    tenter(applyNpfAirportMarkerViewWindow);
    tenter(() => scheduleAirportOperationalLabelsRefresh(0));
    tenter(() => drawNpfRunwayMapLayer(false));
    tenter(() => { if (areDepartmentsVisible) updateDepartmentsLayerAppearance(); });
    tenter(() => { if (areCommunesVisible) scheduleCommunesLayerAppearanceRefresh(0); });
    tenter(() => npfRtbaRender());
    tenter(() => { if (npfRadar.visible) npfRadarApply(); });
    tenter(() => { if (npfFoudre.visible) npfFoudreApply(); });
    tenter(() => { if (npfVent.visible) npfVentDessiner(); });
    tenter(() => { if (npfNuages.visible) npfNuagesDessiner(); });
    tenter(() => { if (npfGlobalLinkEnabled) renderGlobalLinkPositions(npfGlobalLinkLastPositions); });
    tenter(() => { if (showTrafficLayer) { redrawTrafficLayerFromSnapshot(); refreshTrafficLayer({ force: true, reason: 'retour-carte-actuelle' }).catch(() => {}); } });
}

/* ---------- v18.25 — Mémoire : dessins (canvas) vides de la carte actuelle ----------
 * Zones, points et routes n'y sont plus dessinés, mais leurs grands canvas restaient en mémoire (≈ 100 Mo sur iPad) et
 * étaient remis à neuf à chaque mouvement. Leaflet les recrée tout seul dès qu'un tracé y revient. */
function libererNpfCarteGpuDessins() {
    const vides = [];
    map.eachLayer(c => { if (c instanceof L.Canvas && !Object.keys(c._layers || {}).length) vides.push(c); });
    vides.forEach(c => {
        if ((c.__npfCarteGpuLibere = (c.__npfCarteGpuLibere || 0) + 1) > 20) return;    // recréé sans cesse : laissé tranquille
        map.removeLayer(c);
        c._redrawRequest = null;
        npfCarteGpu.dessinsLiberes += 1;
    });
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

/* ---------- Avion et vecteur : ceux de la carte actuelle, relus tels quels ---------- */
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

/* ---------- Mesures du DIAG (même banc que la carte actuelle, src/360) ---------- */
function preparerNpfCarteGpuBanc() {
    const S = npfCarteGpu;
    if (S.banc) return;
    const banc = npfBancCreer({
        nom: 'MapLibre GL JS ' + S.module.MAPLIBRE_VERSION + ' (carte GPU dans l’app)',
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
    lines.push('################ CARTE GPU (v18.29) ################');
    lines.push('Mode de carte : ' + (npfCarteGpuActive ? 'carte GPU (essai)' : 'carte actuelle') + ' | réglage « Carte GPU (essai) » : ' + (isNpfCarteGpuDemandee() ? 'activé' : 'désactivé') + ' | ouvertures : ' + S.ouvertures);
    if (!S.ouvertures) { lines.push('Carte GPU jamais ouverte depuis le lancement : aucun code GPU chargé.'); return; }
    try { lines.push('Mémoire estimée : ' + (S.module && npfCarteGpuActive ? S.module.memoire().texte : 'carte GPU fermée')); } catch (_) {}
    lines.push('Contexte graphique : ' + S.pertes + ' perte(s), ' + S.reprises + ' reprise(s)');
    lines.push('Retours automatiques : ' + S.retours.length + (S.retours.length ? ' | ' + S.retours.map(r => new Date(r.a).toLocaleTimeString('fr-FR') + ' ' + r.raison).join(' ; ') : ''));
    if (npfCarteGpuActive) lines.push('Pas encore sur la carte GPU : ' + (listerNpfCarteGpuManquants().join(', ') || 'rien'));
    try {
        const m = S.module;
        if (m) {
            const j = m.journal, d = m.donneesSia(), t = j.lectures.durees.slice().sort((a, b) => a - b);
            lines.push('Données SIA : carte GPU ' + (d.gpu || 'absentes') + ' | app ' + (window.NPF_SIA_DATA_REVISION || '?') + (d.absentes ? ' | zones et points SIA non affichés sur la carte GPU' : d.conforme ? ' | identiques' : ' | ⚠ DIFFÉRENTES : zones et points SIA non affichés sur la carte GPU'));
            lines.push('Lectures : fond ' + j.lectures.fond + ', noms ' + j.lectures.noms + ' | abandonnées avant lecture ' + j.lectures.abandonnees + ' | absentes ' + j.lectures.absentes + ' | erreurs ' + j.lectures.erreurs + (t.length ? ' | médiane ' + Math.round(t[t.length >> 1]) + ' ms' : ''));
            if (j.routes.derniere) lines.push('Routes : ' + j.routes.derniere);
            j.erreurs.slice(-10).forEach(e => lines.push('  erreur ' + e));
        }
    } catch (_) {}
    lines.push('Carte actuelle en pause : ' + (npfCarteGpuActive ? S.pause.length + ' calque(s) retiré(s), ' + Object.keys(map._layers || {}).length + ' objets gardés' : 'non') + ' | dessins vides libérés : ' + S.dessinsLiberes);
    lines.push('Images de plus de ' + NPF_CARTE_GPU_IMAGE_LENTE_MS + ' ms (gestes et trajets) : ' + S.lentesTotal + (S.lentesTotal > S.lentes.length ? ' (les ' + S.lentes.length + ' dernières)' : ''));
    S.lentes.forEach(i => lines.push('  ' + new Date(i.a).toLocaleTimeString('fr-FR') + ' | ' + i.ms + ' ms | ' + String(i.nm).replace('.', ',') + ' NM | ' + (i.geste ? 'geste' : 'sans geste') + (i.trajet ? ', trajet' : '') + ' | ' + (i.quoi || 'rien de connu : ni l’app ni la carte GPU (système, mémoire ou puce graphique)')));
    S.messages.slice(-12).forEach(m => lines.push('  message ' + m));
    if (S.banc) { try { S.banc.lignes().forEach(l => lines.push(l)); } catch (_) {} }
}

/* ---------- Surveillance ---------- */
function erreurNpfCarteGpu(erreur) {
    if (npfCarteGpu.etat === 'eteinte' || npfCarteGpu.etat === 'retour') return;
    console.error('Carte GPU :', erreur);
    /* Détail (souvent en anglais) dans le DIAG seulement. */
    noterNpfCarteGpu('erreur : ' + String(erreur && erreur.message || erreur).slice(0, 200));
    quitterNpfCarteGpu({ auto: true, raison: npfCarteGpu.perteEnCours ? 'contexte graphique perdu et pas revenu' : 'erreur du code de la carte GPU' });
}
function surNpfCarteGpuErreurPage(event) {
    const e = event.reason || event.error;
    if (e && e.name === 'AbortError') return;
    const trace = String(event.filename || '') + ' ' + String(e && e.stack || '');
    if (/carte-gpu\.js|maplibre-6\.17\.0/.test(trace)) erreurNpfCarteGpu(e || event.message);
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
        if (!isNpfCarteGpuPossible()) {
            quitterNpfCarteGpu({ raison: 'autre carte choisie', message: 'Carte GPU fermée : elle ne marche qu’avec la carte NPF-Q400.' });
            return;
        }
        /* v18.25 — doigt posé : seule la surveillance continue, le reste attend la fin du geste. */
        const geste = S.rapide && isNpfMapFingerDown();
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
            majNpfCarteGpuBandeau();
            /* Filet de sécurité : tout changement est déjà relu aussitôt (prevoirNpfCarteGpuFeu). */
            if ((S.tics += 1) % 4 === 0) { majNpfCarteGpuFeu(); libererNpfCarteGpuDessins(); }
        }
        if (document.visibilityState !== 'visible') return;
        const e = S.module.etat(), t = performance.now();
        S.figeeTics = e.figee ? S.figeeTics + 1 : 0;
        if (!e.vide) {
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
                noterNpfCarteGpu('contexte graphique pas revenu : carte GPU refaite');
                S.module.recreer();
            }
            if (depuis >= NPF_CARTE_GPU_BLANCHE_MS && S.videTics >= 4) {
                quitterNpfCarteGpu({ auto: true, raison: S.perteEnCours ? 'contexte graphique perdu et pas revenu' : 'carte blanche plus de 3 s' });
                return;
            }
        }
        if (S.figeeTics >= 4) { quitterNpfCarteGpu({ auto: true, raison: 'image figée' }); return; }
        if (S.afficheeA && t - S.afficheeA > 10000) { S.afficheeA = 0; try { localStorage.removeItem(NPF_CARTE_GPU_LANCEMENT_CLE); } catch (_) {} }
    } catch (erreur) { erreurNpfCarteGpu(erreur); }
}

/* ---------- Aller ---------- */
async function ouvrirNpfCarteGpu() {
    const S = npfCarteGpu;
    if (S.etat !== 'eteinte' || !map) return false;
    if (!isNpfCarteGpuPossible()) {
        afficherNpfCarteGpuMessage('Carte GPU refusée : la carte affichée n’est pas la carte NPF-Q400 hors ligne. Choisis d’abord la carte NPF-Q400.', { dureeMs: 0 });
        return false;
    }
    const essai = ++S.essai;
    const encore = () => S.essai === essai && S.etat === 'ouverture';
    S.etat = 'ouverture';
    S.ouvertures += 1;
    S.ht = 0;
    S.perteEnCours = false;
    S.feu = {};
    S.vueEnAttente = null;
    S.vueDonnee = '';
    S.poignee = null;
    surNpfCarteGpuVisibilite();
    S.recree = false;
    try {
        localStorage.setItem(NPF_CARTE_GPU_CLE, '1');
        localStorage.setItem(NPF_CARTE_GPU_LANCEMENT_CLE, String(Date.now()));
    } catch (_) {}
    afficherNpfCarteGpuMessage('Carte GPU (essai) : chargement…', { dureeMs: NPF_CARTE_GPU_OUVERTURE_MAX_MS, boutons: [{ texte: 'Annuler', secondaire: true, action: () => quitterNpfCarteGpu() }] });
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
            /* v18.26 — iPad en paysage : la carte actuelle fait 1080 points de haut pour 810 visibles (src/010). La carte GPU ne
             * dessine que la partie visible (un quart de moins) ; la marge garde son centre au même endroit de l'écran. */
            const e = window.screen || {}, cote = innerWidth > innerHeight ? Math.min : Math.max;
            const visible = Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 0, cote(e.width || 0, e.height || 0) - (document.documentElement.classList.contains('npf-sous-barre') ? 32 : 0));      // v18.29 : page sous la barre d'état
            const haut = visible > 0 ? Math.min(r.height, Math.ceil(visible - r.top)) : r.height;
            S.marge = Math.max(0, r.height - haut);
            S.conteneur.style.top = r.top + 'px';        // v18.27 : sous la bande du haut, comme la carte actuelle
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
            vue: () => { const c = map.getCenter(); return { lat: c.lat, lng: c.lng, zoom: map.getZoom(), zoomMin: map.getMinZoom(), zoomMax: map.getMaxZoom() }; },
            ht: () => showHighVoltageLinesLayer,
            routes: () => showRoadOverlayLayer,
            vueDuPilote: recevoirNpfCarteGpuVue,
            marge: () => S.marge || 0,
            mouvement: () => { S.dernierMouvement = performance.now(); if (S.fenetre || S.poignee) placerNpfCarteGpuFenetre(); },
            zoomCommence: () => { cancelTwoFingerRulerTimer(); if (!twoFingerRulerActive) twoFingerRulerStartPoints = null; },     // règle v17.11 (src/090) : un pincement reconnu ne devient jamais la règle
            stylePelic: () => S.stylePelic || (S.stylePelic = lireNpfCarteGpuStylePelic()),
            appui: appuiNpfCarteGpu,
            dalle: (type, k) => {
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
        /* La carte actuelle reste devant tant que la carte GPU n'a pas ses dalles : aucun passage par une carte blanche. */
        for (;;) {
            if (!encore()) return false;
            const e = module.etat();
            if (!e.vide && e.chargees >= e.total) break;
            if (performance.now() > limite) throw new Error('la carte GPU ne s’affiche pas');
            await new Promise(r => setTimeout(r, 100));
        }
    } catch (erreur) {
        if (S.essai === essai && S.etat === 'ouverture') {
            noterNpfCarteGpu('erreur : ' + String(erreur && erreur.message || erreur).slice(0, 200));
            quitterNpfCarteGpu({ auto: true, raison: 'ouverture impossible' });
        }
        return false;
    }

    /* Bascule. */
    S.etat = 'active';
    npfCarteGpuActive = true;
    S.afficheeA = performance.now();
    document.documentElement.classList.add('npf-carte-gpu-active');
    S.snapAvant = map.options.zoomSnap;
    map.options.zoomSnap = 0;           // zoom continu de la carte GPU gardé par la carte de référence
    /* v18.25 — cadrages (choix d'un feu, Go To) : même échelle entière que sur la carte actuelle. */
    map.getBoundsZoom = function (...a) {
        this.options.zoomSnap = S.snapAvant;
        try { return L.Map.prototype.getBoundsZoom.apply(this, a); } finally { this.options.zoomSnap = 0; }
    };
    map.on('layeradd layerremove', prevoirNpfCarteGpuFeu);
    map.on('zoomend', relireNpfCarteGpuFeu);
    map.on('popupclose', surNpfCarteGpuPopupFermee);
    map.on('layeradd', surNpfCarteGpuCouche);
    map.on('popupopen', surNpfCarteGpuPopup);
    NPF_CARTE_GPU_EVENEMENTS_BOUTON.forEach(t => document.addEventListener(t, intercepterNpfCarteGpuBouton, true));
    document.addEventListener('visibilitychange', surNpfCarteGpuVisibilite);
    /* Mémoire : dalles et calques désormais dessinés par la carte GPU libérés dans la carte actuelle. */
    try { map.closePopup(); } catch (_) {}
    ecarterNpfCarteGpuFond(baseTileLayer);
    ecarterNpfCarteGpuFond(npfCalqueNomsLayer);
    resetPendingDirectOfflineNpfReads();
    directOfflineTileBlobCache.clear();
    clearDirectOfflineNpfZoomReturnCache();
    window.__npfSiaRefreshGeneration = (Number(window.__npfSiaRefreshGeneration) || 0) + 1;
    clearTimeout(siaRefreshTimer);
    siaRefreshTimer = null;
    clearSiaRenderedLayers({ clearSelection: true });
    try { drawSiaDotherIcons(); } catch (_) {}      // plus aucune zone : icônes et zones de toucher retirées
    pauserNpfCarteGpuCouches();
    ensureSiaDatasetForMapRefresh().catch(() => {});       // appuis sur les points et zones SIA
    if (showHighVoltageLinesLayer) {
        suppressHighVoltageLinesForWideScale('carte-gpu');
        requestAnimationFrame(() => {
            try {
                if (npfCarteGpuActive && highVoltageLinesRenderer && map.hasLayer(highVoltageLinesRenderer)) map.removeLayer(highVoltageLinesRenderer);
                if (highVoltageLinesRenderer && !highVoltageLinesRenderer._map) highVoltageLinesRenderer._redrawRequest = null;
            } catch (_) {}
        });
    }
    if (showRoadOverlayLayer) toggleRoadOverlayLayer(true, { silent: true, source: 'carte-gpu' }).catch(() => {});
    try { preparerNpfCarteGpuBanc(); } catch (_) {}
    majNpfCarteGpuAvion();
    majNpfCarteGpuVecteur();
    majNpfCarteGpuFeu();
    S.minuterie = setInterval(ticNpfCarteGpu, NPF_CARTE_GPU_TIC_MS);
    fermerNpfCarteGpuMessage();
    majNpfCarteGpuBandeau();
    noterNpfCarteGpu('carte GPU affichée');
    if (S.messageOuverture) { afficherNpfCarteGpuMessage(S.messageOuverture, { dureeMs: 12000 }); S.messageOuverture = ''; }
    return true;
}

/* ---------- Retour : même position, même échelle, sans rechargement ---------- */
async function quitterNpfCarteGpu({ auto = false, raison = '', message = '' } = {}) {
    const S = npfCarteGpu;
    if (S.etat === 'eteinte' || S.etat === 'retour') return false;
    const etaitActive = S.etat === 'active';
    S.etat = 'retour';
    S.essai += 1;
    clearInterval(S.minuterie);
    fermerNpfCarteGpuMessage();
    annulerNpfCarteGpuAppui();
    try {
        localStorage.setItem(NPF_CARTE_GPU_CLE, '0');
        localStorage.removeItem(NPF_CARTE_GPU_LANCEMENT_CLE);
    } catch (_) {}
    if (auto) S.retours.push({ a: Date.now(), raison });
    if (raison) noterNpfCarteGpu((auto ? 'retour automatique : ' : 'retour : ') + raison);
    const tenter = f => { try { return f(); } catch (e) { console.warn('Retour à la carte actuelle :', e); return null; } };
    map.off('move zoomend moveend', suivreNpfCarteGpuVue);
    if (etaitActive) {
        if (S.rapide) tenter(gesteNpfCarteGpuFin);
        clearTimeout(S.minuterieVue);
        /* Glissement encore en cours : sa vue est reprise. */
        const vue = tenter(() => { const e = S.module.etat(); return e.geste && e.centre ? { lat: e.centre.lat, lng: e.centre.lng, zoom: e.zoom + 1 } : null; })
            || S.vueEnAttente || { lat: map.getCenter().lat, lng: map.getCenter().lng, zoom: map.getZoom() };
        npfCarteGpuActive = false;
        map.off('layeradd', surNpfCarteGpuCouche);
        map.off('popupopen', surNpfCarteGpuPopup);
        map.off('layeradd layerremove', prevoirNpfCarteGpuFeu);
        map.off('zoomend', relireNpfCarteGpuFeu);
        if (S.fenetre) tenter(() => map.closePopup(S.fenetre));
        S.fenetre = S.poignee = null;
        ['popupPane', 'npfWaypointMovePane'].forEach(n => tenter(() => { map.getPane(n).style.transform = ''; }));
        map.off('popupclose', surNpfCarteGpuPopupFermee);
        delete map.getBoundsZoom;
        S.vueEnAttente = null;
        NPF_CARTE_GPU_EVENEMENTS_BOUTON.forEach(t => document.removeEventListener(t, intercepterNpfCarteGpuBouton, true));
        document.removeEventListener('visibilitychange', surNpfCarteGpuVisibilite);
        map.options.zoomSnap = S.snapAvant;
        /* Les dalles de la carte actuelle n'existent qu'aux niveaux entiers : niveau le plus proche. */
        tenter(() => map.setView([vue.lat, vue.lng], Math.round(vue.zoom), { animate: false }));
        tenter(() => {
            if (baseTileLayer) return;
            if (S.fond) { baseTileLayer = S.fond; baseTileLayer.addTo(map); } else setupBaseTileLayer();
        });
        S.fond = null;
        reprendreNpfCarteGpuCouches();
        /* v18.26 — un seul redessin SIA, demandé ici (il remplace celui du recentrage) : un second, après l'attente des dalles,
         * effaçait parfois les noms des zones, jugés « déjà posés » pour cette vue, jusqu'au geste suivant. */
        tenter(() => scheduleSiaLayerRefresh('retour-carte-actuelle'));
        /* Retour demandé : la carte GPU reste affichée le temps que les dalles arrivent (1,2 s au plus). */
        const limite = performance.now() + (auto ? 0 : 1200);
        while (performance.now() < limite) {
            const c = getNpfCurrentZoomVisibleTileCoverage();
            if (c.total > 0 && c.loaded >= c.total) break;
            await new Promise(r => setTimeout(r, 60));
        }
    }
    document.documentElement.classList.remove('npf-carte-gpu-active');
    tenter(() => S.module && S.module.fermer());
    tenter(() => S.observateur && S.observateur.disconnect());
    window.removeEventListener('resize', S.cadrer);
    tenter(() => S.conteneur && S.conteneur.remove());
    window.removeEventListener('error', surNpfCarteGpuErreurPage);
    window.removeEventListener('unhandledrejection', surNpfCarteGpuErreurPage);
    S.etat = 'eteinte';
    S.afficheeA = 0;
    S.messageOuverture = '';
    majNpfCarteGpuBandeau();
    if (etaitActive) {
        tenter(() => scheduleSiaMapExtras('retour-carte-actuelle'));
        if (showHighVoltageLinesLayer) toggleHighVoltageLinesLayer(true, { silent: true, retry: true, source: 'retour-carte-actuelle' }).catch(() => {});
        if (showRoadOverlayLayer) toggleRoadOverlayLayer(true, { silent: true, source: 'retour-carte-actuelle' }).catch(() => {});
    }
    if (message) afficherNpfCarteGpuMessage(message, { dureeMs: 12000 });
    else if (auto) afficherNpfCarteGpuMessage('Retour automatique à la carte actuelle : ' + raison + '. La carte GPU est désactivée.', { dureeMs: 0 });
    return true;
}

/* ---------- Ligne de la fenêtre de choix de carte (src/280) ---------- */
function ajouterNpfCarteGpuLigne(liste) {
    const S = npfCarteGpu;
    const active = S.etat === 'active' || S.etat === 'ouverture';
    const bouton = document.createElement('button');
    bouton.type = 'button';
    bouton.id = 'npf-carte-gpu-ligne';
    bouton.className = 'quick-offline-map-choice npf-carte-gpu-ligne' + (active ? ' active' : '');
    bouton.setAttribute('aria-pressed', active ? 'true' : 'false');
    const nom = document.createElement('span');
    nom.className = 'quick-offline-map-choice-name';
    nom.textContent = 'Carte GPU (essai)';
    const detail = document.createElement('span');
    detail.className = 'quick-offline-map-choice-detail';
    detail.textContent = active ? 'ACTIVÉE — appuyer pour revenir à la carte actuelle' : 'Désactivée — appuyer pour l’essayer';
    bouton.append(nom, detail);
    bouton.addEventListener('click', () => {
        closeQuickOfflineMapSelector();
        if (active) quitterNpfCarteGpu(); else ouvrirNpfCarteGpu();
    });
    liste.appendChild(bouton);
}

/* ---------- Lancement : rien si le réglage est éteint ---------- */
(function demarrerNpfCarteGpuSiDemandee() {
    if (!isNpfCarteGpuDemandee()) return;
    let interrompue = false;
    try { interrompue = !!localStorage.getItem(NPF_CARTE_GPU_LANCEMENT_CLE); } catch (_) {}
    if (interrompue) {
        /* L'app s'est arrêtée pendant l'ouverture de la carte GPU : pas de seconde tentative toute seule. */
        try { localStorage.setItem(NPF_CARTE_GPU_CLE, '0'); localStorage.removeItem(NPF_CARTE_GPU_LANCEMENT_CLE); } catch (_) {}
        npfCarteGpu.retours.push({ a: Date.now(), raison: 'app arrêtée pendant l’ouverture précédente' });
        setTimeout(() => afficherNpfCarteGpuMessage('Carte GPU désactivée : l’app s’est arrêtée pendant sa dernière ouverture.', { dureeMs: 15000 }), 3000);
        return;
    }
    /* Démarrage de l'app inchangé : la carte actuelle s'affiche d'abord, puis la carte GPU prend le relais. */
    let parti = false;
    const partir = () => { if (parti) return; parti = true; setTimeout(() => ouvrirNpfCarteGpu(), 1500); };
    window.addEventListener('npf-startup-map-complete', partir, { once: true });
    setTimeout(partir, 20000);
})();
