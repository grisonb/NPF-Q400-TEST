/* ==========================================================================
 * v18.36 — TEMSI FRANCE (fenêtre « Météo », cadre « Cartes Météo-France »)
 * L'app lit l'image déjà rangée sur le NAS pour la BFG (get-temsi-image.php, sans mot de passe) : aucune demande à Météo-France ni à AEROWEB.
 * Six échéances par jour (06, 09, 12, 15, 18 et 21 h UTC) ; l'échéance est l'heure de validité. Celles du jour UTC sont gardées sur l'iPad pour
 * le vol hors ligne ; celles d'un autre jour sont effacées et jamais montrées.
 * ========================================================================== */
const NPF_TEMSI_URL = 'https://grisonb.synology.me/briefing-api/get-temsi-image.php?echeance=';
const NPF_TEMSI_CACHE = 'npf-q400-test-temsi-v1';
const NPF_TEMSI_HEURES = [6, 9, 12, 15, 18, 21];
const NPF_TEMSI_RELIRE_MS = 60 * 60 * 1000;       // copie relue au plus une fois par heure (image parfois corrigée)
const NPF_TEMSI_PASSAGE_MS = 30 * 60 * 1000;
const npfTemsi = { copies: new Map(), encours: null, echec: '', essaiA: 0, choisie: '', url: '', vue: { z: 1, x: 0, y: 0 } };

function getNpfTemsiJour(t = Date.now()) { return new Date(t).toISOString().slice(0, 10).replace(/-/g, ''); }
function getNpfTemsiDate(ech) { return new Date(Date.UTC(+ech.slice(0, 4), +ech.slice(4, 6) - 1, +ech.slice(6, 8), +ech.slice(8, 10))); }
function getNpfTemsiCle(ech) { return new URL('./temsi/' + ech, window.location.href).toString(); }
/* Échéances du jour présentes sur l'iPad. */
function getNpfTemsiDuJour() { const j = getNpfTemsiJour(); return [...npfTemsi.copies.keys()].filter(e => e.startsWith(j)).sort(); }
/* La plus proche de maintenant ; à égalité, la suivante. */
function getNpfTemsiProche(t = Date.now()) {
    return getNpfTemsiDuJour().reduce((a, e) => (!a || Math.abs(getNpfTemsiDate(e) - t) <= Math.abs(getNpfTemsiDate(a) - t) ? e : a), '');
}
function getNpfTemsiHeureLocale(d) { return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }); }

