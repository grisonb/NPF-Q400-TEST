/* ==========================================================================
 * v18.35 — FENÊTRE « MÉTÉO » (bouton « Wx », sous le bouton carte de France)
 * Les quatre calques météo sortent du panneau des zones (la RTBA y reste). Cette fenêtre ne fait que les commander : leurs règles (âge des
 * données, messages, nouvel essai) et la barre du bas restent dans src/390 à 440. Les boutons gardent leurs identifiants.
 * Vent ou foudre allumé : zones SIA et points VFR masqués sur la carte, sauf si « Afficher zones et points VFR » est coché (décoché au départ,
 * choix gardé). Les réglages de l'œil et du « N » ne sont pas modifiés : tout revient comme avant quand vent et foudre sont éteints.
 * ========================================================================== */
/* v18.36 — croix dessinée : centrée dans le rond quel que soit l'appareil (un caractère « × » ne l'est pas sur iPad). */
const NPF_CROIX_SVG = '<svg viewBox="0 0 22 22" width="22" height="22" aria-hidden="true"><path d="M3 3L19 19M19 3L3 19" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none"/></svg>';
const NPF_WX_FORCER_KEY = 'npfWxAfficherZonesV1';
const npfWx = { forcer: false, attenteAnimation: 0 };
try { npfWx.forcer = localStorage.getItem(NPF_WX_FORCER_KEY) === '1'; } catch (_) {}

function isNpfSiaMasqueParMeteo() { return !npfWx.forcer && (npfVent.visible || npfFoudre.visible); }
/* À appeler quand le vent, la foudre ou la case changent. */
function majNpfSiaMasqueMeteo() {
    siaMapAirspacesVisible = loadSiaMapAirspacesVisiblePreference() && !isNpfSiaMasqueParMeteo();
    siaMapVrpVisible = loadSiaMapVrpVisiblePreference() && !isNpfSiaMasqueParMeteo();
    updateSiaProfileMapZonesToggleButton();
    updateQuickSiaVrpToggleButton();
    relireNpfCarteGpuReglages();
}
/* Œil ou « N » touché pendant le masquage : dire pourquoi, sans changer le réglage. */
function refuserNpfSiaBascule() {
    if (!isNpfSiaMasqueParMeteo()) return false;
    showNpfInfoBanner('Zones et points VFR masqués par le vent ou la foudre. Pour les voir : « Wx », case « Afficher zones et points VFR ».', { kind: 'info' });
    return true;
}

function creerNpfWx() {
    let f = document.getElementById('npf-wx-modal');
    if (f) return f;
    f = document.createElement('div');
    f.id = 'npf-wx-modal';
    f.className = 'npf-wx-modal';
    f.hidden = true;
    const carte = (id, titre, sous, corps) => `
        <section class="npf-cadre npf-wx-carte" data-calque="${id}">
            <div class="npf-wx-tete">
                <div><h3>${titre}</h3><small>${sous}</small></div>
                <button type="button" id="sia-filter-${id}" class="npf-wx-inter" role="switch" aria-label="${titre}"><i></i></button>
            </div>
            ${corps}
            <div class="npf-wx-heure" id="npf-wx-heure-${id}"></div>
        </section>`;
    f.innerHTML = `
        <div class="npf-wx-fenetre" role="dialog" aria-modal="true" aria-labelledby="npf-wx-titre">
            <div class="npf-wx-barre">
                <h2 id="npf-wx-titre">Météo</h2>
                <label class="npf-wx-case"><input type="checkbox" id="npf-wx-zones"><span>Afficher zones et points VFR</span></label>
                <button type="button" id="npf-wx-fermer" class="npf-croix-ronde" aria-label="Fermer">${NPF_CROIX_SVG}</button>
            </div>
            <div class="npf-wx-grille">
                ${carte('vent', 'Vent', 'AROME', `
                    <div class="npf-wx-boutons" id="sia-filter-vent-niveaux" role="group" aria-label="Niveau du vent">${NPF_VENT_NIVEAUX.map(n => `<button type="button" class="sia-vent-niveau" data-niveau="${n.id}" title="${n.titre}">${n.id === '10m' ? 'Sol' : n.bouton}</button>`).join('')}</div>
                    <div class="npf-wx-boutons"><button type="button" id="npf-wx-vent-anim" class="npf-wx-action"></button></div>
                    <div class="npf-meteo-detail-controle" id="npf-wx-vent-heures" hidden></div>`)}
                ${carte('nuages', 'Nuages', 'AROME, satellite MTG', `
                    <div class="npf-wx-boutons" id="sia-filter-nuages-choix" role="group" aria-label="Nuages affichés">${NPF_NUAGES_CHOIX.map(c => `<button type="button" class="sia-nuages-choix" data-choix="${c.id}" title="${c.titre}">${c.bouton}</button>`).join('')}</div>`)}
                ${carte('radar', 'Radar pluie', 'Météo-France', '<div class="npf-wx-boutons"><button type="button" id="npf-wx-radar-anim" class="npf-wx-action"></button></div>')}
                ${carte('foudre', 'Foudre', '30 dernières minutes', '<div class="npf-wx-compte" id="npf-wx-foudre-compte"></div>')}
                <section class="npf-cadre npf-wx-carte npf-wx-cartes-mf">
                    <div class="npf-wx-tete"><div><h3>Cartes Météo-France</h3></div></div>
                    <div class="npf-wx-boutons"><button type="button" id="npf-wx-temsi" class="npf-wx-action">TEMSI France<small></small></button><button type="button" id="npf-wx-wintem" class="npf-wx-action">WINTEM<small></small></button></div>
                </section>
            </div>
        </div>`;
    document.body.appendChild(f);
    f.addEventListener('click', e => {
        if (e.target === f || e.target.closest('#npf-wx-fermer')) { fermerNpfWx(); return; }
        if (e.target.closest('#npf-wx-temsi')) { ouvrirNpfTemsi(); return; }
        if (e.target.closest('#npf-wx-wintem')) { ouvrirNpfTemsi(npfWintem); return; }
        if (e.target.closest('#npf-wx-radar-anim')) { animerNpfWxRadar(); return; }
        if (e.target.closest('#npf-wx-vent-anim')) { npfVentAnimToggle(); majNpfWx(); return; }
        setTimeout(majNpfWx, 0);      // interrupteurs, niveaux et choix : traités par chaque calque
    });
    f.querySelector('#npf-wx-zones').addEventListener('change', e => {
        npfWx.forcer = e.target.checked;
        try { localStorage.setItem(NPF_WX_FORCER_KEY, npfWx.forcer ? '1' : '0'); } catch (_) {}
        majNpfSiaMasqueMeteo();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !f.hidden) fermerNpfWx(); });
    return f;
}
/* Radar éteint : il s'allume, et l'animation part dès que ses images sont là (20 s au plus). */
function animerNpfWxRadar() {
    clearInterval(npfWx.attenteAnimation);
    if (npfRadar.visible) { npfRadarTogglePlay(); majNpfWx(); return; }
    npfRadarToggle();
    let reste = 40;
    npfWx.attenteAnimation = setInterval(() => {
        reste -= 1;
        const pret = npfRadar.visible && npfRadar.frames.length > 1 && npfRadarLatestUsable() >= 0;
        if (pret && !npfRadar.playing) npfRadarPlay();
        if (pret || reste <= 0 || !npfRadar.visible) clearInterval(npfWx.attenteAnimation);
    }, 500);
    majNpfWx();
}
function ouvrirNpfWx() {
    const f = creerNpfWx();
    f.querySelector('#npf-wx-zones').checked = npfWx.forcer;
    f.hidden = false;
    npfVentMajBouton();
    npfNuagesMajBouton();
    majNpfWx();
    [npfTemsi, npfWintem].forEach(s => { if (Date.now() - s.essaiA > 5 * 60 * 1000) actualiserNpfTemsi(s); else majNpfTemsiBouton(s); });
}
function fermerNpfWx() { const f = document.getElementById('npf-wx-modal'); if (f) f.hidden = true; }

