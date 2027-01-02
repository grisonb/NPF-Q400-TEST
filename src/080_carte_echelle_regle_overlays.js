function applyMapNoBackgroundStyle() {
    /*
     * v13.58 — le fond transparent laissait apparaître le bleu de l'app pendant
     * les très courts chargements de tuiles au zoom/dézoom. On garde un fond
     * neutre fixe : si une tuile manque brièvement, l'écran ne devient plus bleu.
     */
    const mapLoadingBackground = '#d8e2e8';
    const styleId = 'map-no-background-style';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
            #map,
            .leaflet-container,
            .leaflet-pane,
            .leaflet-map-pane {
                background: ${mapLoadingBackground} !important;
                background-color: ${mapLoadingBackground} !important;
            }
        `;
        document.head.appendChild(style);
    }

    const mapElement = document.getElementById('map');
    if (mapElement) {
        mapElement.style.background = mapLoadingBackground;
        mapElement.style.backgroundColor = mapLoadingBackground;
    }

    if (map && map.getContainer) {
        const container = map.getContainer();
        if (container) {
            container.style.background = mapLoadingBackground;
            container.style.backgroundColor = mapLoadingBackground;
        }
    }

    document.querySelectorAll('.leaflet-container, .leaflet-pane, .leaflet-map-pane, .leaflet-tile-pane').forEach((element) => {
        element.style.background = mapLoadingBackground;
        element.style.backgroundColor = mapLoadingBackground;
    });
}

/* v18.34 — échelle DANS la poignée du profil : trait de longueur fixe (110 points, style.css), seule la valeur change.
 * 110 points = longueur servant déjà aux règles d'affichage (HT masquées à 50 NM, noms des terrains…) : la valeur lue est celle des règles. */
const NPF_ECHELLE_TRAIT_PX = 110;
let nauticalScaleElement = null;

/* Style de la règle à deux doigts. */
function injectNauticalScaleStyle() {
    const styleId = 'npf-nautical-scale-style';
    if (document.getElementById(styleId)) return;
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
        .npf-two-finger-ruler-label {
            background: rgba(255, 255, 255, 0.96);
            border: 2px solid rgba(0, 67, 112, 0.90);
            border-radius: 9px;
            box-shadow: 0 2px 8px rgba(0,0,0,.30);
            padding: 5px 8px;
            color: #003f6b;
            font-family: Arial, Helvetica, sans-serif;
            font-weight: 1000;
            line-height: 1.08;
            text-align: center;
            white-space: nowrap;
            pointer-events: none;
        }
        .npf-two-finger-ruler-label .nm { font-size: 15px; }
        .npf-two-finger-ruler-label .km { font-size: 12px; color:#41556a; margin-top:2px; }
        .npf-two-finger-ruler-mark-label {
            background: transparent !important;
            border: 0 !important;
            box-shadow: none !important;
            pointer-events: none !important;
            width: auto !important;
            height: auto !important;
        }
        .npf-two-finger-ruler-mark-value {
            position: absolute;
            transform: translate(-50%, -50%);
            font-family: Arial, Helvetica, sans-serif;
            font-size: 18px;
            font-weight: 1000;
            line-height: 1;
            text-align: center;
            white-space: nowrap;
            text-shadow:
                -2px -2px 0 #111827,
                 2px -2px 0 #111827,
                -2px  2px 0 #111827,
                 2px  2px 0 #111827,
                 0 2px 7px rgba(0,0,0,.90);
        }
        .npf-two-finger-ruler-mark-value.nm {
            color: #ffea00;
        }
        .npf-two-finger-ruler-mark-value.km {
            color: #00f5ff;
        }
        .npf-two-finger-ruler-help {
            position: fixed;
            left: 50%;
            top: calc(var(--npf-barre-haut) + 14px);
            transform: translateX(-50%);
            z-index: 1850;
            background: rgba(0,67,112,.92);
            color: #fff;
            border-radius: 999px;
            padding: 6px 12px;
            font: 900 13px/1 Arial, Helvetica, sans-serif;
            box-shadow: 0 2px 9px rgba(0,0,0,.28);
            pointer-events: none;
        }
    `;
    document.head.appendChild(style);
}

