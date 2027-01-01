
/* ==========================================================================
   v18.32 — CARTE GPU (essai), étape 7 : données SIA fabriquées par l'app
   Zones, voiles P / D, contours, bordures, noms, points VFR, icônes AER / VOL / PJE, terrains et pistes de la carte GPU viennent de sia.js et des
   fonctions de la carte actuelle elles-mêmes (couleurs, textes, exclusions) : plus aucun fichier préparé sur PC.
   - Partie SIA (zones, noms, points) : calculée UNE fois par révision de sia.js, par tranches de 10 ms (les règles sont ici, dans le fil principal ;
     l'écran n'est jamais figé), puis gardée dans une petite base de l'iPad et relue telle quelle. Refaite seulement si sia.js change, ou si
     les règles de dessin de l'app changent (empreinte de leur code).
   - Terrains de l'app, pistes, fréquences et styles : relus à chaque ouverture (quelques ms), donc toujours ceux de l'app.
   - v18.33 — JAMAIS pendant l'ouverture de l'app ni de la carte GPU : la carte GPU s'ouvre avec les données gardées ou, à défaut, sans zones ni points SIA et
     avec un message ; la fabrication commence ensuite, carte GPU affichée et app calme, s'arrête pendant les gestes, garde chaque morceau et reprend au
     dernier morceau gardé si elle est interrompue.
   - Jamais des zones d'une autre révision : échec = dernière version gardée de la MÊME révision, sinon pas de zones et un message.
   ========================================================================== */
const NPF_CARTE_GPU_SIA_BASE = 'npfQ400TestCarteGpuSiaV1';
const NPF_CARTE_GPU_SIA_FORMAT = 1;
const NPF_CARTE_GPU_SIA_TRANCHE_MS = 10;
const npfCarteGpuSia = { origine: 'aucune', creeLe: 0, dureeMs: 0, trancheMs: 0, lectureMs: 0, octets: 0, revision: '', erreur: '', urls: [], aFabriquer: false, enCours: false, lots: 0, repris: 0 };
const NPF_CARTE_GPU_SIA_LOT = 400;
const NPF_CARTE_GPU_SIA_APRES_LANCEMENT_MS = 20000;

function ouvrirNpfCarteGpuSiaBase() {
    return new Promise((resolve, reject) => {
        const d = indexedDB.open(NPF_CARTE_GPU_SIA_BASE, 1);
        d.onupgradeneeded = () => { d.result.createObjectStore('donnees'); };
        d.onsuccess = () => { d.result.onversionchange = () => d.result.close(); resolve(d.result); };
        d.onerror = () => reject(d.error || new Error('base indisponible'));
        d.onblocked = () => reject(new Error('base bloquée'));
    });
}
async function echangerNpfCarteGpuSia(valeur) {
    const base = await ouvrirNpfCarteGpuSiaBase();
    try {
        return await new Promise((resolve, reject) => {
            const t = base.transaction('donnees', valeur ? 'readwrite' : 'readonly'), m = t.objectStore('donnees');
            const r = valeur ? m.put(valeur, 'courante') : m.get('courante');
            t.oncomplete = () => resolve(valeur ? true : r.result || null);
            t.onabort = t.onerror = () => reject(t.error || r.error || new Error('échange impossible'));
        });
    } finally { base.close(); }
}
/* Morceaux déjà fabriqués : « progres » { revision, empreinte, phase, n, lots } et « lot-0 », « lot-1 »… ; faire(magasin) dans une seule écriture. */
async function ecrireNpfCarteGpuSiaLots(faire) {
    const base = await ouvrirNpfCarteGpuSiaBase();
    try {
        await new Promise((resolve, reject) => {
            const t = base.transaction('donnees', 'readwrite');
            t.oncomplete = () => resolve();
            t.onabort = t.onerror = () => reject(t.error || new Error('écriture impossible'));
            faire(t.objectStore('donnees'));
        });
    } finally { base.close(); }
}
const effacerNpfCarteGpuSiaLots = m => { m.delete('progres'); m.delete(IDBKeyRange.bound('lot-', 'lot-\uffff')); };
async function lireNpfCarteGpuSiaLots(revision, empreinte) {
    const base = await ouvrirNpfCarteGpuSiaBase();
    try {
        return await new Promise((resolve, reject) => {
            const t = base.transaction('donnees', 'readonly'), m = t.objectStore('donnees'), lots = [], p = m.get('progres');
            p.onsuccess = () => {
                const v = p.result;
                if (v && v.revision === revision && v.empreinte === empreinte) for (let i = 0; i < v.lots; i += 1) { const r = m.get('lot-' + i); r.onsuccess = () => { lots[i] = r.result; }; }
            };
            t.oncomplete = () => resolve(lots.length && lots.length === p.result.lots && lots.every(Boolean) ? { ...p.result, contenu: lots } : null);
            t.onabort = t.onerror = () => reject(t.error || new Error('lecture impossible'));
        });
    } finally { base.close(); }
}
/* App calme : carte GPU affichée, app à l'écran, démarrage fini, aucun geste récent. */
const isNpfCarteGpuSiaCalme = ms => npfCarteGpu.etat === 'active' && document.visibilityState !== 'hidden' && performance.now() > NPF_CARTE_GPU_SIA_APRES_LANCEMENT_MS
    && performance.now() - (npfCarteGpu.dernierGeste || -Infinity) > ms;
