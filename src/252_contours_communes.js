/* ==========================================================================
 * v18.34 — CONTOURS DES COMMUNES DÉTAILLÉS (ADMIN EXPRESS de l'IGN)
 * Fichier fabriqué sur le PC : tuiles vectorielles (zooms 8 à 12, plusieurs niveaux de détail), découpées en morceaux.
 * - Téléchargé depuis le VPS comme les cartes (« Cartes Offline »), avec reprise. Chaque morceau est gardé entier sous son
 *   empreinte SHA-256 : une mise à jour ne télécharge que les morceaux changés, et les contours installés restent en service jusqu'au bout.
 * - La carte NG ne lit que les tuiles de l'écran : un bout de morceau (1 à 57 Ko), jamais le fichier entier.
 * - Tant que le fichier n'est pas installé : contours simplifiés de l'app (src/250), sans erreur.
 * Le fichier simplifié (communes-500m) reste : il donne la commune « Survolée » et le nom des feux.
 * Morceau = « NPFTUIL1 », nombre de tuiles (u32), puis par tuile z, x, y, début, longueur (5 × u32), puis les tuiles (gzip).
 * ========================================================================== */
const NPF_CONTOURS_DB = 'ContoursCommunes';
const NPF_CONTOURS_FICHE = 'fiche';
const npfContours = { etat: 'non lu', fiche: null, tuiles: new Map(), revision: 0, lectures: 0, pire: 0, erreurs: 0, erreur: '', pret: null, noms: '' };

function ouvrirNpfContoursDb() {
    return new Promise((resolve, reject) => {
        let perdu = false;
        const d = indexedDB.open(NPF_CONTOURS_DB, 1), delai = setTimeout(() => { perdu = true; reject(new Error('base des contours : pas de réponse en 10 s')); }, 10000);
        d.onupgradeneeded = () => d.result.createObjectStore('morceaux');
        d.onsuccess = () => { clearTimeout(delai); if (perdu) d.result.close(); else resolve(d.result); };
        d.onerror = () => reject(d.error);
        d.onblocked = () => reject(new Error('base des contours occupée'));
    });
}
/* Une opération, base refermée ensuite. action(store) rend une requête ou rien. */
async function avecNpfContoursDb(mode, action) {
    const db = await ouvrirNpfContoursDb();
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction('morceaux', mode), r = action(tx.objectStore('morceaux'));
            tx.oncomplete = () => resolve(r ? r.result : undefined);
            tx.onerror = tx.onabort = () => reject(tx.error || new Error('écriture interrompue'));
        });
    } finally { db.close(); }
}

/* Table des tuiles d'un morceau : seul le début du fichier est lu. */
async function lireNpfContoursTable(blob, sha) {
    const tete = await blob.slice(0, 12).arrayBuffer();
    if (new TextDecoder().decode(tete.slice(0, 8)) !== 'NPFTUIL1') throw new Error('morceau inconnu');
    const n = new DataView(tete).getUint32(8, true), t = new DataView(await blob.slice(12, 12 + n * 20).arrayBuffer());
    const lues = [];
    for (let i = 0; i < n; i += 1) {
        const v = k => t.getUint32(i * 20 + k * 4, true);
        if (v(3) + v(4) > blob.size) throw new Error('morceau incomplet');
        lues.push([`${v(0)}/${v(1)}/${v(2)}`, { sha, debut: v(3), octets: v(4) }]);
    }
    return lues;
}

/* Fichier installé : table en mémoire (moins de 2 Mo), morceaux laissés dans la base. */
async function ouvrirNpfContours() {
    try {
        const fiche = await avecNpfContoursDb('readonly', s => s.get(NPF_CONTOURS_FICHE));
        if (!fiche) { npfContours.etat = 'absent'; npfContours.fiche = null; return false; }
        const tuiles = new Map(), blobs = new Map();
        await avecNpfContoursDb('readonly', s => { fiche.morceaux.forEach(m => { const r = s.get(m.sha256); r.onsuccess = () => { if (r.result) blobs.set(m.sha256, r.result); }; }); });
        const absent = fiche.morceaux.find(m => !blobs.has(m.sha256));
        if (absent) throw new Error(`morceau ${absent.fichier} absent`);
        for (const lues of await Promise.all(fiche.morceaux.map(m => lireNpfContoursTable(blobs.get(m.sha256), m.sha256)))) lues.forEach(([k, v]) => tuiles.set(k, v));
        Object.assign(npfContours, { etat: 'prêt', fiche, tuiles, blobs, erreur: '' });
        npfContours.revision += 1;
        return true;
    } catch (e) {
        Object.assign(npfContours, { etat: 'illisible', fiche: null, erreur: String(e && e.message || e) });
        npfContours.tuiles.clear();
        return false;
    }
}
/* Une lecture ratée est retentée à l'allumage suivant du calque. */
function preparerNpfContours() {
    return npfContours.pret || (npfContours.pret = ouvrirNpfContours().then(ok => {
        if (npfContours.etat === 'illisible') npfContours.pret = null;
        majNpfContoursCarte();
        if (ok && areCommunesVisible && hasLoadedCommunes) scheduleCommunesLayerAppearanceRefresh(0);
        return ok;
    }));
}
function sontNpfContoursPrets() { return npfContours.etat === 'prêt'; }

