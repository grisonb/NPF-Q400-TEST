/*
 * v18.14 — CALQUE FOUDRE (éclairs du satellite MTG d'EUMETSAT), seulement avec du réseau. Décisions de Bastien (30/11/2026) :
 *  - source : Lightning Imager de MTG (EUMETSAT, produit LI-2-LFL, précision 5 à 10 km acceptée) ; l'espace pro Météo-France
 *    n'est PAS utilisé ; fichier léger fabriqué par le VPS (npf-meteo-foudre 1.0.0, chaque minute) et publié sous
 *    https://vps-3c305ff2.vps.ovh.net/meteo-foudre/foudre.json ; aucune clé ni calcul lourd dans l'app ;
 *  - éclairs des 30 dernières minutes, couleur selon l'âge (récent = vif), légende, mention « EUMETSAT » obligatoire (licence
 *    CC BY 4.0), heure de la dernière donnée en vert jusqu'à 15 min, en rouge au-delà ; plus rien au-delà de 30 min (aussi
 *    sans réseau) ;
 *  - au-dessus du radar (418), sous les noms des communes (420), les zones SIA, les zones de toucher et les symboles : niveau
 *    419, le doigt le traverse ; bouton ON / OFF dans le panneau « Calques aéronautiques », sur la ligne du RADAR et du RTBA ;
 *    ÉTEINT au lancement ;
 *  - aucun calcul pendant les gestes : les points (cercles d'un moteur canvas Leaflet dédié) ne sont créés ni recolorés pendant
 *    un geste (reporté à la fin) ; actualisation toutes les 2 min quand le calque est allumé (en ligne, premier plan).
 * Le service worker laisse déjà passer le VPS en direct (isNpfMapServerRequest) : rien n'est copié dans ses caches.
 */
const NPF_FOUDRE_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-foudre/foudre.json';
const NPF_FOUDRE_REFRESH_MS = 2 * 60 * 1000;
const NPF_FOUDRE_MIN_INTERVAL_MS = 45 * 1000;
const NPF_FOUDRE_TIMEOUT_MS = 20000;
const NPF_FOUDRE_MAX_AGE_MIN = 30;       // éclairs plus vieux : jamais affichés
const NPF_FOUDRE_FRESH_MIN = 15;         // heure de la dernière donnée en vert jusqu'à 15 min, rouge au-delà
const NPF_FOUDRE_MAX_POINTS = 4000;      // au-delà : les plus récents seulement (mémoire et fluidité de l'iPad)
/* Classes d'âge (minutes) : récent = vif et plus gros. */
const NPF_FOUDRE_CLASSES = [
    { max: 5, couleur: '#fff200', rayon: 6, libelle: '0-5' },
    { max: 10, couleur: '#ffa000', rayon: 5, libelle: '5-10' },
    { max: 20, couleur: '#ff4a00', rayon: 4.5, libelle: '10-20' },
    { max: 30, couleur: '#b3123e', rayon: 4, libelle: '20-30' }
];

const npfFoudre = {
    installed: false,
    visible: false,
    data: null,             // dernier foudre.json valable
    eclairs: [],            // [{ lat, lon, t (ms), classe, marker }]
    derniere: null,         // Date : fin de la dernière tranche reçue
    renderer: null,
    group: null,
    inFlight: null,
    lastRequestAt: 0,
    lastResult: '',
    lastError: '',
    failures: 0,
    downloads: 0,
    moving: false,
    pendingApply: false,
    applyMs: 0,
    affiches: 0
};