async function attendreNpfCarteGpuSiaCalme(ms) {
    while (!isNpfCarteGpuSiaCalme(ms)) {
        if (npfCarteGpu.etat !== 'active') throw new Error('interrompue (carte GPU quittée), reprise à la prochaine ouverture');
        await new Promise(r => setTimeout(r, 250));
    }
}
/* Code des règles de dessin : un changement dans l'app refait les données, même sans nouveau cycle. */
function empreinteNpfCarteGpuSia() {
    const texte = [NPF_CARTE_GPU_SIA_FORMAT, buildSiaTmaOperationalFamilySet, isSiaTechnicalTmaUnionParent, isSiaTechnicalSivParent, isSiaGenericTmaWithoutAltitude,
        siaCompactGeometryToGeoJson, getSiaAirspaceStyle, getSiaEffectiveFilterKey, getSiaAirspaceLowerLimitFeetForFilter, getSiaAirspaceBoundaryLabelText,
        getSiaAirspaceBoundaryFrequencyText, getSiaAirspaceBoundaryVerticalText, getSiaBoundaryLabelPriority, isSiaFlightInformationSector, getSiaTerrainMarkerStyle,
        getSiaPointMarkerStyle, getSiaVrpSymbolText, getSiaVrpAirportVisual, getSiaVrpVisualSize, fabriquerNpfCarteGpuSia,
        JSON.stringify([SIA_AIRSPACE_VEIL_OPACITY, SIA_DOTHER_ICONS, SIA_SIV_VOLUME_FREQUENCIES])].map(String).join('\n');
    let h = 5381;
    for (let i = 0; i < texte.length; i += 1) h = ((h * 33) ^ texte.charCodeAt(i)) >>> 0;
    return h.toString(16);
}
const arrondirNpfCarteGpuSia = v => Math.round(Number(v) * 1e5) / 1e5;

