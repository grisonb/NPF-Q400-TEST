/* ==========================================================================
 * v18.36 — TEMSI FRANCE (fenêtre « Météo », cadre « Cartes Météo-France »)
 * L'app lit l'image déjà rangée sur le NAS pour la BFG (get-temsi-image.php, sans mot de passe) : aucune demande à Météo-France ni à AEROWEB.
 * Six échéances par jour (06, 09, 12, 15, 18 et 21 h UTC) ; l'échéance est l'heure de validité. Celles du jour UTC sont gardées sur l'iPad pour
 * le vol hors ligne ; celles d'un autre jour sont effacées et jamais montrées.
 * v18.37 — une échéance pas encore produite n'arrête plus le passage : le NAS (et le VPS) répond 404 sans l'en-tête que Safari exige, lu comme
 * une panne (« Load failed »). En cas d'erreur, l'app demande seulement si le serveur répond. WINTEM France (FL020, FL050, FL100) : même
 * fonctionnement, images déposées sur le VPS après la TEMSI ; une image porte les trois niveaux, l'app en montre un à la fois.
 * ========================================================================== */
const NPF_TEMSI_URL = 'https://grisonb.synology.me/briefing-api/get-temsi-image.php?echeance=';
const NPF_TEMSI_CACHE = 'npf-q400-test-temsi-v1';
const NPF_TEMSI_HEURES = [6, 9, 12, 15, 18, 21];
const NPF_TEMSI_RELIRE_MS = 60 * 60 * 1000;       // copie relue au plus une fois par heure (image parfois corrigée)
const NPF_TEMSI_PASSAGE_MS = 30 * 60 * 1000;
const npfTemsi = { id: 'temsi', nom: 'TEMSI', cache: NPF_TEMSI_CACHE, copies: new Map(), encours: null, echec: '', essaiA: 0, choisie: '', url: '', vue: { z: 1, x: 0, y: 0 }, attendues: [], premiere: '04 h 10 UTC' };
const NPF_WINTEM_URL = 'https://vps-3c305ff2.vps.ovh.net/meteo-wintem/';
const NPF_WINTEM_IMAGE = [1024, 1800];       // image AEROWEB connue : découpée par niveau ; une autre taille est montrée entière
const NPF_WINTEM_NIVEAUX = { FL020: [0, 30, 1024, 1000], FL050: [0, 1215, 512, 500], FL100: [512, 1215, 512, 500] };
const npfWintem = { id: 'wintem', nom: 'WINTEM', cache: 'npf-q400-test-wintem-v1', copies: new Map(), empreintes: new Map(), encours: null, echec: '', essaiA: 0, choisie: '', url: '', niveau: 'FL050', absente: false, premiere: '04 h 15 UTC' };
let npfCarteMf = npfTemsi;       // carte montrée dans la visionneuse

function getNpfTemsiJour(t = Date.now()) { return new Date(t).toISOString().slice(0, 10).replace(/-/g, ''); }
function getNpfTemsiDate(ech) { return new Date(Date.UTC(+ech.slice(0, 4), +ech.slice(4, 6) - 1, +ech.slice(6, 8), +ech.slice(8, 10))); }
function getNpfTemsiCle(ech) { return new URL('./temsi/' + ech, window.location.href).toString(); }
/* Échéances du jour présentes sur l'iPad. */
function getNpfTemsiDuJour(s = npfTemsi) { const j = getNpfTemsiJour(); return [...s.copies.keys()].filter(e => e.startsWith(j)).sort(); }
/* La plus proche de maintenant ; à égalité, la suivante. */
function getNpfTemsiProche(s = npfTemsi, t = Date.now()) {
    return getNpfTemsiDuJour(s).reduce((a, e) => (!a || Math.abs(getNpfTemsiDate(e) - t) <= Math.abs(getNpfTemsiDate(a) - t) ? e : a), '');
}
function getNpfTemsiHeureLocale(d) { return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }); }

