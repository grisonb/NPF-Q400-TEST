// =========================================================================
// v14.89 — aides contextuelles des imports offline
// - ajout d’un bouton ? à côté de Importer Cartes Offline ;
// - ajout d’un bouton ? à côté de Importer Calque Routier ;
// - ajout d’un bouton ? à côté de Télécharger PDFs Doc Fdf Réduité ;
// - fenêtre d’aide commune adaptée à l’iPad, sans modifier les imports.
// =========================================================================

// =========================================================================
// v14.88 — contour France fidèle à la référence visuelle validée
// - remplacement du tracé polygonal approximatif de la v14.87 ;
// - contour vectorisé depuis la référence France validée ;
// - fond blanc, contour bleu, aucun texte conservés.
// =========================================================================

// =========================================================================
// v14.87 — icône France corrigée pour le sélecteur rapide offline
// - suppression du texte dans le bouton France ;
// - fond blanc conservé en permanence ;
// - silhouette remplacée par un contour bleu de la France ;
// - aspect du bouton rendu cohérent avec la demande utilisateur.
// =========================================================================

// =========================================================================
// v14.85 — réorganisation de Gestion des Cartes et suppression groupée des PDF
// - section Cartes Offline regroupée avec son bouton d'import ;
// - section Calque Routier placée immédiatement sous les cartes offline ;
// - libellés d'import simplifiés ;
// - boutons de suppression redimensionnés ;
// - suppression simultanée de tous les PDF offline avec confirmation.
// =========================================================================

// =========================================================================
// v14.84 — stabilité cartes offline pendant un vol prolongé
// - le calque routier ne reconstruit plus toutes ses couches à chaque recentrage GPS ;
// - les cartouches ne sont recalculés qu'après un déplacement significatif ;
// - les connexions IndexedDB sont rouvertes automatiquement après plusieurs erreurs ;
// - la couche de tuiles locale est reconstruite sans relancer la PWA.
// =========================================================================

// =========================================================================
// v14.83 — cartouches routiers lisibles
// - suppression à l'affichage des suffixes techniques girondins U / Uxxxx ;
// - un seul cartouche par référence dans l'emprise visible ;
// - priorité aux axes principaux et rejet des cartouches qui se chevauchent ;
// - limitation automatique du nombre de cartouches selon le zoom et la taille de l'écran.
// =========================================================================

// =========================================================================
// v14.82 — routes territoriales T / RT et cartouches sur la portion visible
// - import et affichage des références T10, RT10 et « Route territoriale 10 » ;
// - classe T affichée comme une route nationale à partir du niveau 1 NM ;
// - cartouches calculés sur les segments réellement visibles dans la fenêtre ;
// - conservation intégrale des classes A, N, D et M.
// =========================================================================

// =========================================================================
// v14.49 — routes métropolitaines M
// - import des références M613, M185, M5E14, RM613 et « Route métropolitaine » ;
// - classe M affichée comme une route départementale, dès le niveau 1 NM ;
// - conservation intégrale des classes A, N et D existantes.
// =========================================================================

// =========================================================================
// v14.49 — calque routier vectoriel offline A / N / D / M / T
// =========================================================================

function getRoadOverlayManifest() {
    try {
        const parsed = JSON.parse(localStorage.getItem(ROAD_OVERLAY_MANIFEST_KEY) || 'null');
        if (!parsed || !Array.isArray(parsed.parts)) {
            return { version: 1, name: '', importedAt: 0, parts: [] };
        }
        return {
            version: 1,
            name: String(parsed.name || ''),
            importedAt: Number(parsed.importedAt) || 0,
            parts: parsed.parts
                .filter(part => part && typeof part.key === 'string')
                .map(part => ({
                    key: String(part.key),
                    name: String(part.name || part.key),
                    bbox: Array.isArray(part.bbox) && part.bbox.length === 4
                        ? part.bbox.map(Number)
                        : null,
                    featureCount: Number(part.featureCount) || 0
                }))
        };
    } catch (_) {
        return { version: 1, name: '', importedAt: 0, parts: [] };
    }
}

function saveRoadOverlayManifest(manifest) {
    localStorage.setItem(ROAD_OVERLAY_MANIFEST_KEY, JSON.stringify(manifest));
}

