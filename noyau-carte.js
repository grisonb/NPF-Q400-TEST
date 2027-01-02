/* ==========================================================================
   NPF-Q400 TEST v18.34 — noyau de la « Carte NPF-Q400 NG v1 ». Remplace la bibliothèque Leaflet.
   Il ne dessine PAS la carte : MapLibre (carte-gpu.js) le fait. Il garde ce que l'app utilise partout :
   - la vue (centre, échelle) et les conversions position <-> écran (Mercator, mêmes formules et mêmes arrondis qu'avant) ;
   - les groupes, marqueurs, traits et cercles posés par l'app (src/450 et src/451 les relisent pour la carte NG v1) ;
   - les fenêtres, les étiquettes et les zones de toucher.
   Mêmes noms de fonctions qu'avant (objet « L ») : les règles de vol et les fenêtres de l'app n'ont pas été réécrites.
   Aucune dalle, aucun geste, aucun grand dessin en mémoire.
   ========================================================================== */
(function () {
'use strict';
let numero = 0;
const stamp = o => { if (!('_leaflet_id' in o)) o._leaflet_id = ++numero; return o._leaflet_id; };
const setOptions = (o, options) => { if (!Object.prototype.hasOwnProperty.call(o, 'options')) o.options = o.options ? Object.create(o.options) : {}; for (const k in options) o.options[k] = options[k]; return o.options; };
const template = (s, d) => s.replace(/\{ *([\w_ -]+) *\}/g, (_, k) => { let v = d[k]; if (v === undefined) throw new Error('valeur absente : ' + k); if (typeof v === 'function') v = v(d); return v; });
const arr = Array.isArray;

/* ---------- Classes ---------- */
function Class() {}
Class.extend = function (props) {
    const parent = this, Nouvelle = function (...a) { setOptions(this); if (this.initialize) this.initialize(...a); };
    Nouvelle.prototype = Object.create(parent.prototype, { constructor: { value: Nouvelle, writable: true, configurable: true } });
    Object.keys(parent).forEach(k => { if (k !== 'prototype' && k !== '__super__') Nouvelle[k] = parent[k]; });
    Nouvelle.__super__ = parent.prototype;
    const p = { ...props };
    if (p.statics) { Object.assign(Nouvelle, p.statics); delete p.statics; }
    if (p.options) p.options = Object.assign(parent.prototype.options ? Object.create(parent.prototype.options) : {}, p.options);
    Object.assign(Nouvelle.prototype, p);
    return Nouvelle;
};

/* ---------- Points, cadres, positions ---------- */
class Point {
    constructor(x, y, arrondi) { this.x = arrondi ? Math.round(x) : x; this.y = arrondi ? Math.round(y) : y; }
    clone() { return new Point(this.x, this.y); }
    add(p) { p = point(p); return new Point(this.x + p.x, this.y + p.y); }
    subtract(p) { p = point(p); return new Point(this.x - p.x, this.y - p.y); }
    divideBy(n) { return new Point(this.x / n, this.y / n); }
    multiplyBy(n) { return new Point(this.x * n, this.y * n); }
    round() { return new Point(this.x, this.y, true); }
    floor() { return new Point(Math.floor(this.x), Math.floor(this.y)); }
    ceil() { return new Point(Math.ceil(this.x), Math.ceil(this.y)); }
    trunc() { return new Point(Math.trunc(this.x), Math.trunc(this.y)); }
    distanceTo(p) { p = point(p); return Math.hypot(p.x - this.x, p.y - this.y); }
    equals(p) { p = point(p); return p.x === this.x && p.y === this.y; }
    contains(p) { p = point(p); return Math.abs(p.x) <= Math.abs(this.x) && Math.abs(p.y) <= Math.abs(this.y); }
    toString() { return `Point(${this.x}, ${this.y})`; }
}
const point = (x, y, r) => (x instanceof Point ? x : arr(x) ? new Point(x[0], x[1]) : x === undefined || x === null ? x : typeof x === 'object' && 'x' in x ? new Point(x.x, x.y) : new Point(x, y, r));
class Bounds {
    constructor(a, b) { if (!a) return; (b ? [a, b] : a).forEach(p => this.extend(p)); }
    extend(p) { if (!p) return this; if (p instanceof Bounds || (arr(p) && typeof p[0] === 'object')) { const q = bounds(p); if (q.min) { this.extend(q.min); this.extend(q.max); } return this; } p = point(p); if (!this.min) { this.min = p.clone(); this.max = p.clone(); } else { this.min.x = Math.min(p.x, this.min.x); this.max.x = Math.max(p.x, this.max.x); this.min.y = Math.min(p.y, this.min.y); this.max.y = Math.max(p.y, this.max.y); } return this; }
    isValid() { return !!(this.min && this.max); }
    getSize() { return this.max.subtract(this.min); }
    getCenter(r) { return point((this.min.x + this.max.x) / 2, (this.min.y + this.max.y) / 2, r); }
    getTopLeft() { return this.min; }
    getBottomRight() { return this.max; }
    contains(o) { const b = o instanceof Point || (arr(o) && typeof o[0] === 'number') ? new Bounds(point(o), point(o)) : bounds(o); return b.min.x >= this.min.x && b.max.x <= this.max.x && b.min.y >= this.min.y && b.max.y <= this.max.y; }
    intersects(b) { b = bounds(b); return b.max.x >= this.min.x && b.min.x <= this.max.x && b.max.y >= this.min.y && b.min.y <= this.max.y; }
}
const bounds = (a, b) => (!a || a instanceof Bounds ? a : new Bounds(a, b));
const RAD = Math.PI / 180, R = 6378137, LAT_MAX = 85.0511287798;
const distance = (a, b) => { const A = a.lat * RAD, B = b.lat * RAD, s1 = Math.sin((b.lat - a.lat) * RAD / 2), s2 = Math.sin((b.lng - a.lng) * RAD / 2), h = s1 * s1 + Math.cos(A) * Math.cos(B) * s2 * s2; return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)); };
class LatLng {
    constructor(lat, lng, alt) { if (isNaN(lat) || isNaN(lng)) throw new Error(`Invalid LatLng object: (${lat}, ${lng})`); this.lat = +lat; this.lng = +lng; if (alt !== undefined) this.alt = +alt; }
    equals(o, marge) { if (!o) return false; o = latLng(o); return Math.max(Math.abs(this.lat - o.lat), Math.abs(this.lng - o.lng)) <= (marge === undefined ? 1e-9 : marge); }
    toString(n) { const f = v => String(n === false ? v : Math.round(v * 10 ** (n || 6)) / 10 ** (n || 6)); return `LatLng(${f(this.lat)}, ${f(this.lng)})`; }
    distanceTo(o) { return distance(this, latLng(o)); }
    wrap() { const l = this.lng; return new LatLng(this.lat, l === 180 ? l : ((l + 180) % 360 + 360) % 360 - 180, this.alt); }
    toBounds(m) { const a = 180 * m / 40075017, b = a / Math.cos(RAD * this.lat); return latLngBounds([this.lat - a, this.lng - b], [this.lat + a, this.lng + b]); }
    clone() { return new LatLng(this.lat, this.lng, this.alt); }
}
function latLng(a, b, c) {
    if (a instanceof LatLng) return a;
    if (arr(a) && typeof a[0] !== 'object') return a.length === 3 ? new LatLng(a[0], a[1], a[2]) : a.length === 2 ? new LatLng(a[0], a[1]) : null;
    if (a === undefined || a === null) return a;
    if (typeof a === 'object' && 'lat' in a) return new LatLng(a.lat, 'lng' in a ? a.lng : a.lon, a.alt);
    return b === undefined ? null : new LatLng(a, b, c);
}
class LatLngBounds {
    constructor(a, b) { if (!a) return; (b ? [a, b] : a).forEach(p => this.extend(p)); }
    extend(o) {
        let so, ne;
        if (o instanceof LatLng) so = ne = o;
        else if (o instanceof LatLngBounds) { so = o._southWest; ne = o._northEast; if (!so || !ne) return this; }
        else return o ? this.extend(latLng(o) || latLngBounds(o)) : this;
        if (!this._southWest) { this._southWest = new LatLng(so.lat, so.lng); this._northEast = new LatLng(ne.lat, ne.lng); }
        else { const s = this._southWest, n = this._northEast; s.lat = Math.min(so.lat, s.lat); s.lng = Math.min(so.lng, s.lng); n.lat = Math.max(ne.lat, n.lat); n.lng = Math.max(ne.lng, n.lng); }
        return this;
    }
    pad(k) { const s = this._southWest, n = this._northEast, h = Math.abs(s.lat - n.lat) * k, l = Math.abs(s.lng - n.lng) * k; return new LatLngBounds(new LatLng(s.lat - h, s.lng - l), new LatLng(n.lat + h, n.lng + l)); }
    getCenter() { return new LatLng((this._southWest.lat + this._northEast.lat) / 2, (this._southWest.lng + this._northEast.lng) / 2); }
    getSouthWest() { return this._southWest; } getNorthEast() { return this._northEast; }
    getNorthWest() { return new LatLng(this.getNorth(), this.getWest()); } getSouthEast() { return new LatLng(this.getSouth(), this.getEast()); }
    getWest() { return this._southWest.lng; } getSouth() { return this._southWest.lat; } getEast() { return this._northEast.lng; } getNorth() { return this._northEast.lat; }
    contains(o) { const q = (arr(o) && typeof o[0] === 'number') || o instanceof LatLng || 'lat' in o ? latLng(o) : latLngBounds(o), a = q instanceof LatLngBounds ? q._southWest : q, b = q instanceof LatLngBounds ? q._northEast : q, s = this._southWest, n = this._northEast; return a.lat >= s.lat && b.lat <= n.lat && a.lng >= s.lng && b.lng <= n.lng; }
    intersects(b) { b = latLngBounds(b); const s = this._southWest, n = this._northEast, a = b._southWest, c = b._northEast; return c.lat >= s.lat && a.lat <= n.lat && c.lng >= s.lng && a.lng <= n.lng; }
    toBBoxString() { return [this.getWest(), this.getSouth(), this.getEast(), this.getNorth()].join(','); }
    equals(b, m) { b = latLngBounds(b); return !!b && this._southWest.equals(b._southWest, m) && this._northEast.equals(b._northEast, m); }
    isValid() { return !!(this._southWest && this._northEast); }
}
const latLngBounds = (a, b) => (a instanceof LatLngBounds ? a : new LatLngBounds(a, b));
const echelle = z => 256 * Math.pow(2, z);
const projeter = (q, z) => { const s = echelle(z), sin = Math.sin(Math.max(Math.min(LAT_MAX, q.lat), -LAT_MAX) * RAD); return new Point(s * (q.lng / 360 + 0.5), s * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI))); };
const deprojeter = (p, z) => { const s = echelle(z); return new LatLng((2 * Math.atan(Math.exp((0.5 - p.y / s) * 2 * Math.PI)) - Math.PI / 2) / RAD, (p.x / s - 0.5) * 360); };

