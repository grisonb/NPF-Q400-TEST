/*
 * v17.79 — calque « Noms des communes » (tuiles raster transparentes) ; essai de fluidité VALIDÉ sur iPad.
 * v17.80 — le calque fait partie de la carte NPF-Q400 V11 (fond sans noms + noms), téléchargés ensemble par
 * « Télécharger la carte NPF-Q400 » (src/280) ; la section d'essai « noms-essai » est supprimée.
 *
 * - Base IndexedDB SÉPARÉE « CalqueNomsCommunes » (sans « NPF » ni préfixe « OfflineMap_ ») : jamais listée
 *   comme carte, jamais un fond ; remplacée (effacée puis réécrite) à chaque téléchargement de la carte, et
 *   supprimée avec la carte NPF-Q400 dans Gestion des Cartes.
 * - Affiché SEULEMENT si la carte affichée est une carte NPF-Q400 « avec calque des noms » (V11) : avec la V10 ou
 *   une carte importée par ZIP (noms déjà imprimés dans la carte), rien n'est créé (pas de noms en double).
 * - Tuile de noms absente (tuile sans aucun nom, non fournie par le serveur) = transparente : lecture locale sans
 *   résultat, aucune image, AUCUNE requête réseau.
 * - Lu et dessiné par la carte NG (carte-gpu.js, depuis la v18.34) : zooms 8 à 13, agrandi au-delà.
 * - v17.87 : plus de case « Afficher les noms des communes » : le calque est toujours affiché sur une carte V11.
 */
const NPF_CALQUE_NOMS_DB_NAME = 'CalqueNomsCommunes';
const NPF_CALQUE_NOMS_PACK = 'Calque_Noms_Communes';
const NPF_CALQUE_NOMS_INFO_KEY = 'npfCalqueNomsCommunesV1';
/* v17.87 — anciennes clés effacées une fois au démarrage : réglage de la case supprimée (v17.80) et restes de
 * l'essai « noms-essai » v17.79 (case, téléchargement et journal de la section d'essai). La clé du calque V11
 * (NPF_CALQUE_NOMS_INFO_KEY) et la base CalqueNomsCommunes ne sont pas touchées. */
const NPF_CALQUE_NOMS_OLD_KEYS = [
    'npfCalqueNomsCommunesAfficheV2',
    'npfCalqueNomsCommunesAfficheV1',
    'npfServerSectionDownloadV1:noms-essai',
    'npfServerSectionLogV1:noms-essai'
];
const NPF_SERVER_MAP_LATEST_KEY = 'npfServerMapLatestV1';

function readNpfCalqueNomsInfo() {
    try {
        const info = JSON.parse(localStorage.getItem(NPF_CALQUE_NOMS_INFO_KEY) || 'null');
        return info && typeof info === 'object' && info.installed ? info : null;
    } catch (_) {
        return null;
    }
}

function removeNpfCalqueNomsOldKeys() {
    NPF_CALQUE_NOMS_OLD_KEYS.forEach(key => {
        try { localStorage.removeItem(key); } catch (_) {}
    });
}

/* Carte NPF-Q400 installée (groupe NPF_France) : version, taille, avec ou sans calque des noms. */
function getNpfInstalledMapDescription() {
    const packs = getInstalledMapPacksSafe().filter(pack => pack && isNpfOfflinePackSelection([pack.name]));
    if (!packs.length) return null;
    const avecNoms = packs.every(pack => pack.calqueNoms === true);
    const version = packs.map(pack => pack.versionCarte).find(Boolean) || '';
    const origine = packs.some(pack => pack.origin === 'serveur') ? 'serveur' : 'import';
    const sizeBytes = packs.reduce((total, pack) => total + (Number(pack.sizeBytes) > 0 ? Number(pack.sizeBytes) : 0), 0);
    return { packs, avecNoms, version, origine, sizeBytes };
}