function normalizeRoadOverlayReferenceValue(value) {
    if (value === null || value === undefined) return '';

    let normalized = String(value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase()
        .replace(/[°º]/g, '')
        .replace(/\bNUMERO\b/g, '')
        .replace(/\bAUTOROUTE\b/g, 'A')
        .replace(/\bROUTE\s*NATIONALE\b/g, 'N')
        .replace(/\bNATIONALE\b/g, 'N')
        .replace(/\bROUTE\s*DEPARTEMENTALE\b/g, 'D')
        .replace(/\bDEPARTEMENTALE\b/g, 'D')
        .replace(/\bROUTE\s*METROPOLITAINE\b/g, 'M')
        .replace(/\bMETROPOLITAINE\b/g, 'M')
        .replace(/\bROUTE\s*TERRITORIALE\b/g, 'T')
        .replace(/\bTERRITORIALE\b/g, 'T')
        .replace(/[\s._/]+/g, '');

    if (!normalized) return '';

    /*
     * L'ordre est important : DN/RDN doit être reconnu avant RD/D.
     * Exemples : DN7, D.N.7, D N 7 et RD N7 deviennent tous DN7.
     */
    let match = normalized.match(/(?:^|[^A-Z0-9])R?DN(\d+[A-Z0-9-]*)(?:$|[^A-Z0-9])/);
    if (!match) match = normalized.match(/R?DN(\d+[A-Z0-9-]*)/);
    if (match) return `DN${match[1]}`;

    /*
     * Formes départementales administratives : RD559, RD 559, CD35.
     */
    match = normalized.match(/(?:^|[^A-Z0-9])(?:R|C)D(\d+[A-Z0-9-]*)(?:$|[^A-Z0-9])/);
    if (!match) match = normalized.match(/(?:R|C)D(\d+[A-Z0-9-]*)/);
    if (match) return `D${match[1]}`;

    /*
     * Formes métropolitaines administratives : RM613, RM 613.
     */
    match = normalized.match(/(?:^|[^A-Z0-9])RM(\d+[A-Z0-9-]*)(?:$|[^A-Z0-9])/);
    if (!match) match = normalized.match(/RM(\d+[A-Z0-9-]*)/);
    if (match) return `M${match[1]}`;

    /*
     * Formes territoriales corses administratives : RT10, RT 10.
     * Elles sont normalisées en T10 pour utiliser une classe unique dans NPF.
     */
    match = normalized.match(/(?:^|[^A-Z0-9])RT(\d+[A-Z0-9-]*)(?:$|[^A-Z0-9])/);
    if (!match) match = normalized.match(/RT(\d+[A-Z0-9-]*)/);
    if (match) return `T${match[1]}`;

    /*
     * Formes nationales administratives : RN7, RN 7.
     */
    match = normalized.match(/(?:^|[^A-Z0-9])RN(\d+[A-Z0-9-]*)(?:$|[^A-Z0-9])/);
    if (!match) match = normalized.match(/RN(\d+[A-Z0-9-]*)/);
    if (match) return `N${match[1]}`;

    /*
     * Formes directement exploitables : A8, N7, D559, M613, T10,
     * D7N et D2007.
     */
    match = normalized.match(/(?:^|[^A-Z0-9])([ANDMT]\d+[A-Z0-9-]*)(?:$|[^A-Z0-9])/);
    if (!match) match = normalized.match(/([ANDMT]\d+[A-Z0-9-]*)/);
    return match ? match[1] : '';
}

function normalizeRoadOverlayDisplayReference(value) {
    let ref = String(value || '').trim().toUpperCase();
    if (!ref) return '';

    /*
     * Le complément routier girondin utilise U, U1, U002, U451, etc. comme
     * identifiants techniques d'unités routières. Ils ne font pas partie du
     * numéro opérationnel affiché sur la carte.
     *
     * Exemples :
     * D211U451       -> D211
     * D1215E1U002    -> D1215E1
     * D211E3U951     -> D211E3
     *
     * Les suffixes routiers officiels E1, E2, E3, N, etc. sont conservés.
     */
    if (/^D\d/.test(ref)) {
        ref = ref.replace(/U\d*$/i, '');
    }

    return ref;
}

function getRoadOverlayFeatureReference(feature) {
    const props = feature?.properties || {};
    const candidates = [
        props.ref,
        props.route,
        props.ROUTE,
        props.num_route,
        props.NUM_ROUTE,
        props.numero_route,
        props.NUMERO_ROUTE,
        props.code_route,
        props.CODE_ROUTE,
        props.numero,
        props.NUMERO,
        props.ref_raw,
        props.toponyme,
        props.TOPONYME,
        props.name,
        props.nom,
        props.NOM
    ];

    for (const value of candidates) {
        const ref = normalizeRoadOverlayDisplayReference(
            normalizeRoadOverlayReferenceValue(value)
        );
        if (ref) return ref;
    }

    return '';
}

function getRoadOverlayClassFromRef(ref) {
    const prefix = String(ref || '').trim().toUpperCase().charAt(0);
    return prefix === 'A'
        || prefix === 'N'
        || prefix === 'D'
        || prefix === 'M'
        || prefix === 'T'
        ? prefix
        : '';
}

function normalizeRoadOverlayFeature(feature) {
    if (!feature || feature.type !== 'Feature' || !feature.geometry) return null;
    const geometryType = feature.geometry.type;
    if (geometryType !== 'LineString' && geometryType !== 'MultiLineString') return null;

    const ref = getRoadOverlayFeatureReference(feature);
    const roadClass = getRoadOverlayClassFromRef(ref);
    if (!ref || !roadClass) return null;

    const properties = {
        ref,
        roadClass,
        name: String(
            feature.properties?.name
            || feature.properties?.nom
            || feature.properties?.NOM
            || ''
        ).trim()
    };
    /* v17.84 — Calque Routier v7 : données de placement des étiquettes préparées sur PC (voir
     * getRoadOverlaySlotLabelCandidates). Absentes des anciens calques : ancien placement. */
    const lb = feature.properties?.lb;
    if (
        Array.isArray(lb)
        && lb.length === 5
        && lb.slice(0, 4).every(Number.isFinite)
        && typeof lb[4] === 'string'
    ) {
        properties.lb = lb;
    }

    return {
        type: 'Feature',
        properties,
        geometry: feature.geometry
    };
}

function iterateRoadOverlayCoordinates(geometry, callback) {
    if (!geometry || typeof callback !== 'function') return;
    const coordinates = geometry.coordinates;

    if (geometry.type === 'LineString' && Array.isArray(coordinates)) {
        coordinates.forEach(coord => {
            if (Array.isArray(coord) && coord.length >= 2) {
                callback(Number(coord[0]), Number(coord[1]));
            }
        });
        return;
    }

    if (geometry.type === 'MultiLineString' && Array.isArray(coordinates)) {
        coordinates.forEach(line => {
            if (!Array.isArray(line)) return;
            line.forEach(coord => {
                if (Array.isArray(coord) && coord.length >= 2) {
                    callback(Number(coord[0]), Number(coord[1]));
                }
            });
        });
    }
}

function calculateRoadOverlayGeojsonBbox(geojson) {
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;

    (geojson?.features || []).forEach(feature => {
        iterateRoadOverlayCoordinates(feature?.geometry, (lon, lat) => {
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
            minLon = Math.min(minLon, lon);
            minLat = Math.min(minLat, lat);
            maxLon = Math.max(maxLon, lon);
            maxLat = Math.max(maxLat, lat);
        });
    });

    return [minLon, minLat, maxLon, maxLat].every(Number.isFinite)
        ? [minLon, minLat, maxLon, maxLat]
        : null;
}

function normalizeRoadOverlayGeojson(rawGeojson) {
    if (!rawGeojson || rawGeojson.type !== 'FeatureCollection') {
        throw new Error('Le fichier doit être un GeoJSON de type FeatureCollection.');
    }

    const features = (rawGeojson.features || [])
        .map(normalizeRoadOverlayFeature)
        .filter(Boolean);

    if (!features.length) {
        throw new Error('Aucune route A, N, D, M ou T avec une référence exploitable n’a été trouvée.');
    }

    const normalized = {
        type: 'FeatureCollection',
        features
    };
    const bbox = calculateRoadOverlayGeojsonBbox(normalized);
    if (bbox) normalized.bbox = bbox;
    return normalized;
}

function sanitizeRoadOverlayPartName(value, index = 0) {
    const baseName = String(value || `routes-${index + 1}`)
        .replace(/\.(geojson|json)$/i, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
    return baseName || `routes-${index + 1}`;
}

function buildRoadOverlayCacheRequest(key) {
    const safeKey = encodeURIComponent(String(key || 'routes'));
    return new Request(`${ROAD_OVERLAY_RESOURCE_PREFIX}${safeKey}.geojson`);
}

async function clearRoadOverlayCacheAndManifest() {
    cancelRoadOverlaySpatialBuilds('clear-road-pack');
    clearRoadOverlaySpatialRamCaches();
    try {
        await caches.delete(ROAD_OVERLAY_CACHE_NAME);
    } catch (_) {}
    try {
        await caches.delete(ROAD_OVERLAY_SPATIAL_CACHE_NAME);
    } catch (_) {}
    localStorage.removeItem(ROAD_OVERLAY_MANIFEST_KEY);
}

/* v17.95 — calque routier déjà installé (cache et description portent les mêmes noms dans la pérenne). */
async function npfCalqueRoutierExiste() {
    try { if (localStorage.getItem(ROAD_OVERLAY_MANIFEST_KEY)) return true; } catch (_) {}
    try { if (typeof caches !== 'undefined' && await caches.has(ROAD_OVERLAY_CACHE_NAME)) return true; } catch (_) {}
    return false;
}

function getNpfMessageCalqueRoutierCommun() {
    return 'Le calque routier est commun à NPF-Q400 TEST et à NPF-Q400 (pérenne) : les deux apps utilisent ce navigateur (même stockage). '
        + 'Le remplacer ou le supprimer depuis NPF-Q400 TEST l\'effacerait aussi pour NPF-Q400. Rien n\'a été effacé.';
}

async function importRoadOverlayFile(file) {
    if (!file) return;
    /* v17.95 — garde-fou : pérenne dans le même stockage et calque déjà installé : rien n'est effacé ni remplacé. */
    if (await detecterNpfStockageCommunPerenne() && await npfCalqueRoutierExiste()) {
        throw new Error(getNpfMessageCalqueRoutierCommun());
    }
    if (typeof JSZip === 'undefined' && /\.zip$/i.test(file.name)) {
        throw new Error('JSZip n’est pas disponible.');
    }
    if (!('caches' in window)) {
        throw new Error('Le stockage offline Cache API n’est pas disponible.');
    }

    const progressSection = document.getElementById('import-progress-section');
    const statusMessage = document.getElementById('import-status-message');
    const progressBar = document.getElementById('import-progress-bar');

    if (progressSection) progressSection.style.display = 'block';
    if (progressBar) progressBar.style.width = '2%';
    if (statusMessage) statusMessage.textContent = `Lecture de ${file.name}…`;

    const candidates = [];

    if (/\.zip$/i.test(file.name)) {
        const zip = await JSZip.loadAsync(file);
        const entries = Object.values(zip.files || {}).filter(entry => (
            !entry.dir
            && /\.(geojson|json)$/i.test(entry.name)
            && !/(^|\/)(manifest|index)\.json$/i.test(entry.name)
        ));

        if (!entries.length) {
            throw new Error('Le ZIP ne contient aucun fichier .geojson ou .json.');
        }

        for (let index = 0; index < entries.length; index += 1) {
            const entry = entries[index];
            if (statusMessage) {
                statusMessage.textContent = `Analyse des routes ${index + 1} / ${entries.length}…`;
            }
            if (progressBar) {
                progressBar.style.width = `${Math.max(3, Math.round(((index + 1) / entries.length) * 60))}%`;
            }
            const text = await entry.async('string');
            candidates.push({
                name: entry.name.split('/').pop() || `routes-${index + 1}.geojson`,
                text
            });
            await new Promise(resolve => setTimeout(resolve, 0));
        }
    } else {
        candidates.push({
            name: file.name || 'routes.geojson',
            text: await file.text()
        });
    }

    const normalizedParts = [];
    for (let index = 0; index < candidates.length; index += 1) {
        const candidate = candidates[index];
        let parsed;
        try {
            parsed = JSON.parse(candidate.text);
        } catch (_) {
            throw new Error(`JSON invalide dans ${candidate.name}.`);
        }

        const normalized = normalizeRoadOverlayGeojson(parsed);
        normalizedParts.push({
            key: `${Date.now()}-${index}-${sanitizeRoadOverlayPartName(candidate.name, index)}`,
            name: candidate.name,
            bbox: normalized.bbox || calculateRoadOverlayGeojsonBbox(normalized),
            featureCount: normalized.features.length,
            text: JSON.stringify(normalized)
        });

        if (statusMessage) {
            statusMessage.textContent = `Préparation ${index + 1} / ${candidates.length}…`;
        }
        if (progressBar) {
            progressBar.style.width = `${60 + Math.round(((index + 1) / candidates.length) * 20)}%`;
        }
        await new Promise(resolve => setTimeout(resolve, 0));
    }

    /*
     * Remplacement atomique du pack précédent. On prépare le nouveau cache,
     * puis on enregistre le manifeste seulement lorsque tous les fichiers ont
     * été écrits.
     */
    await clearRoadOverlayCacheAndManifest();
    const cache = await caches.open(ROAD_OVERLAY_CACHE_NAME);

    for (let index = 0; index < normalizedParts.length; index += 1) {
        const part = normalizedParts[index];
        await cache.put(
            buildRoadOverlayCacheRequest(part.key),
            new Response(part.text, {
                headers: {
                    'Content-Type': 'application/geo+json; charset=utf-8',
                    'X-NPF-Road-Part': part.name
                }
            })
        );

        if (statusMessage) {
            statusMessage.textContent = `Stockage offline ${index + 1} / ${normalizedParts.length}…`;
        }
        if (progressBar) {
            progressBar.style.width = `${80 + Math.round(((index + 1) / normalizedParts.length) * 18)}%`;
        }
    }

    const manifest = {
        version: 1,
        name: file.name || 'Calque routier',
        importedAt: Date.now(),
        parts: normalizedParts.map(part => ({
            key: part.key,
            name: part.name,
            bbox: part.bbox,
            featureCount: part.featureCount
        }))
    };
    saveRoadOverlayManifest(manifest);

    if (progressBar) progressBar.style.width = '100%';
    if (statusMessage) {
        const totalFeatures = manifest.parts.reduce((sum, part) => sum + part.featureCount, 0);
        statusMessage.textContent = `${totalFeatures.toLocaleString('fr-FR')} tronçons routiers installés.`;
    }

    showRoadOverlayLayer = true;
    localStorage.setItem(ROAD_OVERLAY_LAYER_KEY, 'true');
    await toggleRoadOverlayLayer(true, { silent: true, source: 'import' });
    npfCarteGpu.module?.routesChangees();
    preparerNpfIndexRoutes();
    refreshRoadOverlayInstalledStatus();

    window.setTimeout(() => {
        if (progressSection) progressSection.style.display = 'none';
    }, 1800);
}

async function deleteRoadOverlayData() {
    /* v17.95 — garde-fou : pérenne dans le même stockage : le calque routier est aussi le sien, rien n'est effacé. */
    if (await detecterNpfStockageCommunPerenne() && await npfCalqueRoutierExiste()) {
        alert(getNpfMessageCalqueRoutierCommun());
        return;
    }
    showRoadOverlayLayer = false;
    localStorage.setItem(ROAD_OVERLAY_LAYER_KEY, 'false');

    await clearRoadOverlayCacheAndManifest();
    npfCarteGpu.module?.routesChangees();
    refreshRoadOverlayButtonState();
    recordNpfStartupDiagnosticOverlaySnapshot('routes OFF · suppression');
}

function formatRoadOverlayImportedDate(timestamp) {
    if (!Number.isFinite(Number(timestamp)) || Number(timestamp) <= 0) return '';
    try {
        return new Date(Number(timestamp)).toLocaleString('fr-FR', {
            dateStyle: 'short',
            timeStyle: 'short'
        });
    } catch (_) {
        return '';
    }
}

function refreshRoadOverlayInstalledStatus() {
    const status = document.getElementById('road-overlay-installed-status');
    const deleteButton = document.getElementById('delete-road-overlay-button');
    if (!status) return;

    const manifest = getRoadOverlayManifest();
    const totalFeatures = manifest.parts.reduce(
        (sum, part) => sum + (Number(part.featureCount) || 0),
        0
    );

    if (!manifest.parts.length) {
        status.textContent = 'Aucun pack routier installé.';
        if (deleteButton) deleteButton.style.display = 'none';
        return;
    }

    const importedDate = formatRoadOverlayImportedDate(manifest.importedAt);
    status.textContent = `${manifest.name || 'Calque routier'} — ${manifest.parts.length} partie(s) — ${totalFeatures.toLocaleString('fr-FR')} tronçons${importedDate ? ` — ${importedDate}` : ''}.`;
    if (deleteButton) deleteButton.style.display = 'inline-flex';
}

function refreshRoadOverlayButtonState() {
    const button = document.getElementById('road-overlay-button');
    const status = document.getElementById('road-overlay-button-status');
    if (!button) return;

    const manifest = getRoadOverlayManifest();
    const hasData = manifest.parts.length > 0;

    button.classList.toggle('active', showRoadOverlayLayer && hasData);
    button.classList.toggle('loading', isRoadOverlayLoading);
    button.classList.toggle('missing-data', !hasData);
    /* v17.42 — fond hors ligne autre que NPF-Q400 : bouton grisé, appui sans effet. */
    const baseMapBlocked = !isNpfHeavyOverlayBaseMapAllowed();
    button.classList.toggle('base-map-unavailable', baseMapBlocked);
    button.disabled = isRoadOverlayLoading || baseMapBlocked;

    if (status) {
        status.textContent = hasData ? 'A/N/D/M/T' : '!';
    }

    button.title = isRoadOverlayLoading
        ? 'Chargement du calque routier…'
        : baseMapBlocked
            ? 'Routes — disponibles seulement sur le fond NPF-Q400'
        : (
            hasData
                ? 'Afficher/Masquer le calque routier A / N / D / M / T'
                : 'Aucun calque routier installé — ouvrir Gestion des Cartes'
        );
}

function buildRoadOverlaySpatialManifestRequest(partKey) {
    const safePartKey = encodeURIComponent(String(partKey || 'routes'));
    return new Request(
        `${ROAD_OVERLAY_SPATIAL_RESOURCE_PREFIX}${safePartKey}/manifest.json`
    );
}

function buildRoadOverlaySpatialCellRequest(partKey, tier, cellKey) {
    const safePartKey = encodeURIComponent(String(partKey || 'routes'));
    const safeCellKey = encodeURIComponent(String(cellKey || '0_0'));
    return new Request(
        `${ROAD_OVERLAY_SPATIAL_RESOURCE_PREFIX}${safePartKey}/t${Number(tier)}/${safeCellKey}.json`
    );
}

function getRoadOverlaySpatialCellCoord(value) {
    return Math.floor(Number(value) / ROAD_OVERLAY_SPATIAL_CELL_DEG);
}

function getRoadOverlaySpatialCellKey(x, y) {
    return `${Number(x)}_${Number(y)}`;
}

function getRoadOverlaySpatialCellRangeFromBbox(bbox) {
    if (!Array.isArray(bbox) || bbox.length !== 4) return null;
    const [minLon, minLat, maxLon, maxLat] = bbox.map(Number);
    if (![minLon, minLat, maxLon, maxLat].every(Number.isFinite)) return null;

    return {
        minX: getRoadOverlaySpatialCellCoord(minLon),
        maxX: getRoadOverlaySpatialCellCoord(maxLon),
        minY: getRoadOverlaySpatialCellCoord(minLat),
        maxY: getRoadOverlaySpatialCellCoord(maxLat)
    };
}


function getRoadOverlaySpatialTierBucket(state, tier) {
    return state?.buckets?.get?.(Number(tier)) || null;
}

async function yieldRoadOverlaySpatialBuildTurn() {
    if (typeof requestIdleCallback === 'function') {
        await new Promise(resolve => {
            requestIdleCallback(() => resolve(), { timeout: 80 });
        });
        return;
    }
    await new Promise(resolve => setTimeout(resolve, 0));
}

function cancelRoadOverlaySpatialBuilds(reason = '') {
    roadOverlaySpatialBuildStates.forEach(state => {
        if (!state) return;
        state.cancelled = true;
        state.cancelReason = String(reason || 'cancelled');
        state.rawGeojson = null;
        state.buckets = null;
        state.overflow = null;
    });
    roadOverlaySpatialBuildStates.clear();
}

function clearRoadOverlaySpatialRamCaches() {
    roadOverlaySpatialManifestRam.clear();
    roadOverlaySpatialCellRam.clear();
}

function addRoadOverlaySpatialEntry(bucketMap, cellKey, entry) {
    if (!bucketMap.has(cellKey)) bucketMap.set(cellKey, []);
    bucketMap.get(cellKey).push(entry);
}

async function buildRoadOverlaySpatialBuckets(part, rawGeojson, state) {
    const sourceFeatures = Array.isArray(rawGeojson?.features)
        ? rawGeojson.features
        : [];

    const bucketsByTier = new Map([
        [1, new Map()],
        [2, new Map()]
    ]);
    const overflowByTier = new Map([
        [1, []],
        [2, []]
    ]);

    for (let index = 0; index < sourceFeatures.length; index += 1) {
        if (state.cancelled) return null;

        const feature = sourceFeatures[index];
        const roadClass = String(feature?.properties?.roadClass || '').toUpperCase();
        const tiers = roadClass === 'A'
            ? [1, 2]
            : (
                roadClass === 'N'
                || roadClass === 'D'
                || roadClass === 'M'
                || roadClass === 'T'
                    ? [2]
                    : []
            );
        if (!tiers.length) continue;

        const bbox = getRoadOverlayFeatureBbox(feature);
        const range = getRoadOverlaySpatialCellRangeFromBbox(bbox);
        if (!range) continue;

        const cellCount = (
            (range.maxX - range.minX + 1)
            * (range.maxY - range.minY + 1)
        );
        const entry = [index, bbox, feature];

        for (const tier of tiers) {
            if (cellCount > ROAD_OVERLAY_SPATIAL_MAX_CELLS_PER_FEATURE) {
                overflowByTier.get(tier).push(entry);
                continue;
            }
            const tierBuckets = bucketsByTier.get(tier);
            for (let x = range.minX; x <= range.maxX; x += 1) {
                for (let y = range.minY; y <= range.maxY; y += 1) {
                    addRoadOverlaySpatialEntry(
                        tierBuckets,
                        getRoadOverlaySpatialCellKey(x, y),
                        entry
                    );
                }
            }
        }

        if (
            index > 0
            && index % ROAD_OVERLAY_SPATIAL_BUILD_YIELD_EVERY === 0
        ) {
            await yieldRoadOverlaySpatialBuildTurn();
        }
    }

    if (state.cancelled) return null;

    state.rawGeojson = null;
    state.buckets = bucketsByTier;
    state.overflow = overflowByTier;
    state.bucketReady = true;
    return state;
}

async function persistRoadOverlaySpatialBuckets(part, state) {
    if (state.cancelled || !state.bucketReady) return false;

    const cache = await caches.open(ROAD_OVERLAY_SPATIAL_CACHE_NAME);
    const startedAt = NPF_STARTUP_DIAGNOSTIC.now();
    const tiersManifest = {};

    for (const tier of [1, 2]) {
        if (state.cancelled) return false;

        const tierBuckets = getRoadOverlaySpatialTierBucket(state, tier) || new Map();
        const cellKeys = [...tierBuckets.keys()];
        const overflowEntries = state.overflow?.get?.(tier) || [];

        for (let index = 0; index < cellKeys.length; index += 1) {
            if (state.cancelled) return false;
            const cellKey = cellKeys[index];
            const entries = tierBuckets.get(cellKey) || [];
            await cache.put(
                buildRoadOverlaySpatialCellRequest(part.key, tier, cellKey),
                new Response(
                    JSON.stringify({
                        v: ROAD_OVERLAY_SPATIAL_INDEX_VERSION,
                        p: part.key,
                        t: tier,
                        c: cellKey,
                        e: entries
                    }),
                    { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
                )
            );

            if (index > 0 && index % 4 === 0) {
                await yieldRoadOverlaySpatialBuildTurn();
            }
        }

        if (overflowEntries.length) {
            await cache.put(
                buildRoadOverlaySpatialCellRequest(part.key, tier, '__overflow__'),
                new Response(
                    JSON.stringify({
                        v: ROAD_OVERLAY_SPATIAL_INDEX_VERSION,
                        p: part.key,
                        t: tier,
                        c: '__overflow__',
                        e: overflowEntries
                    }),
                    { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
                )
            );
        }

        tiersManifest[String(tier)] = {
            cells: cellKeys,
            overflow: overflowEntries.length > 0
        };
    }

    if (state.cancelled) return false;

    const spatialManifest = {
        v: ROAD_OVERLAY_SPATIAL_INDEX_VERSION,
        p: part.key,
        n: part.name,
        rawFeatureCount: Number(state.rawFeatureCount || 0),
        cellDeg: ROAD_OVERLAY_SPATIAL_CELL_DEG,
        tiers: tiersManifest
    };

    await cache.put(
        buildRoadOverlaySpatialManifestRequest(part.key),
        new Response(
            JSON.stringify(spatialManifest),
            { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
        )
    );

    roadOverlaySpatialManifestRam.set(part.key, spatialManifest);
    state.persisted = true;

    npfDiagSiaInteraction(
        'ROUTES INDEX',
        `partie=${part.name} · brut=${Number(state.rawFeatureCount || 0)} · cellules1=${tiersManifest['1']?.cells?.length || 0} · cellules2=${tiersManifest['2']?.cells?.length || 0}`,
        {
            totalMs: Math.round(NPF_STARTUP_DIAGNOSTIC.now() - startedAt),
            rawFeatures: Number(state.rawFeatureCount || 0),
            tier1Cells: tiersManifest['1']?.cells?.length || 0,
            tier2Cells: tiersManifest['2']?.cells?.length || 0
        }
    );

    return true;
}

function scheduleRoadOverlaySpatialIndexBuild(part, rawGeojson, rawFeatureCount) {
    const existing = roadOverlaySpatialBuildStates.get(part.key);
    if (existing) return existing;

    const state = {
        partKey: part.key,
        partName: part.name,
        rawGeojson,
        rawFeatureCount: Number(rawFeatureCount || 0),
        buckets: null,
        overflow: null,
        bucketReady: false,
        persisted: false,
        cancelled: false,
        cancelReason: '',
        promise: null
    };
    roadOverlaySpatialBuildStates.set(part.key, state);

    state.promise = (async () => {
        await yieldRoadOverlaySpatialBuildTurn();
        if (state.cancelled) return false;

        const built = await buildRoadOverlaySpatialBuckets(
            part,
            rawGeojson,
            state
        );
        if (!built || state.cancelled) return false;

        return persistRoadOverlaySpatialBuckets(part, state);
    })()
        .catch(error => {
            if (!state.cancelled) {
                console.warn(
                    'Index spatial Routes non créé:',
                    part.name,
                    error
                );
            }
            return false;
        })
        .finally(() => {
            state.rawGeojson = null;
            state.buckets = null;
            state.overflow = null;
            if (roadOverlaySpatialBuildStates.get(part.key) === state) {
                roadOverlaySpatialBuildStates.delete(part.key);
            }
        });

    return state;
}

async function loadRoadOverlaySpatialManifest(cache, part) {
    const cachedManifest = roadOverlaySpatialManifestRam.get(part.key);
    if (cachedManifest) return cachedManifest;

    try {
        const response = await cache.match(
            buildRoadOverlaySpatialManifestRequest(part.key)
        );
        if (!response || !response.ok) return null;

        const manifest = await response.json();
        if (
            Number(manifest?.v) !== ROAD_OVERLAY_SPATIAL_INDEX_VERSION
            || String(manifest?.p || '') !== String(part.key)
            || Number(manifest?.cellDeg) !== ROAD_OVERLAY_SPATIAL_CELL_DEG
        ) {
            return null;
        }

        roadOverlaySpatialManifestRam.set(part.key, manifest);
        return manifest;
    } catch (_) {
        return null;
    }
}

function calculateRoadOverlayFeatureBbox(feature) {
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;

    iterateRoadOverlayCoordinates(feature?.geometry, (lon, lat) => {
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
        minLon = Math.min(minLon, lon);
        minLat = Math.min(minLat, lat);
        maxLon = Math.max(maxLon, lon);
        maxLat = Math.max(maxLat, lat);
    });

    return [minLon, minLat, maxLon, maxLat].every(Number.isFinite)
        ? [minLon, minLat, maxLon, maxLat]
        : null;
}

function getRoadOverlayFeatureBbox(feature) {
    if (Array.isArray(feature?.__npfRoadBbox) && feature.__npfRoadBbox.length === 4) {
        return feature.__npfRoadBbox;
    }
    const bbox = calculateRoadOverlayFeatureBbox(feature);
    try {
        Object.defineProperty(feature, '__npfRoadBbox', {
            value: bbox,
            writable: true,
            configurable: true,
            enumerable: false
        });
    } catch (_) {
        try { feature.__npfRoadBbox = bbox; } catch (_) {}
    }
    return bbox;
}

function getLoadedRoadOverlayPartSignature(tier) {
    const keys = [];
    loadedRoadOverlayParts.forEach((record, key) => {
        if (record?.tier === tier) keys.push(String(key || ''));
    });
    keys.sort((left, right) => left.localeCompare(
        right,
        'fr',
        { numeric: true, sensitivity: 'base' }
    ));
    return `${Number(tier) || 0}|${keys.join('|')}`;
}

/*
 * v18.34 — index des routes par cases (0,15°) : la carte NG ne lit que les cases à l'écran (carte-gpu-routes.js). Il est fabriqué une fois,
 * après l'import ou le téléchargement du calque ; d'ici là elle lit le fichier complet de la partie.
 */
let npfIndexRoutesEnCours = false;
async function preparerNpfIndexRoutes() {
    if (npfIndexRoutesEnCours) return;
    npfIndexRoutesEnCours = true;
    let faits = 0;
    try {
        for (const part of getRoadOverlayManifest().parts) {
            const cases = await caches.open(ROAD_OVERLAY_SPATIAL_CACHE_NAME);
            if (await loadRoadOverlaySpatialManifest(cases, part)) continue;
            const reponse = await (await caches.open(ROAD_OVERLAY_CACHE_NAME)).match(buildRoadOverlayCacheRequest(part.key));
            if (!reponse || !reponse.ok) continue;
            const geojson = await reponse.json();
            if (await scheduleRoadOverlaySpatialIndexBuild(part, geojson, (geojson.features || []).length).promise) faits += 1;
        }
    } catch (error) {
        console.warn('Index des routes :', error);
    } finally {
        npfIndexRoutesEnCours = false;
    }
    if (faits) npfCarteGpu.module?.routesChangees();
}

async function toggleRoadOverlayLayer(forceState = null, options = {}) {
    /* v17.42 — appui sur le bouton sur un fond autre que NPF-Q400 : réglage inchangé. */
    if (forceState === null && !isNpfHeavyOverlayBaseMapAllowed()) {
        refreshRoadOverlayButtonState();
        return;
    }

    const shouldShow = forceState === null
        ? !showRoadOverlayLayer
        : Boolean(forceState);
    const manifest = getRoadOverlayManifest();

    if (shouldShow && !manifest.parts.length) {
        showRoadOverlayLayer = false;
        localStorage.setItem(ROAD_OVERLAY_LAYER_KEY, 'false');
        refreshRoadOverlayButtonState();
        recordNpfStartupDiagnosticOverlaySnapshot(`routes OFF · ${options.source || 'toggle'} · pack absent`);

        if (!options.silent) {
            const modal = document.getElementById('offline-map-modal');
            if (modal) {
                modal.style.display = 'flex';
                refreshRoadOverlayInstalledStatus();
            }
            alert('Aucun calque routier n’est installé. Importe le pack A / N / D / M / T dans Gestion des Cartes.');
        }
        return;
    }

    showRoadOverlayLayer = shouldShow;
    localStorage.setItem(ROAD_OVERLAY_LAYER_KEY, String(showRoadOverlayLayer));
    refreshRoadOverlayButtonState();

    relireNpfCarteGpuReglages();
    recordNpfStartupDiagnosticOverlaySnapshot(`routes ${showRoadOverlayLayer ? 'ON' : 'OFF'} · ${options.source || 'toggle'}`);
}