/* ---------- Éléments de page et événements de page ---------- */
const DomUtil = {
    create(nom, classe, parent) { const e = document.createElement(nom); e.className = classe || ''; if (parent) parent.appendChild(e); return e; },
    remove(e) { if (e && e.parentNode) e.parentNode.removeChild(e); },
    empty(e) { while (e.firstChild) e.removeChild(e.firstChild); },
    addClass(e, c) { String(c).split(/\s+/).filter(Boolean).forEach(x => e.classList.add(x)); },
    removeClass(e, c) { String(c).split(/\s+/).filter(Boolean).forEach(x => e.classList.remove(x)); },
    hasClass: (e, c) => e.classList.contains(c),
    setPosition(e, p) { e._leaflet_pos = p; e.style.transform = `translate3d(${p.x}px,${p.y}px,0)`; },
    getPosition: e => e._leaflet_pos || new Point(0, 0)
};
const DomEvent = {
    on(e, noms, f, ctx) { noms.split(/\s+/).forEach(n => { const g = ev => f.call(ctx || e, ev); ((e.__noyau = e.__noyau || []).push([n, f, ctx, g])); e.addEventListener(n, g, { passive: false }); }); return DomEvent; },
    off(e, noms, f, ctx) { const l = e.__noyau || []; noms.split(/\s+/).forEach(n => { for (let i = l.length - 1; i >= 0; i -= 1) if (l[i][0] === n && (!f || l[i][1] === f) && (!ctx || l[i][2] === ctx)) { e.removeEventListener(n, l[i][3]); l.splice(i, 1); } }); return DomEvent; },
    stopPropagation(e) { if (e.stopPropagation) e.stopPropagation(); else if (e.originalEvent) e.originalEvent._stopped = true; else e.cancelBubble = true; return DomEvent; },
    preventDefault(e) { if (e.preventDefault) e.preventDefault(); else e.returnValue = false; return DomEvent; },
    stop(e) { DomEvent.preventDefault(e); DomEvent.stopPropagation(e); return DomEvent; },
    disableScrollPropagation(e) { DomEvent.on(e, 'wheel', DomEvent.stopPropagation); return DomEvent; },
    disableClickPropagation(e) { DomEvent.on(e, 'mousedown touchstart dblclick contextmenu', DomEvent.stopPropagation); e._leaflet_disable_click = true; return DomEvent; }
};

/* ---------- Événements ---------- */
const Evented = Class.extend({
    on(noms, f, ctx) { if (typeof noms === 'object') { Object.keys(noms).forEach(n => this.on(n, noms[n], f)); return this; } noms.split(/\s+/).filter(Boolean).forEach(n => this._ecouter(n, f, ctx, false)); return this; },
    once(noms, f, ctx) { if (typeof noms === 'object') { Object.keys(noms).forEach(n => this.once(n, noms[n], f)); return this; } noms.split(/\s+/).filter(Boolean).forEach(n => this._ecouter(n, f, ctx, true)); return this; },
    _ecouter(n, f, ctx, une) { if (typeof f !== 'function') { console.warn('écouteur inattendu', typeof f); return; } const e = this._events = this._events || {}, l = e[n] = e[n] || [], c = ctx === this ? undefined : ctx; if (l.some(x => x.f === f && x.c === c)) return; e[n] = [...l, { f, c, une }]; },
    off(noms, f, ctx) {
        if (noms === undefined) { delete this._events; return this; }
        if (typeof noms === 'object') { Object.keys(noms).forEach(n => this.off(n, noms[n], f)); return this; }
        const e = this._events;
        if (e) noms.split(/\s+/).filter(Boolean).forEach(n => { if (!e[n]) return; if (!f) { delete e[n]; return; } const c = ctx === this ? undefined : ctx; e[n] = e[n].map(x => { if (x.f === f && x.c === c) { x.mort = true; return null; } return x; }).filter(Boolean); });
        return this;
    },
    fire(type, donnees, propager) {
        if (!this.listens(type, propager)) return this;
        const ev = Object.assign({}, donnees, { type, target: this, sourceTarget: (donnees && donnees.sourceTarget) || this });
        const l = this._events && this._events[type];
        if (l) l.forEach(x => { if (x.mort) return; if (x.une) this.off(type, x.f, x.c); x.f.call(x.c || this, ev); });
        if (propager) this._versParents(ev);
        return this;
    },
    listens(type, propager) { if (this._events && this._events[type] && this._events[type].length) return true; return !!propager && Object.values(this._eventParents || {}).some(p => p.listens(type, true)); },
    addEventParent(o) { (this._eventParents = this._eventParents || {})[stamp(o)] = o; return this; },
    removeEventParent(o) { if (this._eventParents) delete this._eventParents[stamp(o)]; return this; },
    _versParents(e) { Object.values(this._eventParents || {}).forEach(p => p.fire(e.type, Object.assign({ layer: e.target, propagatedFrom: e.target }, e), true)); }
});