/* ---------- Partie SIA (une fois par révision) ---------- */
async function fabriquerNpfCarteGpuSia() {
    const revision = String(window.NPF_SIA_DATA_REVISION || ''), debut = performance.now();
    let tranche = debut, pire = 0, calcul = 0;
    const souffler = async () => {
        const t = performance.now() - tranche;
        if (t < NPF_CARTE_GPU_SIA_TRANCHE_MS) return;
        pire = Math.max(pire, t);
        calcul += t;
        await new Promise(r => setTimeout(r, 4));
        await attendreNpfCarteGpuSiaCalme(700);
        tranche = performance.now();
    };
    const dataset = await ensureSiaDatasetLoaded({ full: true, reason: 'carte-gpu-donnees-sia' });
    if (!revision || !dataset || !Array.isArray(dataset.airspaces) || !dataset.airspaces.length) throw new Error('données SIA de l’app absentes');
    if (dataset.meta?.npfDatasetRevision && 'sia-' + dataset.meta.npfDatasetRevision !== revision) throw new Error('données SIA de l’app d’une autre révision');
    tranche = performance.now();
    const familles = buildSiaTmaOperationalFamilySet(dataset), arrondir = arrondirNpfCarteGpuSia;
    const arrondirCoord = c => (Array.isArray(c) && typeof c[0] === 'number' ? [arrondir(c[0]), arrondir(c[1])] : c.map(arrondirCoord));
    /* Anneaux dans le sens des aiguilles d'une montre à l'écran (extérieur) : la bordure décalée tombe dans la zone, comme sur la carte actuelle. */
    const aire = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return s; };
    const orienter = (anneau, exterieur) => ((aire(anneau) > 0) === exterieur ? anneau.slice().reverse() : anneau);
    const orienterGeometrie = g => {
        if (g.type === 'Polygon') return { type: g.type, coordinates: g.coordinates.map((r, i) => orienter(r, i === 0)) };
        if (g.type === 'MultiPolygon') return { type: g.type, coordinates: g.coordinates.map(p => p.map((r, i) => orienter(r, i === 0))) };
        return g;
    };
    const exclue = item => isSiaTechnicalTmaUnionParent(item) || isSiaTechnicalSivParent(item, dataset) || isSiaGenericTmaWithoutAltitude(item, familles);
    /* Noms : ancrages le long de la limite extérieure (un, deux ou trois selon le tour de la zone), angle de la limite, côté intérieur. */
    const merc = ([lo, la]) => [lo * Math.PI / 180, Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, la)) * Math.PI / 360))];
    const ancres = (geom, p) => {
        let anneau = null;
        if (geom.type === 'Polygon') anneau = geom.coordinates[0];
        else if (geom.type === 'MultiPolygon') {
            let best = -1;
            geom.coordinates.forEach(poly => { const a = Math.abs(aire(poly[0])); if (a > best) { best = a; anneau = poly[0]; } });
        }
        if (!anneau || anneau.length < 3) return [];
        const pts = anneau.map(merc), cumul = [0];
        for (let i = 1; i < pts.length; i++) cumul.push(cumul[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        const total = cumul[cumul.length - 1];
        if (!(total > 0)) return [];
        const a = s0 => {
            const s = ((s0 % total) + total) % total;
            let i = 1;
            while (i < cumul.length - 1 && cumul[i] < s) i++;
            const t = (s - cumul[i - 1]) / Math.max(1e-12, cumul[i] - cumul[i - 1]);
            return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
        };
        const km = total * 6371 * Math.cos(Math.atan(Math.sinh(pts[0][1])));
        return (km < 80 ? [0.5] : km < 300 ? [0.25, 0.75] : [1 / 6, 0.5, 5 / 6]).map(f => {
            const s = f * total, d = total * 0.02, p0 = a(s - d), p1 = a(s + d), m = a(s);
            let angle = Math.atan2(-(p1[1] - p0[1]), p1[0] - p0[0]) * 180 / Math.PI, cote = 1;
            if (angle > 90) { angle -= 180; cote = -1; } else if (angle < -90) { angle += 180; cote = -1; }
            const q = { nom: 1, f: p.f, n1: p.n1, pr: p.pr, a: Math.round(angle * 10) / 10, sd: cote };
            ['n2', 'n3', 'siv', 'pp', 'lf'].forEach(k => { if (p[k] !== undefined) q[k] = p[k]; });
            return JSON.stringify({ type: 'Feature', properties: q, geometry: { type: 'Point', coordinates: [arrondir(m[0] * 180 / Math.PI), arrondir((2 * Math.atan(Math.exp(m[1])) - Math.PI / 2) * 180 / Math.PI)] } });
        });
    };

    /* Zones : mêmes exclusions que la carte actuelle (src/350) ; les filtres du pilote sont appliqués par la carte GPU. */
    const zones = [], noms = [], index = [], cles = new Set();
    let exclues = 0, icones = 0;
    const points = [], indexPoints = [];
    /* Reprise : morceaux gardés de la même révision et des mêmes règles. « jalon » range tout ce qui est fini avant l'élément n de la phase. */
    const empreinte = empreinteNpfCarteGpuSia(), phases = ['zones', 'terrains', 'points', 'icones'], tableaux = { zones, noms, index, points, indexPoints };
    const garde = await lireNpfCarteGpuSiaLots(revision, empreinte).catch(() => null);
    let lots = 0, faits = 0;
    const ranges = {};
    if (garde) {
        garde.contenu.forEach(l => Object.keys(tableaux).forEach(k => { for (const v of l[k]) tableaux[k].push(v); }));
        const d = garde.contenu[garde.contenu.length - 1];
        d.cles.forEach(c => cles.add(c));
        exclues = d.exclues;
        icones = d.icones;
        lots = garde.lots;
    } else await ecrireNpfCarteGpuSiaLots(effacerNpfCarteGpuSiaLots).catch(() => {});
    npfCarteGpuSia.repris = npfCarteGpuSia.lots = lots;
    Object.keys(tableaux).forEach(k => { ranges[k] = tableaux[k].length; });
    const depart = phase => (!garde ? 0 : phases.indexOf(phase) < phases.indexOf(garde.phase) ? Infinity : phase === garde.phase ? garde.n : 0);
    const jalon = async (phase, n) => {
        await souffler();
        if ((faits += 1) <= NPF_CARTE_GPU_SIA_LOT) return;
        faits = 1;
        const lot = { cles: [...cles], exclues, icones };
        Object.keys(tableaux).forEach(k => { lot[k] = tableaux[k].slice(ranges[k]); ranges[k] = tableaux[k].length; });
        const numero = lots;
        lots += 1;
        await ecrireNpfCarteGpuSiaLots(m => { m.put(lot, 'lot-' + numero); m.put({ revision, empreinte, phase, n, lots }, 'progres'); });
        npfCarteGpuSia.lots = lots;
        tranche = performance.now();
    };
    for (let n = depart('zones'); n < dataset.airspaces.length; n += 1) {
        const item = dataset.airspaces[n];
        await jalon('zones', n);
        const geometrie = item && item.g && !exclue(item) ? siaCompactGeometryToGeoJson(item.g) : null;
        if (!geometrie) { exclues += 1; continue; }
        const style = getSiaAirspaceStyle(item), type = String(item.t || ''), co = Number(item.co || 0) === 1;
        const f = getSiaEffectiveFilterKey(item), lf = getSiaAirspaceLowerLimitFeetForFilter(item);
        cles.add(f);
        const p = { i: zones.length, f, t: type, c: style.color, w: style.weight, o: style.opacity };
        const d = style.dashArray ? String(style.dashArray).trim().split(/[\s,]+/).map(Number).filter(Number.isFinite) : [];
        if (d.length) p.d = d.join(' ');
        if (type === 'P' || type === 'D') p.v = SIA_AIRSPACE_VEIL_OPACITY[type];
        if (Number.isFinite(lf)) p.lf = lf;
        if (co) p.co = 1;
        else {
            /* Bordure intérieure : toutes les zones sauf parcs et réserves (PRN). */
            if (!(type === 'D-OTHER' && String(item.l || '').toUpperCase() === 'PRN')) p.bd = 1;
            const n1 = getSiaAirspaceBoundaryLabelText(item);
            if (n1) {
                p.n1 = n1;
                const n2 = getSiaAirspaceBoundaryFrequencyText(item), n3 = getSiaAirspaceBoundaryVerticalText(item);
                if (n2) p.n2 = n2;
                if (n3) p.n3 = n3;
                p.pr = getSiaBoundaryLabelPriority(item);
                if (isSiaFlightInformationSector(item)) p.siv = 1;
                if (type === 'P') p.pp = 1;
            }
        }
        const orientee = orienterGeometrie(geometrie);
        zones.push(JSON.stringify({ type: 'Feature', properties: p, geometry: { type: geometrie.type, coordinates: arrondirCoord(orientee.coordinates) } }));
        if (p.n1) noms.push(...ancres(orientee, p));
        index.push([Array.isArray(item.b) ? item.b.map(arrondir) : null, f, Number.isFinite(lf) ? lf : null]);
    }

    /* Terrains SIA, points VFR et autres points, icônes AER / VOL / PJE. */
    const poser = (lon, lat, properties) => {
        const c = [arrondir(lon), arrondir(lat)];
        points.push(JSON.stringify({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: c } }));
        indexPoints.push([c[0], c[1], properties.g, properties.f]);
        cles.add(properties.f);
    };
    const valide = item => Number.isFinite(Number(item.x)) && Number.isFinite(Number(item.y));
    const terrains = dataset.terrain || [], autres = dataset.points || [];
    for (let n = depart('terrains'); n < terrains.length; n += 1) {
        const item = terrains[n];
        await jalon('terrains', n);
        if (!valide(item)) continue;
        const st = getSiaTerrainMarkerStyle(item);
        poser(item.y, item.x, { g: 'terrain', f: getSiaEffectiveFilterKey(item), r: st.radius, sc: st.color, sw: st.weight, fc: st.fillColor, fo: st.fillOpacity, e: item.c ? String(item.c) : '' });
    }
    for (let n = depart('points'); n < autres.length; n += 1) {
        const item = autres[n];
        await jalon('points', n);
        if (!valide(item)) continue;
        const f = getSiaEffectiveFilterKey(item);
        if (item.k === 'dpn:VRP') {
            const texte = getSiaVrpSymbolText(item), visuel = getSiaVrpAirportVisual(item);
            poser(item.y, item.x, { g: 'vrp', f, e: texte, ts: texte.length >= 5 ? 7 : texte.length === 4 ? 8 : texte.length === 3 ? 9 : 11, fc: visuel.background, tc: visuel.foreground, dia: getSiaVrpVisualSize(texte) });
            continue;
        }
        const st = getSiaPointMarkerStyle(item);
        poser(item.y, item.x, { g: 'point', f, r: st.radius, sc: st.color, sw: st.weight, fc: st.fillColor, fo: st.fillOpacity, e: item.k !== 'dpn:ADHP' ? String(item.d || item.c || '').trim() : '' });
    }
    for (let n = depart('icones'); n < dataset.airspaces.length; n += 1) {
        const item = dataset.airspaces[n];
        await jalon('icones', n);
        if (!item || item.t !== 'D-OTHER' || !Array.isArray(item.b) || !item.g || item.ad) continue;
        const local = String(item.l || '').toUpperCase();
        if (!SIA_DOTHER_ICONS[local] || exclue(item)) continue;
        const lat = (Number(item.b[1]) + Number(item.b[3])) / 2, lon = (Number(item.b[0]) + Number(item.b[2])) / 2;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const lf = getSiaAirspaceLowerLimitFeetForFilter(item), p = { g: 'icone', f: getSiaEffectiveFilterKey(item), ic: local };
        if (Number.isFinite(lf)) p.lf = lf;
        poser(lon, lat, p);
        icones += 1;
    }
    if (!zones.length || !points.length) throw new Error('aucune zone ou aucun point SIA');
    pire = Math.max(pire, performance.now() - tranche);
    calcul += performance.now() - tranche;
    return {
        format: NPF_CARTE_GPU_SIA_FORMAT, revision, empreinte, appv: String(window.APP_VERSION || ''), creeLe: Date.now(),
        dureeMs: Math.round(performance.now() - debut), calculMs: Math.round(calcul), trancheMs: Math.round(pire),
        comptes: { zones: zones.length, exclues, points: points.length - icones, icones, ancresNoms: noms.length }, cles: [...cles].filter(Boolean).sort(), index, indexPoints,
        zones: await new Blob([zones.concat(noms).join(',')]).arrayBuffer(), points: await new Blob([points.join(',')]).arrayBuffer()
    };
}

