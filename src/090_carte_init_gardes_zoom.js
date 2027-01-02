function initMap() {
    if (map) return;
    /* v18.34 — vue, échelle, objets posés et fenêtres (noyau-carte.js) ; le dessin est fait par la carte NG (src/450). */
    map = L.map('map', { maxZoom: GLOBAL_MAX_ZOOM });
    brancherNpfCarteGpu();

    /*
     * v17.19 — fixer le cadrage de démarrage AVANT setupBaseTileLayer().
     * Les premières requêtes de tuiles correspondent ainsi directement au
     * viewport utile au lieu de partir sur France puis d'être abandonnées.
     */
    let startupInitialViewApplied = false;
    try {
        if (currentCommune) {
            startupInitialViewApplied = fitMapToStartupFireContext({
                reason: 'pretiles-saved-fire-v17.19'
            });
            if (startupInitialViewApplied && getStoredGpsPosition()) {
                startupGpsStoredCenterAppliedAt = Date.now();
            }
        }
    } catch (_) {}

    if (!startupInitialViewApplied) {
        try {
            const storedStartupGps = getStoredGpsPosition();
            /* v17.96 — position mémorisée hors de la métropole : vue de la métropole (plus bas). */
            if (storedStartupGps && isNpfPositionCentrable(storedStartupGps.lat, storedStartupGps.lng)) {
                map.setView(
                    [storedStartupGps.lat, storedStartupGps.lng],
                    STARTUP_GPS_CENTER_ZOOM,
                    { animate: false }
                );
                startupGpsStoredCenterAppliedAt = Date.now();
                startupInitialViewApplied = true;
            }
        } catch (_) {}
    }

    if (!startupInitialViewApplied) {
        map.setView([46.6, 2.2], 5.5, { animate: false });
    }

    map.on('zoomend', enforceOfflineZoomLimit);
    map.on('movestart zoomstart', () => {
        if (isNpfGpsFollowProgrammaticPan()) return;
        beginMapVisualRenderGuard();
    });
    map.on('moveend zoomend', event => {
        if (event.type === 'moveend' && isNpfGpsFollowProgrammaticPan()) return;
        scheduleTrafficVisualResumeAfterMapInteraction(event.type);
    });
    ensureNauticalScaleControl();
    ensureTwoFingerRulerControl();
    installTrafficPopupMapDismissInteraction();
    applyMapNoBackgroundStyle();

    if (map.createPane && !map.getPane('trafficAdvisoryPane')) {
        map.createPane('trafficAdvisoryPane');
        const advisoryPane = map.getPane('trafficAdvisoryPane');
        if (advisoryPane) advisoryPane.style.zIndex = '675';
    }
    if (map.createPane && !map.getPane('trafficPane')) {
        map.createPane('trafficPane');
        const trafficPane = map.getPane('trafficPane');
        if (trafficPane) trafficPane.style.zIndex = '690';
    }
    if (map.createPane && !map.getPane('siaAirspacePane')) {
        map.createPane('siaAirspacePane');
        const siaAirspacePane = map.getPane('siaAirspacePane');
        if (siaAirspacePane) siaAirspacePane.style.zIndex = '440';
    }
    if (map.createPane && !map.getPane('siaCtrTouchPane')) {
        map.createPane('siaCtrTouchPane');
        const siaCtrTouchPane = map.getPane('siaCtrTouchPane');
        if (siaCtrTouchPane) siaCtrTouchPane.style.zIndex = '445';
    }
    if (map.createPane && !map.getPane('siaPointPane')) {
        map.createPane('siaPointPane');
        const siaPointPane = map.getPane('siaPointPane');
        if (siaPointPane) siaPointPane.style.zIndex = '555';
    }
    if (map.createPane && !map.getPane('siaPointTouchPane')) {
        map.createPane('siaPointTouchPane');
        const siaPointTouchPane = map.getPane('siaPointTouchPane');
        if (siaPointTouchPane) {
            siaPointTouchPane.style.zIndex = '660';
            siaPointTouchPane.style.pointerEvents = 'auto';
        }
    }
    if (map.createPane && !map.getPane('npfTouchPane')) {
        map.createPane('npfTouchPane');
        const npfTouchPane = map.getPane('npfTouchPane');
        if (npfTouchPane) {
            npfTouchPane.style.zIndex = '665';
            npfTouchPane.style.pointerEvents = 'auto';
        }
    }
    // v15.50 — renderer tactile NPF disponible avant le premier dessin des terrains.
    if (!npfTouchRenderer && L.svg) {
        npfTouchRenderer = L.svg({ padding: 0.35, pane: 'npfTouchPane' });
    }
    if (!siaPointTouchRenderer && L.svg) {
        siaPointTouchRenderer = L.svg({ padding: 0.35, pane: 'siaPointTouchPane' });
    }

    if (map.createPane && !map.getPane('ownAircraftPane')) {
        map.createPane('ownAircraftPane');
        const ownAircraftPane = map.getPane('ownAircraftPane');
        if (ownAircraftPane) {
            ownAircraftPane.style.zIndex = '698';
            ownAircraftPane.style.pointerEvents = 'none';
        }
    }
    /* v15.80 — hitbox des points GAAR au-dessus des surfaces tactiles SIA. */
    if (map.createPane && !map.getPane('gaarEditTouchPane')) {
        map.createPane('gaarEditTouchPane');
        const pane = map.getPane('gaarEditTouchPane');
        if (pane) {
            pane.style.zIndex = '695';
            pane.style.pointerEvents = 'auto';
        }
    }
    if (!gaarEditTouchRenderer && L.svg) {
        gaarEditTouchRenderer = L.svg({ padding: 0.35, pane: 'gaarEditTouchPane' });
    }

    /* v18.30 — zones de toucher des points GAAR (hors création / modification) : au-dessus du dessin des points SIA (555), qui absorbait
     * l'appui, et des zones des D-OTHER (560) ; sous les flammes, PÉLIC, terrains, VRP et WP, qui restent prioritaires. */
    if (map.createPane && !map.getPane('gaarPointTouchPane')) {
        const pane = map.createPane('gaarPointTouchPane');
        pane.style.zIndex = '561';
        pane.style.pointerEvents = 'auto';
    }
    if (!gaarPointTouchRenderer && L.svg) gaarPointTouchRenderer = L.svg({ padding: 0.35, pane: 'gaarPointTouchPane' });

    setupBaseTileLayer();
    permanentAirportLayer = L.layerGroup().addTo(map);
    routesLayer = L.layerGroup().addTo(map);
    fireHistoryLayer = L.layerGroup().addTo(map);
    waterPointsLayer = L.layerGroup().addTo(map);
    userToTargetLayer = L.layerGroup().addTo(map);
    lftwRouteLayer = L.layerGroup().addTo(map);
    gaarLayer = L.layerGroup().addTo(map);
    departmentsLayerGroup = L.layerGroup();
    departmentsLabelsLayer = L.layerGroup();
    trafficLayer = L.layerGroup();
    trafficAdvisoryLayer = L.layerGroup();
    trafficAdvisoryLayer.addTo(trafficLayer);
    communesLayerGroup = L.layerGroup();
    communesLabelsLayer = L.layerGroup();
    /*
     * v15.96 — pendant la phase prioritaire, initMap() ne dessine que le fond
     * de carte et prépare les groupes. Les couches métier sont relâchées après
     * recherche communes/alias puis affichage PÉLIC.
     */
    applyPelicanVisualScale();
    map.on('zoomend', applyPelicanVisualScale);

    /* Terrains (v17.45) : après rendu complet de la fenêtre, la carte glisse
     * si nécessaire pour qu'elle soit entièrement visible. */
    map.on('popupopen', event => {
        scheduleNpfPelicPopupReposition(event?.popup);
    });

    /* v17.49 — pause des travaux pendant les gestes (voir src/260). */
    installNpfMapGesturePauseTracking();

    /* v17.49 — PÉLIC et terrains proches de la vue seulement (voir src/220). */
    map.on('moveend zoomend popupopen', () => {
        try { applyNpfAirportMarkerViewWindow(); } catch (_) {}
    });

    if (!npfStartupCorePriorityActive) {
        drawPermanentAirportMarkers();
        drawFireHistoryMarkers();
        redrawGaarCircuits();
        scheduleStartupAuxiliaryLayers();
    }

    map.on('click', handleGaarMapClick);

    map.on('contextmenu', async (e) => {
        if (isDrawingMode) return;
        if (!e || !e.latlng) return;
        if (e.originalEvent) L.DomEvent.preventDefault(e.originalEvent);

        /*
         * v15.49 — sur iPad, Leaflet émet normalement un contextmenu tactile
         * assez tôt. Pendant notre appui tactile temporisé, cet événement est
         * neutralisé : le feu n'est créé qu'après 1,2 s.
         */
        const touchState = window.__npfFireLongPressTouchState;
        if (touchState && (
            touchState.active
            || Date.now() < Number(touchState.suppressContextMenuUntil || 0)
        )) {
            return;
        }

        await executeMapLongPressAction(e.latlng);
    });

    installMapFireLongPressDelay();
}

