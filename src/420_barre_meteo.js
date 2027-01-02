/*
 * v18.18 — BARRE MÉTÉO COMPACTE (option A de Bastien, 04/12/2026) : remplace les trois légendes VENT, FOUDRE et RADAR (qui
 * prenaient environ un tiers de l'écran une fois empilées).
 *  - UNE seule barre fine en bas de la carte, centrée, avec un bloc par calque ALLUMÉ (rien si aucun calque n'est allumé),
 *    dans l'ordre Vent, Foudre, Radar. Chaque bloc : le nom (« Vent 10 m » avec le niveau choisi, « Foudre », « Radar »),
 *    l'heure (vert à jour, rouge trop vieille : mêmes règles qu'avant), le nombre d'éclairs pour la foudre, le bouton ▶ de
 *    l'animation pour le radar, et dessous une petite échelle de couleurs fine (ou le message : « Serveur météo
 *    injoignable », « Pas de donnée », « Aucun éclair en 30 min »…).
 *  - Un appui sur un bloc ouvre au-dessus de la barre une petite carte de détail (valeurs de l'échelle avec unités, heures,
 *    réseau AROME, source) ; un second appui, ou un appui sur la carte, la referme ; un seul détail ouvert à la fois.
 *  - Placement CALCULÉ (pas pendant les gestes) : la barre se pose juste au-dessus de la rangée du bas (échelle NM, DIAG,
 *    bouton d'enregistrement, poignée, bandeau « Survolée »), entre les boutons des colonnes qui sont à sa hauteur ; si la
 *    place manque, les blocs se rétrécissent (jamais de chevauchement). Recalculé à l'allumage d'un calque, au changement
 *    d'orientation ou de taille, et toutes les 10 s (barre visible, carte immobile).
 *  - Échecs des appels au VPS (suite de l'enquête du 04/12) : délai dépassé ou pas de réponse = « Serveur météo
 *    injoignable » (bouton et bloc) ; le serveur répond sans donnée valable = « Pas de donnée » ; plus aucun message en
 *    anglais (Safari : « Load failed ») ; nouvel essai automatique 30 s, puis 60 s, puis 2 min après des échecs de suite
 *    (ensuite le rythme normal du calque : jamais de boucle) ; heure et raison du dernier échec dans le DIAG.
 *
 * v18.20 — bloc Vent : bouton ▶ / ❚❚ de l'animation du vent (src/440), comme celui du radar ; heure de prévision en violet
 * (« 15Z +3 h ») ; détail du Vent : CURSEUR d'heure (maintenant -> +24 h) dans une partie de la carte de détail qui n'est
 * jamais reconstruite (le curseur reste sous le doigt pendant les mises à jour).
 *
 * v18.21 — bloc Vent : bouton PENDULE (icône dessinée, à droite de ▶ / ❚❚, même taille). Un appui affiche SEULEMENT la barre
 * de temps (le curseur maintenant -> +24 h) juste au-dessus de la barre météo, sans ouvrir le détail ; un 2e appui la cache.
 * Marche avec ou sans animation ; placement calculé comme la barre (jamais sur les boutons du bas ni sur l'échelle NM) ; le
 * détail, s'il est ouvert en même temps, se pose au-dessus. Calque Vent éteint : barre de temps cachée. Garde GPS : comme
 * le curseur du détail (remis à maintenant, bloqué).
 */
const NPF_METEO_TEMPS_MAX_PX = 420;            // v18.21 : largeur maximale de la barre de temps
const NPF_METEO_PENDULE_SVG = '<svg class="npf-pendule-icone" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">'
    + '<circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.8"/>'
    + '<path d="M8 4.4V8l2.7 1.7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NPF_METEO_ESSAIS_S = [30, 60, 120];      // nouvel essai après 1, 2, 3 échecs de suite (puis rythme normal du calque)
const NPF_METEO_MARGE_PX = 8;                  // écart minimal avec les boutons voisins
const NPF_METEO_BARRE_MAX_PX = 760;

const npfMeteoBarre = {
    installed: false,
    ouvert: '',            // calque dont le détail est ouvert ('nuages' | 'vent' | 'foudre' | 'radar' | '')
    place: null,           // dernier placement calculé { bas, gauche, droite }
    placements: 0,
    majs: 0,
    moving: false,         // carte en mouvement : mise à jour reportée à la fin du geste
    majEnAttente: false,
    placeEnAttente: false,
    majsReportees: 0,
    temps: false,          // v18.21 : barre de temps (bouton pendule) affichée
    tempsPlacements: 0
};