/* ---------- Terrains de l'app, pistes, styles et réglages (à chaque ouverture) ---------- */
function lireNpfCarteGpuTerrains() {
    const features = [], vus = new Set(), arrondir = arrondirNpfCarteGpuSia;
    let pistes = 0;
    const frequence = oaci => {
        const fr = getAirportOperationalFrequency(oaci);
        if (!fr) return [];
        return (Array.isArray(fr.groups) && fr.groups.length ? fr.groups : [fr]).map(g => (g.type ? g.type + ' ' : '') + g.value);
    };
    [[pelicanAirports, 'pelic'], [otherAirports, 'autre'], [additionalAerodromes, 'ajoute']].forEach(([liste, genre]) => (liste || []).forEach(airport => {
        const oaci = String(airport.oaci || '').trim().toUpperCase(), lat = Number(airport.lat), lon = Number(airport.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const p = { g: genre, oaci };
        if (genre !== 'pelic') p.rot = Math.round(getTerrainAirportIconSvgRotation(airport) * 10) / 10;
        if (/^[A-Z]{4}$/.test(oaci) && !vus.has(oaci)) {
            vus.add(oaci);
            const nom = String(airport.name || '').trim(), fq = frequence(oaci);
            p.nm = nom ? nom + ' (' + oaci + ')' : oaci;
            if (fq.length) p.fq = fq.join('\n');
        }
        features.push({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [arrondir(lon), arrondir(lat)] } });
    }));
    const terrains = features.length;
    [additionalAerodromeRunwaysByOaci, declaredPelicanRunwaysByOaci, otherAirportRunwaysByOaci].forEach(parOaci => parOaci.forEach(liste => liste.forEach(r => {
        const a = [arrondir(r.leLon), arrondir(r.leLat)], b = [arrondir(r.heLon), arrondir(r.heLat)];
        if (![...a, ...b].every(Number.isFinite)) return;
        features.push({ type: 'Feature', properties: { g: 'piste' }, geometry: { type: 'LineString', coordinates: [a, b] } });
        pistes += 1;
    })));
    return { features, terrains, pistes };
}
/* Styles réellement appliqués par style.css, lus sur des éléments témoins hors de l'écran. */
function lireNpfCarteGpuStylesSia() {
    const props = ['background-color', 'color', 'border-top-color', 'border-top-width', 'border-top-left-radius', 'font-size', 'font-weight', 'text-shadow'];
    const lire = (html, lectures) => {
        const boite = document.createElement('div'), out = {};
        boite.style.cssText = 'position:absolute;left:-5000px;top:-5000px;';
        boite.innerHTML = html;
        map.getPane('markerPane').appendChild(boite);
        try {
            Object.entries(lectures).forEach(([nom, selecteur]) => {
                const cs = getComputedStyle(boite.querySelector(selecteur));
                out[nom] = Object.fromEntries(props.map(pr => [pr, cs.getPropertyValue(pr)]));
            });
        } finally { boite.remove(); }
        return out;
    };
    const styles = {
        vrp: lire('<div class="sia-vrp-div-icon"><span class="sia-vrp-symbol" style="--sia-vrp-bg:#ff00ff;--sia-vrp-fg:#ffffff;width:24px;height:24px;font-size:9px">ABC</span></div>', { rond: '.sia-vrp-symbol' }),
        etiquettes: lire('<div class="leaflet-tooltip sia-point-label leaflet-tooltip-right">ABC</div><div class="leaflet-tooltip sia-point-label sia-terrain-label leaflet-tooltip-right">LFXX</div>', { point: '.sia-point-label:not(.sia-terrain-label)', terrain: '.sia-terrain-label' }),
        routes: lire('<span class="road-overlay-ref road-overlay-ref-a">A7</span><span class="road-overlay-ref road-overlay-ref-n">N7</span><span class="road-overlay-ref road-overlay-ref-d">D538</span>', { A: '.road-overlay-ref-a', N: '.road-overlay-ref-n', D: '.road-overlay-ref-d' }),
        terrainNom: lire('<span class="airport-operational-label"><span class="airport-operational-name">Valence (LFLU)</span><span class="airport-operational-frequency">TWR 120.000</span></span>', { boite: '.airport-operational-label', nom: '.airport-operational-name', frequence: '.airport-operational-frequency' }),
        zoneNoms: {}
    };
    [['loin', ''], ['pres', 'sia-zone-label-near'], ['sivLoin', 'sia-siv-label'], ['sivPres', 'sia-siv-label sia-zone-label-near']].forEach(([nom, classes]) => {
        styles.zoneNoms[nom] = lire(`<div class="sia-boundary-label-icon"><div class="sia-boundary-label-text ${classes}"><div class="sia-boundary-label-main">CTR X</div><div class="sia-boundary-label-frequency">APP 120.000</div><div class="sia-boundary-label-altitude">SFC – 2500 ft</div></div></div>`,
            { boite: '.sia-boundary-label-text', nom: '.sia-boundary-label-main', frequence: '.sia-boundary-label-frequency', altitude: '.sia-boundary-label-altitude' });
    });
    return styles;
}
const reglesNpfCarteGpuSia = () => ({
    contourZoomLeaflet: SIA_AIRSPACE_OUTLINE_MIN_ZOOM, voileEchelleMinNm: SIA_AIRSPACE_VEIL_MIN_SCALE_NM, decorationsEchelleMaxNm: SIA_DECORATION_LIGHTWEIGHT_SCALE_NM,
    pointsEchelleMaxNm: 5, iconesEchelleMaxNm: SIA_DOTHER_ICON_MAX_SCALE_NM, terrainsAjoutesZoomLeaflet: NPF_NON_PELIC_AIRPORT_MIN_ZOOM, pistesZoomLeaflet: NPF_RUNWAY_MIN_ZOOM,
    nomsTerrainsEchelleMaxNm: 2, fl115Pieds: SIA_HIDE_ABOVE_FL115_FEET, cleFl115: SIA_HIDE_ABOVE_FL115_PREF_KEY, cleFiltres: SIA_FILTER_PREFS_KEY,
    cleZonesVisibles: SIA_MAP_AIRSPACES_VISIBLE_PREF_KEY, cleVrpVisibles: SIA_MAP_VRP_VISIBLE_PREF_KEY, bordure: { decalagePx: 7, largeurPx: 12, opacite: 0.22 },
    iconeDisquePx: SIA_DOTHER_ICON_DISC_PX, iconeDessinPx: SIA_DOTHER_ICON_SIZE_PX
});