function npfFoudreHhMmZ(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '--:--Z';
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}Z`;
}

function npfFoudreAgeMin(date) {
    return (Date.now() - date.getTime()) / 60000;
}

function npfFoudreClasse(ageMin) {
    for (let i = 0; i < NPF_FOUDRE_CLASSES.length; i += 1) if (ageMin <= NPF_FOUDRE_CLASSES[i].max) return i;
    return -1;
}

function npfFoudreEnsureLayer() {
    if (!map || !map.createPane) return false;
    if (!map.getPane('npfFoudrePane')) {
        const pane = map.createPane('npfFoudrePane');
        pane.style.zIndex = '419';
        pane.style.pointerEvents = 'none';
    }
    if (!npfFoudre.renderer) npfFoudre.renderer = L.canvas({ pane: 'npfFoudrePane', padding: 0.3 });
    if (!npfFoudre.group) npfFoudre.group = L.layerGroup();
    if (!map.hasLayer(npfFoudre.group)) npfFoudre.group.addTo(map);
    return true;
}

function npfFoudreRemoveAll() {
    npfFoudre.eclairs.forEach(e => { e.marker = null; });
    if (npfFoudre.group) { try { npfFoudre.group.clearLayers(); map.removeLayer(npfFoudre.group); } catch (_) {} }
    /* Calque éteint : le canvas dédié est retiré aussi (plus aucun dessin après les gestes). */
    if (npfFoudre.renderer) { try { map.removeLayer(npfFoudre.renderer); } catch (_) {} npfFoudre.renderer = null; }
    npfFoudre.affiches = 0;
}

function npfFoudreStyle(classe) {
    const c = NPF_FOUDRE_CLASSES[classe];
    return { radius: c.rayon, color: '#1b1200', weight: 1.2, opacity: 0.9, fillColor: c.couleur, fillOpacity: 0.95 };
}

/* Applique l'état courant : éclairs de moins de 30 min, couleur selon l'âge. Jamais pendant un geste (reporté à la fin). */
function npfFoudreApply() {
    if (npfFoudre.moving) { npfFoudre.pendingApply = true; return; }
    npfFoudre.pendingApply = false;
    if (!npfFoudre.visible) { npfFoudreRemoveAll(); npfFoudreUpdateLegend(); npfFoudreUpdateButton(); return; }
    const t0 = performance.now();
    const now = Date.now();
    const garder = [];
    npfFoudre.eclairs.forEach(e => {
        const classe = npfFoudreClasse((now - e.t) / 60000);
        if (classe < 0) { if (e.marker && npfFoudre.group) npfFoudre.group.removeLayer(e.marker); e.marker = null; return; }
        garder.push(e);
        if (e.marker && e.classe !== classe) e.marker.setStyle(npfFoudreStyle(classe));
        e.classe = classe;
    });
    npfFoudre.eclairs = garder;
    if (npfFoudreEnsureLayer()) {
        /* Les plus anciens d'abord : les récents (vifs) sont dessinés par-dessus. */
        garder.forEach(e => {
            if (e.marker) return;
            e.marker = L.circleMarker([e.lat, e.lon], { ...npfFoudreStyle(e.classe), renderer: npfFoudre.renderer, interactive: false, bubblingMouseEvents: false });
            npfFoudre.group.addLayer(e.marker);
        });
    }
    npfFoudre.affiches = garder.length;
    npfFoudre.applyMs = Math.round(performance.now() - t0);
    npfFoudreUpdateLegend();
    npfFoudreUpdateButton();
}

/* Nouveau fichier : la liste des éclairs est remplacée (les points déjà dessinés et toujours présents sont gardés). */
function npfFoudreSetData(data) {
    const t0s = Number(data.t0);
    const anciens = new Map();
    npfFoudre.eclairs.forEach(e => { if (e.marker) anciens.set(e.lat + ',' + e.lon + ',' + e.t, e.marker); });
    const liste = (Array.isArray(data.eclairs) ? data.eclairs : [])
        .map(x => ({ lat: Number(x[0]), lon: Number(x[1]), t: (t0s - Number(x[2])) * 1000 }))
        .filter(e => Number.isFinite(e.lat) && Number.isFinite(e.lon) && Number.isFinite(e.t) && Math.abs(e.lat) <= 90 && Math.abs(e.lon) <= 180)
        .sort((a, b) => a.t - b.t)
        .slice(-NPF_FOUDRE_MAX_POINTS);
    liste.forEach(e => { const k = e.lat + ',' + e.lon + ',' + e.t; e.classe = -1; e.marker = anciens.get(k) || null; anciens.delete(k); });
    if (npfFoudre.group) anciens.forEach(m => { try { npfFoudre.group.removeLayer(m); } catch (_) {} });
    npfFoudre.eclairs = liste;
    npfFoudre.data = data;
    const d = data.derniereDonnee ? new Date(data.derniereDonnee) : null;
    npfFoudre.derniere = d && !Number.isNaN(d.getTime()) ? d : null;
}

/* ---------- Légende (âge, EUMETSAT, heure) ---------- */
function npfFoudreEnsureLegend() {
    let el = document.getElementById('npf-foudre-legende');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'npf-foudre-legende';
    el.className = 'npf-foudre-legende';
    el.hidden = true;
    el.innerHTML = `
        <div class="npf-foudre-legende-haut">
            <span class="npf-foudre-legende-titre">Foudre 30 min</span>
            <span id="npf-foudre-heure" class="npf-foudre-heure">--:--Z</span>
        </div>
        <div class="npf-foudre-echelle">${NPF_FOUDRE_CLASSES.map(c => `<span class="npf-foudre-case"><i style="background:${c.couleur}"></i>${c.libelle}</span>`).join('')}<span class="npf-foudre-min">min</span></div>
        <div class="npf-foudre-legende-bas"><span id="npf-foudre-nombre">—</span><span>EUMETSAT (MTG)</span></div>
        <div id="npf-foudre-message" class="npf-foudre-message"></div>`;
    document.body.appendChild(el);
    return el;
}

function npfFoudreUpdateLegend() {
    const el = npfFoudreEnsureLegend();
    el.hidden = !npfFoudre.visible;
    if (!npfFoudre.visible) return;
    /* Radar allumé : la légende foudre se place juste au-dessus de la sienne. */
    const radar = document.getElementById('npf-radar-legende');
    const hautRadar = radar && !radar.hidden ? radar.offsetHeight + 8 : 0;
    el.style.bottom = `calc(env(safe-area-inset-bottom, 0px) + ${80 + hautRadar}px)`;
    const heure = el.querySelector('#npf-foudre-heure');
    const message = el.querySelector('#npf-foudre-message');
    const nombre = el.querySelector('#npf-foudre-nombre');
    const d = npfFoudre.derniere;
    if (d) {
        const age = npfFoudreAgeMin(d);
        heure.textContent = npfFoudreHhMmZ(d);
        heure.classList.toggle('npf-foudre-heure-ok', age <= NPF_FOUDRE_FRESH_MIN);
        heure.classList.toggle('npf-foudre-heure-vieille', age > NPF_FOUDRE_FRESH_MIN);
    } else {
        heure.textContent = '--:--Z';
        heure.classList.remove('npf-foudre-heure-ok');
        heure.classList.add('npf-foudre-heure-vieille');
    }
    nombre.textContent = `${npfFoudre.affiches} éclair${npfFoudre.affiches > 1 ? 's' : ''}`;
    let texte = '';
    if (!npfFoudre.data) texte = npfFoudre.inFlight ? 'Chargement…' : `Foudre indisponible${npfFoudre.lastError ? ' (' + npfFoudre.lastError + ')' : ''}`;
    else if (d && npfFoudreAgeMin(d) > NPF_FOUDRE_MAX_AGE_MIN) texte = `Pas de donnée de moins de ${NPF_FOUDRE_MAX_AGE_MIN} min : rien affiché`;
    else if (npfFoudre.lastResult === 'ERREUR') texte = `Dernières données gardées (${npfFoudre.lastError})`;
    else if (!npfFoudre.affiches) texte = 'Aucun éclair en 30 min';
    if (message.textContent !== texte) message.textContent = texte;
}

/* ---------- Bouton du panneau « Calques aéronautiques » ---------- */
function npfFoudreUpdateButton() {
    const button = document.getElementById('sia-filter-foudre');
    if (!button) return;
    button.classList.toggle('active', npfFoudre.visible);
    button.setAttribute('aria-pressed', npfFoudre.visible ? 'true' : 'false');
    const titre = button.querySelector('.sia-filter-foudre-titre');
    const heure = button.querySelector('.sia-filter-foudre-heure');
    const d = npfFoudre.derniere;
    const utilisable = !!d && npfFoudreAgeMin(d) <= NPF_FOUDRE_MAX_AGE_MIN;
    const t1 = `FOUDRE ${npfFoudre.visible ? 'ON' : 'OFF'}`;
    const t2 = utilisable ? `données ${npfFoudreHhMmZ(d)}` : (npfFoudre.visible ? (npfFoudre.inFlight ? 'chargement…' : 'pas de donnée') : 'EUMETSAT');
    if (titre && titre.textContent !== t1) titre.textContent = t1;
    if (heure && heure.textContent !== t2) heure.textContent = t2;
    button.classList.toggle('foudre-sans-donnee', npfFoudre.visible && !utilisable);
}

function npfFoudreToggle() {
    npfFoudre.visible = !npfFoudre.visible;
    npfFoudreApply();
    if (npfFoudre.visible) npfFoudreRefresh('allumage');
}

/* ---------- Téléchargement de foudre.json ---------- */
function npfFoudreRefresh(reason) {
    if (npfFoudre.inFlight) return npfFoudre.inFlight;
    const now = Date.now();
    if (now - npfFoudre.lastRequestAt < NPF_FOUDRE_MIN_INTERVAL_MS) return Promise.resolve(false);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { npfFoudreApply(); return Promise.resolve(false); }
    npfFoudre.lastRequestAt = now;
    npfFoudre.inFlight = npfFoudreRequest(reason).finally(() => { npfFoudre.inFlight = null; npfFoudreApply(); });
    npfFoudreUpdateButton();
    return npfFoudre.inFlight;
}

async function npfFoudreRequest() {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), NPF_FOUDRE_TIMEOUT_MS) : null;
    try {
        const response = await fetch(`${NPF_FOUDRE_URL}?t=${Date.now()}`, {
            method: 'GET', cache: 'no-store', credentials: 'omit', signal: controller ? controller.signal : undefined
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        let data;
        try { data = await response.json(); } catch (_) { throw new Error('réponse non JSON'); }
        if (!data || data.version !== 1 || data.type !== 'foudre' || !Array.isArray(data.eclairs) || !Number.isFinite(Number(data.t0))) throw new Error('foudre.json non reconnu');
        npfFoudreSetData(data);
        npfFoudre.downloads += 1;
        npfFoudre.lastResult = 'OK';
        npfFoudre.lastError = '';
        return true;
    } catch (error) {
        npfFoudre.failures += 1;
        npfFoudre.lastResult = 'ERREUR';
        npfFoudre.lastError = error && error.name === 'AbortError' ? 'délai dépassé'
            : (error && error.name === 'TypeError' ? 'réseau indisponible' : (error && error.message || String(error)));
        return false;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/* ---------- Installation ---------- */
function installNpfFoudre() {
    if (npfFoudre.installed) return true;
    if (typeof map === 'undefined' || !map || !window.L || !map.on) return false;
    npfFoudre.installed = true;
    npfFoudre.visible = false;     // éteint au lancement
    document.addEventListener('click', event => {
        const cible = event.target && event.target.closest ? event.target : null;
        if (!cible) return;
        if (cible.closest('#sia-filter-foudre')) { event.preventDefault(); npfFoudreToggle(); return; }
        /* Radar allumé ou éteint : la légende foudre se replace (après la mise à jour du radar). */
        if (cible.closest('#sia-filter-radar') && npfFoudre.visible) setTimeout(npfFoudreUpdateLegend, 0);
    });
    map.on('movestart zoomstart', () => { npfFoudre.moving = true; });
    map.on('moveend zoomend', () => {
        npfFoudre.moving = false;
        setTimeout(() => { if (!npfFoudre.moving && npfFoudre.pendingApply) npfFoudreApply(); }, 400);
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        if (npfFoudre.visible) { npfFoudreApply(); npfFoudreRefresh('retour au premier plan'); }
    });
    setInterval(() => {
        if (!npfFoudre.visible || document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
        if (npfFoudre.moving) return;
        npfFoudreRefresh('actualisation 2 min');
    }, NPF_FOUDRE_REFRESH_MS);
    setInterval(() => { if (npfFoudre.visible) npfFoudreApply(); }, 60000);   // âge des éclairs (couleurs, plus de 30 min retirés)
    return true;
}

(function startNpfFoudreWhenMapReady() {
    let attempts = 0;
    const attempt = () => {
        attempts += 1;
        let ok = false;
        try { ok = installNpfFoudre(); } catch (_) { ok = false; }
        if (!ok && attempts < 240) setTimeout(attempt, 500);
    };
    setTimeout(attempt, 900);
})();

function getNpfFoudreDiagLine() {
    const d = npfFoudre.derniere;
    return 'FOUDRE (v18.14) : ' + (npfFoudre.visible ? 'ON' : 'OFF')
        + ' | dernière donnée ' + (d ? npfFoudreHhMmZ(d) + ' (' + Math.round(npfFoudreAgeMin(d)) + ' min)' : '—')
        + ' | éclairs affichés ' + npfFoudre.affiches + ' / reçus ' + (npfFoudre.data ? npfFoudre.data.nombre : 0)
        + ' | mise à jour ' + npfFoudre.applyMs + ' ms'
        + ' | téléchargements ' + npfFoudre.downloads + ' | échecs ' + npfFoudre.failures + (npfFoudre.lastError ? ' (dernier : ' + npfFoudre.lastError + ')' : '');
}

function getNpfFoudreEtat() {
    const parClasse = [0, 0, 0, 0];
    npfFoudre.eclairs.forEach(e => { if (e.classe >= 0) parClasse[e.classe] += 1; });
    return {
        visible: npfFoudre.visible, affiches: npfFoudre.affiches, recus: npfFoudre.data ? npfFoudre.data.nombre : 0, parClasse,
        marqueurs: npfFoudre.group ? npfFoudre.group.getLayers().length : 0, surCarte: !!(npfFoudre.group && map.hasLayer(npfFoudre.group)),
        derniere: npfFoudre.derniere ? npfFoudre.derniere.toISOString() : null, applyMs: npfFoudre.applyMs,
        downloads: npfFoudre.downloads, failures: npfFoudre.failures, lastError: npfFoudre.lastError, diag: getNpfFoudreDiagLine()
    };
}
