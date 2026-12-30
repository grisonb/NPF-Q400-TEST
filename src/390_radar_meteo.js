/*
 * v18.12 — CALQUE RADAR (lame d'eau Météo-France), seulement avec du réseau. Décisions de Bastien (26/11/2026) :
 *  - images fabriquées sur le VPS (npf-meteo-radar 1.0.0, toutes les 5 min, API Météo-France « DonneesPubliquesRadar »,
 *    Licence Ouverte : mention « Météo-France ») et publiées sous https://vps-3c305ff2.vps.ovh.net/meteo-radar/ ; aucune clé
 *    ni calcul dans l'app : une image PNG transparente par pas de 5 min (Web Mercator, métropole + Corse) et index.json ;
 *  - légende en mm/h (couleurs proches de Windy, faibles intensités transparentes), « Météo-France » et heure UTC de l'image,
 *    en vert jusqu'à 15 min, en rouge au-delà ; image de plus de 30 min : plus rien affiché (aussi sans réseau) ;
 *  - ANIMATION des 12 dernières images (1 h) : lecture / pause ; images préparées (décodées) avant la lecture, une seule image
 *    sur la carte (changement d'adresse), mise en pause pendant les gestes, reprise après ; libérées quand le calque est éteint ;
 *  - au-dessus des HT et des Routes, sous les noms des communes, les zones SIA, les zones de toucher et les symboles (niveau 418,
 *    le doigt le traverse) ; bouton ON / OFF dans le panneau « Calques aéronautiques » ; ÉTEINT au lancement ;
 *  - actualisation toutes les 5 min quand le calque est allumé (en ligne, premier plan), jamais pendant un geste.
 * Le service worker laisse déjà passer le VPS en direct (isNpfMapServerRequest) : rien n'est copié dans ses caches.
 *
 * v18.18 — la légende devient le bloc « Radar » de la barre météo compacte (src/420) : nom, heure de l'image (vert / rouge,
 * mêmes règles), bouton ▶ de l'animation, échelle fine ; détail (mm/h, heure, source) sur appui. Échec de l'appel au VPS :
 * « Serveur météo injoignable » (délai dépassé ou pas de réponse) ou « Pas de donnée » (le serveur répond sans donnée
 * valable), en français ; nouvel essai 30 s / 60 s / 2 min ; heure et raison du dernier échec dans le DIAG.
 */
const NPF_RADAR_BASE_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-radar/';
const NPF_RADAR_REFRESH_MS = 5 * 60 * 1000;
const NPF_RADAR_MIN_INTERVAL_MS = 60 * 1000;
const NPF_RADAR_TIMEOUT_MS = 20000;
const NPF_RADAR_MAX_AGE_MIN = 30;       // au-delà : rien affiché
const NPF_RADAR_FRESH_MIN = 15;         // heure en vert jusqu'à 15 min, rouge au-delà
const NPF_RADAR_FRAME_MS = 600;         // animation : une image toutes les 0,6 s…
const NPF_RADAR_LAST_HOLD_MS = 1800;    // …et la plus récente tenue 1,8 s

const npfRadar = {
    installed: false,
    visible: false,
    index: null,            // index.json du VPS (dernier valable)
    frames: [],             // [{ heure: Date, url }]
    overlay: null,
    showing: -1,            // image affichée (indice dans frames)
    playing: false,
    pausedByGesture: false,
    timer: null,
    decoded: new Map(),     // url -> Image décodée (seulement pendant l'animation)
    inFlight: null,
    lastRequestAt: 0,
    lastAttemptAt: null,
    lastResult: '',
    lastError: '',
    failures: 0,
    downloads: 0,
    moving: false,
    pendingApply: false,
    decodeMs: 0,
    injoignable: false,     // v18.18 : dernier appel sans réponse (délai dépassé, pas de réponse du serveur)
    dernierEchecA: null,
    dernierEchecRaison: '',
    echecsSuite: 0,
    essaiTimer: null,
    essaiPrevuA: null,
    essais: 0
};