/* Le calque n'est affiché que sur une carte NPF-Q400 « avec calque des noms » (V11), hors ligne, entièrement active. */
function isNpfCarteAvecNomsActive() {
    try {
        if (!offlineTilesMode || !Array.isArray(activeOfflinePacks) || !activeOfflinePacks.length) return false;
        const installed = getInstalledMapPacksSafe();
        return activeOfflinePacks.every(name => {
            const pack = installed.find(item => item && item.name === name);
            return !!pack && pack.calqueNoms === true && isNpfOfflinePackSelection([name]);
        });
    } catch (_) {
        return false;
    }
}

/* Téléchargement de la carte (src/280) : avant d'effacer l'ancien calque des noms. */
function prepareNpfCalqueNomsDownload() {
    try { localStorage.removeItem(NPF_CALQUE_NOMS_INFO_KEY); } catch (_) {}
    /* v17.88 — carte effacée (téléchargement complet, suppression, réinitialisation) : liste des morceaux oubliée. */
    try { localStorage.removeItem('npfCarteV11MorceauxV1'); localStorage.removeItem('npfCarteV11MajV1'); } catch (_) {}
    try { if (typeof npfCarteMajPlan !== 'undefined') npfCarteMajPlan = null; } catch (_) {}
    npfCarteGpu.module?.libererBases();       // base fermée avant d'être effacée
    refreshNpfCalqueNomsUi();
}

/* Téléchargement de la carte terminé et vérifié (src/280) : calque des noms installé (la page est ensuite rechargée). */
function recordNpfCalqueNomsInstalled(manifest, count) {
    const info = {
        installed: true, tuiles: count, octets: Number(manifest.octetsNoms) || 0,
        version: manifest.versionCarte || '', creeLe: manifest.creeLe || '', installeLe: Date.now(),
        bounds: Array.isArray(manifest.emprise) && manifest.emprise.length === 4 ? manifest.emprise : null
    };
    localStorage.setItem(NPF_CALQUE_NOMS_INFO_KEY, JSON.stringify(info));
    return info;
}

/* Carte NPF-Q400 supprimée dans Gestion des Cartes (src/280) : son calque des noms aussi. */
async function deleteNpfCalqueNomsWithMap() {
    prepareNpfCalqueNomsDownload();
    if (await doesNpfIndexedDatabaseExist(NPF_CALQUE_NOMS_DB_NAME) !== false) {
        await deleteIndexedDatabaseWithTimeoutForNpf(NPF_CALQUE_NOMS_DB_NAME, 15000);
    }
}

function refreshNpfCalqueNomsUi() {
    try { refreshNpfMapInstalledStatus(); } catch (_) {}
}

/* Gestion des Cartes : « Carte NPF-Q400 — V11, 1,5 Go » et « Nouvelle carte disponible : V11 ».
 * checkServer : lecture du manifeste du serveur (à l'ouverture de Gestion des Cartes, si le réseau répond). */