/* Copies gardées : relues, et celles d'un autre jour effacées. */
async function lireNpfTemsiCopies(s = npfTemsi) {
    if (!('caches' in window)) return;
    const c = await caches.open(s.cache), j = getNpfTemsiJour(), vues = new Map();
    for (const q of await c.keys()) {
        const ech = q.url.split('/').pop();
        if (!/^\d{14}$/.test(ech) || !ech.startsWith(j)) { await c.delete(q); continue; }
        const r = await c.match(q);
        vues.set(ech, Number(r && r.headers.get('x-npf-recue')) || 0);
        if (s.empreintes) s.empreintes.set(ech, r && r.headers.get('x-npf-sha256') || '');
    }
    s.copies = vues;
}
async function lireNpfTemsiImage(ech, s = npfTemsi) {
    if (!ech.startsWith(getNpfTemsiJour())) return null;
    const r = await (await caches.open(s.cache)).match(getNpfTemsiCle(ech));
    return r ? await r.blob() : null;
}
async function demanderNpfCarteMf(url, lire) {
    const arret = new AbortController(), minuterie = setTimeout(() => arret.abort(), 20000);
    try { return await lire(await fetch(url, { signal: arret.signal, cache: 'no-store', credentials: 'omit' })); } finally { clearTimeout(minuterie); }
}
/* Le serveur répond-il ? Lecture « aveugle » : réussit même quand la réponse (404) n'a pas l'en-tête exigé par Safari. */
async function repondNpfCarteMf(url) {
    const arret = new AbortController(), minuterie = setTimeout(() => arret.abort(), 10000);
    try { await fetch(url, { mode: 'no-cors', signal: arret.signal, cache: 'no-store', credentials: 'omit' }); return true; } catch (_) { return false; } finally { clearTimeout(minuterie); }
}
async function garderNpfCarteMf(s, ech, r, sha = '') {
    const b = await r.arrayBuffer(), o = new Uint8Array(b);
    if (o.length < 1000 || o[0] !== 0x89 || o[1] !== 0x50 || o[2] !== 0x4E || o[3] !== 0x47) throw new Error('image illisible');
    const a = Date.now();
    await (await caches.open(s.cache)).put(getNpfTemsiCle(ech), new Response(b, { headers: { 'Content-Type': 'image/png', 'x-npf-recue': String(a), 'x-npf-sha256': sha } }));
    s.copies.set(ech, a);
    if (s.empreintes) s.empreintes.set(ech, sha);
    return true;
}
/* true : reçue ; false : pas encore produite ; erreur : vraie panne. */
async function chargerNpfTemsiEcheance(ech) {
    const url = NPF_TEMSI_URL + ech;
    let r = null;
    try { r = await demanderNpfCarteMf(url, async r => { if (r.ok) await garderNpfCarteMf(npfTemsi, ech, r); return r; }); } catch (e) {
        if (!(e instanceof TypeError) || !await repondNpfCarteMf(url)) throw e;
        return false;
    }
    if (r.status === 404) return false;
    if (!r.ok) throw new Error('réponse ' + r.status);
    return true;
}
async function passerNpfTemsi() {
    const j = getNpfTemsiJour(), attendues = [];
    for (const h of NPF_TEMSI_HEURES) {
        const ech = j + String(h).padStart(2, '0') + '0000';
        if (Date.now() - (npfTemsi.copies.get(ech) || 0) < NPF_TEMSI_RELIRE_MS) continue;
        if (!await chargerNpfTemsiEcheance(ech) && !npfTemsi.copies.has(ech)) attendues.push(ech.slice(8, 10));
    }
    npfTemsi.attendues = attendues;
}
/* WINTEM : une petite liste d'abord (échéances présentes sur le VPS et leur empreinte), puis seulement les images nouvelles ou changées. */
async function passerNpfWintem() {
    const url = NPF_WINTEM_URL + 'index.json', j = getNpfTemsiJour();
    let liste = null;
    try { liste = await demanderNpfCarteMf(url, async r => { if (r.status === 404) return null; if (!r.ok) throw new Error('réponse ' + r.status); return r.json(); }); } catch (e) {
        if (!(e instanceof TypeError) || !await repondNpfCarteMf(url)) throw e;
    }
    npfWintem.absente = !liste;
    if (!liste) return;
    if (liste.format !== 'npf-q400-wintem-v1' || !Array.isArray(liste.cartes)) throw new Error('liste illisible');
    for (const c of liste.cartes) {
        const ech = String(c && c.echeance), sha = String(c && c.sha256);
        if (!/^\d{14}$/.test(ech) || !ech.startsWith(j) || (npfWintem.copies.has(ech) && npfWintem.empreintes.get(ech) === sha)) continue;
        await demanderNpfCarteMf(NPF_WINTEM_URL + 'wintem-france-' + ech + '.png?v=' + sha.slice(0, 12), r => { if (!r.ok) throw new Error('réponse ' + r.status); return garderNpfCarteMf(npfWintem, ech, r, sha); });
    }
}
/* Un seul passage à la fois. Sans réseau : les copies du jour restent. */
function actualiserNpfTemsi(s = npfTemsi) {
    if (s.encours) return s.encours;
    s.encours = (async () => {
        try {
            await lireNpfTemsiCopies(s);
            s.essaiA = Date.now();
            await (s === npfWintem ? passerNpfWintem() : passerNpfTemsi());
            s.echec = '';
        } catch (e) {
            s.echec = navigator.onLine === false ? 'pas de réseau' : e && e.name === 'AbortError' ? 'délai dépassé' : e instanceof TypeError ? 'aucune réponse' : String(e && e.message || e).slice(0, 80);
        } finally {
            s.encours = null;
            majNpfTemsiBouton(s);
            if (npfCarteMf === s) majNpfTemsiVisionneuse();
        }
    })();
    majNpfTemsiBouton(s);
    return s.encours;
}
function majNpfTemsiBouton(s = npfTemsi) {
    const t = document.querySelector(`#npf-wx-${s.id} small`);
    if (!t) return;
    const e = getNpfTemsiProche(s);
    npfMeteoTexte(t, e ? `valide à ${e.slice(8, 10)} h UTC (${getNpfTemsiHeureLocale(getNpfTemsiDate(e))})` : s.encours ? 'chargement…' : s.absente ? 'pas encore en service' : s.echec ? 'pas de copie du jour, serveur injoignable' : 'pas encore de carte aujourd’hui');
}