/* Relu à chaque mise à jour de la barre météo (src/420). */
function majNpfWx() {
    const etats = npfMeteoEtats(), bouton = document.getElementById('npf-wx-button');
    if (bouton) bouton.classList.toggle('active', Object.values(etats).some(e => e.visible));
    const f = document.getElementById('npf-wx-modal');
    if (!f || f.hidden) return;
    ['radar', 'foudre', 'vent', 'nuages'].forEach(id => {
        const e = etats[id], inter = f.querySelector('#sia-filter-' + id), ligne = f.querySelector('#npf-wx-heure-' + id);
        if (!e) return;
        inter.classList.toggle('active', e.visible);
        inter.setAttribute('aria-checked', e.visible ? 'true' : 'false');
        let texte = 'Éteint', classe = '';
        if (e.visible) {
            const sansHeure = /--/.test(e.heure);
            texte = (sansHeure ? '' : 'Données ' + e.heure) + (e.message ? (sansHeure ? '' : ' · ') + e.message : '');
            classe = e.messageClasse === 'erreur' || e.etatHeure === 'vieux' ? 'npf-wx-vieux' : sansHeure ? '' : 'npf-wx-ok';
        }
        npfMeteoTexte(ligne, texte);
        ligne.className = 'npf-wx-heure ' + classe;
    });
    const anim = (sel, actif, libelle, possible) => { const b = f.querySelector(sel); npfMeteoTexte(b, actif ? '❚❚ Arrêter' : libelle); b.classList.toggle('active', actif); b.disabled = !possible; };
    anim('#npf-wx-radar-anim', !!etats.radar.lecture, '▶ Animation 1 h', !etats.radar.visible || etats.radar.lecturePossible);
    anim('#npf-wx-vent-anim', !!etats.vent.lecture, '▶ Particules', etats.vent.visible && etats.vent.lecturePossible);
    npfMeteoTexte(f.querySelector('[data-calque="vent"] small'), npfVentPositions().length > NPF_VENT_PREVISION_MAX_H + 1 ? 'AROME jusqu’à +24 h, puis ECMWF' : 'AROME');
    npfMeteoTexte(f.querySelector('#npf-wx-foudre-compte'), etats.foudre.visible ? etats.foudre.compte || '' : '');
    npfMeteoDetailControle(f.querySelector('#npf-wx-vent-heures'), etats.vent.visible ? { ...etats.vent.detail.curseur, id: 'npf-vent-curseur-wx' } : null);
}

(function installerNpfWx() {
    const poser = () => { document.getElementById('npf-wx-button')?.addEventListener('click', e => { e.preventDefault(); ouvrirNpfWx(); }); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', poser, { once: true }); else poser();
})();
function getNpfWxDiagLine() {
    return 'Fenêtre Wx : zones et points VFR ' + (isNpfSiaMasqueParMeteo() ? 'MASQUÉS par le vent ou la foudre' : npfWx.forcer ? 'toujours affichés (case cochée)' : 'selon l’œil et le N');
}