function formatNauticalMiles(value) {
    if (!Number.isFinite(value) || value <= 0) return '-- NM';
    if (value < 1) {
        return `${Number(value.toFixed(1)).toString()} NM`;
    }
    if (value < 10) {
        return `${Number(value.toFixed(value % 1 ? 1 : 0)).toString()} NM`;
    }
    return `${Math.round(value)} NM`;
}

function formatKilometers(value) {
    if (!Number.isFinite(value) || value <= 0) return '-- km';
    if (value < 10) return `${Number(value.toFixed(1)).toString()} km`;
    return `${Math.round(value)} km`;
}

function chooseNiceNauticalScale(maxNm) {
    const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
    let selected = candidates[0];
    for (const candidate of candidates) {
        if (candidate <= maxNm) selected = candidate;
    }
    return selected;
}

/* NM entiers au-dessus de 2 NM, une décimale en dessous. */
function formatNpfEchelle(nm) {
    if (!Number.isFinite(nm) || nm <= 0) return '-- NM';
    const texte = nm >= 1.95 ? String(Math.round(nm)) : nm.toFixed(1).replace('.', ',');
    return texte + ' NM';
}

/* Appelée aussi à chaque image d'un geste (src/450) : n'écrit que si la valeur change. */
function updateNauticalScale() {
    if (!nauticalScaleElement) return;
    const texte = formatNpfEchelle(npfCarteGpu.module?.longueurNm(NPF_ECHELLE_TRAIT_PX));
    if (nauticalScaleElement.textContent !== texte) nauticalScaleElement.textContent = texte;
}

function ensureNauticalScaleControl() {
    if (!map || nauticalScaleElement) return;
    injectNauticalScaleStyle();
    nauticalScaleElement = document.getElementById('npf-echelle-valeur');
    map.on('zoomend moveend resize viewreset', updateNauticalScale);
}


/* v13.77 — règle mobile 2 doigts, graduée en NM/km.
 * Appui prolongé à 2 doigts : affichage de la règle tant que les doigts restent posés.
 * Fonctionne avec carte NPF, OACI, online et offline car elle utilise la géométrie Leaflet.
 */
let twoFingerRulerLayer = null;
let twoFingerRulerTimer = null;
let twoFingerRulerActive = false;
let twoFingerRulerWasDraggingEnabled = null;
let twoFingerRulerWasTouchZoomEnabled = null;
let twoFingerRulerPreviousTouchAction = null;
let twoFingerRulerStartPoints = null;
let twoFingerRulerHelpEl = null;
const TWO_FINGER_RULER_PANE_NAME = 'npfTwoFingerRulerPane';
const TWO_FINGER_RULER_PANE_Z_INDEX = 800;

function getTouchContainerPoints(event) {
    if (!map || !map.getContainer || !event || !event.touches || event.touches.length < 2) return null;
    const rect = map.getContainer().getBoundingClientRect();
    const t1 = event.touches[0];
    const t2 = event.touches[1];
    return [
        L.point(t1.clientX - rect.left, t1.clientY - rect.top),
        L.point(t2.clientX - rect.left, t2.clientY - rect.top)
    ];
}

function clearTwoFingerRulerLayer() {
    if (twoFingerRulerLayer) {
        twoFingerRulerLayer.clearLayers();
    }
}

function ensureTwoFingerRulerPane() {
    if (!map || !map.getPane || !map.createPane) return null;
    let pane = map.getPane(TWO_FINGER_RULER_PANE_NAME);
    if (!pane) pane = map.createPane(TWO_FINGER_RULER_PANE_NAME);
    if (pane) {
        pane.style.zIndex = String(TWO_FINGER_RULER_PANE_Z_INDEX);
        pane.style.pointerEvents = 'none';
    }
    return pane;
}