/* ---------- Objet posé sur la carte ---------- */
const Layer = Evented.extend({
    options: { pane: 'overlayPane', bubblingMouseEvents: true },
    addTo(m) { m.addLayer(this); return this; },
    remove() { return this.removeFrom(this._map || this._mapToAdd); },
    removeFrom(m) { if (m) m.removeLayer(this); return this; },
    getPane(n) { return this._map.getPane(n ? (this.options[n] || n) : this.options.pane); },
    addInteractiveTarget(e) { this._map._targets[stamp(e)] = this; return this; },
    removeInteractiveTarget(e) { delete this._map._targets[stamp(e)]; return this; },
    _poser(m) { if (!m.hasLayer(this)) return; this._map = m; if (this.getEvents) { const ev = this.getEvents(); m.on(ev, this); this.once('remove', () => m.off(ev, this)); } this.onAdd(m); this.fire('add'); m.fire('layeradd', { layer: this }); },
    /* Fenêtres et étiquettes attachées */
    bindPopup(c, o) { this._popup = superposer(Popup, this._popup, c, o, this); if (!this._popupPret) { this.on({ click: this._ouvrirPopup, remove: this.closePopup, move: this._deplacerPopup }); this._popupPret = true; } return this; },
    unbindPopup() { if (this._popup) { this.off({ click: this._ouvrirPopup, remove: this.closePopup, move: this._deplacerPopup }); this._popupPret = false; this._popup = null; } return this; },
    openPopup(q) { if (this._popup) { if (!(this instanceof FeatureGroup)) this._popup._source = this; if (this._popup._preparer(q || this._latlng)) this._popup.openOn(this._map); } return this; },
    closePopup() { if (this._popup) this._popup.close(); return this; },
    togglePopup() { if (this._popup) { if (this._popup._map) this.closePopup(); else this.openPopup(); } return this; },
    isPopupOpen() { return !!this._popup && this._popup.isOpen(); },
    setPopupContent(c) { if (this._popup) this._popup.setContent(c); return this; },
    getPopup() { return this._popup; },
    _ouvrirPopup(e) { if (!this._popup || !this._map) return; DomEvent.stop(e); const cible = e.layer || e.target; if (this._popup._source === cible && !(cible instanceof Path)) { if (this._map.hasLayer(this._popup)) this.closePopup(); else this.openPopup(e.latlng); return; } this._popup._source = cible; this.openPopup(e.latlng); },
    _deplacerPopup(e) { this._popup.setLatLng(e.latlng); },
    bindTooltip(c, o) { if (this._tooltip && this.isTooltipOpen()) this.unbindTooltip(); this._tooltip = superposer(Tooltip, this._tooltip, c, o, this); this._suivreTooltip(true); if (this._tooltip.options.permanent && this._map && this._map.hasLayer(this)) this.openTooltip(); return this; },
    unbindTooltip() { if (this._tooltip) { this._suivreTooltip(false); this.closeTooltip(); this._tooltip = null; } return this; },
    _suivreTooltip(oui) { if (!!this._tooltipPret === oui) return; const ev = { remove: this.closeTooltip, move: this._deplacerTooltip }; if (this._tooltip.options.permanent || !oui) ev.add = this._ouvrirTooltip; this[oui ? 'on' : 'off'](ev); this._tooltipPret = oui; },
    openTooltip(q) { if (this._tooltip) { if (!(this instanceof FeatureGroup)) this._tooltip._source = this; if (this._tooltip._preparer(q)) this._tooltip.openOn(this._map); } return this; },
    _ouvrirTooltip() { this.openTooltip(); },
    closeTooltip() { if (this._tooltip) this._tooltip.close(); return this; },
    isTooltipOpen() { return !!this._tooltip && this._tooltip.isOpen(); },
    setTooltipContent(c) { if (this._tooltip) this._tooltip.setContent(c); return this; },
    getTooltip() { return this._tooltip; },
    _deplacerTooltip(e) { this._tooltip.setLatLng(e.latlng); }
});
function superposer(Classe, ancien, contenu, options, source) {
    let o = contenu;
    if (o instanceof Classe) { setOptions(o, options); o._source = source; } else { o = ancien && !options ? ancien : new Classe(options, source); o.setContent(contenu); }
    return o;
}

const LayerGroup = Layer.extend({
    initialize(l, o) { setOptions(this, o); this._layers = {}; (l || []).forEach(x => this.addLayer(x)); },
    addLayer(c) { this._layers[stamp(c)] = c; if (this._map) this._map.addLayer(c); return this; },
    removeLayer(c) { const id = typeof c === 'number' ? c : stamp(c); if (this._map && this._layers[id]) this._map.removeLayer(this._layers[id]); delete this._layers[id]; return this; },
    hasLayer(c) { return (typeof c === 'number' ? c : stamp(c)) in this._layers; },
    clearLayers() { return this.eachLayer(this.removeLayer, this); },
    invoke(m, ...a) { this.eachLayer(c => { if (c[m]) c[m](...a); }); return this; },
    onAdd(m) { this.eachLayer(m.addLayer, m); },
    onRemove(m) { this.eachLayer(m.removeLayer, m); },
    eachLayer(f, ctx) { Object.keys(this._layers).forEach(k => { if (this._layers[k]) f.call(ctx, this._layers[k]); }); return this; },
    getLayer(id) { return this._layers[id]; },
    getLayers() { return Object.values(this._layers); },
    getLayerId: stamp,
    setZIndex(z) { return this.invoke('setZIndex', z); },
    toGeoJSON(n) { return { type: 'FeatureCollection', features: this.getLayers().filter(c => c.toGeoJSON).map(c => c.toGeoJSON(n)) }; }
});
const FeatureGroup = LayerGroup.extend({
    addLayer(c) { if (this.hasLayer(c)) return this; c.addEventParent(this); LayerGroup.prototype.addLayer.call(this, c); return this.fire('layeradd', { layer: c }); },
    removeLayer(c) { if (!this.hasLayer(c)) return this; if (typeof c === 'number') c = this._layers[c]; c.removeEventParent(this); LayerGroup.prototype.removeLayer.call(this, c); return this.fire('layerremove', { layer: c }); },
    setStyle(s) { return this.invoke('setStyle', s); },
    bringToFront() { return this.invoke('bringToFront'); }, bringToBack() { return this.invoke('bringToBack'); },
    getBounds() { const b = new LatLngBounds(); this.eachLayer(c => b.extend(c.getBounds ? c.getBounds() : c.getLatLng())); return b; }
});