async function refreshNpfMapInstalledStatus({ checkServer = false } = {}) {
    const box = document.getElementById('npf-map-installed-status');
    if (!box) return;
    if (checkServer && typeof NPF_SERVER_MAPS !== 'undefined' && NPF_SERVER_MAPS['npf-q400'] && !npfServerMapDownloadRunning) {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 6000);
            const response = await fetch(`${NPF_SERVER_MAPS['npf-q400'].manifestUrl}?t=${Date.now()}`, { cache: 'no-store', signal: controller.signal });
            clearTimeout(timer);
            if (response.ok) {
                const manifest = await response.json();
                if (manifest && manifest.versionCarte) {
                    /* v17.88 — empreintes des morceaux gardées (DIAG : morceaux à jour / à mettre à jour). */
                    writeNpfJsonStorage(NPF_SERVER_MAP_LATEST_KEY, {
                        versionCarte: manifest.versionCarte, totalOctets: Number(manifest.totalOctets) || 0, creeLe: manifest.creeLe || '', at: Date.now(),
                        morceaux: Array.isArray(manifest.morceaux) ? manifest.morceaux.map(chunk => ({ fichier: chunk && chunk.fichier, sha256: chunk && chunk.sha256 })) : null
                    });
                    try { if (typeof onNpfCarteManifestRead === 'function') onNpfCarteManifestRead(manifest); } catch (_) {}
                }
            }
        } catch (_) {}
    }
    const carte = getNpfInstalledMapDescription();
    const latest = readNpfJsonStorage(NPF_SERVER_MAP_LATEST_KEY, null);
    const lignes = [];
    if (!carte) {
        lignes.push('Carte NPF-Q400 NG v1 installée : aucune.');
    } else {
        const version = carte.version || (carte.origine === 'import' ? 'import manuel (ZIP)' : 'version inconnue');
        const taille = carte.sizeBytes > 0 ? `, ${formatNpfStorageSizeForUser(carte.sizeBytes)}` : '';
        lignes.push(`Carte NPF-Q400 NG v1 — ${version}${taille}${carte.avecNoms ? '' : ' (noms des communes imprimés dans la carte)'}.`);
    }
    let nouvelle = '';
    if (latest && latest.versionCarte && (!carte || carte.version !== latest.versionCarte)) {
        nouvelle = `${carte ? 'Nouvelle carte disponible' : 'Carte disponible'} : ${latest.versionCarte}${latest.totalOctets > 0 ? `, ${formatNpfStorageSizeForUser(latest.totalOctets)}` : ''}.`;
    } else if (carte && typeof npfCarteMajPlan !== 'undefined' && npfCarteMajPlan) {
        /* v17.88 — même version (V11) mais morceaux changés sur le serveur. */
        if (npfCarteMajPlan.etat === 'maj') {
            nouvelle = `Mise à jour disponible : ${npfCarteMajPlan.indices.length} morceau${npfCarteMajPlan.indices.length > 1 ? 'x' : ''}, ${formatNpfStorageSizeForUser(npfCarteMajPlan.octets)} (bouton ci-dessus).`;
        } else if (npfCarteMajPlan.etat === 'complet' && latest && latest.creeLe && carte.packs.some(pack => pack.serverCreeLe && pack.serverCreeLe !== latest.creeLe)) {
            nouvelle = `Nouvelle version de la carte disponible (${npfCarteMajPlan.raison}) : téléchargement complet${latest.totalOctets > 0 ? `, ${formatNpfStorageSizeForUser(latest.totalOctets)}` : ''}.`;
        }
    }
    box.innerHTML = '';
    lignes.forEach(texte => {
        const div = document.createElement('div');
        div.textContent = texte;
        box.appendChild(div);
    });
    if (nouvelle) {
        const div = document.createElement('div');
        div.className = 'npf-map-new-available';
        div.textContent = nouvelle;
        box.appendChild(div);
    }
}

function initNpfCalqueNomsCommunes() {
    removeNpfCalqueNomsOldKeys();
    refreshNpfCalqueNomsUi();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNpfCalqueNomsCommunes, { once: true });
} else {
    initNpfCalqueNomsCommunes();
}

/* DIAG (export) : carte installée, lectures du calque, ouverture de la base, lectures lentes, mémoire,
 * périodes affiché / masqué et lectures du fond pendant ces périodes. */
function appendNpfCalqueNomsDiagLines(lines) {
    const info = readNpfCalqueNomsInfo();
    const carte = getNpfInstalledMapDescription();
    lines.push('');
    lines.push('CALQUE NOMS DES COMMUNES (v17.80)');
    lines.push('Carte NPF-Q400 NG v1 installée : ' + (carte
        ? (carte.version || carte.origine) + ' · ' + (carte.avecNoms ? 'avec calque des noms' : 'noms imprimés dans la carte (calque non affiché)') + ' · ' + formatNpfStorageSizeForUser(carte.sizeBytes)
        : 'aucune') + ' | carte avec noms affichée : ' + (isNpfCarteAvecNomsActive() ? 'oui' : 'non'));
    /* v17.88 — morceaux V11 installés / à jour / à mettre à jour. */
    try { if (typeof describeNpfCarteMorceauxForDiag === 'function') lines.push(describeNpfCarteMorceauxForDiag()); } catch (_) {}
    if (!info) {
        lines.push('Calque non installé.');
        return;
    }
    lines.push('Installé : ' + info.tuiles + ' tuiles, version ' + info.version + ', base ' + NPF_CALQUE_NOMS_DB_NAME + ' | toujours affiché sur la V11, dessiné par la carte NG');
}