function ensureTwoFingerRulerLayer() {
    if (!map || !window.L) return null;
    ensureTwoFingerRulerPane();
    if (!twoFingerRulerLayer) twoFingerRulerLayer = L.layerGroup().addTo(map);
    return twoFingerRulerLayer;
}

function showTwoFingerRulerHelp() {
    if (twoFingerRulerHelpEl) return;
    twoFingerRulerHelpEl = document.createElement('div');
    twoFingerRulerHelpEl.className = 'npf-two-finger-ruler-help';
    twoFingerRulerHelpEl.textContent = 'Règle mobile — zoom suspendu';
    document.body.appendChild(twoFingerRulerHelpEl);
}

function hideTwoFingerRulerHelp() {
    if (twoFingerRulerHelpEl && twoFingerRulerHelpEl.parentNode) {
        twoFingerRulerHelpEl.parentNode.removeChild(twoFingerRulerHelpEl);
    }
    twoFingerRulerHelpEl = null;
}

function formatTwoFingerRulerMarkNm(value, includeUnit = false) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 0) return includeUnit ? '-- NM' : '--';
    let text;
    if (numeric === 0) text = '0';
    else if (numeric < 1) text = Number(numeric.toFixed(1)).toString();
    else if (numeric < 10) text = Number(numeric.toFixed(numeric % 1 ? 1 : 0)).toString();
    else text = Math.round(numeric).toString();
    return includeUnit ? `${text} NM` : text;
}

function formatTwoFingerRulerMarkKm(value, includeUnit = false) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric < 0) return includeUnit ? '-- km' : '--';
    let text;
    if (numeric === 0) text = '0';
    else if (numeric < 1) text = Number(numeric.toFixed(1)).toString();
    else if (numeric < 10) text = Number(numeric.toFixed(numeric % 1 ? 1 : 0)).toString();
    else text = Math.round(numeric).toString();
    return includeUnit ? `${text} km` : text;
}

/* v18.28 — écart entre le trait et le centre d'un groupe de chiffres : la place du texte dans la direction de la règle (demi-largeur
 * si elle est verticale, demi-hauteur si elle est horizontale), les graduations et 6 px libres. Jamais moins que l'écart d'avant. */
let twoFingerRulerTextContext = null;
function getTwoFingerRulerLabelOffset(texts, normal, minimum) {
    if (!twoFingerRulerTextContext) twoFingerRulerTextContext = document.createElement('canvas').getContext('2d');
    twoFingerRulerTextContext.font = '900 18px Arial, Helvetica, sans-serif';
    const width = Math.max(...texts.map(text => twoFingerRulerTextContext.measureText(text).width)) + 4;
    const height = 22;
    return Math.max(minimum, Math.abs(normal.x) * width / 2 + Math.abs(normal.y) * height / 2 + 9 + 4 + 6);
}