/* ---------- Marqueurs ---------- */
const Icon = Class.extend({
    options: { popupAnchor: [0, 0], tooltipAnchor: [0, 0] },
    initialize(o) { setOptions(this, o); },
    createIcon(ancien) { const e = ancien && ancien.tagName === 'IMG' ? ancien : document.createElement('img'); e.src = this.options.iconUrl || ''; this._styler(e, 'icon'); return e; },
    createShadow() { return null; },
    _styler(e, nom) { const o = this.options, t = o.iconSize === undefined ? null : typeof o.iconSize === 'number' ? new Point(o.iconSize, o.iconSize) : point(o.iconSize), a = o.iconAnchor ? point(o.iconAnchor) : t && t.divideBy(2).round(); e.className = 'leaflet-marker-' + nom + ' ' + (o.className || ''); if (a) { e.style.marginLeft = -a.x + 'px'; e.style.marginTop = -a.y + 'px'; } if (t) { e.style.width = t.x + 'px'; e.style.height = t.y + 'px'; } }
});
const DivIcon = Icon.extend({
    options: { iconSize: [12, 12], html: false, bgPos: null, className: 'leaflet-div-icon' },
    createIcon(ancien) { const e = ancien && ancien.tagName === 'DIV' ? ancien : document.createElement('div'), h = this.options.html; if (h instanceof Element) { DomUtil.empty(e); e.appendChild(h); } else e.innerHTML = h !== false && h !== undefined && h !== null ? h : ''; this._styler(e, 'icon'); return e; }
});
const Marker = Layer.extend({
    options: { icon: null, interactive: true, keyboard: true, title: '', alt: 'Marker', zIndexOffset: 0, opacity: 1, pane: 'markerPane', bubblingMouseEvents: false, draggable: false, autoPan: false },
    initialize(q, o) { setOptions(this, o); this._latlng = latLng(q); if (!this.options.icon) this.options.icon = new DivIcon(); },
    onAdd() { this._initIcon(); this.update(); },
    onRemove() { this._retirerIcone(); },
    getEvents() { return { zoom: this.update, viewreset: this.update }; },
    getLatLng() { return this._latlng; },
    setLatLng(q) { const a = this._latlng; this._latlng = latLng(q); this.update(); return this.fire('move', { oldLatLng: a, latlng: this._latlng }); },
    setZIndexOffset(z) { this.options.zIndexOffset = z; return this.update(); },
    getIcon() { return this.options.icon; },
    setIcon(i) { this.options.icon = i; if (this._map) { this._initIcon(); this.update(); } if (this._popup) this.bindPopup(this._popup, this._popup.options); return this; },
    getElement() { return this._icon; },
    update() { if (this._icon && this._map) this._placer(this._map.latLngToLayerPoint(this._latlng).round()); return this; },
    setOpacity(o) { this.options.opacity = o; if (this._map && this._icon) this._icon.style.opacity = o; return this; },
    _placer(p) { DomUtil.setPosition(this._icon, p); this._zIndex = p.y + this.options.zIndexOffset; this._icon.style.zIndex = this._zIndex; },
    _initIcon() {
        const o = this.options, icone = o.icon.createIcon(this._icon);
        let pose = false;
        if (icone !== this._icon) { if (this._icon) this._retirerIcone(); pose = true; if (o.title) icone.title = o.title; }
        DomUtil.addClass(icone, 'leaflet-zoom-hide');
        if (o.keyboard) { icone.tabIndex = '0'; icone.setAttribute('role', 'button'); }
        this._icon = icone;
        if (o.opacity < 1) icone.style.opacity = o.opacity;
        if (pose) this.getPane().appendChild(icone);
        if (o.interactive) { DomUtil.addClass(icone, 'leaflet-interactive'); this.addInteractiveTarget(icone); }
        if (o.draggable) { DomUtil.addClass(icone, 'leaflet-marker-draggable'); this._rendreDeplacable(icone); }
    },
    _retirerIcone() { if (!this._icon) return; DomUtil.remove(this._icon); this.removeInteractiveTarget(this._icon); this._icon = null; },
    /* Un seul doigt ; le marqueur suit le doigt, décalé de l'endroit touché. */
    _rendreDeplacable(e) {
        if (e.__deplacable) return;
        e.__deplacable = true;
        e.style.touchAction = 'none';
        let d = null;
        e.addEventListener('pointerdown', ev => { if (d || ev.button || !this._map || !this.options.draggable) return; d = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, p: DomUtil.getPosition(e), bouge: false }; try { e.setPointerCapture(ev.pointerId); } catch (_) {} ev.stopPropagation(); });
        e.addEventListener('pointermove', ev => {
            if (!d || ev.pointerId !== d.id || !this._map) return;
            const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
            if (!d.bouge) { if (Math.abs(dx) + Math.abs(dy) < 3) return; d.bouge = true; d.avant = this._latlng; if (this._popup) this.closePopup(); this.fire('movestart').fire('dragstart'); }
            ev.preventDefault();
            const p = d.p.add([dx, dy]);
            this._placer(p);
            this._latlng = this._map.layerPointToLatLng(p);
            this.fire('move', { latlng: this._latlng, oldLatLng: d.avant, originalEvent: ev }).fire('drag', { latlng: this._latlng, originalEvent: ev });
        });
        const fin = ev => { if (!d || ev.pointerId !== d.id) return; const bouge = d.bouge; d = null; if (bouge) { this._map && (this._map._finDeplacement = Date.now()); this.fire('moveend').fire('dragend', { distance: 1 }); } };
        e.addEventListener('pointerup', fin);
        e.addEventListener('pointercancel', fin);
        e.addEventListener('touchstart', ev => ev.preventDefault(), { passive: false });
    },
    _getPopupAnchor() { return this.options.icon.options.popupAnchor; },
    _getTooltipAnchor() { return this.options.icon.options.tooltipAnchor; },
    toGeoJSON() { return feature(this, { type: 'Point', coordinates: [this._latlng.lng, this._latlng.lat] }); }
});

/* ---------- Traits, surfaces, cercles ---------- */
const plat = l => !arr(l[0]) || (typeof l[0][0] !== 'object' && l[0][0] !== undefined);
const Path = Layer.extend({
    options: { stroke: true, color: '#3388ff', weight: 3, opacity: 1, lineCap: 'round', lineJoin: 'round', dashArray: null, dashOffset: null, fill: false, fillColor: null, fillOpacity: 0.2, fillRule: 'evenodd', interactive: true, bubblingMouseEvents: true },
    _poser(m) { this._renderer = m.getRenderer(this); Layer.prototype._poser.call(this, m); },
    onAdd() { this._renderer._initPath(this); this._reset(); this._renderer._addPath(this); },
    onRemove() { this._renderer._removePath(this); },
    redraw() { if (this._map) this._renderer._updatePath(this); return this; },
    setStyle(s) { setOptions(this, s); if (this._renderer) this._renderer._updateStyle(this); return this; },
    bringToFront() { if (this._renderer && this._renderer._bringToFront) this._renderer._bringToFront(this); return this; },
    bringToBack() { if (this._renderer && this._renderer._bringToBack) this._renderer._bringToBack(this); return this; },
    getElement() { return this._path; },
    _reset() { this._updatePath(); },
    _updatePath() { if (this._map) this._renderer._updatePath(this); }
});
const Polyline = Path.extend({
    options: { smoothFactor: 1, noClip: false },
    initialize(l, o) { setOptions(this, o); this._poserPoints(l); },
    getLatLngs() { return this._latlngs; },
    setLatLngs(l) { this._poserPoints(l); return this.redraw(); },
    isEmpty() { return !this._latlngs.length; },
    addLatLng(q) { q = latLng(q); (plat(this._latlngs) ? this._latlngs : this._latlngs[0]).push(q); this._bounds.extend(q); return this.redraw(); },
    getBounds() { return this._bounds; },
    getCenter() { return this._bounds.getCenter(); },
    _poserPoints(l) { this._bounds = new LatLngBounds(); this._latlngs = this._convertir(l); },
    _convertir(l) { const r = [], simple = plat(l); l.forEach(x => { if (simple) { const q = latLng(x); r.push(q); this._bounds.extend(q); } else r.push(this._convertir(x)); }); return r; },
    _ferme: false,
    _d(m) { const t = (l, n) => (l.length && !(l[0] instanceof LatLng) ? l.map(x => t(x, n)).join('') : l.map((q, i) => { const p = m.latLngToLayerPoint(q); return (i ? 'L' : 'M') + p.x + ' ' + p.y; }).join('') + (n && l.length ? 'z' : '')); return t(this._latlngs, this._ferme); },
    toGeoJSON(n) { const multi = !plat(this._latlngs); return feature(this, { type: multi ? 'MultiLineString' : 'LineString', coordinates: coordonnees(this._latlngs, multi ? 1 : 0, false, n) }); }
});
const Polygon = Polyline.extend({
    options: { fill: true },
    _ferme: true,
    _convertir(l) { const r = Polyline.prototype._convertir.call(this, l), n = r.length; if (n >= 2 && r[0] instanceof LatLng && r[0].equals(r[n - 1])) r.pop(); return r; },
    _poserPoints(l) { Polyline.prototype._poserPoints.call(this, l); if (plat(this._latlngs)) this._latlngs = [this._latlngs]; },
    toGeoJSON(n) { const multi = !plat(this._latlngs) && !plat(this._latlngs[0]); return feature(this, { type: multi ? 'MultiPolygon' : 'Polygon', coordinates: coordonnees(this._latlngs, multi ? 2 : 1, true, n) }); }
});
const coordonnees = (l, niveau, ferme, n) => { const c = q => { const f = v => (n === false ? v : Math.round(v * 10 ** (n || 6)) / 10 ** (n || 6)); return [f(q.lng), f(q.lat)]; }, r = l.map(x => (niveau ? coordonnees(x, niveau - 1, ferme, n) : c(x))); if (!niveau && ferme && r.length) r.push(r[0].slice()); return r; };
const feature = (c, geometry) => (c.feature ? { ...c.feature, geometry } : { type: 'Feature', properties: {}, geometry });
const CircleMarker = Path.extend({
    options: { fill: true, radius: 10 },
    initialize(q, o) { setOptions(this, o); this._latlng = latLng(q); this._radius = this.options.radius; },
    setLatLng(q) { const a = this._latlng; this._latlng = latLng(q); this.redraw(); return this.fire('move', { oldLatLng: a, latlng: this._latlng }); },
    getLatLng() { return this._latlng; },
    setRadius(r) { this.options.radius = this._radius = r; return this.redraw(); },
    getRadius() { return this._radius; },
    setStyle(s) { Path.prototype.setStyle.call(this, s); if (s && s.radius !== undefined) this.setRadius(s.radius); return this; },
    _px() { return this._radius; },
    _d(m) { const p = m.latLngToLayerPoint(this._latlng), r = Math.max(Math.round(this._px(m)), 1); return `M${p.x - r},${p.y}a${r},${r} 0 1,0 ${r * 2},0 a${r},${r} 0 1,0 ${-r * 2},0 `; },
    toGeoJSON: Marker.prototype.toGeoJSON
});
const Circle = CircleMarker.extend({
    initialize(q, o, ancien) { if (typeof o === 'number') o = { ...ancien, radius: o }; setOptions(this, o); this._latlng = latLng(q); if (isNaN(this.options.radius)) throw new Error('Circle radius cannot be NaN'); this._mRadius = this.options.radius; },
    setRadius(r) { this._mRadius = r; return this.redraw(); },
    getRadius() { return this._mRadius; },
    getBounds() { return this._latlng.toBounds(this._mRadius * 2); },
    _px(m) { const d = this._mRadius / 6371000 / RAD; return Math.abs(m.latLngToLayerPoint(this._latlng).y - m.latLngToLayerPoint([this._latlng.lat + d, this._latlng.lng]).y); }
});