/* ---------- Pour la carte GPU ---------- */
const isNpfCarteGpuSiaValide = (r, revision) => !!r && !!revision && r.revision === revision && r.zones instanceof ArrayBuffer && r.zones.byteLength > 1000 && r.points instanceof ArrayBuffer && r.points.byteLength > 1000 && Array.isArray(r.index);
/* À l'ouverture : lecture seule. aFabriquer = données absentes, d'une autre révision ou faites avec d'anciennes règles de dessin. */
async function chercherNpfCarteGpuSia() {
    const S = npfCarteGpuSia, revision = String(window.NPF_SIA_DATA_REVISION || ''), t0 = performance.now();
    S.erreur = '';
    let garde = null;
    try { garde = await echangerNpfCarteGpuSia(null); } catch (e) { S.erreur = 'lecture : ' + (e && e.message || e); }
    S.lectureMs = Math.round(performance.now() - t0);
    if (!isNpfCarteGpuSiaValide(garde, revision)) garde = null;
    S.aFabriquer = !(garde && garde.format === NPF_CARTE_GPU_SIA_FORMAT && garde.empreinte === empreinteNpfCarteGpuSia());
    S.origine = garde ? 'gardées' : 'aucune';
    return garde;
}
/* { donnees, zones, points } (adresses de fichiers en mémoire). Sans données SIA gardées : terrains et pistes de l'app seulement, zones et points SIA à venir. */
async function fournirNpfCarteGpuSia() { return emballerNpfCarteGpuSia(await chercherNpfCarteGpuSia()); }
function emballerNpfCarteGpuSia(r) {
    const S = npfCarteGpuSia, anciennes = S.urls.splice(0);
    const t = lireNpfCarteGpuTerrains(), json = t.features.map(f => JSON.stringify(f)).join(','), adresse = parties => { const u = URL.createObjectURL(new Blob(parties, { type: 'application/json' })); S.urls.push(u); return u; };
    const v = r || { revision: String(window.NPF_SIA_DATA_REVISION || ''), creeLe: 0, appv: '', cles: [], index: [], indexPoints: [], comptes: { zones: 0, exclues: 0, points: 0, icones: 0, ancresNoms: 0 }, zones: new ArrayBuffer(0), points: new ArrayBuffer(0) };
    Object.assign(S, { revision: r ? r.revision : '', creeLe: v.creeLe, dureeMs: v.dureeMs, calculMs: v.calculMs, trancheMs: v.trancheMs, comptes: v.comptes, octets: v.zones.byteLength + v.points.byteLength + json.length });
    setTimeout(() => anciennes.forEach(u => URL.revokeObjectURL(u)), 10000);
    return {
        zones: adresse(['{"type":"FeatureCollection","features":[', v.zones, ']}']),
        points: adresse(['{"type":"FeatureCollection","features":[', v.points, v.points.byteLength && json ? ',' : '', json, ']}']),
        donnees: {
            sia: v.revision, creeLe: new Date(v.creeLe).toISOString(), appv: v.appv, cles: v.cles, index: v.index, comptes: { ...v.comptes, terrains: t.terrains, pistes: t.pistes }, regles: reglesNpfCarteGpuSia(), styles: lireNpfCarteGpuStylesSia(),
            indexPoints: v.indexPoints.concat(t.features.slice(0, t.terrains).map(f => [...f.geometry.coordinates, f.properties.g, f.properties.oaci])), icones: { ...SIA_DOTHER_ICONS }, iconesRetournees: { ...SIA_DOTHER_ICONS_FLIPPED }
        }
    };
}
/* Après l'ouverture, carte GPU affichée : fabrication par morceaux, puis zones et points posés sur la carte. */
async function preparerNpfCarteGpuSia() {
    const S = npfCarteGpuSia, avecZones = S.origine === 'gardées';
    if (S.enCours) return;
    S.enCours = true;
    if (!avecZones) afficherNpfCarteGpuMessage('Zones et points SIA PAS ENCORE AFFICHÉS sur la carte GPU : préparation en cours (une seule fois par cycle AIRAC). La carte actuelle les affiche.', { dureeMs: 0 });
    try {
        await attendreNpfCarteGpuSiaCalme(1500);
        const r = await fabriquerNpfCarteGpuSia();
        try {
            await echangerNpfCarteGpuSia(r);
            await ecrireNpfCarteGpuSiaLots(effacerNpfCarteGpuSiaLots);
        } catch (e) { S.erreur = 'enregistrement : ' + (e && e.message || e); }
        S.aFabriquer = false;
        S.origine = 'fabriquées par l’app' + (S.repris ? ' (reprise au morceau ' + S.repris + ')' : '');
        await attendreNpfCarteGpuSiaCalme(700);
        npfCarteGpu.module.remplacerSia(emballerNpfCarteGpuSia(r));
        if (!avecZones) afficherNpfCarteGpuMessage('Zones et points SIA affichés sur la carte GPU.', { dureeMs: 4000 });
    } catch (e) {
        S.erreur = 'fabrication : ' + (e && e.message || e);
        if (npfCarteGpu.etat === 'active') {
            console.error('Données SIA de la carte GPU :', e);
            if (!avecZones) afficherNpfCarteGpuMessage('Zones et points SIA NON AFFICHÉS sur la carte GPU (préparation impossible). La carte actuelle les affiche.', { dureeMs: 0 });
        }
    } finally {
        S.enCours = false;
        /* Carte GPU quittée puis rouverte pendant la préparation : reprise. */
        if (S.aFabriquer && npfCarteGpu.etat === 'active' && /interrompue/.test(S.erreur)) setTimeout(preparerNpfCarteGpuSia, 1000);
    }
}
function libererNpfCarteGpuSia() { npfCarteGpuSia.urls.splice(0).forEach(u => URL.revokeObjectURL(u)); }
function texteNpfCarteGpuSia() {
    const S = npfCarteGpuSia, mo = o => (o / 1048576).toFixed(1).replace('.', ',') + ' Mo';
    return 'Zones et points SIA de la carte GPU : révision ' + (S.revision || 'aucune') + ' | origine : ' + S.origine + (S.enCours ? ' | préparation en cours, ' + S.lots + ' morceau(x) gardé(s)' : S.aFabriquer ? ' | à préparer' : '') + (S.creeLe ? ' | fabriquées le ' + new Date(S.creeLe).toLocaleString('fr-FR') + ' en ' + S.dureeMs + ' ms (calcul ' + S.calculMs + ' ms, écran jamais retenu plus de ' + S.trancheMs + ' ms)' : '')
        + ' | lecture ' + S.lectureMs + ' ms | mémoire ' + mo(S.octets) + (S.comptes ? ' | ' + S.comptes.zones + ' zones, ' + S.comptes.ancresNoms + ' noms, ' + S.comptes.points + ' points, ' + S.comptes.icones + ' icônes' : '') + (S.erreur ? ' | ⚠ ' + S.erreur : '');
}