function beginMapVisualRenderGuard(reason = 'map-start') {
    if (!map) return;

    trafficVisualMapSequenceToken += 1;
    clearTimeout(trafficVisualResumeTimer);
    trafficVisualResumeTimer = null;
    suspendTrafficVisualUpdates('map-interaction');

    /*
     * v17.02 — VFR/HT/Routes ont déjà été invalidés par
     * beginNpfMapOverlayPrioritySequence(). Ne pas incrémenter deux fois les
     * tokens/générations. La suspension visuelle du trafic reste inchangée.
     */
    if (!npfMapOverlayPriorityActive) {
        clearTimeout(roadOverlayRefreshTimer);
        roadOverlayRefreshTimer = null;
        roadOverlayRefreshToken += 1;
        clearTimeout(highVoltageLinesRefreshTimer);
        highVoltageLinesRefreshTimer = null;
        highVoltageLinesRefreshToken += 1;

        window.__npfSiaRefreshGeneration =
            (Number(window.__npfSiaRefreshGeneration) || 0) + 1;
        if (siaRefreshTimer) {
            clearTimeout(siaRefreshTimer);
            siaRefreshTimer = null;
        }
    }
    if (isRoadOverlayLoading) {
        isRoadOverlayLoading = false;
        refreshRoadOverlayButtonState();
    }
}