/* ---------- Support des traits : vrais tracés SVG (zones de toucher, règle) ; « canvas » : rien n'est dessiné ---------- */
const Renderer = Layer.extend({
    options: { padding: 0.1 },
    initialize(o) { setOptions(this, o); stamp(this); this._layers = {}; },
    onAdd() { if (!this._container) this._creer(); if (this._container) this.getPane().appendChild(this._container); this._retracer(); },
    onRemove() { DomUtil.remove(this._container); },
    getEvents() { return { zoom: this._retracer, viewreset: this._retracer }; },
    _retracer() { Object.values(this._layers).forEach(c => c._updatePath()); },
    _creer() {}, _redraw() {}, _initPath(c) { this._layers[stamp(c)] = c; }, _addPath() {}, _removePath(c) { delete this._layers[stamp(c)]; }, _updatePath() {}, _updateStyle() {}, _bringToFront() {}, _bringToBack() {}
});
const Canvas = Renderer.extend({});
const NS = 'http://www.w3.org/2000/svg';
const SVG = Renderer.extend({
    _creer() { this._container = document.createElementNS(NS, 'svg'); this._container.setAttribute('pointer-events', 'none'); this._container.style.cssText = 'overflow:visible;width:1px;height:1px;'; this._g = document.createElementNS(NS, 'g'); this._container.appendChild(this._g); },
    _initPath(c) { const p = c._path = document.createElementNS(NS, 'path'); if (c.options.className) DomUtil.addClass(p, c.options.className); if (c.options.interactive) DomUtil.addClass(p, 'leaflet-interactive'); this._updateStyle(c); this._layers[stamp(c)] = c; },
    _addPath(c) { if (!this._g) this._creer(); this._g.appendChild(c._path); if (c.options.interactive) c.addInteractiveTarget(c._path); },
    _removePath(c) { DomUtil.remove(c._path); if (c._path) c.removeInteractiveTarget(c._path); delete this._layers[stamp(c)]; },
    _updatePath(c) { if (c._path) c._path.setAttribute('d', c._d(c._map) || 'M0 0'); },
    _updateStyle(c) {
        const p = c._path, o = c.options, mettre = (n, v) => { if (v === null || v === undefined || v === false) p.removeAttribute(n); else p.setAttribute(n, v); };
        if (!p) return;
        if (o.stroke) { mettre('stroke', o.color); mettre('stroke-opacity', o.opacity); mettre('stroke-width', o.weight); mettre('stroke-linecap', o.lineCap); mettre('stroke-linejoin', o.lineJoin); mettre('stroke-dasharray', o.dashArray ? String(o.dashArray) : null); mettre('stroke-dashoffset', o.dashOffset); } else mettre('stroke', 'none');
        if (o.fill) { mettre('fill', o.fillColor || o.color); mettre('fill-opacity', o.fillOpacity); mettre('fill-rule', o.fillRule || 'evenodd'); } else mettre('fill', 'none');
    },
    _bringToFront(c) { if (c._path && c._path.parentNode) c._path.parentNode.appendChild(c._path); },
    _bringToBack(c) { if (c._path && c._path.parentNode) c._path.parentNode.insertBefore(c._path, c._path.parentNode.firstChild); }
});