function npfRadarHhMmZ(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '--:--Z';
    return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}Z`;
}

function npfRadarAgeMin(date) {
    return (Date.now() - date.getTime()) / 60000;
}

/* Dernière image utilisable (30 min au plus), ou -1. */
function npfRadarLatestUsable() {
    const i = npfRadar.frames.length - 1;
    if (i < 0) return -1;
    return npfRadarAgeMin(npfRadar.frames[i].heure) <= NPF_RADAR_MAX_AGE_MIN ? i : -1;
}

function npfRadarEnsurePane() {
    if (!map || !map.createPane) return false;
    if (!map.getPane('npfRadarPane')) {
        const pane = map.createPane('npfRadarPane');
        pane.style.zIndex = '418';
        pane.style.pointerEvents = 'none';
    }
    return true;
}

function npfRadarBounds() {
    const e = npfRadar.index && npfRadar.index.emprise;
    return e ? L.latLngBounds([[Number(e.sud), Number(e.ouest)], [Number(e.nord), Number(e.est)]]) : null;
}

/* Affiche l'image d'indice i (jamais pendant un geste : reporté à la fin). */
function npfRadarShow(i) {
    if (npfRadar.moving) { npfRadar.pendingApply = true; return; }
    const frame = npfRadar.frames[i];
    const bounds = npfRadarBounds();
    if (!npfRadar.visible || !frame || !bounds || !npfRadarEnsurePane()) { npfRadarRemoveOverlay(); return; }
    if (!npfRadar.overlay) {
        npfRadar.overlay = L.imageOverlay(frame.url, bounds, { pane: 'npfRadarPane', interactive: false, className: 'npf-radar-image', opacity: 1 });
        npfRadar.overlay.addTo(map);
    } else if (npfRadar.showing !== i) {
        npfRadar.overlay.setUrl(frame.url);
        npfRadar.overlay.setBounds(bounds);
    }
    npfRadar.showing = i;
    npfRadarUpdateLegend();
}

function npfRadarRemoveOverlay() {
    if (npfRadar.overlay) { try { map.removeLayer(npfRadar.overlay); } catch (_) {} }
    npfRadar.overlay = null;
    npfRadar.showing = -1;
}

/* État courant : image la plus récente (hors animation), ou rien si trop vieille. */
function npfRadarApply() {
    npfRadar.pendingApply = false;
    if (!npfRadar.visible) { npfRadarStop(); npfRadarRemoveOverlay(); npfRadarUpdateLegend(); npfRadarUpdateButton(); return; }
    const latest = npfRadarLatestUsable();
    if (latest < 0 || npfCarteGpuActive) { npfRadarStop(); npfRadarRemoveOverlay(); }     // v18.26 : dessin en pause sous la carte GPU
    else if (!npfRadar.playing) npfRadarShow(latest);
    npfRadarUpdateLegend();
    npfRadarUpdateButton();
}

/* ---------- Animation ---------- */
async function npfRadarPrepareFrames() {
    const t0 = performance.now();
    const urls = npfRadar.frames.map(f => f.url);
    Array.from(npfRadar.decoded.keys()).forEach(u => { if (!urls.includes(u)) npfRadar.decoded.delete(u); });
    await Promise.all(urls.map(async url => {
        if (npfRadar.decoded.has(url)) return;
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        try { await img.decode(); npfRadar.decoded.set(url, img); } catch (_) {}
    }));
    npfRadar.decodeMs = Math.round(performance.now() - t0);
}

function npfRadarTick() {
    npfRadar.timer = null;
    if (!npfRadar.playing || !npfRadar.visible) return;
    if (npfRadar.moving) { npfRadar.pausedByGesture = true; return; }
    const n = npfRadar.frames.length;
    if (!n || npfRadarLatestUsable() < 0) { npfRadarStop(); npfRadarApply(); return; }
    const next = npfRadar.showing < 0 || npfRadar.showing >= n - 1 ? 0 : npfRadar.showing + 1;
    npfRadarShow(next);
    npfRadar.timer = setTimeout(npfRadarTick, next === n - 1 ? NPF_RADAR_LAST_HOLD_MS : NPF_RADAR_FRAME_MS);
}

async function npfRadarPlay() {
    if (npfRadar.playing || !npfRadar.visible || npfRadar.frames.length < 2 || npfRadarLatestUsable() < 0) return;
    npfRadar.playing = true;
    npfRadarUpdateLegend();
    await npfRadarPrepareFrames();
    if (!npfRadar.playing) return;
    npfRadarTick();
}

function npfRadarStop() {
    npfRadar.playing = false;
    npfRadar.pausedByGesture = false;
    if (npfRadar.timer) { clearTimeout(npfRadar.timer); npfRadar.timer = null; }
}

function npfRadarTogglePlay() {
    if (npfRadar.playing) {
        npfRadarStop();
        const latest = npfRadarLatestUsable();
        if (latest >= 0) npfRadarShow(latest);
        npfRadar.decoded.clear();        // images de l'animation libérées
        npfRadarUpdateLegend();
    } else {
        npfRadarPlay();
    }
}

/* ---------- Bloc « Radar » de la barre météo (src/420) ---------- */
function npfRadarUpdateLegend() {
    if (typeof npfMeteoBarreMaj === 'function') npfMeteoBarreMaj();
}

function npfRadarBlocEtat() {
    const frame = npfRadar.showing >= 0 ? npfRadar.frames[npfRadar.showing] : null;
    const derniere = npfRadar.frames[npfRadar.frames.length - 1];
    const leg = npfRadar.index && Array.isArray(npfRadar.index.legende) ? npfRadar.index.legende : [];
    const echelle = leg.map(l => ({ couleur: l.couleur, libelle: String(Number(l.mmh)) }));
    let etatHeure = 'vieux';
    if (frame) {
        const age = npfRadarAgeMin(derniere.heure);
        etatHeure = npfRadar.playing && npfRadar.showing !== npfRadar.frames.length - 1 ? 'anime' : (age <= NPF_RADAR_FRESH_MIN ? 'ok' : 'vieux');
    }
    let message = '', messageClasse = '';
    if (npfRadar.injoignable) { message = 'Serveur météo injoignable'; messageClasse = 'erreur'; }
    else if (!frame) {
        message = npfRadar.frames.length ? 'Pas de donnée' : (npfRadar.inFlight ? 'Chargement…' : 'Pas de donnée');
        messageClasse = npfRadar.inFlight && !npfRadar.frames.length ? '' : 'erreur';
    }
    let detailMessage = '';
    if (npfRadar.injoignable) detailMessage = `Serveur météo injoignable à ${npfMeteoHhMmSs(npfRadar.dernierEchecA)} : ${frame ? 'dernière image gardée' : 'aucune image'}`;
    else if (!frame && npfRadar.frames.length) detailMessage = `Pas d'image de moins de ${NPF_RADAR_MAX_AGE_MIN} min : rien affiché`;
    else if (npfRadar.lastResult === 'ERREUR') detailMessage = `${frame ? 'Dernière image gardée' : 'Radar indisponible'} (${npfRadar.lastError})`;
    const lignes = [];
    if (frame) lignes.push({ texte: `Image ${npfRadarHhMmZ(frame.heure)}${npfRadar.playing ? ' (animation, 1 h)' : ''} · dernière ${npfRadarHhMmZ(derniere.heure)} (il y a ${Math.round(npfRadarAgeMin(derniere.heure))} min)`, classe: etatHeure === 'vieux' ? 'vieux' : 'ok' });
    else lignes.push({ texte: 'Aucune image affichée' });
    lignes.push({ texte: `Heure en vert jusqu'à ${NPF_RADAR_FRESH_MIN} min, en rouge au-delà ; rien au-delà de ${NPF_RADAR_MAX_AGE_MIN} min` });
    return {
        visible: npfRadar.visible, nom: 'Radar', heure: frame ? npfRadarHhMmZ(frame.heure) : '--:--Z', etatHeure,
        lecture: npfRadar.playing, lecturePossible: npfRadar.frames.length >= 2 && npfRadarLatestUsable() >= 0,
        echelle, message, messageClasse, injoignable: npfRadar.injoignable,
        detail: { titre: 'Radar pluie', unite: 'mm/h', lignes, message: detailMessage, source: 'Météo-France (radar, lame d\'eau)' }
    };
}