/* Tuile demandée par la carte NG : rend les octets décompressés, ou null (hors de France). */
async function lireNpfContoursTuile(z, x, y, signal) {
    const t = npfContours.tuiles.get(`${z}/${x}/${y}`);
    if (!t) return null;
    const t0 = performance.now();
    const lire = async blob => new Response(new Response(await blob.slice(t.debut, t.debut + t.octets).arrayBuffer()).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    let donnees;
    try {
        donnees = await lire(npfContours.blobs.get(t.sha));
    } catch (e) {
        if (signal && signal.aborted) throw e;
        /* Retour de veille : iPadOS peut avoir refermé le fichier ; on le redemande à la base. */
        try {
            const blob = await avecNpfContoursDb('readonly', s => s.get(t.sha));
            npfContours.blobs.set(t.sha, blob);
            donnees = await lire(blob);
        } catch (e2) {
            npfContours.erreurs += 1;
            npfContours.erreur = String(e2 && e2.message || e2);
            throw e2;
        }
    }
    npfContours.lectures += 1;
    npfContours.pire = Math.max(npfContours.pire, performance.now() - t0);
    return donnees;
}

/* Carte NG : contours détaillés visibles ou non (sous le seuil d'affichage, la couche ne demande aucune tuile), et noms de la carte masqués
 * à partir de ce seuil quand l'app écrit les siens. */
function majNpfContoursCarte() {
    const module = npfCarteGpu.module;
    if (!module) return;
    module.contoursCommunes(areCommunesVisible && sontNpfContoursPrets(), npfContours.revision);
    module.masquerNomsCarte(areCommunesVisible && hasLoadedCommunes);
}

/* Un seul nom par commune, calque Communes allumé :
 * - carte NPF-Q400 V11 : ses noms sont un calque à part, et il n'écrit à 2-3 NM que les localités de plus de 300 habitants. Il est masqué, l'app
 *   écrit TOUTES les communes ;
 * - cartes OACI : l'app écrit les noms (la carte n'en a presque pas) ;
 * - carte NPF-Q400 V10 ou ZIP, IGN, OSM : noms imprimés dans le fond, impossibles à masquer ; l'app n'ajoute pas les siens. */
function doitNpfEcrireNomsCommunes() {
    const appNoms = isCurrentOfflineOaciMap() || (fondNpfCarteGpu().npf && !!npfCarteGpu.module?.nomsSepares());
    npfContours.noms = appNoms ? 'écrits par l’app, une fois' : 'ceux du fond de carte';
    return appNoms;
}

function getNpfContoursDiagLine() {
    const c = npfContours, mo = o => (o / 1048576).toFixed(1).replace('.', ',') + ' Mo';
    const etat = c.etat === 'prêt'
        ? `DÉTAILLÉS, IGN ADMIN EXPRESS du ${c.fiche.version}, ${c.fiche.morceaux.length} morceaux, ${mo(c.fiche.octets)}, ${c.tuiles.size} tuiles | ${c.lectures} lues, ${Math.round(c.pire)} ms au plus, ${c.erreurs} erreur(s)`
        : `simplifiés (fichier détaillé ${c.etat === 'illisible' ? 'illisible : ' + c.erreur : c.etat === 'absent' ? 'pas téléchargé : « Cartes Offline »' : 'pas encore lu'})`;
    return `Contours des communes : ${etat}${c.noms ? ' | noms : ' + c.noms : ''}`;
}

/* ---------- Téléchargement (src/280 : même manifeste, même reprise, mêmes messages) ---------- */
async function lireNpfContoursPresents() {
    const cles = await avecNpfContoursDb('readonly', s => s.getAllKeys());
    return new Set((cles || []).map(String));
}
function rangerNpfContoursMorceau(chunk, buffer) {
    return avecNpfContoursDb('readwrite', s => { s.put(new Blob([buffer]), String(chunk.sha256)); });
}
async function telechargerNpfContours(cfg) {
    const dire = (texte, pct, o = {}) => showNpfServerMapProgress(texte, pct, { advice: false, ...o }, cfg);
    if (npfServerMapPrefetching) return;
    npfServerMapPrefetching = true;
    let manifest, manque, octets;
    try {
        dire('Lecture du manifeste…', null);
        manifest = await fetchNpfServerMapManifest(cfg);
        const presents = await lireNpfContoursPresents();
        manque = manifest.morceaux.filter(m => !presents.has(String(m.sha256)));
        octets = manque.reduce((t, m) => t + Number(m.octets), 0);
    } catch (error) {
        const m = error && error.message ? error.message : String(error);
        dire(/code 404/.test(m) ? 'Contours détaillés pas encore disponibles sur le serveur. Les contours actuels restent affichés.' : `Serveur injoignable (${m}). Rien n'a changé.`, null, { error: true });
        return;
    } finally { npfServerMapPrefetching = false; }
    const installee = npfContours.fiche;
    if (!manque.length && installee && installee.creeLe === manifest.creeLe) { dire(`Contours des communes déjà à jour (IGN, ${manifest.versionContenu}).`, 100); return; }
    const taille = formatNpfStorageSizeForUser(octets);
    if (!await npfConfirmInApp(installee || manque.length < manifest.morceaux.length
        ? `Contours des communes (IGN, ${manifest.versionContenu}) : reste ${taille} à télécharger (${manque.length} morceau(x) sur ${manifest.morceaux.length}). Utilise le Wi-Fi.`
        : `Contours détaillés des communes (IGN, ${manifest.versionContenu}), ${taille} : utilise le Wi-Fi. Les contours actuels restent affichés jusqu'à la fin.`)) return;
    const libre = await estimateNpfServerMapFreeBytes();
    if (libre !== null && libre < octets * 2 + 50 * 1048576) { dire(`Place insuffisante : ${formatNpfStorageSizeForUser(libre)} disponibles. Rien n'a été téléchargé.`, 0, { error: true }); return; }

    npfServerMapDownloadRunning = true;
    npfServerSectionRunningId = cfg.id;
    isZipImportRunning = true;
    refreshNpfServerMapDownloadButton();
    writeNpfJsonStorage(cfg.logKey, { mapId: cfg.id, version: APP_VERSION, startedAt: Date.now(), versionCarte: manifest.versionContenu, creeLe: manifest.creeLe, total: manque.length, events: [], chunks: [] });
    let message = '', erreur = false;
    try {
        addNpfServerMapLogEvent(`début : ${manque.length} morceau(x) sur ${manifest.morceaux.length}, ${taille}`, {}, cfg);
        await requestNpfServerMapWakeLock();
        const state = { totalOctets: octets, doneOctets: 0 }, context = { state, mapConfig: cfg, manifest: { ...manifest, morceaux: manque } };
        for (let i = 0; i < manque.length; i += 1) {
            await downloadAndStoreNpfServerMapChunk(context, i);
            state.doneOctets += Number(manque[i].octets);
        }
        dire('99 % — vérification…', 99);
        let tuiles = 0;
        for (const m of manifest.morceaux) tuiles += (await lireNpfContoursTable(await avecNpfContoursDb('readonly', s => s.get(String(m.sha256))), '')).length;
        if (tuiles !== Number(manifest.totalTuiles)) throw new Error(`${tuiles} tuiles au lieu de ${manifest.totalTuiles}`);
        const gardes = new Set([NPF_CONTOURS_FICHE, ...manifest.morceaux.map(m => String(m.sha256))]);
        const fiche = { version: manifest.versionContenu, creeLe: manifest.creeLe, octets: Number(manifest.totalOctets), morceaux: manifest.morceaux.map(m => ({ fichier: m.fichier, sha256: String(m.sha256) })) };
        const anciens = [...await lireNpfContoursPresents()].filter(k => !gardes.has(k));
        /* Bascule et retrait des anciens morceaux en une seule opération. */
        await avecNpfContoursDb('readwrite', s => { s.put(fiche, NPF_CONTOURS_FICHE); anciens.forEach(k => s.delete(k)); });
        if (!await ouvrirNpfContours()) throw new Error(npfContours.erreur || 'contours illisibles');
        addNpfServerMapLogEvent(`terminé et vérifié : ${tuiles} tuiles, ${anciens.length} ancien(s) morceau(x) retiré(s)`, {}, cfg);
        message = `100 % — contours des communes installés et vérifiés (IGN, ${manifest.versionContenu}).`;
        majNpfContoursCarte();
        scheduleCommunesLayerAppearanceRefresh(0);
    } catch (error) {
        erreur = true;
        message = `Téléchargement arrêté : ${error && error.message || error}. Les contours actuels restent affichés ; appuie de nouveau pour reprendre là où il s'est arrêté.`;
        addNpfServerMapLogEvent('arrêt : ' + (error && error.message || error), {}, cfg);
    } finally {
        npfServerMapDownloadRunning = false;
        npfServerSectionRunningId = '';
        isZipImportRunning = false;
        releaseNpfServerMapWakeLock();
        refreshNpfServerMapDownloadButton();
        dire(message, erreur ? null : 100, { error: erreur });
    }
}