/* ---------- Échecs : classement et texte en français ---------- */
/* Délai dépassé ou pas de réponse du serveur (Safari : TypeError « Load failed ») = serveur injoignable. Le serveur a répondu
 * (HTTP 404, fichier non reconnu…) = pas injoignable : « Pas de donnée », raison en français. */
function npfMeteoClasserEchec(error) {
    if (error && error.name === 'AbortError') return { injoignable: true, raison: 'délai dépassé' };
    if (error && error.name === 'TypeError') return { injoignable: true, raison: 'pas de réponse du serveur' };
    const m = error && error.message ? String(error.message) : '';
    if (/^HTTP \d+$/.test(m)) return { injoignable: false, raison: 'réponse ' + m };
    return { injoignable: false, raison: m || 'erreur inconnue' };
}

/* Note l'échec dans l'état du calque (o = npfRadar, npfFoudre ou npfVent) et renvoie le texte court (lastError). */
function npfMeteoNoterEchec(o, error) {
    const c = npfMeteoClasserEchec(error);
    o.injoignable = c.injoignable;
    o.dernierEchecA = new Date();
    o.dernierEchecRaison = (c.injoignable ? 'Serveur météo injoignable (' + c.raison + ')' : c.raison);
    o.echecsSuite = (o.echecsSuite || 0) + 1;
    return o.dernierEchecRaison;
}

function npfMeteoNoterSucces(o) {
    o.injoignable = false;
    o.echecsSuite = 0;
    if (o.essaiTimer) { clearTimeout(o.essaiTimer); o.essaiTimer = null; }
    o.essaiPrevuA = null;
}

/* Après un échec : nouvel essai 30 s, 60 s puis 2 min plus tard (calque allumé, en ligne, premier plan, carte immobile ;
 * sinon remis au même délai). Au-delà de 3 échecs de suite : seulement le rythme normal du calque. */
function npfMeteoPlanifierEssai(o, relancer) {
    if (o.essaiTimer) { clearTimeout(o.essaiTimer); o.essaiTimer = null; }
    o.essaiPrevuA = null;
    const n = o.echecsSuite || 0;
    if (!o.visible || n < 1 || n > NPF_METEO_ESSAIS_S.length) return;
    const delai = NPF_METEO_ESSAIS_S[n - 1] * 1000;
    const tirer = () => {
        o.essaiTimer = null;
        if (!o.visible) { o.essaiPrevuA = null; return; }
        if (document.hidden || o.moving || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
            o.essaiTimer = setTimeout(tirer, delai); o.essaiPrevuA = new Date(Date.now() + delai); return;
        }
        o.essaiPrevuA = null;
        o.essais = (o.essais || 0) + 1;
        relancer();
    };
    o.essaiTimer = setTimeout(tirer, delai);
    o.essaiPrevuA = new Date(Date.now() + delai);
}

function npfMeteoAnnulerEssai(o) {
    if (o.essaiTimer) { clearTimeout(o.essaiTimer); o.essaiTimer = null; }
    o.essaiPrevuA = null;
    o.echecsSuite = 0;
    o.injoignable = false;
}

function npfMeteoHhMmSs(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
    return date.toTimeString().slice(0, 8);
}

/* Fin de ligne DIAG commune : dernier échec (heure de l'iPad et raison), échecs de suite, nouvel essai prévu. */
function npfMeteoDiagEchec(o) {
    return ' | dernier échec ' + (o.dernierEchecA ? npfMeteoHhMmSs(o.dernierEchecA) + ' (heure iPad) : ' + o.dernierEchecRaison : 'aucun')
        + (o.echecsSuite ? ' | échecs de suite ' + o.echecsSuite : '')
        + (o.essaiPrevuA ? ' | nouvel essai à ' + npfMeteoHhMmSs(o.essaiPrevuA) : '')
        + (o.essais ? ' | nouveaux essais faits ' + o.essais : '');
}