/* ---------- Bouton du panneau « Calques aéronautiques » ---------- */
function npfRadarUpdateButton() {
    const button = document.getElementById('sia-filter-radar');
    if (!button) return;
    button.classList.toggle('active', npfRadar.visible);
    button.setAttribute('aria-pressed', npfRadar.visible ? 'true' : 'false');
    const titre = button.querySelector('.sia-filter-radar-titre');
    const heure = button.querySelector('.sia-filter-radar-heure');
    const latest = npfRadarLatestUsable();
    const t1 = `RADAR ${npfRadar.visible ? 'ON' : 'OFF'}`;
    const t2 = !npfRadar.visible ? 'Météo-France'
        : (npfRadar.injoignable ? 'Serveur météo injoignable'
            : (latest >= 0 ? `image ${npfRadarHhMmZ(npfRadar.frames[latest].heure)}` : (npfRadar.inFlight ? 'chargement…' : 'pas de donnée')));
    if (titre && titre.textContent !== t1) titre.textContent = t1;
    if (heure && heure.textContent !== t2) heure.textContent = t2;
    button.classList.toggle('radar-sans-image', npfRadar.visible && (latest < 0 || npfRadar.injoignable));
}

function npfRadarToggle() {
    npfRadar.visible = !npfRadar.visible;
    if (npfRadar.visible) {
        npfRadarApply();
        npfRadarRefresh('allumage');
    } else {
        npfRadarStop();
        npfRadarRemoveOverlay();
        npfRadar.decoded.clear();
        npfMeteoAnnulerEssai(npfRadar);
        npfRadarApply();
    }
}