/* ---------- Fenêtres et étiquettes ---------- */
const DivOverlay = Layer.extend({
    options: { interactive: false, offset: [0, 0], className: '', pane: undefined, content: '' },
    initialize(o, s) { if (o && (o instanceof LatLng || arr(o))) { this._latlng = latLng(o); setOptions(this, s); } else { setOptions(this, o); this._source = s; } if (this.options.content) this._content = this.options.content; },
    openOn(m) { m = m || (this._source && this._source._map); if (m && !m.hasLayer(this)) m.addLayer(this); return this; },
    close() { if (this._map) this._map.removeLayer(this); return this; },
    toggle() { return this._map ? this.close() : this.openOn(); },
    onAdd() { if (!this._container) this._creer(); this.getPane().appendChild(this._container); this.update(); this.bringToFront(); if (this.options.interactive) { DomUtil.addClass(this._container, 'leaflet-interactive'); this.addInteractiveTarget(this._container); } },
    onRemove() { DomUtil.remove(this._container); if (this.options.interactive) { DomUtil.removeClass(this._container, 'leaflet-interactive'); this.removeInteractiveTarget(this._container); } },
    getLatLng() { return this._latlng; },
    setLatLng(q) { this._latlng = latLng(q); if (this._map) { this._updatePosition(); this._recadrer(); } return this; },
    getContent() { return this._content; },
    setContent(c) { this._content = c; this.update(); return this; },
    getElement() { return this._container; },
    update() { if (!this._map) return; this._container.style.visibility = 'hidden'; this._remplir(); this._updateLayout(); this._updatePosition(); this._container.style.visibility = ''; this._recadrer(); },
    getEvents() { return { zoom: this._updatePosition, viewreset: this._updatePosition }; },
    isOpen() { return !!this._map && this._map.hasLayer(this); },
    bringToFront() { if (this._map && this._container.parentNode) this._container.parentNode.appendChild(this._container); return this; },
    bringToBack() { const p = this._map && this._container.parentNode; if (p) p.insertBefore(this._container, p.firstChild); return this; },
    _recadrer() {}, _updateLayout() {},
    _preparer(q) { let s = this._source; if (!s || !s._map) return false; if (s instanceof FeatureGroup) { s = s.getLayers().find(c => c._map); if (!s) return false; this._source = s; } if (!q) { if (s.getCenter) q = s.getCenter(); else if (s.getLatLng) q = s.getLatLng(); else if (s.getBounds) q = s.getBounds().getCenter(); else throw new Error('position introuvable'); } this.setLatLng(q); if (this._map) this.update(); return true; },
    _remplir() { if (!this._content) return; const n = this._contentNode, c = typeof this._content === 'function' ? this._content(this._source || this) : this._content; if (typeof c === 'string') n.innerHTML = c; else { while (n.hasChildNodes()) n.removeChild(n.firstChild); n.appendChild(c); } this.fire('contentupdate'); },
    _updatePosition() { if (!this._map) return; const p = this._map.latLngToLayerPoint(this._latlng), d = point(this.options.offset).add(p).add(this._ancre()); this._containerBottom = -d.y; this._containerLeft = -Math.round(this._containerWidth / 2) + d.x; this._container.style.bottom = this._containerBottom + 'px'; this._container.style.left = this._containerLeft + 'px'; },
    _ancre: () => new Point(0, 0)
});
const Popup = DivOverlay.extend({
    options: { pane: 'popupPane', offset: [0, 7], maxWidth: 300, minWidth: 50, maxHeight: null, autoPan: true, autoPanPaddingTopLeft: null, autoPanPaddingBottomRight: null, autoPanPadding: [5, 5], keepInView: false, closeButton: true, autoClose: true, closeOnEscapeKey: true, className: '' },
    openOn(m) { m = m || (this._source && this._source._map); if (!m.hasLayer(this) && m._popup && m._popup.options.autoClose) m.removeLayer(m._popup); m._popup = this; return DivOverlay.prototype.openOn.call(this, m); },
    onAdd(m) { DivOverlay.prototype.onAdd.call(this, m); m.fire('popupopen', { popup: this }); if (this._source) { this._source.fire('popupopen', { popup: this }, true); if (!(this._source instanceof Path)) this._source.on('preclick', DomEvent.stopPropagation); } },
    onRemove(m) { DivOverlay.prototype.onRemove.call(this, m); m.fire('popupclose', { popup: this }); if (this._source) { this._source.fire('popupclose', { popup: this }, true); if (!(this._source instanceof Path)) this._source.off('preclick', DomEvent.stopPropagation); } },
    getEvents() { const e = DivOverlay.prototype.getEvents.call(this); if (this.options.closeOnClick !== undefined ? this.options.closeOnClick : this._map.options.closePopupOnClick) e.preclick = this.close; if (this.options.keepInView) e.moveend = this._recadrer; return e; },
    _creer() {
        const c = this._container = DomUtil.create('div', `leaflet-popup ${this.options.className || ''} leaflet-zoom-hide`), w = this._wrapper = DomUtil.create('div', 'leaflet-popup-content-wrapper', c);
        this._contentNode = DomUtil.create('div', 'leaflet-popup-content', w);
        DomEvent.disableClickPropagation(c);
        DomEvent.disableScrollPropagation(this._contentNode);
        this._tipContainer = DomUtil.create('div', 'leaflet-popup-tip-container', c);
        this._tip = DomUtil.create('div', 'leaflet-popup-tip', this._tipContainer);
        if (this.options.closeButton) { const b = this._closeButton = DomUtil.create('a', 'leaflet-popup-close-button', c); b.setAttribute('role', 'button'); b.setAttribute('aria-label', 'Fermer'); b.href = '#close'; b.innerHTML = '<span aria-hidden="true">&#215;</span>'; b.addEventListener('click', e => { e.preventDefault(); this.close(); }); }
    },
    _updateLayout() { const n = this._contentNode, s = n.style; s.width = ''; s.whiteSpace = 'nowrap'; const l = Math.max(Math.min(n.offsetWidth, this.options.maxWidth), this.options.minWidth); s.width = l + 1 + 'px'; s.whiteSpace = ''; s.height = ''; const h = this.options.maxHeight; if (h && n.offsetHeight > h) { s.height = h + 'px'; DomUtil.addClass(n, 'leaflet-popup-scrolled'); } else DomUtil.removeClass(n, 'leaflet-popup-scrolled'); this._containerWidth = this._container.offsetWidth; },
    _ancre() { return point(this._source && this._source._getPopupAnchor ? this._source._getPopupAnchor() : [0, 0]); },
    _recadrer() {
        const m = this._map, o = this.options;
        if (!o.autoPan || !m) return;
        if (m._panAnim) m._panAnim.stop();
        if (this._recadrage) { this._recadrage = false; return; }
        const h = this._container.offsetHeight + (parseInt(getComputedStyle(this._container).marginBottom, 10) || 0), l = this._containerWidth, p = m.layerPointToContainerPoint(new Point(this._containerLeft, -h - this._containerBottom));
        const a = point(o.autoPanPaddingTopLeft || o.autoPanPadding), b = point(o.autoPanPaddingBottomRight || o.autoPanPadding), t = m.getSize();
        let dx = 0, dy = 0;
        if (p.x + l + b.x > t.x) dx = p.x + l - t.x + b.x;
        if (p.x - dx - a.x < 0) dx = p.x - a.x;
        if (p.y + h + b.y > t.y) dy = p.y + h - t.y + b.y;
        if (p.y - dy - a.y < 0) dy = p.y - a.y;
        if (dx || dy) { if (o.keepInView) this._recadrage = true; m.fire('autopanstart').panBy([dx, dy]); }
    }
});
const Tooltip = DivOverlay.extend({
    options: { pane: 'tooltipPane', offset: [0, 0], direction: 'auto', permanent: false, sticky: false, opacity: 0.9 },
    onAdd(m) { DivOverlay.prototype.onAdd.call(this, m); this.setOpacity(this.options.opacity); m.fire('tooltipopen', { tooltip: this }); if (this._source) { this.addEventParent(this._source); this._source.fire('tooltipopen', { tooltip: this }, true); } },
    onRemove(m) { DivOverlay.prototype.onRemove.call(this, m); m.fire('tooltipclose', { tooltip: this }); if (this._source) { this.removeEventParent(this._source); this._source.fire('tooltipclose', { tooltip: this }, true); } },
    getEvents() { const e = DivOverlay.prototype.getEvents.call(this); if (!this.options.permanent) e.preclick = this.close; return e; },
    _creer() { this._contentNode = this._container = DomUtil.create('div', `leaflet-tooltip ${this.options.className || ''} leaflet-zoom-hide`); this._container.setAttribute('role', 'tooltip'); },
    setOpacity(o) { this.options.opacity = o; if (this._container) this._container.style.opacity = o; },
    _ancre() { return point(this._source && this._source._getTooltipAnchor && !this.options.sticky ? this._source._getTooltipAnchor() : [0, 0]); },
    _updatePosition() {
        if (!this._map) return;
        const m = this._map, c = this._container, pos = m.latLngToLayerPoint(this._latlng), l = c.offsetWidth, h = c.offsetHeight, d = point(this.options.offset), a = this._ancre();
        let sens = this.options.direction, sx, sy;
        if (sens === 'top') { sx = l / 2; sy = h; } else if (sens === 'bottom') { sx = l / 2; sy = 0; } else if (sens === 'center') { sx = l / 2; sy = h / 2; } else if (sens === 'right') { sx = 0; sy = h / 2; } else if (sens === 'left') { sx = l; sy = h / 2; }
        else if (m.layerPointToContainerPoint(pos).x < m.latLngToContainerPoint(m.getCenter()).x) { sens = 'right'; sx = 0; sy = h / 2; } else { sens = 'left'; sx = l + (d.x + a.x) * 2; sy = h / 2; }
        DomUtil.removeClass(c, 'leaflet-tooltip-right leaflet-tooltip-left leaflet-tooltip-top leaflet-tooltip-bottom');
        DomUtil.addClass(c, 'leaflet-tooltip-' + sens);
        DomUtil.setPosition(c, pos.subtract(new Point(sx, sy, true)).add(d).add(a));
    }
});

/* ---------- GeoJSON ---------- */
const GeoJSON = FeatureGroup.extend({
    initialize(g, o) { setOptions(this, o); this._layers = {}; if (g) this.addData(g); },
    addData(g) {
        const l = arr(g) ? g : g.features;
        if (l) { l.forEach(f => { if (f.geometries || f.geometry || f.features || f.coordinates) this.addData(f); }); return this; }
        const o = this.options;
        if (o.filter && !o.filter(g)) return this;
        const c = GeoJSON.geometryToLayer(g, o);
        if (!c) return this;
        c.feature = g.type === 'Feature' ? g : { type: 'Feature', properties: {}, geometry: g };
        c.defaultOptions = { ...c.options };
        this.resetStyle(c);
        if (o.onEachFeature) o.onEachFeature(g, c);
        return this.addLayer(c);
    },
    resetStyle(c) { if (c === undefined) return this.eachLayer(this.resetStyle, this); this._styler(c, this.options.style); return this; },
    setStyle(s) { return this.eachLayer(c => this._styler(c, s)); },
    _styler(c, s) { if (!c.setStyle) return; if (typeof s === 'function') s = s(c.feature); if (s) c.setStyle(s); }
});
GeoJSON.coordsToLatLng = c => new LatLng(c[1], c[0], c[2]);
GeoJSON.coordsToLatLngs = (l, n) => l.map(c => (n ? GeoJSON.coordsToLatLngs(c, n - 1) : GeoJSON.coordsToLatLng(c)));
GeoJSON.geometryToLayer = (g, o) => {
    const geo = g.type === 'Feature' ? g.geometry : g, c = geo && geo.coordinates, pt = q => (o && o.pointToLayer ? o.pointToLayer(g, q) : new Marker(q));
    if (!geo || (!c && !geo.geometries)) return null;
    if (geo.type === 'Point') return pt(GeoJSON.coordsToLatLng(c));
    if (geo.type === 'MultiPoint') return new FeatureGroup(c.map(x => pt(GeoJSON.coordsToLatLng(x))));
    if (geo.type === 'LineString' || geo.type === 'MultiLineString') return new Polyline(GeoJSON.coordsToLatLngs(c, geo.type === 'LineString' ? 0 : 1), o);
    if (geo.type === 'Polygon' || geo.type === 'MultiPolygon') return new Polygon(GeoJSON.coordsToLatLngs(c, geo.type === 'Polygon' ? 1 : 2), o);
    if (geo.type === 'GeometryCollection') return new FeatureGroup(geo.geometries.map(x => GeoJSON.geometryToLayer({ geometry: x, type: 'Feature', properties: g.properties }, o)).filter(Boolean));
    throw new Error('GeoJSON invalide');
};