function npfMeteoEchapper(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/* ---------- Barre et carte de détail ---------- */
function npfMeteoBarreEnsure() {
    let barre = document.getElementById('npf-meteo-barre');
    if (barre) return barre;
    barre = document.createElement('div');
    barre.id = 'npf-meteo-barre';
    barre.className = 'npf-meteo-barre';
    barre.hidden = true;
    /* v18.19 : bloc Nuages en premier (couche la plus basse). */
    barre.innerHTML = ['nuages', 'vent', 'foudre', 'radar'].map(c => `
        <div class="npf-meteo-bloc" id="npf-meteo-bloc-${c}" data-calque="${c}" role="button" tabindex="0" aria-expanded="false" hidden>
            <div class="npf-meteo-bloc-ligne">
                <span class="npf-meteo-bloc-nom"></span>
                <span class="npf-meteo-bloc-heure" id="npf-${c}-heure">--:--Z</span>
                ${c === 'foudre' ? '<span class="npf-meteo-bloc-compte" id="npf-foudre-nombre"></span>' : ''}
                ${c === 'radar' ? '<button type="button" id="npf-radar-lecture" class="npf-radar-lecture" aria-label="Lecture de l\'animation">▶</button>' : ''}
                ${c === 'vent' ? '<button type="button" id="npf-vent-anim" class="npf-radar-lecture npf-vent-anim" aria-label="Animation du vent">▶</button>' : ''}
                ${c === 'vent' ? `<button type="button" id="npf-vent-temps" class="npf-radar-lecture npf-vent-temps" aria-label="Afficher la barre de temps du vent" aria-pressed="false">${NPF_METEO_PENDULE_SVG}</button>` : ''}
            </div>
            <div class="npf-meteo-bloc-echelle"></div>
            <div class="npf-meteo-bloc-message" id="npf-${c}-message"></div>
        </div>`).join('');
    document.body.appendChild(barre);
    const detail = document.createElement('div');
    detail.id = 'npf-meteo-detail';
    detail.className = 'npf-meteo-detail';
    detail.hidden = true;
    document.body.appendChild(detail);
    /* v18.21 : barre de temps du vent (bouton pendule). */
    const temps = document.createElement('div');
    temps.id = 'npf-meteo-temps';
    temps.className = 'npf-meteo-temps';
    temps.hidden = true;
    temps.innerHTML = '<div class="npf-meteo-detail-controle npf-meteo-temps-controle" hidden></div>';
    document.body.appendChild(temps);
    return barre;
}

/* État de chaque calque, fourni par son propre fichier (src/390, 400, 410). */
function npfMeteoEtats() {
    const e = {};
    try { if (typeof npfNuagesBlocEtat === 'function') e.nuages = npfNuagesBlocEtat(); } catch (_) {}   // v18.19 (src/430)
    try { if (typeof npfVentBlocEtat === 'function') e.vent = npfVentBlocEtat(); } catch (_) {}
    try { if (typeof npfFoudreBlocEtat === 'function') e.foudre = npfFoudreBlocEtat(); } catch (_) {}
    try { if (typeof npfRadarBlocEtat === 'function') e.radar = npfRadarBlocEtat(); } catch (_) {}
    return e;
}

function npfMeteoTexte(el, t) { if (el && el.textContent !== t) el.textContent = t; }

function npfMeteoEchelleHtml(echelle) {
    return (echelle || []).map(c => `<i style="background:${String(c.couleur).replace(/[^#0-9a-fA-F]/g, '')}"></i>`).join('');
}

/* v18.22 : dégradé continu (voile de l'animation du vent) : [{ kt, couleur }] -> linear-gradient (couleurs et positions
 * nettoyées : chiffres hexadécimaux et nombres seulement). */
function npfMeteoDegradeCss(degrade) {
    const d = degrade || [];
    const max = d.length ? Number(d[d.length - 1].kt) || 1 : 1;
    return 'linear-gradient(90deg, ' + d.map(c => `${String(c.couleur).replace(/[^#0-9a-fA-F]/g, '')} ${Math.round((Number(c.kt) || 0) / max * 1000) / 10}%`).join(', ') + ')';
}

/* Mise à jour de la barre (texte et classes seulement ; appelée par les calques, jamais à chaque image d'un geste). */
function npfMeteoBarreMaj() {
    if (npfMeteoBarre.moving) { if (!npfMeteoBarre.majEnAttente) npfMeteoBarre.majsReportees += 1; npfMeteoBarre.majEnAttente = true; return; }
    npfMeteoBarre.majEnAttente = false;
    const barre = npfMeteoBarreEnsure();
    npfMeteoBarre.majs += 1;
    const etats = npfMeteoEtats();
    let visibles = 0;
    ['nuages', 'vent', 'foudre', 'radar'].forEach(c => {
        const bloc = barre.querySelector(`#npf-meteo-bloc-${c}`);
        const e = etats[c];
        const montrer = !!(e && e.visible);
        if (bloc.hidden === montrer) bloc.hidden = !montrer;
        if (!montrer) { if (npfMeteoBarre.ouvert === c) npfMeteoFermerDetail(); if (c === 'vent' && npfMeteoBarre.temps) npfMeteoTempsCacher(); return; }
        visibles += 1;
        npfMeteoTexte(bloc.querySelector('.npf-meteo-bloc-nom'), e.nom);
        const h = bloc.querySelector('.npf-meteo-bloc-heure');
        npfMeteoTexte(h, e.heure);
        h.classList.toggle('npf-meteo-ok', e.etatHeure === 'ok');
        h.classList.toggle('npf-meteo-vieux', e.etatHeure === 'vieux');
        h.classList.toggle('npf-meteo-anime', e.etatHeure === 'anime');
        h.classList.toggle('npf-meteo-prevision', e.etatHeure === 'prevision');   // v18.20
        if (c === 'foudre') npfMeteoTexte(bloc.querySelector('#npf-foudre-nombre'), e.compte || '');
        if (c === 'radar') {
            const lecture = bloc.querySelector('#npf-radar-lecture');
            npfMeteoTexte(lecture, e.lecture ? '❚❚' : '▶');
            lecture.disabled = !e.lecturePossible;
            lecture.setAttribute('aria-label', e.lecture ? "Pause de l'animation" : "Lecture de l'animation");
        }
        if (c === 'vent') {   // v18.20 : animation du vent
            const anim = bloc.querySelector('#npf-vent-anim');
            npfMeteoTexte(anim, e.lecture ? '❚❚' : '▶');
            anim.disabled = !e.lecturePossible;
            anim.setAttribute('aria-label', e.lecture ? 'Arrêter l\'animation du vent' : 'Animer le vent (au sol)');
            const pendule = bloc.querySelector('#npf-vent-temps');   // v18.21
            pendule.classList.toggle('npf-vent-temps-actif', npfMeteoBarre.temps);
            pendule.setAttribute('aria-pressed', npfMeteoBarre.temps ? 'true' : 'false');
            pendule.setAttribute('aria-label', npfMeteoBarre.temps ? 'Cacher la barre de temps du vent' : 'Afficher la barre de temps du vent');
            if (npfMeteoBarre.temps) npfMeteoTempsRemplir(e);
        }
        const echelle = bloc.querySelector('.npf-meteo-bloc-echelle');
        const cle = e.degrade ? 'degrade|' + e.degrade.map(x => x.couleur).join('|') : (e.echelle || []).map(x => x.couleur).join('|');   // v18.22
        if (echelle.dataset.cle !== cle) {
            echelle.dataset.cle = cle;
            echelle.innerHTML = e.degrade ? `<i class="npf-meteo-degrade" style="background:${npfMeteoDegradeCss(e.degrade)}"></i>` : npfMeteoEchelleHtml(e.echelle);
        }
        const message = bloc.querySelector('.npf-meteo-bloc-message');
        npfMeteoTexte(message, e.message || '');
        message.classList.toggle('npf-meteo-message-erreur', e.messageClasse === 'erreur');
        bloc.classList.toggle('npf-meteo-bloc-avec-message', !!e.message);
        bloc.classList.toggle('npf-meteo-bloc-injoignable', !!e.injoignable);
        bloc.classList.toggle('npf-meteo-bloc-large', !!e.large);      // v18.35 : jour et modèle du vent prévu
        bloc.setAttribute('aria-label', `${e.nom} ${e.heure}${e.message ? ', ' + e.message : ''} : appui pour le détail`);
    });
    const avant = !barre.hidden;
    barre.hidden = visibles === 0;
    barre.dataset.blocs = String(visibles);
    if (!barre.hidden && (!avant || barre.dataset.nb !== String(visibles))) { barre.dataset.nb = String(visibles); npfMeteoBarrePlacer(); }
    if (npfMeteoBarre.ouvert && etats[npfMeteoBarre.ouvert]) npfMeteoDetailRemplir(etats[npfMeteoBarre.ouvert]);
    majNpfWx();      // v18.35 : fenêtre « Météo » (src/445)
}

/* ---------- Placement : au-dessus de la rangée du bas, entre les boutons des colonnes à sa hauteur ---------- */
function npfMeteoObstacles() {
    const liste = [];
    const ajouter = el => {
        if (!el || el.hidden) return;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        liste.push({ l: r.left, t: r.top, r: r.right, b: r.bottom, id: el.id || el.className });
    };
    ['left-map-action-buttons', 'main-action-buttons'].forEach(id => {
        const c = document.getElementById(id);
        if (c) Array.from(c.children).forEach(ajouter);
    });
    ['npf-startup-diag-button', 'yul-trace-button', 'sia-profile-swipe-handle', 'nearest-commune-display',
        'app-version-display', 'bingo-map-display', 'commune-info-display', 'traffic-status-display', 'simulation-motion-button']
        .forEach(id => ajouter(document.getElementById(id)));
    try { map.getContainer().querySelectorAll('.leaflet-control').forEach(ajouter); } catch (_) {}
    return liste;
}

/* Bande libre horizontale [g, d] pour un rectangle de hauteur h dont le bas est à y (coordonnées de l'écran). */
function npfMeteoBande(obstacles, y, h, W) {
    let g = 12, d = W - 12;
    const milieu = W / 2;
    obstacles.forEach(o => {
        if (o.b <= y - h || o.t >= y) return;               // pas à la même hauteur
        if ((o.l + o.r) / 2 < milieu) g = Math.max(g, o.r + NPF_METEO_MARGE_PX);
        else d = Math.min(d, o.l - NPF_METEO_MARGE_PX);
    });
    return { g, d };
}

function npfMeteoBarrePlacer() {
    const barre = document.getElementById('npf-meteo-barre');
    if (!barre || barre.hidden) return;
    if (npfMeteoBarre.moving) { npfMeteoBarre.placeEnAttente = true; return; }
    npfMeteoBarre.placeEnAttente = false;
    const W = window.innerWidth, H = window.innerHeight;
    const obstacles = npfMeteoObstacles();
    /* Rangée du bas : ce qui est dans la moitié centrale de la largeur et dans le bas de l'écran. */
    let bas = H - 12;
    obstacles.forEach(o => {
        if (o.t > H * 0.55 && o.r > W * 0.25 && o.l < W * 0.75) bas = Math.min(bas, o.t - 6);
    });
    const h = Math.max(barre.offsetHeight, 40);
    const bande = npfMeteoBande(obstacles, bas, h, W);
    const largeur = Math.max(0, Math.min(NPF_METEO_BARRE_MAX_PX, bande.d - bande.g));
    const gauche = Math.round(bande.g + (bande.d - bande.g - largeur) / 2);
    barre.style.bottom = Math.round(H - bas) + 'px';
    barre.style.left = gauche + 'px';
    barre.style.width = Math.round(largeur) + 'px';
    npfMeteoBarre.place = { bas: Math.round(bas), gauche, droite: gauche + Math.round(largeur), hauteur: h };
    npfMeteoBarre.placements += 1;
    if (npfMeteoBarre.temps) npfMeteoTempsPlacer();
    if (npfMeteoBarre.ouvert) npfMeteoDetailPlacer();
}

/* ---------- v18.21 : barre de temps du vent (bouton pendule) ---------- */
function npfMeteoTempsRemplir(e) {
    const temps = document.getElementById('npf-meteo-temps');
    if (!temps || !e) return;
    const c = e.detail && e.detail.curseur;
    npfMeteoDetailControle(temps.querySelector('.npf-meteo-temps-controle'), c ? Object.assign({}, c, { id: 'npf-vent-curseur-barre' }) : null);
}

/* Juste au-dessus de la barre météo, centrée sur le bloc Vent, dans la bande libre à sa hauteur (boutons des colonnes). */
function npfMeteoTempsPlacer() {
    const temps = document.getElementById('npf-meteo-temps');
    const barre = document.getElementById('npf-meteo-barre');
    const bloc = document.getElementById('npf-meteo-bloc-vent');
    if (!temps || temps.hidden || !barre || barre.hidden || !bloc || bloc.hidden) return;
    if (npfMeteoBarre.moving) { npfMeteoBarre.placeEnAttente = true; return; }
    const W = window.innerWidth, H = window.innerHeight;
    const rb = barre.getBoundingClientRect(), rk = bloc.getBoundingClientRect();
    const y = rb.top - 6;
    const h = Math.max(temps.offsetHeight, 40);
    const bande = npfMeteoBande(npfMeteoObstacles(), y, h, W);
    const l = Math.max(0, Math.min(NPF_METEO_TEMPS_MAX_PX, bande.d - bande.g));
    let x = rk.left + rk.width / 2 - l / 2;
    x = Math.max(bande.g, Math.min(x, bande.d - l));
    temps.style.width = Math.round(l) + 'px';
    temps.style.left = Math.round(x) + 'px';
    temps.style.bottom = Math.round(H - y) + 'px';
    npfMeteoBarre.tempsPlacements += 1;
}

function npfMeteoTempsMontrer() {
    const e = npfMeteoEtats().vent;
    if (!e || !e.visible) return;
    npfMeteoBarre.temps = true;
    const temps = document.getElementById('npf-meteo-temps');
    npfMeteoTempsRemplir(e);
    temps.hidden = false;
    npfMeteoTempsPlacer();
    npfMeteoBarreMaj();
    if (npfMeteoBarre.ouvert) npfMeteoDetailPlacer();
}

function npfMeteoTempsCacher() {
    npfMeteoBarre.temps = false;
    const temps = document.getElementById('npf-meteo-temps');
    if (temps) temps.hidden = true;
    const p = document.getElementById('npf-vent-temps');
    if (p) { p.classList.remove('npf-vent-temps-actif'); p.setAttribute('aria-pressed', 'false'); p.setAttribute('aria-label', 'Afficher la barre de temps du vent'); }
    if (npfMeteoBarre.ouvert) npfMeteoDetailPlacer();
}

function npfMeteoTempsToggle() {
    if (npfMeteoBarre.temps) npfMeteoTempsCacher(); else npfMeteoTempsMontrer();
}

/* ---------- Carte de détail ---------- */
function npfMeteoDetailRemplir(e) {
    const detail = document.getElementById('npf-meteo-detail');
    if (!detail || !e) return;
    const d = e.detail || {};
    let echelle = (d.echelle || e.echelle || []).map(c => `<span class="npf-meteo-detail-case"><i style="background:${String(c.couleur).replace(/[^#0-9a-fA-F]/g, '')}"></i>${npfMeteoEchapper(c.libelle)}</span>`).join('');
    if (e.degrade && e.degrade.length > 1) {   // v18.22 : animation du vent : dégradé continu gradué en kt
        const max = Number(e.degrade[e.degrade.length - 1].kt) || 1;
        const graduations = e.degrade.filter(c => (Number(c.kt) || 0) % 10 === 0).map(c => {
            const kt = Number(c.kt) || 0;
            return `<span style="left:${Math.round(kt / max * 1000) / 10}%">${kt}${kt === max ? '+' : ''}</span>`;
        }).join('');
        echelle = `<span class="npf-meteo-detail-degrade"><i style="background:${npfMeteoDegradeCss(e.degrade)}"></i><span class="npf-meteo-detail-graduations">${graduations}</span></span>`;
    }
    const html = `
        <div class="npf-meteo-detail-titre">${npfMeteoEchapper(d.titre || e.nom)}</div>
        <div class="npf-meteo-detail-echelle">${echelle}<span class="npf-meteo-detail-unite">${npfMeteoEchapper(d.unite || '')}</span></div>
        ${(d.lignes || []).map(l => `<div class="npf-meteo-detail-ligne${l.classe ? ' npf-meteo-' + l.classe : ''}">${npfMeteoEchapper(l.texte)}</div>`).join('')}
        ${d.message ? `<div class="npf-meteo-detail-message${e.injoignable ? ' npf-meteo-message-erreur' : ''}">${npfMeteoEchapper(d.message)}</div>` : ''}`;
    const source = `<div class="npf-meteo-detail-source">Source : ${npfMeteoEchapper(d.source || '')}</div>`;
    /* v18.20 : trois parties ; celle du milieu (curseur) n'est jamais reconstruite. */
    let haut = detail.querySelector('.npf-meteo-detail-haut');
    if (!haut) {
        detail.innerHTML = '<div class="npf-meteo-detail-haut"></div><div class="npf-meteo-detail-controle" hidden></div><div class="npf-meteo-detail-bas"></div>';
        haut = detail.querySelector('.npf-meteo-detail-haut');
    }
    if (haut.dataset.html !== html) { haut.dataset.html = html; haut.innerHTML = html; }
    const bas = detail.querySelector('.npf-meteo-detail-bas');
    if (bas.dataset.html !== source) { bas.dataset.html = source; bas.innerHTML = source; }
    npfMeteoDetailControle(detail.querySelector('.npf-meteo-detail-controle'), d.curseur);
}

/* v18.20 : curseur d'heure (vent). Créé une fois ; valeur remise seulement si elle diffère (jamais sous le doigt). */
function npfMeteoDetailControle(el, c) {
    if (!el) return;
    if (!c) { if (!el.hidden) { el.hidden = true; el.innerHTML = ''; } return; }
    let input = el.querySelector('input');
    if (!input || input.id !== c.id) {
        el.innerHTML = `<div class="npf-meteo-curseur-libelle"></div>
            <input type="range" class="npf-meteo-curseur" id="${npfMeteoEchapper(c.id)}" min="0" max="${Number(c.max) || 0}" step="1" value="${Number(c.valeur) || 0}" aria-label="${npfMeteoEchapper(c.aria || '')}">
            <div class="npf-meteo-curseur-bornes"><span>Maintenant</span><span class="npf-meteo-curseur-fin"></span></div>
            <div class="npf-meteo-curseur-etat"></div>`;
        input = el.querySelector('input');
    }
    if (el.hidden) el.hidden = false;
    /* v18.35 : la fin de la barre change quand les heures ECMWF arrivent. */
    if (Number(input.max) !== Number(c.max)) input.max = String(c.max);
    npfMeteoTexte(el.querySelector('.npf-meteo-curseur-fin'), c.fin || '');
    if (Number(input.value) !== Number(c.valeur)) input.value = String(c.valeur);
    if (input.disabled !== !!c.bloque) input.disabled = !!c.bloque;
    npfMeteoTexte(el.querySelector('.npf-meteo-curseur-libelle'), c.libelle || '');
    npfMeteoTexte(el.querySelector('.npf-meteo-curseur-etat'), c.etat || '');
    el.classList.toggle('npf-meteo-curseur-bloque', !!c.bloque);
}

function npfMeteoDetailPlacer() {
    const detail = document.getElementById('npf-meteo-detail');
    const bloc = npfMeteoBarre.ouvert ? document.getElementById('npf-meteo-bloc-' + npfMeteoBarre.ouvert) : null;
    const barre = document.getElementById('npf-meteo-barre');
    if (!detail || detail.hidden || !bloc || !barre) return;
    const W = window.innerWidth, H = window.innerHeight;
    const rb = barre.getBoundingClientRect(), rk = bloc.getBoundingClientRect();
    const temps = document.getElementById('npf-meteo-temps');   // v18.21 : au-dessus de la barre de temps si elle est affichée
    const y = (temps && !temps.hidden ? Math.min(rb.top, temps.getBoundingClientRect().top) : rb.top) - 6;
    const h = detail.offsetHeight;
    const bande = npfMeteoBande(npfMeteoObstacles(), y, h, W);
    const l = Math.min(detail.offsetWidth, bande.d - bande.g);
    let x = rk.left + rk.width / 2 - l / 2;
    x = Math.max(bande.g, Math.min(x, bande.d - l));
    detail.style.left = Math.round(x) + 'px';
    detail.style.bottom = Math.round(H - y) + 'px';
    detail.style.maxWidth = Math.round(bande.d - bande.g) + 'px';
}

function npfMeteoOuvrirDetail(calque) {
    const e = npfMeteoEtats()[calque];
    if (!e || !e.visible) return;
    npfMeteoBarre.ouvert = calque;
    document.querySelectorAll('#npf-meteo-barre .npf-meteo-bloc').forEach(b => {
        const o = b.dataset.calque === calque;
        b.classList.toggle('npf-meteo-bloc-ouvert', o);
        b.setAttribute('aria-expanded', o ? 'true' : 'false');
    });
    const detail = document.getElementById('npf-meteo-detail');
    detail.dataset.calque = calque;
    npfMeteoDetailRemplir(e);
    detail.hidden = false;
    npfMeteoDetailPlacer();
}

function npfMeteoFermerDetail() {
    npfMeteoBarre.ouvert = '';
    const detail = document.getElementById('npf-meteo-detail');
    if (detail) { detail.hidden = true; detail.dataset.calque = ''; }
    document.querySelectorAll('#npf-meteo-barre .npf-meteo-bloc').forEach(b => {
        b.classList.remove('npf-meteo-bloc-ouvert');
        b.setAttribute('aria-expanded', 'false');
    });
}

/* ---------- Installation ---------- */
function installNpfMeteoBarre() {
    if (npfMeteoBarre.installed) return true;
    if (typeof map === 'undefined' || !map || !map.on) return false;
    npfMeteoBarre.installed = true;
    npfMeteoBarreEnsure();
    document.addEventListener('click', event => {
        const cible = event.target && event.target.closest ? event.target : null;
        if (!cible) return;
        if (cible.closest('#npf-radar-lecture')) {
            event.preventDefault(); event.stopPropagation();
            if (typeof npfRadarTogglePlay === 'function') npfRadarTogglePlay();
            return;
        }
        if (cible.closest('#npf-vent-anim')) {   // v18.20
            event.preventDefault(); event.stopPropagation();
            if (typeof npfVentAnimToggle === 'function') npfVentAnimToggle();
            return;
        }
        if (cible.closest('#npf-vent-temps')) {   // v18.21 : barre de temps seule (le détail n'est pas ouvert)
            event.preventDefault(); event.stopPropagation();
            npfMeteoTempsToggle();
            return;
        }
        const bloc = cible.closest('#npf-meteo-barre .npf-meteo-bloc');
        if (bloc) {
            event.preventDefault();
            if (npfMeteoBarre.ouvert === bloc.dataset.calque) npfMeteoFermerDetail();
            else npfMeteoOuvrirDetail(bloc.dataset.calque);
        }
    });
    document.addEventListener('keydown', event => {
        const bloc = event.target && event.target.closest ? event.target.closest('#npf-meteo-barre .npf-meteo-bloc') : null;
        if (!bloc || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        if (npfMeteoBarre.ouvert === bloc.dataset.calque) npfMeteoFermerDetail(); else npfMeteoOuvrirDetail(bloc.dataset.calque);
    });
    map.on('click', () => { if (npfMeteoBarre.ouvert) npfMeteoFermerDetail(); });
    map.on('movestart zoomstart', () => { npfMeteoBarre.moving = true; });
    map.on('moveend zoomend', () => {
        npfMeteoBarre.moving = false;
        setTimeout(() => {
            if (npfMeteoBarre.moving) return;
            if (npfMeteoBarre.majEnAttente) npfMeteoBarreMaj();
            if (npfMeteoBarre.placeEnAttente) npfMeteoBarrePlacer();
        }, 150);
    });
    const replacer = () => setTimeout(() => npfMeteoBarrePlacer(), 350);
    window.addEventListener('resize', replacer);
    window.addEventListener('orientationchange', replacer);
    /* Rangée du bas qui change (bandeau « Survolée », BINGO…) : placement revu toutes les 10 s, jamais pendant un geste. */
    setInterval(() => {
        const barre = document.getElementById('npf-meteo-barre');
        if (!barre || barre.hidden || npfMeteoBarre.moving || document.hidden) return;
        npfMeteoBarrePlacer();
    }, 10000);
    npfMeteoBarreMaj();
    return true;
}

(function startNpfMeteoBarreWhenMapReady() {
    let attempts = 0;
    const attempt = () => {
        attempts += 1;
        let ok = false;
        try { ok = installNpfMeteoBarre(); } catch (_) { ok = false; }
        if (!ok && attempts < 240) setTimeout(attempt, 500);
    };
    setTimeout(attempt, 1000);
})();

function getNpfMeteoBarreEtat() {
    const barre = document.getElementById('npf-meteo-barre');
    const detail = document.getElementById('npf-meteo-detail');
    const rect = el => { if (!el || el.hidden) return null; const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]; };
    const blocs = {};
    if (barre) barre.querySelectorAll('.npf-meteo-bloc').forEach(b => {
        if (b.hidden) return;
        const h = b.querySelector('.npf-meteo-bloc-heure');
        const lecture = b.querySelector('#npf-radar-lecture') || b.querySelector('#npf-vent-anim');
        blocs[b.dataset.calque] = {
            nom: b.querySelector('.npf-meteo-bloc-nom').textContent, heure: h.textContent, couleurHeure: getComputedStyle(h).color,
            compte: (b.querySelector('#npf-foudre-nombre') || {}).textContent || '', message: b.querySelector('.npf-meteo-bloc-message').textContent,
            cases: b.querySelectorAll('.npf-meteo-bloc-echelle i').length, lecture: lecture ? lecture.textContent : null, rect: rect(b)
        };
    });
    const temps = document.getElementById('npf-meteo-temps');   // v18.21
    const pendule = document.getElementById('npf-vent-temps');
    return {
        temps: { affichee: !!temps && !temps.hidden, etat: npfMeteoBarre.temps, rect: rect(temps), placements: npfMeteoBarre.tempsPlacements,
            pendule: pendule && !pendule.closest('[hidden]') ? { rect: rect(pendule), actif: pendule.classList.contains('npf-vent-temps-actif'), svg: !!pendule.querySelector('svg'), texte: pendule.textContent.trim() } : null,
            texte: temps && !temps.hidden ? temps.textContent.replace(/\s+/g, ' ').trim() : '',
            curseur: (c => c ? { valeur: Number(c.value), max: Number(c.max), desactive: c.disabled, rect: rect(c) } : null)(temps && !temps.hidden ? temps.querySelector('input') : null) },
        visible: !!barre && !barre.hidden, blocs, rect: rect(barre), place: npfMeteoBarre.place, placements: npfMeteoBarre.placements,
        majs: npfMeteoBarre.majs, majsReportees: npfMeteoBarre.majsReportees,
        ouvert: npfMeteoBarre.ouvert, detail: detail && !detail.hidden ? { calque: detail.dataset.calque, texte: detail.textContent.replace(/\s+/g, ' ').trim(), rect: rect(detail),
            cases: detail.querySelectorAll('.npf-meteo-detail-case').length,
            curseur: (c => c ? { valeur: Number(c.value), max: Number(c.max), desactive: c.disabled, rect: rect(c) } : null)(detail.querySelector('.npf-meteo-detail-controle:not([hidden]) input')) } : null
    };
}