function getTwoFingerRulerOffsetNormal(p1, p2, nmTexts, kmTexts) {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const nA = { x: -dy / len, y: dx / len };
    const nB = { x: -nA.x, y: -nA.y };

    /*
     * Par défaut on choisit le côté qui pointe le plus vers le haut de l'écran,
     * afin de conserver le comportement historique lorsque les doigts sont horizontaux.
     * Si ce côté sort de l'écran, le score de débordement fait basculer la règle.
     */
    const preferred = nA.y <= nB.y ? nA : nB;
    const alternate = preferred === nA ? nB : nA;
    const container = map?.getContainer ? map.getContainer() : null;
    const width = Math.max(1, Number(container?.clientWidth || container?.getBoundingClientRect?.().width || 0));
    const height = Math.max(1, Number(container?.clientHeight || container?.getBoundingClientRect?.().height || 0));
    const rulerOffsetPx = 74;
    const nmLabelOffsetPx = getTwoFingerRulerLabelOffset(nmTexts, nA, 26);
    const kmLabelOffsetPx = getTwoFingerRulerLabelOffset(kmTexts, nA, 42);
    const maxLabelOffsetPx = Math.max(nmLabelOffsetPx, kmLabelOffsetPx);
    const edgeMarginPx = 18;

    const overflowScore = (normal) => {
        const points = [p1, p2].flatMap((point) => {
            const shifted = {
                x: point.x + normal.x * rulerOffsetPx,
                y: point.y + normal.y * rulerOffsetPx
            };
            return [
                shifted,
                {
                    x: shifted.x + normal.x * maxLabelOffsetPx,
                    y: shifted.y + normal.y * maxLabelOffsetPx
                },
                {
                    x: shifted.x - normal.x * maxLabelOffsetPx,
                    y: shifted.y - normal.y * maxLabelOffsetPx
                }
            ];
        });
        let score = 0;
        points.forEach((point) => {
            if (point.x < edgeMarginPx) score += edgeMarginPx - point.x;
            if (point.x > width - edgeMarginPx) score += point.x - (width - edgeMarginPx);
            if (point.y < edgeMarginPx) score += edgeMarginPx - point.y;
            if (point.y > height - edgeMarginPx) score += point.y - (height - edgeMarginPx);
        });
        return score;
    };

    const preferredScore = overflowScore(preferred);
    const alternateScore = overflowScore(alternate);
    const normal = alternateScore + 2 < preferredScore ? alternate : preferred;
    return { normal, rulerOffsetPx, nmLabelOffsetPx, kmLabelOffsetPx };
}

