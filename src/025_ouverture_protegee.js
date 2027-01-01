
/* ==========================================================================
   v18.33 — OUVERTURE PROTÉGÉE : trace de chaque étape et mode allégé après une ouverture ratée
   - Chaque étape du démarrage est gardée avec la mémoire estimée (images du trafic comprises) et le nombre d'éléments Leaflet. Si iPadOS arrête
     l'app, la trace de cette ouverture est dans le DIAG suivant.
   - Ensuite une ligne par minute, tant que l'app est à l'écran. Ouverture « finie » après 60 s à l'écran. Une page quittée, passée en arrière-plan ou rechargée volontairement (mise à jour) n'est pas ratée.
   - MODE ALLÉGÉ après une ouverture ratée : SafeSky limité aux avions suivis, carte GPU non ouverte ; après deux ratées de suite ou plus, lignes HT et Routes
     masquées aussi. Message avec un bouton « Réglage normal ». Les réglages gardés ne changent pas : l'ouverture suivante est normale si celle-ci se
     termine. Les zones SIA restent toujours affichées.
   ========================================================================== */
const NPF_OUVERTURE_CLE = 'npfQ400TestOuvertureV1';
const NPF_OUVERTURE_RATEE_CLE = 'npfQ400TestOuvertureRateeV1';
const NPF_OUVERTURE_FINIE_MS = 60000;
const npfOuverture = window.npfOuverture = (() => {
    const lire = cle => { try { const v = JSON.parse(localStorage.getItem(cle) || 'null'); return v && Number.isFinite(v.a) ? v : null; } catch (_) { return null; } };
    const memorise = cle => { try { return localStorage.getItem(cle) === 'true'; } catch (_) { return false; } };
    const avant = lire(NPF_OUVERTURE_CLE);
    const voulu = !!avant && (Number(window.__npfRechargementVoulu) || 0) >= avant.a;
    const ratee = !!avant && avant.etat === 'ouverture' && !voulu, arreteeApres = !!avant && avant.etat === 'finie' && !avant.fermee && !voulu;
    const echecs = !avant || avant.etat === 'finie' ? 0 : (Number(avant.echecs) || 0) + (ratee ? 1 : 0);
    if (ratee || arreteeApres) try { localStorage.setItem(NPF_OUVERTURE_RATEE_CLE, JSON.stringify(avant)); } catch (_) {}
    const O = {
        allegee: echecs > 0, echecs, derniereRatee: lire(NPF_OUVERTURE_RATEE_CLE),
        suivisSeulement: echecs > 0, calquesMasques: echecs > 1,
        moi: { a: Date.now(), v: String(window.APP_VERSION || ''), etat: 'ouverture', echecs, etapes: [] }
    };
    let visibleMs = 0, ecritA = -Infinity, minuterie = null, mesureA = -Infinity, mesure = null;
    const ecrire = () => {
        clearTimeout(minuterie);
        minuterie = null;
        ecritA = performance.now();
        try { localStorage.setItem(NPF_OUVERTURE_CLE, JSON.stringify(O.moi)); } catch (_) {}
    };
    const mesurer = () => {
        const t = performance.now();
        if (mesure && t - mesureA < 250) return mesure;
        let mo = null, avions = null, leaflet = null, n = null;
        try { const e = estimerNpfMemoire(); mo = e.mo; avions = e.elementsMo; } catch (_) {}
        try { leaflet = Object.keys(map._layers).length; } catch (_) {}
        try { n = trafficMarkerRegistry.size; } catch (_) {}
        mesureA = performance.now();
        return (mesure = { mo, avions, leaflet, n });
    };
    O.etape = nom => {
        if (O.moi.etat === 'quittee' || O.moi.fermee) return;
        const m = mesurer();
        O.moi.etapes.push([Math.round(performance.now() / 100) / 10, String(nom).slice(0, 70), m.mo, m.avions, m.leaflet, m.n]);
        if (O.moi.etapes.length > 90) O.moi.etapes.splice(1, 1);
        if (performance.now() - ecritA > 150) ecrire(); else minuterie = minuterie || setTimeout(ecrire, 150);
    };
    const quitter = () => { if (O.moi.etat === 'ouverture') O.moi.etat = 'quittee'; O.moi.fermee = true; ecrire(); };
    const revenir = () => { if (!O.moi.fermee || document.visibilityState === 'hidden') return; O.moi.fermee = false; if (O.moi.etat === 'quittee') O.moi.etat = 'ouverture'; O.etape('retour à l’écran'); };
    window.addEventListener('pagehide', quitter);
    window.addEventListener('pageshow', revenir);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') quitter(); else revenir(); });
    if (document.visibilityState === 'hidden') { O.moi.etat = 'quittee'; O.moi.fermee = true; }
    ecrire();
    setInterval(() => {
        if (O.moi.fermee) return;
        visibleMs += 2500;
        if (O.moi.etat === 'ouverture' || visibleMs % 60000 === 0) O.etape('à l’écran depuis ' + Math.round(visibleMs / 1000) + ' s');
        if (O.moi.etat !== 'ouverture' || visibleMs < NPF_OUVERTURE_FINIE_MS) return;
        O.moi.etat = 'finie';
        ecrire();
    }, 2500);
    /* Retour au réglage gardé, sans rechargement. */
    O.reglageNormal = () => {
        O.suivisSeulement = false;
        O.etape('réglage normal demandé');
        if (O.calquesMasques) {
            O.calquesMasques = false;
            if (!showHighVoltageLinesLayer && memorise('showHighVoltageLinesLayer')) toggleHighVoltageLinesLayer(true, { silent: true, retry: true, source: 'reglage-normal' });
            if (!showRoadOverlayLayer && memorise('showRoadOverlayLayer')) toggleRoadOverlayLayer(true, { silent: true, source: 'reglage-normal' });
        }
        if (showTrafficLayer) refreshTrafficLayer({ force: true, reason: 'reglage-normal' });
        if (isNpfCarteGpuDemandee()) ouvrirNpfCarteGpu();
    };
    if (O.allegee) window.addEventListener('load', () => setTimeout(() => afficherNpfCarteGpuMessage(
        'MODE ALLÉGÉ — NPF-Q400 s’est arrêtée ' + (echecs > 1 ? echecs + ' fois de suite ' : '') + 'pendant son ouverture. SafeSky : avions suivis seulement. Carte GPU ' + (npfCarteGpu.retours.length ? 'désactivée (arrêt pendant sa dernière ouverture).' : 'non ouverte.')
            + (echecs > 1 ? ' Lignes HT et Routes masquées.' : '') + ' Zones SIA affichées. Tes réglages sont gardés.',
        { dureeMs: 0, boutons: [{ texte: 'Réglage normal', action: O.reglageNormal }, { texte: 'Rester en mode allégé', secondaire: true }] }), 1500), { once: true });
    O.lignes = lines => {
        const etapes = (x, n) => x.etapes.slice(-n).forEach(([s, nom, mo, avions, leaflet, n]) => lines.push('  ' + String(s).replace('.', ',') + ' s | ' + nom + ' | '
            + (mo === null ? 'mémoire —' : 'mémoire estimée ' + (mo + (avions || 0)) + ' Mo (images du trafic ' + (avions || 0) + ')') + ' | avions ' + (n ?? '—') + ' | éléments Leaflet ' + (leaflet ?? '—')));
        lines.push('Ouverture protégée : ' + (O.allegee ? 'MODE ALLÉGÉ (' + echecs + ' ouverture(s) ratée(s) de suite)' + (O.suivisSeulement ? '' : ', réglage normal repris') : 'normale') + ' | cette ouverture : ' + O.moi.etat
            + ' | précédente : ' + (!avant ? 'inconnue' : ratee ? 'ARRÊTÉE avant la fin' : arreteeApres ? 'ARRÊTÉE après l’ouverture, app à l’écran' : avant.etat === 'ouverture' ? 'rechargement voulu' : avant.etat));
        etapes(O.moi, 12);
        const r = O.derniereRatee;
        if (r) { lines.push('Dernier arrêt de l’app à l’écran : ' + new Date(r.a).toLocaleString('fr-FR') + ' | ' + r.v + ' | étapes et minutes avant l’arrêt :'); etapes(r, 40); }
    };
    return O;
})();