/* ---------- Téléchargement de index.json ---------- */
function npfRadarRefresh(reason, force) {
    if (npfRadar.inFlight) return npfRadar.inFlight;
    const now = Date.now();
    if (!force && now - npfRadar.lastRequestAt < NPF_RADAR_MIN_INTERVAL_MS) return Promise.resolve(false);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { npfRadarApply(); return Promise.resolve(false); }
    npfRadar.lastRequestAt = now;
    npfRadar.lastAttemptAt = new Date(now);
    npfRadar.inFlight = npfRadarRequest(reason).then(ok => {
        /* v18.18 : après un échec, nouvel essai 30 s / 60 s / 2 min (src/420). */
        if (ok) npfMeteoNoterSucces(npfRadar); else npfMeteoPlanifierEssai(npfRadar, () => npfRadarRefresh('nouvel essai après échec', true));
        return ok;
    }).finally(() => { npfRadar.inFlight = null; npfRadarApply(); });
    npfRadarUpdateButton();
    return npfRadar.inFlight;
}

async function npfRadarRequest() {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), NPF_RADAR_TIMEOUT_MS) : null;
    try {
        const response = await fetch(`${NPF_RADAR_BASE_URL}index.json?t=${Date.now()}`, {
            method: 'GET', cache: 'no-store', credentials: 'omit', signal: controller ? controller.signal : undefined
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        let data;
        try { data = await response.json(); } catch (_) { throw new Error('réponse non JSON'); }
        if (!data || data.version !== 1 || !Array.isArray(data.images) || !data.emprise) throw new Error('index.json non reconnu');
        const frames = data.images.map(i => ({ heure: new Date(i.heure), url: NPF_RADAR_BASE_URL + String(i.fichier || '').replace(/^\/+/, '') }))
            .filter(f => !Number.isNaN(f.heure.getTime()) && /^images\/radar-[0-9TZ]+\.png$/.test(f.url.slice(NPF_RADAR_BASE_URL.length)))
            .sort((a, b) => a.heure - b.heure);
        if (!frames.length) throw new Error('aucune image');
        npfRadar.index = data;
        const changed = frames.map(f => f.url).join('|') !== npfRadar.frames.map(f => f.url).join('|');
        npfRadar.frames = frames;
        if (changed) { npfRadar.showing = Math.min(npfRadar.showing, frames.length - 1); if (npfRadar.playing) npfRadarPrepareFrames(); }
        npfRadar.downloads += 1;
        npfRadar.lastResult = 'OK';
        npfRadar.lastError = '';
        npfRadar.injoignable = false;
        return true;
    } catch (error) {
        npfRadar.failures += 1;
        npfRadar.lastResult = 'ERREUR';
        npfRadar.lastError = npfMeteoNoterEchec(npfRadar, error);   // v18.18 : en français, injoignable ou non
        return false;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/* ---------- Installation ---------- */
function installNpfRadar() {
    if (npfRadar.installed) return true;
    if (typeof map === 'undefined' || !map || !window.L || !map.on) return false;
    npfRadar.installed = true;
    npfRadar.visible = false;     // éteint au lancement
    document.addEventListener('click', event => {
        const target = event.target && event.target.closest ? event.target.closest('#sia-filter-radar') : null;
        if (!target) return;
        event.preventDefault();
        npfRadarToggle();
    });
    map.on('movestart zoomstart', () => { npfRadar.moving = true; });
    map.on('moveend zoomend', () => {
        npfRadar.moving = false;
        setTimeout(() => {
            if (npfRadar.moving) return;
            if (npfRadar.pendingApply) npfRadarApply();
            if (npfRadar.playing && npfRadar.pausedByGesture && !npfRadar.timer) { npfRadar.pausedByGesture = false; npfRadarTick(); }
        }, 400);
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) { if (npfRadar.playing) { npfRadarStop(); npfRadarApply(); } return; }
        if (npfRadar.visible) { npfRadarApply(); npfRadarRefresh('retour au premier plan'); }
    });
    setInterval(() => {
        if (!npfRadar.visible || document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
        if (npfRadar.moving) return;
        npfRadarRefresh('actualisation 5 min');
    }, NPF_RADAR_REFRESH_MS);
    setInterval(() => { if (npfRadar.visible) npfRadarApply(); }, 60000);   // âge de l'image (vert / rouge / plus rien)
    return true;
}

(function startNpfRadarWhenMapReady() {
    let attempts = 0;
    const attempt = () => {
        attempts += 1;
        let ok = false;
        try { ok = installNpfRadar(); } catch (_) { ok = false; }
        if (!ok && attempts < 240) setTimeout(attempt, 500);
    };
    setTimeout(attempt, 800);
})();

function getNpfRadarDiagLine() {
    const latest = npfRadar.frames[npfRadar.frames.length - 1];
    return 'RADAR (v18.18) : ' + (npfRadar.visible ? 'ON' : 'OFF')
        + ' | dernière image ' + (latest ? npfRadarHhMmZ(latest.heure) + ' (' + Math.round(npfRadarAgeMin(latest.heure)) + ' min)' : '—')
        + ' | images ' + npfRadar.frames.length + (npfRadarLatestUsable() < 0 && npfRadar.frames.length ? ' (trop vieilles : rien affiché)' : '')
        + ' | animation ' + (npfRadar.playing ? 'en lecture' : 'arrêtée') + ', préparée en ' + npfRadar.decodeMs + ' ms (' + npfRadar.decoded.size + ' en mémoire)'
        + ' | téléchargements ' + npfRadar.downloads + ' | échecs ' + npfRadar.failures
        + (npfRadar.injoignable ? ' | SERVEUR MÉTÉO INJOIGNABLE' : '') + npfMeteoDiagEchec(npfRadar);
}

function getNpfRadarEtat() {
    return {
        visible: npfRadar.visible, images: npfRadar.frames.length, affichee: npfRadar.showing,
        heureAffichee: npfRadar.frames[npfRadar.showing] ? npfRadar.frames[npfRadar.showing].heure.toISOString() : null,
        utilisable: npfRadarLatestUsable(), lecture: npfRadar.playing, decodees: npfRadar.decoded.size, decodeMs: npfRadar.decodeMs,
        downloads: npfRadar.downloads, failures: npfRadar.failures, lastError: npfRadar.lastError, overlay: !!npfRadar.overlay,
        injoignable: npfRadar.injoignable, echecsSuite: npfRadar.echecsSuite, essaiPrevu: !!npfRadar.essaiTimer, essais: npfRadar.essais,
        dernierEchec: npfRadar.dernierEchecA ? npfRadar.dernierEchecA.toISOString() : null, dernierEchecRaison: npfRadar.dernierEchecRaison,
        diag: getNpfRadarDiagLine()
    };
}