/* Copies gardées : relues, et celles d'un autre jour effacées. */
async function lireNpfTemsiCopies() {
    if (!('caches' in window)) return;
    const c = await caches.open(NPF_TEMSI_CACHE), j = getNpfTemsiJour(), vues = new Map();
    for (const q of await c.keys()) {
        const ech = q.url.split('/').pop();
        if (!/^\d{14}$/.test(ech) || !ech.startsWith(j)) { await c.delete(q); continue; }
        const r = await c.match(q);
        vues.set(ech, Number(r && r.headers.get('x-npf-recue')) || 0);
    }
    npfTemsi.copies = vues;
}
async function lireNpfTemsiImage(ech) {
    if (!ech.startsWith(getNpfTemsiJour())) return null;
    const r = await (await caches.open(NPF_TEMSI_CACHE)).match(getNpfTemsiCle(ech));
    return r ? await r.blob() : null;
}
async function chargerNpfTemsiEcheance(ech) {
    const arret = new AbortController(), minuterie = setTimeout(() => arret.abort(), 20000);
    try {
        const r = await fetch(NPF_TEMSI_URL + ech, { signal: arret.signal, cache: 'no-store', credentials: 'omit' });
        if (r.status === 404) return false;                                      // pas encore produite
        if (!r.ok) throw new Error('réponse ' + r.status);
        const b = await r.arrayBuffer(), o = new Uint8Array(b);
        if (o.length < 1000 || o[0] !== 0x89 || o[1] !== 0x50 || o[2] !== 0x4E || o[3] !== 0x47) throw new Error('image illisible');
        const a = Date.now();
        await (await caches.open(NPF_TEMSI_CACHE)).put(getNpfTemsiCle(ech), new Response(b, { headers: { 'Content-Type': 'image/png', 'x-npf-recue': String(a) } }));
        npfTemsi.copies.set(ech, a);
        return true;
    } finally { clearTimeout(minuterie); }
}
/* Un seul passage à la fois. Sans réseau : les copies du jour restent. */
function actualiserNpfTemsi() {
    if (npfTemsi.encours) return npfTemsi.encours;
    npfTemsi.encours = (async () => {
        try {
            await lireNpfTemsiCopies();
            npfTemsi.essaiA = Date.now();
            const j = getNpfTemsiJour();
            for (const h of NPF_TEMSI_HEURES) {
                const ech = j + String(h).padStart(2, '0') + '0000';
                if (Date.now() - (npfTemsi.copies.get(ech) || 0) < NPF_TEMSI_RELIRE_MS) continue;
                await chargerNpfTemsiEcheance(ech);
            }
            npfTemsi.echec = '';
        } catch (e) {
            npfTemsi.echec = navigator.onLine === false ? 'pas de réseau' : e && e.name === 'AbortError' ? 'délai dépassé' : String(e && e.message || e).slice(0, 80);
        } finally {
            npfTemsi.encours = null;
            majNpfTemsiBouton();
            majNpfTemsiVisionneuse();
        }
    })();
    majNpfTemsiBouton();
    return npfTemsi.encours;
}
function majNpfTemsiBouton() {
    const s = document.querySelector('#npf-wx-temsi small');
    if (!s) return;
    const e = getNpfTemsiProche();
    npfMeteoTexte(s, e ? `valide à ${e.slice(8, 10)} h UTC (${getNpfTemsiHeureLocale(getNpfTemsiDate(e))})` : npfTemsi.encours ? 'chargement…' : npfTemsi.echec ? 'pas de copie du jour, serveur injoignable' : 'pas encore de carte aujourd’hui');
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
            <div class="npf-temsi-titre"><b>TEMSI France</b><span id="npf-temsi-validite"></span><small id="npf-temsi-copie"></small></div>
            <div class="npf-temsi-echeances" id="npf-temsi-echeances" role="group" aria-label="Heure de validité"></div>
            <button type="button" id="npf-temsi-fermer" class="npf-croix-ronde" aria-label="Fermer">${NPF_CROIX_SVG}</button>
        </div>
        <div class="npf-temsi-zone"><img id="npf-temsi-image" alt="Carte TEMSI France" draggable="false"><p id="npf-temsi-message" hidden></p></div>`;
    document.body.appendChild(f);
    f.querySelector('#npf-temsi-fermer').addEventListener('click', fermerNpfTemsi);
    f.querySelector('#npf-temsi-echeances').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { npfTemsi.choisie = b.dataset.echeance; majNpfTemsiVisionneuse(); } });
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
async function majNpfTemsiVisionneuse() {
    const f = document.getElementById('npf-temsi');
    if (!f || f.hidden) return;
    const liste = getNpfTemsiDuJour();
    if (!liste.includes(npfTemsi.choisie)) npfTemsi.choisie = getNpfTemsiProche();
    const ech = npfTemsi.choisie, im = f.querySelector('#npf-temsi-image'), msg = f.querySelector('#npf-temsi-message');
    f.querySelector('#npf-temsi-echeances').innerHTML = liste.map(e => `<button type="button" data-echeance="${e}" class="${e === ech ? 'active' : ''}">${e.slice(8, 10)} h UTC</button>`).join('');
    let image = null;
    try { image = ech ? await lireNpfTemsiImage(ech) : null; } catch (_) {}
    if (f.hidden || ech !== npfTemsi.choisie) return;
    if (npfTemsi.url) URL.revokeObjectURL(npfTemsi.url);
    npfTemsi.url = image ? URL.createObjectURL(image) : '';
    im.hidden = !image;
    if (image) im.src = npfTemsi.url; else im.removeAttribute('src');
    msg.hidden = !!image;
    msg.textContent = image ? '' : npfTemsi.encours ? 'Chargement de la TEMSI…' : npfTemsi.echec ? 'Pas de TEMSI du jour sur l’iPad, et serveur injoignable (' + npfTemsi.echec + ').' : 'Pas encore de TEMSI pour aujourd’hui. La première arrive en général vers 04 h 10 UTC.';
    const d = image && getNpfTemsiDate(ech);
    f.querySelector('#npf-temsi-validite').textContent = d ? `valide le ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })} à ${ech.slice(8, 10)} h UTC (${getNpfTemsiHeureLocale(d)} heure locale)` : '';
    f.querySelector('#npf-temsi-copie').textContent = image ? 'Copie reçue à ' + getNpfTemsiHeureLocale(new Date(npfTemsi.copies.get(ech))) + ' heure locale' + (npfTemsi.echec ? ' · serveur injoignable' : '') : '';
}
function ouvrirNpfTemsi() {
    const f = creerNpfTemsiVisionneuse();
    f.hidden = false;
    npfTemsi.choisie = getNpfTemsiProche();
    Object.assign(npfTemsi.vue, { z: 1, x: 0, y: 0 });
    actualiserNpfTemsi();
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
    setTimeout(actualiserNpfTemsi, 25000);
    setInterval(() => {
        if (document.hidden) return;
        const f = document.getElementById('npf-temsi'), jour = getNpfTemsiJour();
        if ([...npfTemsi.copies.keys()].some(e => !e.startsWith(jour)) || Date.now() - npfTemsi.essaiA >= NPF_TEMSI_PASSAGE_MS) actualiserNpfTemsi();
        else if (f && f.hidden) majNpfTemsiBouton();
    }, 60000);
})();
function getNpfTemsiDiagLine() {
    const l = getNpfTemsiDuJour();
    return 'TEMSI France : ' + (l.length ? l.length + ' du jour gardée(s), ' + l.map(e => e.slice(8, 10)).join(' ') + ' h UTC' : 'aucune du jour') + ' | dernier essai ' + (npfTemsi.essaiA ? new Date(npfTemsi.essaiA).toLocaleTimeString('fr-FR') : 'pas encore') + (npfTemsi.echec ? ' | échec : ' + npfTemsi.echec : '');
}