function scheduleTrafficVisualResumeAfterMapInteraction(reason = 'map-end') {
    clearTimeout(trafficVisualResumeTimer);
    const token = ++trafficVisualMapSequenceToken;

    trafficVisualResumeTimer = setTimeout(() => {
        if (token !== trafficVisualMapSequenceToken) return;
        trafficVisualResumeTimer = null;
        /* v17.49 — redessin SafeSky repoussé à la fin de la pause du geste (0,8 s). */
        const resume = () => {
            if (token !== trafficVisualMapSequenceToken) return;
            resumeTrafficVisualUpdates('map-interaction', {
                redraw: true,
                reason
            });
        };
        if (deferNpfWorkDuringMapGesture('trafficResume', resume)) return;
        resume();
    }, TRAFFIC_VISUAL_RESUME_AFTER_MAP_MS);
}

function countVisibleLoadedBaseTiles() { return getNpfCurrentZoomVisibleTileCoverage().loaded; }

async function waitForNpfVisibleBaseTilesReady(options = {}) {
    const isCancelled = typeof options.isCancelled === 'function'
        ? options.isCancelled
        : () => false;
    const maxWaitMs = Number.isFinite(Number(options.maxWaitMs))
        ? Math.max(0, Number(options.maxWaitMs))
        : 7000;
    const pollMs = Number.isFinite(Number(options.pollMs))
        ? Math.max(40, Number(options.pollMs))
        : 80;

    if (
        !offlineTilesMode
        || typeof isNpfOfflinePackSelection !== 'function'
        || !isNpfOfflinePackSelection()
        || !map
        || !baseTileLayer
    ) {
        return true;
    }

    const startedAt = (typeof performance !== 'undefined' && performance.now)
        ? performance.now()
        : Date.now();
    let stablePasses = 0;

    while (true) {
        if (isCancelled()) return false;

        const state = getNpfCurrentZoomVisibleTileCoverage();

        const visibleReady = state.total > 0
            && state.loaded >= state.total;

        if (visibleReady) {
            stablePasses += 1;
            if (stablePasses >= 2) {
                await new Promise(resolve => {
                    if (typeof requestAnimationFrame === 'function') {
                        requestAnimationFrame(() => resolve());
                    } else {
                        setTimeout(resolve, 0);
                    }
                });
                return !isCancelled();
            }
        } else {
            stablePasses = 0;
        }

        const now = (typeof performance !== 'undefined' && performance.now)
            ? performance.now()
            : Date.now();
        if (now - startedAt >= maxWaitMs) {
            return false;
        }

        await new Promise(resolve => setTimeout(resolve, pollMs));
    }
}