/* Fond de carte : description seulement (adresse, zooms) ; les dalles sont lues et dessinées par la carte NG v1. */
const GridLayer = Layer.extend({ options: { pane: 'tilePane' }, initialize(o) { setOptions(this, o); }, onAdd() {}, onRemove() {}, redraw() { return this; } });
const TileLayer = GridLayer.extend({ initialize(u, o) { this._url = u; setOptions(this, o); }, setUrl(u) { this._url = u; return this; } });

/* ---------- Carte : vue et événements ---------- */
const inerte = () => ({ enabled: () => false, enable() {}, disable() {} });
const Carte = Evented.extend({
    options: { minZoom: undefined, maxZoom: undefined, zoomSnap: 1, zoomDelta: 1, closePopupOnClick: true, trackResize: true },
    initialize(id, o) {
        setOptions(this, o);
        const c = this._container = typeof id === 'string' ? document.getElementById(id) : id;
        if (!c) throw new Error('Map container not found.');
        if (c._noyau) throw new Error('Map container is already initialized.');
        c._noyau = true;
        this._layers = {}; this._targets = { [stamp(c)]: this }; this._panes = {}; this._paneRenderers = {}; this._sizeChanged = true;
        this.dragging = inerte(); this.touchZoom = inerte(); this.doubleClickZoom = inerte(); this.scrollWheelZoom = inerte(); this.boxZoom = inerte(); this.keyboard = inerte();
        DomUtil.addClass(c, 'leaflet-container');
        if (!/absolute|relative|fixed|sticky/.test(getComputedStyle(c).position)) c.style.position = 'relative';
        this._mapPane = this.createPane('mapPane', c);
        DomUtil.setPosition(this._mapPane, new Point(0, 0));
        ['tilePane', 'overlayPane', 'shadowPane', 'markerPane', 'tooltipPane', 'popupPane'].forEach(n => this.createPane(n));
        ['click', 'dblclick', 'mousedown', 'mouseup', 'contextmenu'].forEach(n => c.addEventListener(n, e => this._page(e)));
        window.addEventListener('resize', () => { cancelAnimationFrame(this._tailleA); this._tailleA = requestAnimationFrame(() => this.invalidateSize({ debounceMoveend: true })); });
        document.addEventListener('keydown', e => { if (e.key === 'Escape' && this._popup && this._popup.options.closeOnEscapeKey && this.hasLayer(this._popup)) this.closePopup(); });
        if (this.options.center && this.options.zoom !== undefined) this.setView(this.options.center, this.options.zoom);
    },
    /* Vue */
    setView(c, z, o) {
        z = z === undefined ? this._zoom : this._borner(z);
        c = latLng(c);
        if (this._panAnim) this._panAnim.stop();
        if (this._loaded && !(o && o.reset) && o !== true && this._zoom === z) { const d = this._ecart(c).trunc(); if ((o && o.animate) === true || this.getSize().contains(d)) { this.panBy(d, o); return this; } }
        this._remettre(c, z, o && o.noMoveStart);
        return this;
    },
    setZoom(z, o) { if (!this._loaded) { this._zoom = z; return this; } return this.setView(this.getCenter(), z, { zoom: o }); },
    zoomIn(d) { return this.setZoom(this._zoom + (d || 1)); }, zoomOut(d) { return this.setZoom(this._zoom - (d || 1)); },
    panTo(c, o) { return this.setView(c, this._zoom, { pan: o, ...(o || {}) }); },
    panBy(d, o) {
        d = point(d).round();
        o = o || {};
        if (!d.x && !d.y) return this.fire('moveend');
        if (o.animate !== true && !this.getSize().contains(d)) { this._remettre(this.unproject(this.project(this.getCenter()).add(d)), this._zoom); return this; }
        if (this._panAnim) this._panAnim.stop();
        if (!o.noMoveStart) this.fire('movestart');
        if (o.animate === false) { this._glisser(d); return this.fire('move').fire('moveend'); }
        const duree = (o.duration || 0.25) * 1000, de = DomUtil.getPosition(this._mapPane), k = 1 / Math.max(o.easeLinearity || 0.5, 0.2), t0 = performance.now();
        const poser = p => { DomUtil.setPosition(this._mapPane, p); this.fire('move'); }, fin = () => { cancelAnimationFrame(a.id); this._panAnim = null; this.fire('moveend'); };
        const a = this._panAnim = { id: 0, stop: fin };
        const pas = () => { if (this._panAnim !== a) return; const t = (performance.now() - t0) / duree; if (t < 1) { poser(de.subtract(d.multiplyBy(1 - Math.pow(1 - Math.max(0, t), k))).round()); if (this._panAnim === a) a.id = requestAnimationFrame(pas); } else { poser(de.subtract(d)); if (this._panAnim === a) fin(); } };
        /* Page cachée : aucune image ne vient ; la vue est posée tout de suite. */
        if (document.hidden) { poser(de.subtract(d)); fin(); } else a.id = requestAnimationFrame(pas);
        return this;
    },
    fitBounds(b, o) { b = latLngBounds(b); if (!b.isValid()) throw new Error('Bounds are not valid.'); const v = this._vuePour(b, o); return this.setView(v.center, v.zoom, o); },
    _vuePour(b, o) { o = o || {}; const a = point(o.paddingTopLeft || o.padding || [0, 0]), c = point(o.paddingBottomRight || o.padding || [0, 0]); let z = this.getBoundsZoom(b, false, a.add(c)); if (typeof o.maxZoom === 'number') z = Math.min(o.maxZoom, z); if (z === Infinity) return { center: b.getCenter(), zoom: z }; const d = c.subtract(a).divideBy(2); return { center: this.unproject(this.project(b.getSouthWest(), z).add(this.project(b.getNorthEast(), z)).divideBy(2).add(d), z), zoom: z }; },
    getBoundsZoom(b, dedans, marge) {
        b = latLngBounds(b); marge = point(marge || [0, 0]);
        let z = this.getZoom() || 0;
        const min = this.getMinZoom(), max = this.getMaxZoom(), t = this.getSize().subtract(marge), s = new Bounds(this.project(b.getSouthEast(), z), this.project(b.getNorthWest(), z)).getSize(), snap = this.options.zoomSnap, kx = t.x / s.x, ky = t.y / s.y;
        z = this.getScaleZoom(dedans ? Math.max(kx, ky) : Math.min(kx, ky), z);
        if (snap) { z = Math.round(z / (snap / 100)) * (snap / 100); z = dedans ? Math.ceil(z / snap) * snap : Math.floor(z / snap) * snap; }
        return Math.max(min, Math.min(max, z));
    },
    invalidateSize(o) {
        if (!this._loaded) return this;
        o = { animate: false, pan: true, ...(o === true ? { animate: true } : o) };
        const a = this.getSize();
        this._sizeChanged = true; this._lastCenter = null;
        const n = this.getSize(), d = a.divideBy(2).round().subtract(n.divideBy(2).round());
        if (!d.x && !d.y) return this;
        if (o.pan) this._glisser(d);
        this.fire('move');
        if (o.debounceMoveend) { clearTimeout(this._finTaille); this._finTaille = setTimeout(() => this.fire('moveend'), 200); } else this.fire('moveend');
        return this.fire('resize', { oldSize: a, newSize: n });
    },
    stop() { if (this._panAnim) this._panAnim.stop(); return this; },
    setMinZoom(z) { const a = this.options.minZoom; this.options.minZoom = z; if (this._loaded && a !== z) { this.fire('zoomlevelschange'); if (this.getZoom() < z) return this.setZoom(z); } return this; },
    setMaxZoom(z) { const a = this.options.maxZoom; this.options.maxZoom = z; if (this._loaded && a !== z) { this.fire('zoomlevelschange'); if (this.getZoom() > z) return this.setZoom(z); } return this; },
    getCenter() { if (!this._loaded) throw new Error('Set map center and zoom first.'); const p = DomUtil.getPosition(this._mapPane); return this._lastCenter && !p.x && !p.y ? this._lastCenter.clone() : this.layerPointToLatLng(this.containerPointToLayerPoint(this.getSize().divideBy(2))); },
    getZoom() { return this._zoom; },
    getMinZoom() { return this.options.minZoom === undefined ? 0 : this.options.minZoom; },
    getMaxZoom() { return this.options.maxZoom === undefined ? Infinity : this.options.maxZoom; },
    getBounds() { const b = this.getPixelBounds(); return new LatLngBounds(this.unproject(new Point(b.min.x, b.max.y)), this.unproject(new Point(b.max.x, b.min.y))); },
    getSize() { if (!this._size || this._sizeChanged) { this._size = new Point(this._container.clientWidth || 0, this._container.clientHeight || 0); this._sizeChanged = false; } return this._size.clone(); },
    getPixelOrigin() { return this._pixelOrigin; },
    getPixelBounds(c, z) { const o = c === undefined ? this._pixelOrigin.subtract(DomUtil.getPosition(this._mapPane)) : this._origine(c, z); return new Bounds(o, o.add(this.getSize())); },
    getZoomScale(a, b) { return Math.pow(2, a - (b === undefined ? this._zoom : b)); },
    getScaleZoom(k, z) { return (z === undefined ? this._zoom : z) + Math.log(k) / Math.LN2; },
    project(q, z) { return projeter(latLng(q), z === undefined ? this._zoom : z); },
    unproject(p, z) { return deprojeter(point(p), z === undefined ? this._zoom : z); },
    layerPointToLatLng(p) { return this.unproject(point(p).add(this._pixelOrigin)); },
    latLngToLayerPoint(q) { return this.project(q).round().subtract(this._pixelOrigin); },
    containerPointToLayerPoint(p) { return point(p).subtract(DomUtil.getPosition(this._mapPane)); },
    layerPointToContainerPoint(p) { return point(p).add(DomUtil.getPosition(this._mapPane)); },
    containerPointToLatLng(p) { return this.layerPointToLatLng(this.containerPointToLayerPoint(p)); },
    latLngToContainerPoint(q) { return this.layerPointToContainerPoint(this.latLngToLayerPoint(q)); },
    mouseEventToContainerPoint(e) { const r = this._container.getBoundingClientRect(); return new Point(e.clientX - r.left - this._container.clientLeft, e.clientY - r.top - this._container.clientTop); },
    mouseEventToLayerPoint(e) { return this.containerPointToLayerPoint(this.mouseEventToContainerPoint(e)); },
    mouseEventToLatLng(e) { return this.layerPointToLatLng(this.mouseEventToLayerPoint(e)); },
    distance: (a, b) => distance(latLng(a), latLng(b)),
    _borner(z) { const s = this.options.zoomSnap; if (s) z = Math.round(z / s) * s; return Math.max(this.getMinZoom(), Math.min(this.getMaxZoom(), z)); },
    _ecart(c) { return this.latLngToLayerPoint(c).subtract(this.containerPointToLayerPoint(this.getSize().divideBy(2))); },
    _origine(c, z) { return this.project(c, z).subtract(this.getSize().divideBy(2)).add([0, 0]).round(); },
    _glisser(d) { DomUtil.setPosition(this._mapPane, DomUtil.getPosition(this._mapPane).subtract(d)); },
    _remettre(c, z, sansDebut) {
        const premier = !this._loaded, change = this._zoom !== z;
        DomUtil.setPosition(this._mapPane, new Point(0, 0));
        this._loaded = true;
        z = this._borner(z);
        this.fire('viewprereset');
        if (change) this.fire('zoomstart');
        if (!sansDebut) this.fire('movestart');
        this._zoom = z; this._lastCenter = c; this._pixelOrigin = this._origine(c, z);
        if (change) this.fire('zoom');
        this.fire('move');
        if (change) this.fire('zoomend');
        this.fire('moveend');
        this.fire('viewreset');
        if (premier) this.fire('load');
    },
    /* Objets */
    addLayer(c) { if (!c._poser) throw new Error('The provided object is not a layer.'); const id = stamp(c); if (this._layers[id]) return this; this._layers[id] = c; c._mapToAdd = this; if (c.beforeAdd) c.beforeAdd(this); if (this._loaded) c._poser(this); else this.once('load', () => c._poser(this)); return this; },
    removeLayer(c) { const id = stamp(c); if (!this._layers[id]) return this; if (this._loaded) c.onRemove(this); delete this._layers[id]; if (this._loaded) { this.fire('layerremove', { layer: c }); c.fire('remove'); } c._map = c._mapToAdd = null; return this; },
    hasLayer(c) { return stamp(c) in this._layers; },
    eachLayer(f, ctx) { Object.keys(this._layers).forEach(k => { if (this._layers[k]) f.call(ctx, this._layers[k]); }); return this; },
    openPopup(p, q, o) { if (!(p instanceof Popup)) p = new Popup(o).setContent(p); if (q) p.setLatLng(q); p.openOn(this); return this; },
    closePopup(p) { p = p || this._popup; if (p) p.close(); return this; },
    createPane(n, parent) { const p = DomUtil.create('div', 'leaflet-pane' + (n ? ` leaflet-${n.replace('Pane', '')}-pane` : ''), parent || this._mapPane); if (n) this._panes[n] = p; return p; },
    getPane(p) { return typeof p === 'string' ? this._panes[p] : p; },
    getPanes() { return this._panes; },
    getContainer() { return this._container; },
    getRenderer(c) { let r = c.options.renderer; if (!r) { const n = c.options.pane || 'overlayPane'; r = this._paneRenderers[n] || (this._paneRenderers[n] = new SVG({ pane: n })); } if (!this.hasLayer(r)) this.addLayer(r); return r; },
    whenReady(f, ctx) { if (this._loaded) f.call(ctx || this, { target: this }); else this.on('load', f, ctx); return this; },
    /* Appuis : de l'objet touché jusqu'à la carte */
    _page(e) {
        if (!this._loaded) return;
        for (let x = e.target; x && x !== this._container; x = x.parentNode) if (x._leaflet_disable_click && e.type === 'click') return;
        if (e.type === 'click' && this._finDeplacement && Date.now() - this._finDeplacement < 400) { this._finDeplacement = 0; return; }
        if (e.type === 'click') { const p = new MouseEvent('preclick', e); p._npfCible = e.target; this._distribuer(p, 'preclick', e); if (p._stopped) e._preclicArrete = true; }
        this._distribuer(e, e.type, e);
    },
    _distribuer(e, type, origine) {
        const cibles = [];
        for (let x = origine.target; x; x = x.parentNode) { const c = this._targets[stamp(x)]; if (c && c.listens(type, true)) cibles.push(c); if (x === this._container) break; }
        if (!cibles.length) return;
        const premier = cibles[0], d = { originalEvent: e };
        if (type === 'contextmenu') DomEvent.preventDefault(e);
        const fixe = premier.getLatLng && (!premier._radius || premier._radius <= 10);
        d.containerPoint = fixe ? this.latLngToContainerPoint(premier.getLatLng()) : this.mouseEventToContainerPoint(origine);
        d.layerPoint = this.containerPointToLayerPoint(d.containerPoint);
        d.latlng = fixe ? premier.getLatLng() : this.layerPointToLatLng(d.layerPoint);
        for (const c of cibles) { c.fire(type, d, true); if (e._stopped || (c.options.bubblingMouseEvents === false && c !== this)) return; }
    }
});