/* ---------- Visionneuse plein écran : un doigt déplace, deux doigts agrandissent, double toucher = agrandir ou revenir ---------- */
function creerNpfTemsiVisionneuse() {
    let f = document.getElementById('npf-temsi');
    if (f) return f;
    f = document.createElement('div');
    f.id = 'npf-temsi';
    f.className = 'npf-temsi';
    f.hidden = true;
    f.innerHTML = `
        <div class="npf-temsi-barre">
            <div class="npf-temsi-titre"><b id="npf-temsi-nom"></b><span id="npf-temsi-validite"></span><small id="npf-temsi-copie"></small></div>
            <div class="npf-temsi-echeances npf-temsi-niveaux" id="npf-temsi-niveaux" role="group" aria-label="Niveau de vol"></div>
            <div class="npf-temsi-echeances" id="npf-temsi-echeances" role="group" aria-label="Heure de validité"></div>
            <button type="button" id="npf-temsi-fermer" class="npf-croix-ronde" aria-label="Fermer">${NPF_CROIX_SVG}</button>
        </div>
        <div class="npf-temsi-zone"><img id="npf-temsi-image" alt="" draggable="false"><p id="npf-temsi-message" hidden></p></div>`;
    document.body.appendChild(f);
    f.querySelector('#npf-temsi-fermer').addEventListener('click', fermerNpfTemsi);
    f.querySelector('#npf-temsi-echeances').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { npfCarteMf.choisie = b.dataset.echeance; majNpfTemsiVisionneuse(); } });
    f.querySelector('#npf-temsi-niveaux').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { npfWintem.niveau = b.dataset.niveau; majNpfTemsiVisionneuse(); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !f.hidden) { e.stopImmediatePropagation(); fermerNpfTemsi(); } }, true);
    const zone = f.querySelector('.npf-temsi-zone'), doigts = new Map(), v = npfTemsi.vue;
    let dernierToucher = 0, bouge = 0;
    const centre = () => { const r = zone.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const agrandir = (z, px, py) => { const [cx, cy] = centre(), n = Math.max(1, Math.min(8, z)), k = n / v.z; v.x = (px - cx) - ((px - cx) - v.x) * k; v.y = (py - cy) - ((py - cy) - v.y) * k; v.z = n; };
    zone.addEventListener('pointerdown', e => { e.preventDefault(); try { zone.setPointerCapture(e.pointerId); } catch (_) {} doigts.set(e.pointerId, [e.clientX, e.clientY]); if (doigts.size === 1) bouge = 0; });
    zone.addEventListener('pointermove', e => {
        const a = doigts.get(e.pointerId);
        if (!a) return;
        const b = [e.clientX, e.clientY];
        bouge += Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (doigts.size === 1) { v.x += b[0] - a[0]; v.y += b[1] - a[1]; } else if (doigts.size === 2) {
            const o = [...doigts].find(([i]) => i !== e.pointerId)[1], d0 = Math.hypot(a[0] - o[0], a[1] - o[1]), d1 = Math.hypot(b[0] - o[0], b[1] - o[1]);
            v.x += (b[0] - a[0]) / 2; v.y += (b[1] - a[1]) / 2;
            if (d0 > 5) agrandir(v.z * d1 / d0, (b[0] + o[0]) / 2, (b[1] + o[1]) / 2);
            dernierToucher = 0;
        }
        doigts.set(e.pointerId, b);
        poserNpfTemsiVue();
    });
    const lever = e => {
        const seul = doigts.size === 1;
        if (!doigts.delete(e.pointerId) || e.type !== 'pointerup' || !seul || bouge > 12) return;
        if (e.timeStamp - dernierToucher < 350) { agrandir(v.z > 1.05 ? 1 : 2.5, e.clientX, e.clientY); poserNpfTemsiVue(); dernierToucher = 0; } else dernierToucher = e.timeStamp;
    };
    zone.addEventListener('pointerup', lever);
    zone.addEventListener('pointercancel', lever);
    zone.addEventListener('wheel', e => { e.preventDefault(); agrandir(v.z * Math.exp(-e.deltaY / 400), e.clientX, e.clientY); poserNpfTemsiVue(); }, { passive: false });
    f.querySelector('#npf-temsi-image').addEventListener('load', poserNpfTemsiVue);
    window.addEventListener('resize', () => { if (!f.hidden) poserNpfTemsiVue(); });
    return f;
}
/* L'image ne sort jamais de l'écran : au plus son bord au bord de la zone. */
function poserNpfTemsiVue() {
    const im = document.getElementById('npf-temsi-image'), zone = im && im.parentElement, v = npfTemsi.vue;
    if (!zone || !im.naturalWidth) return;
    const k = Math.min(zone.clientWidth / im.naturalWidth, zone.clientHeight / im.naturalHeight);
    const mx = Math.max(0, (im.naturalWidth * k * v.z - zone.clientWidth) / 2), my = Math.max(0, (im.naturalHeight * k * v.z - zone.clientHeight) / 2);
    v.x = Math.max(-mx, Math.min(mx, v.x));
    v.y = Math.max(-my, Math.min(my, v.y));
    im.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
}
/* Un niveau de la WINTEM, découpé dans l'image reçue. Image d'une autre taille : montrée entière. */
async function decouperNpfWintem(image, niveau) {
    const url = URL.createObjectURL(image), im = new Image(), [x, y, l, h] = NPF_WINTEM_NIVEAUX[niveau];
    try {
        im.src = url;
        await im.decode();
        if (im.naturalWidth !== NPF_WINTEM_IMAGE[0] || im.naturalHeight !== NPF_WINTEM_IMAGE[1]) return { image, entiere: true };
        const c = document.createElement('canvas'), k = 1024 / l, g = c.getContext('2d');
        c.width = l * k; c.height = h * k;
        g.imageSmoothingQuality = 'high';
        g.drawImage(im, x, y, l, h, 0, 0, c.width, c.height);
        const decoupee = await new Promise(f => c.toBlob(f, 'image/png'));
        c.width = c.height = 0;
        return { image: decoupee || image, entiere: !decoupee };
    } finally { URL.revokeObjectURL(url); }
}
function getNpfTemsiMessage(s) {
    return s.encours ? `Chargement de la ${s.nom}…`
        : s.absente ? 'La WINTEM n’est pas encore en service sur le serveur. Rien à faire sur l’iPad : elle apparaîtra ici toute seule.'
            : s.echec ? `Pas de ${s.nom} du jour sur l’iPad, et serveur injoignable (${s.echec}).`
                : `Pas encore de ${s.nom} pour aujourd’hui. La première arrive en général vers ${s.premiere}.`;
}
async function majNpfTemsiVisionneuse() {
    const f = document.getElementById('npf-temsi'), s = npfCarteMf;
    if (!f || f.hidden) return;
    const liste = getNpfTemsiDuJour(s);
    if (!liste.includes(s.choisie)) s.choisie = getNpfTemsiProche(s);
    const ech = s.choisie, niveau = s === npfWintem ? s.niveau : '', im = f.querySelector('#npf-temsi-image'), msg = f.querySelector('#npf-temsi-message');
    f.dataset.carte = s.id;
    f.querySelector('#npf-temsi-nom').textContent = s.nom + ' France' + (niveau && ech ? ' ' + niveau : '');
    im.alt = 'Carte ' + s.nom + ' France';
    f.querySelector('#npf-temsi-echeances').innerHTML = liste.map(e => `<button type="button" data-echeance="${e}" class="${e === ech ? 'active' : ''}">${e.slice(8, 10)} h UTC</button>`).join('');
    f.querySelector('#npf-temsi-niveaux').innerHTML = niveau && ech ? Object.keys(NPF_WINTEM_NIVEAUX).map(n => `<button type="button" data-niveau="${n}" class="${n === niveau ? 'active' : ''}">${n}</button>`).join('') : '';
    let image = null, entiere = false;
    try {
        image = ech ? await lireNpfTemsiImage(ech, s) : null;
        if (image && niveau) ({ image, entiere } = await decouperNpfWintem(image, niveau));
    } catch (_) { image = null; }
    if (f.hidden || s !== npfCarteMf || ech !== s.choisie || (niveau && niveau !== s.niveau)) return;
    if (npfTemsi.url) URL.revokeObjectURL(npfTemsi.url);
    npfTemsi.url = image ? URL.createObjectURL(image) : '';
    im.hidden = !image;
    if (image) im.src = npfTemsi.url; else im.removeAttribute('src');
    msg.hidden = !!image;
    msg.textContent = image ? '' : getNpfTemsiMessage(s);
    const d = image && getNpfTemsiDate(ech);
    f.querySelector('#npf-temsi-validite').textContent = d ? `valide le ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })} à ${ech.slice(8, 10)} h UTC (${getNpfTemsiHeureLocale(d)} heure locale)` : '';
    f.querySelector('#npf-temsi-copie').textContent = image ? 'Copie reçue à ' + getNpfTemsiHeureLocale(new Date(s.copies.get(ech))) + ' heure locale' + (entiere ? ' · tous les niveaux sur la même image' : '') + (s.echec ? ' · serveur injoignable' : '') : '';
}
function ouvrirNpfTemsi(s = npfTemsi) {
    const f = creerNpfTemsiVisionneuse();
    npfCarteMf = s;
    f.hidden = false;
    s.choisie = getNpfTemsiProche(s);
    Object.assign(npfTemsi.vue, { z: 1, x: 0, y: 0 });
    actualiserNpfTemsi(s);
    majNpfTemsiVisionneuse();
}
function fermerNpfTemsi() {
    const f = document.getElementById('npf-temsi');
    if (!f) return;
    f.hidden = true;
    f.querySelector('#npf-temsi-image').removeAttribute('src');
    if (npfTemsi.url) { URL.revokeObjectURL(npfTemsi.url); npfTemsi.url = ''; }
}
/* Copie prise sans rien toucher : 25 s après l'ouverture de l'app, puis toutes les 30 min quand elle est à l'écran. */
(function installerNpfTemsi() {
    setTimeout(() => actualiserNpfTemsi().then(() => actualiserNpfTemsi(npfWintem)), 25000);
    setInterval(() => {
        if (document.hidden) return;
        const f = document.getElementById('npf-temsi'), jour = getNpfTemsiJour();
        [npfTemsi, npfWintem].forEach(s => {
            if ([...s.copies.keys()].some(e => !e.startsWith(jour)) || Date.now() - s.essaiA >= NPF_TEMSI_PASSAGE_MS) actualiserNpfTemsi(s);
            else if (f && f.hidden) majNpfTemsiBouton(s);
        });
    }, 60000);
})();
function getNpfTemsiDiagLine(s = npfTemsi) {
    const l = getNpfTemsiDuJour(s), attendues = s.attendues || [];
    return s.nom + ' France : ' + (l.length ? l.length + ' du jour gardée(s), ' + l.map(e => e.slice(8, 10)).join(' ') + ' h UTC' : 'aucune du jour') + (attendues.length && !s.echec ? ' | pas encore sortie(s) : ' + attendues.join(' ') + ' h' : '')
        + ' | dernier essai ' + (s.essaiA ? new Date(s.essaiA).toLocaleTimeString('fr-FR') : 'pas encore') + (s.absente ? ' | pas encore en service sur le VPS' : '') + (s.echec ? ' | échec : ' + s.echec : '');
}