function drawTwoFingerRulerFromTouches(event) {
    const points = getTouchContainerPoints(event);
    const layer = ensureTwoFingerRulerLayer();
    if (!points || !layer || !map || !map.containerPointToLatLng || !map.distance) return;

    const [touchA, touchB] = points;
    const ll1 = map.containerPointToLatLng(touchA);
    const ll2 = map.containerPointToLatLng(touchB);

    /* v15.23 — ordre visuel stable des extrémités.
     * L'ordre event.touches dépend du doigt posé en premier et ne doit pas
     * déterminer le sens de lecture de l'échelle. Sur une règle horizontale,
     * p1 est toujours l'extrémité gauche ; si elle est quasi verticale, p1 est
     * l'extrémité haute pour éviter les inversions aléatoires.
     */
    const mostlyVertical = Math.abs(touchB.x - touchA.x) < Math.abs(touchB.y - touchA.y) * 0.18;
    const touchAComesFirst = mostlyVertical
        ? (touchA.y <= touchB.y)
        : (touchA.x <= touchB.x);
    const p1 = touchAComesFirst ? touchA : touchB;
    const p2 = touchAComesFirst ? touchB : touchA;
    const meters = map.distance(ll1, ll2);
    if (!Number.isFinite(meters) || meters <= 0) return;

    clearTwoFingerRulerLayer();

    const nm = meters / 1852;
    const km = meters / 1000;
    const fractions = [0, 0.25, 0.5, 0.75, 1];
    const { normal, rulerOffsetPx, nmLabelOffsetPx, kmLabelOffsetPx } = getTwoFingerRulerOffsetNormal(
        p1,
        p2,
        fractions.map(fraction => formatTwoFingerRulerMarkNm(nm * fraction, fraction === 1)),
        fractions.map(fraction => formatTwoFingerRulerMarkKm(km * fraction, fraction === 1))
    );
    const visualOffset = L.point(normal.x * rulerOffsetPx, normal.y * rulerOffsetPx);
    const vp1 = p1.add(visualOffset);
    const vp2 = p2.add(visualOffset);
    const vll1 = map.containerPointToLatLng(vp1);
    const vll2 = map.containerPointToLatLng(vp2);
    const rulerPaneOptions = { pane: TWO_FINGER_RULER_PANE_NAME };

    /* v15.19 — même langage graphique que le vecteur temps :
     * halo noir + jaune fluorescent, au premier plan cartographique.
     */
    L.polyline([vll1, vll2], {
        ...rulerPaneOptions,
        color: '#111827',
        weight: 10,
        opacity: 0.88,
        interactive: false,
        lineCap: 'round',
        lineJoin: 'round'
    }).addTo(layer);
    L.polyline([vll1, vll2], {
        ...rulerPaneOptions,
        color: '#ffea00',
        weight: 6,
        opacity: 1,
        interactive: false,
        lineCap: 'round',
        lineJoin: 'round'
    }).addTo(layer);

    const dx = vp2.x - vp1.x;
    const dy = vp2.y - vp1.y;
    const tickLength = 18;

    fractions.forEach((fraction) => {
        const px = vp1.x + dx * fraction;
        const py = vp1.y + dy * fraction;
        const a = L.point(
            px - normal.x * tickLength / 2,
            py - normal.y * tickLength / 2
        );
        const b = L.point(
            px + normal.x * tickLength / 2,
            py + normal.y * tickLength / 2
        );
        const tickLatLngs = [
            map.containerPointToLatLng(a),
            map.containerPointToLatLng(b)
        ];
        const isMajor = fraction === 0 || fraction === 1 || fraction === 0.5;

        L.polyline(tickLatLngs, {
            ...rulerPaneOptions,
            color: '#111827',
            weight: isMajor ? 8 : 7,
            opacity: 0.90,
            interactive: false,
            lineCap: 'round'
        }).addTo(layer);
        L.polyline(tickLatLngs, {
            ...rulerPaneOptions,
            color: '#ffea00',
            weight: isMajor ? 5 : 4,
            opacity: 1,
            interactive: false,
            lineCap: 'round'
        }).addTo(layer);

        /* v15.23 — échelle NM : 0 à l’extrémité de départ visuelle (gauche si horizontale). */
        const nmLabelPoint = L.point(
            px + normal.x * nmLabelOffsetPx,
            py + normal.y * nmLabelOffsetPx
        );
        const displayFraction = fraction;
        const nmValueText = formatTwoFingerRulerMarkNm(nm * displayFraction, fraction === 1);
        L.marker(map.containerPointToLatLng(nmLabelPoint), {
            pane: TWO_FINGER_RULER_PANE_NAME,
            interactive: false,
            keyboard: false,
            icon: L.divIcon({
                className: 'npf-two-finger-ruler-mark-label',
                html: `<div class="npf-two-finger-ruler-mark-value nm">${nmValueText}</div>`,
                iconSize: [0, 0],
                iconAnchor: [0, 0]
            })
        }).addTo(layer);

        /* v15.23 — échelle km : même sens que NM, mais davantage dégagée du trait. */
        const kmLabelPoint = L.point(
            px - normal.x * kmLabelOffsetPx,
            py - normal.y * kmLabelOffsetPx
        );
        const kmValueText = formatTwoFingerRulerMarkKm(km * displayFraction, fraction === 1);
        L.marker(map.containerPointToLatLng(kmLabelPoint), {
            pane: TWO_FINGER_RULER_PANE_NAME,
            interactive: false,
            keyboard: false,
            icon: L.divIcon({
                className: 'npf-two-finger-ruler-mark-label',
                html: `<div class="npf-two-finger-ruler-mark-value km">${kmValueText}</div>`,
                iconSize: [0, 0],
                iconAnchor: [0, 0]
            })
        }).addTo(layer);
    });
}

function cancelTwoFingerRulerTimer() {
    if (twoFingerRulerTimer) {
        clearTimeout(twoFingerRulerTimer);
        twoFingerRulerTimer = null;
    }
}

function startTwoFingerRuler(event) {
    cancelTwoFingerRulerTimer();
    figerNpfCarteGpuPourRegle(true);     // v18.27 : carte NG immobile, carte de l'app à la même vue (src/450)
    twoFingerRulerActive = true;
    showTwoFingerRulerHelp();
    try {
        twoFingerRulerWasDraggingEnabled = map?.dragging?.enabled ? map.dragging.enabled() : null;
        twoFingerRulerWasTouchZoomEnabled = map?.touchZoom?.enabled ? map.touchZoom.enabled() : null;
        const container = map?.getContainer ? map.getContainer() : null;
        if (container) {
            twoFingerRulerPreviousTouchAction = container.style.touchAction || '';
            container.style.touchAction = 'none';
        }
        if (map?.dragging?.disable) map.dragging.disable();
        if (map?.touchZoom?.disable) map.touchZoom.disable();
    } catch (_) {}
    if (event) {
        if (event.cancelable) event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
        if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    }
    drawTwoFingerRulerFromTouches(event);
}