window.L = {
    version: 'noyau NPF-Q400 NG v1', Class, Evented, Layer, LayerGroup, FeatureGroup, GeoJSON, Icon, DivIcon, Marker, Path, Polyline, Polygon, CircleMarker, Circle, Renderer, Canvas, SVG, DivOverlay, Popup, Tooltip, GridLayer, TileLayer, Map: Carte,
    Point, Bounds, LatLng, LatLngBounds, DomUtil, DomEvent, Util: { stamp, setOptions, template, extend: Object.assign },
    stamp, setOptions, point, bounds, latLng, latLngBounds,
    map: (i, o) => new Carte(i, o), layerGroup: (l, o) => new LayerGroup(l, o), featureGroup: (l, o) => new FeatureGroup(l, o), geoJSON: (g, o) => new GeoJSON(g, o), marker: (q, o) => new Marker(q, o), divIcon: o => new DivIcon(o), icon: o => new Icon(o),
    polyline: (l, o) => new Polyline(l, o), polygon: (l, o) => new Polygon(l, o), circle: (q, o, a) => new Circle(q, o, a), circleMarker: (q, o) => new CircleMarker(q, o),
    svg: o => new SVG(o), canvas: o => new Canvas(o), popup: (o, s) => new Popup(o, s), tooltip: (o, s) => new Tooltip(o, s), tileLayer: (u, o) => new TileLayer(u, o), gridLayer: o => new GridLayer(o)
};
}());