function endTwoFingerRuler() {
    cancelTwoFingerRulerTimer();
    twoFingerRulerStartPoints = null;
    if (twoFingerRulerActive) {
        twoFingerRulerActive = false;
        figerNpfCarteGpuPourRegle(false);
        clearTwoFingerRulerLayer();
        hideTwoFingerRulerHelp();
        try {
            if (twoFingerRulerWasDraggingEnabled && map?.dragging?.enable) map.dragging.enable();
            if (twoFingerRulerWasTouchZoomEnabled && map?.touchZoom?.enable) map.touchZoom.enable();
            const container = map?.getContainer ? map.getContainer() : null;
            if (container) container.style.touchAction = twoFingerRulerPreviousTouchAction || '';
        } catch (_) {}
    }
    twoFingerRulerWasDraggingEnabled = null;
    twoFingerRulerWasTouchZoomEnabled = null;
    twoFingerRulerPreviousTouchAction = null;
}

function handleTwoFingerRulerTouchStart(event) {
    if (!event || !event.touches || event.touches.length !== 2 || !map) {
        endTwoFingerRuler();
        return;
    }
    injectNauticalScaleStyle();
    twoFingerRulerStartPoints = getTouchContainerPoints(event);
    cancelTwoFingerRulerTimer();
    twoFingerRulerTimer = setTimeout(() => {
        if (event.touches && event.touches.length === 2) startTwoFingerRuler(event);
    }, 420);
}

function handleTwoFingerRulerTouchMove(event) {
    if (twoFingerRulerActive) {
        if (event.cancelable) event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
        if (event.stopImmediatePropagation) event.stopImmediatePropagation();
        drawTwoFingerRulerFromTouches(event);
        return;
    }
    if (!twoFingerRulerTimer || !twoFingerRulerStartPoints || !event.touches || event.touches.length !== 2) return;
    const currentPoints = getTouchContainerPoints(event);
    if (!currentPoints) return;
    const moved = Math.max(
        Math.hypot(currentPoints[0].x - twoFingerRulerStartPoints[0].x, currentPoints[0].y - twoFingerRulerStartPoints[0].y),
        Math.hypot(currentPoints[1].x - twoFingerRulerStartPoints[1].x, currentPoints[1].y - twoFingerRulerStartPoints[1].y)
    );
    if (moved > 18) cancelTwoFingerRulerTimer();
}

function handleTwoFingerRulerTouchEnd() {
    endTwoFingerRuler();
}

function ensureTwoFingerRulerControl() {
    if (!map || !map.getContainer || map.__npfTwoFingerRulerReady) return;
    const container = map.getContainer();
    container.addEventListener('touchstart', handleTwoFingerRulerTouchStart, { passive: false });
    container.addEventListener('touchmove', handleTwoFingerRulerTouchMove, { passive: false });
    container.addEventListener('touchend', handleTwoFingerRulerTouchEnd, { passive: false });
    container.addEventListener('touchcancel', handleTwoFingerRulerTouchEnd, { passive: false });
    map.__npfTwoFingerRulerReady = true;
}

/* Dalles du fond visibles à l'écran : { total, loaded } (carte NG, src/450). */
function getNpfCurrentZoomVisibleTileCoverage() {
    try {
        const c = npfCarteGpu.module ? npfCarteGpu.module.couverture() : null;
        return c ? { total: c.total, loaded: c.chargees } : { total: 0, loaded: 0 };
    } catch (_) {
        return { total: 0, loaded: 0 };
    }
}
